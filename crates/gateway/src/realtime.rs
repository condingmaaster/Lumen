//! Realtime gateway: WebSocket sessions, presence, voice states and DM calls.
//!
//! All live state (connections, presence, voice, calls) is in memory only; a restart clears it.

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::{
    extract::{
        State,
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
    },
    response::Response,
};
use futures_util::{SinkExt, StreamExt};
use lumen_protocol::{
    BridgeMember, Call, ChannelKind, ClientFrame, ErrorCode, MAX_CUSTOM_STATUS_LEN, OwnStatus, PROTOCOL_VERSION, Presence, Ready,
    ServerFrame, UserStatus, VoiceState,
};
use tokio::sync::{Notify, mpsc};
use uuid::Uuid;

use crate::{AppState, dms, error::ApiError, messages, now_millis, receipts, social, soundboard, spaces, users};

/// Frames queued per socket before it is considered stuck and dropped.
const OUTBOX_CAPACITY: usize = 1024;
const HELLO_TIMEOUT: Duration = Duration::from_secs(30);

/// Who receives an event.
#[derive(Clone, Debug)]
pub enum Audience {
    /// Every connected user (space events: every verified user is a space member).
    All,
    Users(Vec<String>),
}

impl Audience {
    pub fn user(id: &str) -> Self {
        Self::Users(vec![id.to_owned()])
    }

    fn contains(&self, user: &str) -> bool {
        match self {
            Self::All => true,
            Self::Users(u) => u.iter().any(|x| x == user),
        }
    }
}

struct Conn {
    tx: mpsc::Sender<Arc<str>>,
    kill: Arc<Notify>,
    /// Login session (`sid` claim) the socket was opened with.
    sid: String,
}

/// A voice state: a Lumen user, or (`state.bridge` set) someone the voice bridge reports from
/// Discord/Minecraft. Bridge entries only come from `POST /bridge/voice`; their ids start with
/// `bridge:`, which no user id does.
struct VoiceEntry {
    state: VoiceState,
    audience: Audience,
    /// DM calls only: the channel's members.
    dm: bool,
    /// Set while the user has no socket; the grace timer only fires for this generation.
    grace: Option<u64>,
}

struct CallEntry {
    call: Call,
    members: Vec<String>,
    ring_gen: u64,
}

#[derive(Default)]
struct Inner {
    conns: HashMap<String, HashMap<u64, Conn>>,
    status: HashMap<String, (OwnStatus, Option<String>)>,
    voice: HashMap<String, VoiceEntry>,
    calls: HashMap<String, CallEntry>,
    /// Voice channel → generation of the bridge's last report (expiry timer).
    bridge_gen: HashMap<String, u64>,
    /// Space voice channel → status text (see `voice_status`); gone once the last Lumen user left.
    voice_status: HashMap<String, String>,
    generation: u64,
}

impl Inner {
    fn next_gen(&mut self) -> u64 {
        self.generation += 1;
        self.generation
    }

    fn deliver(&mut self, audience: &Audience, text: &Arc<str>, skip: Option<&str>) {
        let mut stuck = Vec::new();
        let mut push = |user: &str, conns: &HashMap<u64, Conn>| {
            for (id, c) in conns {
                if c.tx.try_send(text.clone()).is_err() {
                    stuck.push((user.to_owned(), *id));
                }
            }
        };
        match audience {
            Audience::All => {
                for (user, conns) in &self.conns {
                    if Some(user.as_str()) != skip {
                        push(user, conns);
                    }
                }
            }
            Audience::Users(users) => {
                for user in users {
                    if Some(user.as_str()) == skip {
                        continue;
                    }
                    if let Some(conns) = self.conns.get(user) {
                        push(user, conns);
                    }
                }
            }
        }
        // A full (or closed) outbox means the client is not reading; drop the socket rather
        // than silently losing frames. Its session task notices and unregisters.
        for (user, id) in stuck {
            if let Some(c) = self.conns.get(&user).and_then(|m| m.get(&id)) {
                c.kill.notify_one();
            }
        }
    }

    fn send(&mut self, audience: &Audience, frame: &ServerFrame) {
        if let Some(text) = encode(frame) {
            self.deliver(audience, &text, None);
        }
    }

    fn visible_presence(&self, user: &str) -> Presence {
        let online = self.conns.get(user).is_some_and(|c| !c.is_empty());
        let (status, custom) = self.status.get(user).cloned().unwrap_or((OwnStatus::Online, None));
        let status = if online { status.visible() } else { UserStatus::Offline };
        Presence {
            user_id: user.to_owned(),
            status,
            custom_status: if status == UserStatus::Offline { None } else { custom },
        }
    }

    /// Lumen users in voice in this channel (bridge members not counted).
    fn voice_in(&self, channel_id: &str) -> usize {
        self.voice.values().filter(|v| v.state.channel_id == channel_id && v.state.bridge.is_none()).count()
    }

    /// Makes `members` the bridge members of `channel_id`: updates for new or changed ones, removes
    /// for the ones that are gone, nothing for unchanged ones.
    fn bridge_replace(&mut self, channel_id: &str, members: Vec<(String, BridgeMember)>, audience: &Audience) {
        let keep: HashSet<&str> = members.iter().map(|(id, _)| id.as_str()).collect();
        let gone: Vec<String> = self
            .voice
            .iter()
            .filter(|(id, v)| v.state.bridge.is_some() && v.state.channel_id == channel_id && !keep.contains(id.as_str()))
            .map(|(id, _)| id.clone())
            .collect();
        for id in gone {
            self.leave_voice(&id);
        }
        for (id, member) in members {
            match self.voice.get_mut(&id) {
                // Never let a report replace a real user's state (ids can't collide, but be strict).
                Some(v) if v.state.bridge.is_none() => continue,
                Some(v) if v.state.channel_id == channel_id => {
                    if v.state.bridge.as_ref() == Some(&member) {
                        continue;
                    }
                    v.state.bridge = Some(member);
                    let state = v.state.clone();
                    self.send(audience, &ServerFrame::VoiceStateUpdate { state });
                }
                existing => {
                    // New, or reported in another channel before (moved there): leave that one first.
                    if existing.is_some() {
                        self.leave_voice(&id);
                    }
                    let state = VoiceState {
                        user_id: id.clone(),
                        channel_id: channel_id.to_owned(),
                        self_mute: false,
                        self_deaf: false,
                        video: false,
                        streaming: false,
                        joined_at: now_millis(),
                        bridge: Some(member),
                    };
                    self.send(audience, &ServerFrame::VoiceStateUpdate { state: state.clone() });
                    self.voice.insert(id, VoiceEntry { state, audience: audience.clone(), dm: false, grace: None });
                }
            }
        }
    }

    /// Removes the user's voice state (if any) and ends a DM call that became empty.
    fn leave_voice(&mut self, user: &str) {
        let Some(entry) = self.voice.remove(user) else { return };
        let channel_id = entry.state.channel_id.clone();
        self.send(
            &entry.audience,
            &ServerFrame::VoiceStateRemove { user_id: user.to_owned(), channel_id: channel_id.clone() },
        );
        if entry.dm {
            self.maybe_end_call(&channel_id);
        } else if self.voice_in(&channel_id) == 0 && self.voice_status.remove(&channel_id).is_some() {
            // The last Lumen user left (bridge members don't keep a status alive).
            self.send(
                &entry.audience,
                &ServerFrame::VoiceStatusUpdate { channel_id, status: None, user_id: None },
            );
        }
    }

    /// Ends the call if nobody is in voice and nobody is being rung any more; when nobody is
    /// in voice but people are still ringing, the call also ends (the last voice state left).
    fn maybe_end_call(&mut self, channel_id: &str) {
        if self.voice_in(channel_id) > 0 {
            return;
        }
        if let Some(c) = self.calls.remove(channel_id) {
            self.send(&Audience::Users(c.members), &ServerFrame::CallEnd { channel_id: channel_id.to_owned() });
        }
    }

    fn call_update(&mut self, channel_id: &str) {
        if let Some(c) = self.calls.get(channel_id) {
            let frame = ServerFrame::CallUpdate { call: c.call.clone() };
            let audience = Audience::Users(c.members.clone());
            self.send(&audience, &frame);
        }
    }
}

fn encode(frame: &ServerFrame) -> Option<Arc<str>> {
    match serde_json::to_string(frame) {
        Ok(s) => Some(s.into()),
        Err(e) => {
            tracing::error!("cannot encode frame: {e}");
            None
        }
    }
}

/// Fan-out of live frames to connected sockets, plus presence/voice/call state.
#[derive(Default)]
pub struct Hub {
    inner: Mutex<Inner>,
    next_conn: AtomicU64,
}

impl Hub {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn send(&self, audience: &Audience, frame: &ServerFrame) {
        self.lock().send(audience, frame);
    }

    /// `mine` goes to `author`'s sockets, `others` to everyone else in the audience.
    pub fn send_split(&self, audience: &Audience, author: &str, mine: &ServerFrame, others: &ServerFrame) {
        let (Some(mine), Some(others)) = (encode(mine), encode(others)) else { return };
        let mut inner = self.lock();
        inner.deliver(audience, &others, Some(author));
        if audience.contains(author) {
            inner.deliver(&Audience::user(author), &mine, None);
        }
    }

    pub fn send_except(&self, audience: &Audience, skip: &str, frame: &ServerFrame) {
        if let Some(text) = encode(frame) {
            self.lock().deliver(audience, &text, Some(skip));
        }
    }

    /// Closes the user's sockets whose login session matches `pred` (revoked sessions).
    pub fn disconnect_sessions(&self, user: &str, pred: impl Fn(&str) -> bool) {
        let inner = self.lock();
        for c in inner.conns.get(user).into_iter().flat_map(|m| m.values()) {
            if pred(&c.sid) {
                c.kill.notify_one();
            }
        }
    }

    fn register(&self, user: &str, sid: &str, tx: mpsc::Sender<Arc<str>>, kill: Arc<Notify>) -> u64 {
        let id = self.next_conn.fetch_add(1, Ordering::Relaxed);
        let mut inner = self.lock();
        let first = inner.conns.get(user).is_none_or(|c| c.is_empty());
        inner.conns.entry(user.to_owned()).or_default().insert(id, Conn { tx, kill, sid: sid.to_owned() });
        // A new socket alone does not cancel a running voice grace timer: the client must re-announce
        // with `voice_join` (clients do so right after READY when they are still in the room).
        // Otherwise a restarted app that never rejoined would stay in the channel as a ghost.
        if first {
            let presence = inner.visible_presence(user);
            if presence.status != UserStatus::Offline {
                inner.send(&Audience::All, &ServerFrame::PresenceUpdate { presence });
            }
        }
        id
    }

    /// Returns the grace generation to arm if the user's last socket closed while in voice.
    fn unregister(&self, user: &str, conn: u64) -> Option<u64> {
        let mut inner = self.lock();
        let conns = inner.conns.get_mut(user)?;
        conns.remove(&conn);
        if !conns.is_empty() {
            return None;
        }
        inner.conns.remove(user);
        let was_visible = inner.status.get(user).is_none_or(|(s, _)| *s != OwnStatus::Invisible);
        if was_visible {
            let presence = inner.visible_presence(user);
            inner.send(&Audience::All, &ServerFrame::PresenceUpdate { presence });
        }
        if inner.voice.contains_key(user) {
            let generation = inner.next_gen();
            if let Some(v) = inner.voice.get_mut(user) {
                v.grace = Some(generation);
            }
            return Some(generation);
        }
        None
    }

    fn grace_expired(&self, user: &str, generation: u64) {
        let mut inner = self.lock();
        if inner.voice.get(user).is_some_and(|v| v.grace == Some(generation)) {
            inner.leave_voice(user);
        }
    }

    fn set_presence(&self, user: &str, status: OwnStatus, custom: Option<Option<String>>) {
        let mut inner = self.lock();
        let before = inner.visible_presence(user);
        let entry = inner.status.entry(user.to_owned()).or_insert((OwnStatus::Online, None));
        entry.0 = status;
        if let Some(c) = custom {
            entry.1 = c;
        }
        let after = inner.visible_presence(user);
        if after != before {
            inner.send(&Audience::All, &ServerFrame::PresenceUpdate { presence: after });
        } else {
            // Still confirm to the user's own other sockets (e.g. going invisible).
            inner.send(&Audience::user(user), &ServerFrame::PresenceUpdate { presence: after });
        }
    }

    /// Presences of everyone online (invisible users are left out, they look offline).
    pub fn presences(&self) -> Vec<Presence> {
        let inner = self.lock();
        inner
            .conns
            .keys()
            .map(|u| inner.visible_presence(u))
            .filter(|p| p.status != UserStatus::Offline)
            .collect()
    }

    /// True while any Lumen user is connected to this voice channel (bridge members don't count:
    /// the bridge keeps them there around the clock).
    pub fn voice_occupied(&self, channel_id: &str) -> bool {
        self.lock().voice_in(channel_id) > 0
    }

    /// The voice bridge reported the full list of its members in `channel_id` (a space voice channel).
    /// Returns the generation to expire them with if no newer report arrives.
    pub fn bridge_set(&self, channel_id: &str, members: Vec<(String, BridgeMember)>, audience: &Audience) -> u64 {
        let mut inner = self.lock();
        let generation = inner.next_gen();
        inner.bridge_gen.insert(channel_id.to_owned(), generation);
        inner.bridge_replace(channel_id, members, audience);
        generation
    }

    /// The bridge stopped reporting `channel_id`: its members leave.
    pub fn bridge_expire(&self, channel_id: &str, generation: u64) {
        let mut inner = self.lock();
        if inner.bridge_gen.get(channel_id) == Some(&generation) {
            inner.bridge_gen.remove(channel_id);
            inner.bridge_replace(channel_id, Vec::new(), &Audience::All);
        }
    }

    /// The channel is gone (deleted): drop its bridge members now.
    pub fn bridge_clear(&self, channel_id: &str) {
        let mut inner = self.lock();
        inner.bridge_gen.remove(channel_id);
        inner.bridge_replace(channel_id, Vec::new(), &Audience::All);
    }

    /// Sets (`Some`) or clears (`None`) a space voice channel's status. Allowed for Lumen users
    /// connected to the channel; `may_clear` (channel managers) also allows clearing without being
    /// connected. Checked and applied under one lock so it can't race the last leave.
    /// Returns false when not allowed; a change is broadcast to `audience`.
    pub fn set_voice_status(
        &self,
        user: &str,
        channel_id: &str,
        status: Option<String>,
        may_clear: bool,
        audience: &Audience,
    ) -> bool {
        let mut inner = self.lock();
        let connected = inner
            .voice
            .get(user)
            .is_some_and(|v| v.state.channel_id == channel_id && v.state.bridge.is_none() && !v.dm);
        if !connected && !(may_clear && status.is_none()) {
            return false;
        }
        let changed = match &status {
            Some(s) => inner.voice_status.insert(channel_id.to_owned(), s.clone()).as_ref() != Some(s),
            None => inner.voice_status.remove(channel_id).is_some(),
        };
        if changed {
            let frame =
                ServerFrame::VoiceStatusUpdate { channel_id: channel_id.to_owned(), status, user_id: Some(user.to_owned()) };
            inner.send(audience, &frame);
        }
        true
    }

    /// Writes the live voice channel statuses into space snapshots (built from the database).
    pub fn fill_voice_status(&self, spaces: &mut [lumen_protocol::Space]) {
        let inner = self.lock();
        for ch in spaces.iter_mut().flat_map(|s| s.categories.iter_mut()).flat_map(|c| c.channels.iter_mut()) {
            ch.voice_status = inner.voice_status.get(&ch.id).cloned();
        }
    }

    /// Voice states and calls visible to `user`.
    fn snapshot(&self, user: &str) -> (Vec<VoiceState>, Vec<Call>) {
        let inner = self.lock();
        let voice = inner.voice.values().filter(|v| v.audience.contains(user)).map(|v| v.state.clone()).collect();
        let calls = inner
            .calls
            .values()
            .filter(|c| c.members.iter().any(|m| m == user))
            .map(|c| c.call.clone())
            .collect();
        (voice, calls)
    }

    /// Lumen users connected to `channel_id`, if `user` is connected to it too.
    pub fn voice_peers(&self, user: &str, channel_id: &str) -> Option<Vec<String>> {
        let inner = self.lock();
        if !inner.voice.get(user).is_some_and(|v| v.state.channel_id == channel_id) {
            return None;
        }
        Some(
            inner
                .voice
                .values()
                .filter(|v| v.state.channel_id == channel_id && v.state.bridge.is_none())
                .map(|v| v.state.user_id.clone())
                .collect(),
        )
    }

    /// Returns true when the user newly joined the channel (not a re-announce after a reconnect).
    fn voice_join(&self, user: &str, channel_id: &str, scope: &spaces::Scope, self_mute: bool, self_deaf: bool) -> bool {
        let mut inner = self.lock();
        let mut fresh = false;
        let audience = scope.audience();
        if inner.voice.get(user).is_some_and(|v| v.state.channel_id == channel_id) {
            if let Some(v) = inner.voice.get_mut(user) {
                v.state.self_mute = self_mute;
                v.state.self_deaf = self_deaf;
                v.grace = None;
            }
        } else {
            fresh = true;
            inner.leave_voice(user);
            let state = VoiceState {
                user_id: user.to_owned(),
                channel_id: channel_id.to_owned(),
                self_mute,
                self_deaf,
                video: false,
                streaming: false,
                joined_at: now_millis(),
                bridge: None,
            };
            inner.voice.insert(user.to_owned(), VoiceEntry { state, audience: audience.clone(), dm: scope.is_dm(), grace: None });
        }
        if let Some(state) = inner.voice.get(user).map(|v| v.state.clone()) {
            inner.send(&audience, &ServerFrame::VoiceStateUpdate { state });
        }
        if let spaces::Scope::Dm { members, .. } = scope {
            match inner.calls.get_mut(channel_id) {
                Some(c) => {
                    // Joining answers the call.
                    let before = c.call.ringing.len();
                    c.call.ringing.retain(|u| u != user);
                    c.members = members.clone();
                    if c.call.ringing.len() != before {
                        inner.call_update(channel_id);
                    }
                }
                None => {
                    let call = Call {
                        channel_id: channel_id.to_owned(),
                        started_by: user.to_owned(),
                        started_at: now_millis(),
                        ringing: vec![],
                    };
                    inner.calls.insert(channel_id.to_owned(), CallEntry { call, members: members.clone(), ring_gen: 0 });
                    inner.call_update(channel_id);
                }
            }
        }
        fresh
    }

    fn voice_update(
        &self,
        user: &str,
        self_mute: Option<bool>,
        self_deaf: Option<bool>,
        video: Option<bool>,
        streaming: Option<bool>,
    ) -> bool {
        let mut inner = self.lock();
        let Some(v) = inner.voice.get_mut(user) else { return false };
        if let Some(x) = self_mute {
            v.state.self_mute = x;
        }
        if let Some(x) = self_deaf {
            v.state.self_deaf = x;
        }
        if let Some(x) = video {
            v.state.video = x;
        }
        if let Some(x) = streaming {
            v.state.streaming = x;
        }
        let (state, audience) = (v.state.clone(), v.audience.clone());
        inner.send(&audience, &ServerFrame::VoiceStateUpdate { state });
        true
    }

    fn voice_leave(&self, user: &str) {
        self.lock().leave_voice(user);
    }

    /// Starts ringing the members of a DM that are not in its call yet. Returns the ring
    /// generation for the timeout.
    fn call_ring(&self, user: &str, channel_id: &str, members: &[String]) -> u64 {
        let mut inner = self.lock();
        let generation = inner.next_gen();
        let in_voice: Vec<String> = inner
            .voice
            .values()
            .filter(|v| v.state.channel_id == channel_id)
            .map(|v| v.state.user_id.clone())
            .collect();
        let ringing: Vec<String> =
            members.iter().filter(|m| *m != user && !in_voice.contains(m)).cloned().collect();
        let entry = inner.calls.entry(channel_id.to_owned()).or_insert_with(|| CallEntry {
            call: Call { channel_id: channel_id.to_owned(), started_by: user.to_owned(), started_at: now_millis(), ringing: vec![] },
            members: members.to_vec(),
            ring_gen: 0,
        });
        entry.call.ringing = ringing;
        entry.members = members.to_vec();
        entry.ring_gen = generation;
        inner.call_update(channel_id);
        generation
    }

    fn ring_timeout(&self, channel_id: &str, generation: u64) {
        let mut inner = self.lock();
        let Some(c) = inner.calls.get_mut(channel_id) else { return };
        if c.ring_gen != generation || c.call.ringing.is_empty() {
            return;
        }
        c.call.ringing.clear();
        if inner.voice_in(channel_id) == 0 {
            inner.maybe_end_call(channel_id);
        } else {
            inner.call_update(channel_id);
        }
    }

    fn call_decline(&self, user: &str, channel_id: &str) {
        let mut inner = self.lock();
        let Some(c) = inner.calls.get_mut(channel_id) else { return };
        let before = c.call.ringing.len();
        c.call.ringing.retain(|u| u != user);
        if c.call.ringing.len() == before {
            return;
        }
        if c.call.ringing.is_empty() && inner.voice_in(channel_id) == 0 {
            inner.maybe_end_call(channel_id);
        } else {
            inner.call_update(channel_id);
        }
    }

    /// A user was removed from a DM: drop their voice state there and stop ringing them.
    pub fn kick_from_channel(&self, user: &str, channel_id: &str) {
        let mut inner = self.lock();
        if inner.voice.get(user).is_some_and(|v| v.state.channel_id == channel_id) {
            inner.leave_voice(user);
        }
        if let Some(c) = inner.calls.get_mut(channel_id)
            && c.call.ringing.iter().any(|u| u == user)
        {
            c.call.ringing.retain(|u| u != user);
            if c.call.ringing.is_empty() && inner.voice_in(channel_id) == 0 {
                inner.maybe_end_call(channel_id);
            } else {
                inner.call_update(channel_id);
            }
        }
    }

    /// DM membership changed: keep the cached audiences of its voice states and call current.
    pub fn update_members(&self, channel_id: &str, members: &[String]) {
        let mut inner = self.lock();
        for v in inner.voice.values_mut() {
            if v.dm && v.state.channel_id == channel_id {
                v.audience = Audience::Users(members.to_vec());
            }
        }
        if let Some(c) = inner.calls.get_mut(channel_id) {
            c.members = members.to_vec();
        }
    }
}

// ---- WebSocket session -----------------------------------------------------------------------

pub async fn upgrade(ws: WebSocketUpgrade, State(state): State<Arc<AppState>>) -> Response {
    ws.max_message_size(64 * 1024).on_upgrade(move |socket| session(socket, state))
}

fn error(code: ErrorCode, message: impl Into<String>) -> ServerFrame {
    ServerFrame::Error { code, message: message.into() }
}

/// Maps a REST error to a WS error frame.
fn ws_error(e: ApiError) -> ServerFrame {
    let code = match (e.status.as_u16(), e.code) {
        (_, "message_too_long") => ErrorCode::MessageTooLong,
        (401, _) => ErrorCode::Unauthorized,
        (403, _) => ErrorCode::Forbidden,
        (404, _) => ErrorCode::NotFound,
        (429, _) => ErrorCode::RateLimited,
        (400..=499, _) => ErrorCode::InvalidRequest,
        _ => ErrorCode::Internal,
    };
    error(code, e.message)
}

async fn build_ready(state: &AppState, user_id: &str, since: Option<i64>) -> Result<Ready, ApiError> {
    let user = users::me(&state.db, user_id).await?;
    let mut spaces = spaces::list_spaces(&state.db).await?;
    state.hub.fill_voice_status(&mut spaces);
    let dms = dms::list_dms(&state.db, user_id).await?;
    let friends = social::list_friends(&state.db, user_id).await?;
    let tombstones = messages::tombstones_since(&state.db, user_id, since).await?;
    let author_purges = messages::author_purges(&state.db).await?;
    let read_states = receipts::states_for(&state.db, user_id).await?;
    let (voice_states, calls) = state.hub.snapshot(user_id);
    Ok(Ready {
        protocol: PROTOCOL_VERSION,
        session_id: Uuid::now_v7().to_string(),
        user,
        spaces,
        dms,
        friends,
        presences: state.hub.presences(),
        voice_states,
        calls,
        tombstones,
        author_purges,
        read_states,
    })
}

/// Frames from the session itself (replies), as opposed to hub fan-out.
enum Direct {
    Frame(Arc<str>),
    /// READY: hub frames are only written after this one.
    Ready(Arc<str>),
}

async fn session(socket: WebSocket, state: Arc<AppState>) {
    let (mut sink, mut stream) = socket.split();
    // Hub fan-out. The socket joins the hub *before* READY is built so nothing between the
    // READY snapshot and live events is lost; the writer holds these frames back until READY
    // has been written, so READY is always the first frame after hello.
    let (hub_tx, mut hub_rx) = mpsc::channel::<Arc<str>>(OUTBOX_CAPACITY);
    let (direct_tx, mut direct_rx) = mpsc::channel::<Direct>(64);
    let kill = Arc::new(Notify::new());

    let writer = tokio::spawn(async move {
        let mut ready = false;
        loop {
            let text = tokio::select! {
                biased;
                d = direct_rx.recv() => match d {
                    Some(Direct::Frame(t)) => t,
                    Some(Direct::Ready(t)) => {
                        ready = true;
                        t
                    }
                    None => break,
                },
                h = hub_rx.recv(), if ready => match h {
                    Some(t) => t,
                    None => break,
                },
            };
            if sink.send(WsMessage::Text(text.as_ref().into())).await.is_err() {
                break;
            }
        }
        let _ = sink.close().await;
    });
    let reply = |frame: ServerFrame| {
        if let Some(text) = encode(&frame) {
            let _ = direct_tx.try_send(Direct::Frame(text));
        }
    };

    // ---- identify ----
    let identified = loop {
        let next = tokio::time::timeout(HELLO_TIMEOUT, stream.next()).await;
        let Ok(Some(Ok(msg))) = next else { break None };
        let WsMessage::Text(text) = msg else {
            if matches!(msg, WsMessage::Close(_)) {
                break None;
            }
            continue;
        };
        match serde_json::from_str::<ClientFrame>(&text) {
            Ok(ClientFrame::Hello { protocol, token, since }) => {
                if protocol != PROTOCOL_VERSION {
                    reply(error(ErrorCode::ProtocolMismatch, format!("server speaks {PROTOCOL_VERSION}")));
                    break None;
                }
                let claims = match state.jwt.verify(&token) {
                    Ok(c) => c,
                    Err(e) => {
                        reply(error(ErrorCode::Unauthorized, e.code));
                        break None;
                    }
                };
                // The access token outlives a revoked session by up to 15 minutes; don't let it in.
                let live: Result<Option<i64>, sqlx::Error> =
                    sqlx::query_scalar("SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?")
                        .bind(&claims.sid)
                        .bind(&claims.sub)
                        .bind(now_millis())
                        .fetch_optional(&state.db)
                        .await;
                match live {
                    Ok(Some(_)) => {}
                    Ok(None) => {
                        reply(error(ErrorCode::Unauthorized, "unauthorized"));
                        break None;
                    }
                    Err(e) => {
                        reply(ws_error(e.into()));
                        break None;
                    }
                }
                let conn = state.hub.register(&claims.sub, &claims.sid, hub_tx.clone(), kill.clone());
                match build_ready(&state, &claims.sub, since).await {
                    Ok(ready) => {
                        if let Some(text) = encode(&ServerFrame::Ready(Box::new(ready))) {
                            let _ = direct_tx.send(Direct::Ready(text)).await;
                        }
                        break Some((claims.sub, conn));
                    }
                    Err(e) => {
                        reply(ws_error(e));
                        leave_hub(&state, &claims.sub, conn);
                        break None;
                    }
                }
            }
            Ok(ClientFrame::Ping) => reply(ServerFrame::Pong),
            Ok(_) => reply(error(ErrorCode::NotIdentified, "send hello first")),
            Err(e) => reply(error(ErrorCode::BadFrame, e.to_string())),
        }
    };
    drop(hub_tx);

    if let Some((user_id, conn)) = identified {
        loop {
            let msg = tokio::select! {
                m = stream.next() => m,
                _ = kill.notified() => break,
            };
            let Some(Ok(msg)) = msg else { break };
            let WsMessage::Text(text) = msg else {
                if matches!(msg, WsMessage::Close(_)) {
                    break;
                }
                continue;
            };
            match serde_json::from_str::<ClientFrame>(&text) {
                Ok(frame) => {
                    if let Err(e) = handle(&state, &user_id, frame, &reply).await {
                        reply(ws_error(e));
                    }
                }
                Err(e) => reply(error(ErrorCode::BadFrame, e.to_string())),
            }
        }
        leave_hub(&state, &user_id, conn);
    }

    drop(direct_tx);
    let _ = writer.await;
}

/// Unregisters a socket; if it was the user's last one while in voice, starts the grace timer.
fn leave_hub(state: &Arc<AppState>, user_id: &str, conn: u64) {
    if let Some(generation) = state.hub.unregister(user_id, conn) {
        let state = state.clone();
        let user_id = user_id.to_owned();
        tokio::spawn(async move {
            tokio::time::sleep(state.config.voice_grace).await;
            state.hub.grace_expired(&user_id, generation);
        });
    }
}

async fn handle(
    state: &Arc<AppState>,
    user: &str,
    frame: ClientFrame,
    reply: &impl Fn(ServerFrame),
) -> Result<(), ApiError> {
    match frame {
        ClientFrame::Hello { .. } => reply(error(ErrorCode::BadFrame, "already identified")),
        ClientFrame::Ping => reply(ServerFrame::Pong),
        ClientFrame::SendMessage { channel_id, nonce, content, reply_to, attachments, event, poll } => {
            messages::send(state, user, &channel_id, content, Some(nonce), reply_to, attachments, event, poll).await?;
        }
        ClientFrame::Typing { channel_id } => {
            let scope = spaces::resolve(&state.db, user, &channel_id).await?;
            spaces::check_not_blocked(&state.db, user, &scope).await?;
            state.hub.send_except(
                &scope.audience(),
                user,
                &ServerFrame::Typing { channel_id, user_id: user.to_owned() },
            );
        }
        ClientFrame::SetPresence { status, custom_status } => {
            let custom = custom_status.map(|c| {
                c.map(|s| s.chars().filter(|c| !c.is_control()).take(MAX_CUSTOM_STATUS_LEN).collect::<String>())
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty())
            });
            state.hub.set_presence(user, status, custom);
        }
        ClientFrame::VoiceJoin { channel_id, self_mute, self_deaf } => {
            let scope = spaces::resolve(&state.db, user, &channel_id).await?;
            if let spaces::Scope::Space { kind: ChannelKind::Text, .. } = scope {
                return Err(ApiError::bad_request("not_a_voice_channel", "Das ist kein Sprachkanal."));
            }
            spaces::check_not_blocked(&state.db, user, &scope).await?;
            if state.hub.voice_join(user, &channel_id, &scope, self_mute, self_deaf) {
                soundboard::play_join_sound(state, user, &channel_id).await;
            }
        }
        ClientFrame::VoiceUpdate { self_mute, self_deaf, video, streaming } => {
            if !state.hub.voice_update(user, self_mute, self_deaf, video, streaming) {
                return Err(ApiError::bad_request("not_in_voice", "Du bist in keinem Sprachkanal."));
            }
        }
        ClientFrame::VoiceLeave => state.hub.voice_leave(user),
        ClientFrame::CallRing { channel_id } => {
            let scope = spaces::resolve(&state.db, user, &channel_id).await?;
            spaces::check_not_blocked(&state.db, user, &scope).await?;
            let spaces::Scope::Dm { members, .. } = scope else {
                return Err(ApiError::bad_request("not_a_dm", "Anrufe gibt es nur in Direktnachrichten."));
            };
            let generation = state.hub.call_ring(user, &channel_id, &members);
            let state = state.clone();
            tokio::spawn(async move {
                tokio::time::sleep(state.config.ring_timeout).await;
                state.hub.ring_timeout(&channel_id, generation);
            });
        }
        ClientFrame::CallDecline { channel_id } => state.hub.call_decline(user, &channel_id),
        ClientFrame::SoundboardPlay { channel_id, sound_id } => soundboard::play(state, user, &channel_id, &sound_id).await?,
        ClientFrame::MarkDelivered { channel_id, message_id } => receipts::mark(state, user, &channel_id, &message_id, false).await?,
        ClientFrame::MarkRead { channel_id, message_id } => receipts::mark(state, user, &channel_id, &message_id, true).await?,
    }
    Ok(())
}
