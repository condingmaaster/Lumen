//! The default space, its channels, and channel access checks shared by REST and WS.

use std::{collections::BTreeMap, sync::Arc};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch, post, put},
};
use lumen_protocol::{Category, Channel, ChannelKind, DmKind, MAX_NICKNAME_LEN, ServerFrame, Space};
use serde::Deserialize;
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    AppState,
    error::ApiError,
    extract::{ApiJson, AuthUser},
    now_millis,
    realtime::Audience,
};

pub const DEFAULT_SPACE_ID: &str = "0190a000-0000-7000-8000-000000000100";
const DEFAULT_SPACE_NAME: &str = "CousinSMP";

/// Same ids as `apps/client/src/lib/space.ts`.
const fn seed_id(n: u32) -> &'static str {
    match n {
        1 => "0190a000-0000-7000-8000-000000000001",
        2 => "0190a000-0000-7000-8000-000000000002",
        3 => "0190a000-0000-7000-8000-000000000003",
        4 => "0190a000-0000-7000-8000-000000000004",
        10 => "0190a000-0000-7000-8000-000000000010",
        11 => "0190a000-0000-7000-8000-000000000011",
        12 => "0190a000-0000-7000-8000-000000000012",
        20 => "0190a000-0000-7000-8000-000000000020",
        21 => "0190a000-0000-7000-8000-000000000021",
        22 => "0190a000-0000-7000-8000-000000000022",
        101 => "0190a000-0000-7000-8000-000000000101",
        102 => "0190a000-0000-7000-8000-000000000102",
        103 => "0190a000-0000-7000-8000-000000000103",
        _ => panic!("unknown seed id"),
    }
}

struct SeedCategory {
    id: &'static str,
    name: &'static str,
    channels: &'static [(&'static str, &'static str, &'static str, Option<&'static str>)],
}

/// (id, name, kind, topic)
const SEED: &[SeedCategory] = &[
    SeedCategory {
        id: seed_id(101),
        name: "Allgemein",
        channels: &[
            (seed_id(1), "willkommen", "text", Some("Regeln, Infos und Neuigkeiten")),
            (seed_id(2), "chat", "text", Some("Alles, was nirgendwo sonst hinpasst")),
            (seed_id(3), "builds", "text", Some("Zeigt eure Bauten!")),
            (seed_id(4), "memes", "text", None),
        ],
    },
    SeedCategory {
        id: seed_id(102),
        name: "SMP",
        channels: &[
            (seed_id(10), "ingame-chat", "text", Some("Live-Brücke zum Server (Phase 4)")),
            (seed_id(11), "koordinaten", "text", None),
            (seed_id(12), "events", "text", None),
        ],
    },
    SeedCategory {
        id: seed_id(103),
        name: "Sprachkanäle",
        channels: &[
            (seed_id(20), "Lobby", "voice", None),
            (seed_id(21), "Bauen", "voice", None),
            (seed_id(22), "PvP", "voice", None),
        ],
    },
];

/// Seeds the default space if it is missing and sets its owner to the first verified user
/// once one exists. Idempotent; runs on every start.
pub async fn ensure_default_space(db: &SqlitePool) -> anyhow::Result<()> {
    let exists: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM spaces WHERE id = ?").bind(DEFAULT_SPACE_ID).fetch_optional(db).await?;
    if exists.is_none() {
        let mut tx = db.begin().await?;
        sqlx::query("INSERT INTO spaces (id, name, created_at) VALUES (?, ?, ?)")
            .bind(DEFAULT_SPACE_ID)
            .bind(DEFAULT_SPACE_NAME)
            .bind(now_millis())
            .execute(&mut *tx)
            .await?;
        for (cpos, cat) in SEED.iter().enumerate() {
            sqlx::query("INSERT OR IGNORE INTO categories (id, space_id, name, position) VALUES (?, ?, ?, ?)")
                .bind(cat.id)
                .bind(DEFAULT_SPACE_ID)
                .bind(cat.name)
                .bind(cpos as i64)
                .execute(&mut *tx)
                .await?;
            for (pos, (id, name, kind, topic)) in cat.channels.iter().enumerate() {
                sqlx::query(
                    "INSERT OR IGNORE INTO channels (id, space_id, category_id, kind, name, topic, position) \
                     VALUES (?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(id)
                .bind(DEFAULT_SPACE_ID)
                .bind(cat.id)
                .bind(kind)
                .bind(name)
                .bind(topic)
                .bind(pos as i64)
                .execute(&mut *tx)
                .await?;
            }
        }
        tx.commit().await?;
        tracing::info!("seeded default space {DEFAULT_SPACE_NAME}");
    }
    // Spaces seeded before the rename still carry the old spelling.
    sqlx::query("UPDATE spaces SET name = ? WHERE id = ? AND name = 'Cousin SMP'")
        .bind(DEFAULT_SPACE_NAME)
        .bind(DEFAULT_SPACE_ID)
        .execute(db)
        .await?;
    sqlx::query(
        "UPDATE spaces SET owner_id = (SELECT id FROM users WHERE email_verified_at IS NOT NULL AND is_bot = 0 \
         ORDER BY created_at, id LIMIT 1) WHERE id = ? AND owner_id IS NULL",
    )
    .bind(DEFAULT_SPACE_ID)
    .execute(db)
    .await?;
    Ok(())
}

/// Owner (admin) of a space: the stored owner, else the first verified user, else "".
pub async fn space_owner(db: &SqlitePool, space_id: &str) -> Result<String, ApiError> {
    let owner: Option<Option<String>> = sqlx::query_scalar(
        "SELECT COALESCE(owner_id, (SELECT id FROM users WHERE email_verified_at IS NOT NULL AND is_bot = 0 \
         ORDER BY created_at, id LIMIT 1)) FROM spaces WHERE id = ?",
    )
    .bind(space_id)
    .fetch_optional(db)
    .await?;
    Ok(owner.flatten().unwrap_or_default())
}

/// Members of the default space: every verified user, oldest first.
pub async fn space_members(db: &SqlitePool) -> Result<Vec<lumen_protocol::PublicUser>, ApiError> {
    let rows = sqlx::query_as::<_, crate::users::ProfileRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {} FROM users WHERE email_verified_at IS NOT NULL ORDER BY created_at, id",
        crate::users::PROFILE_COLS
    )))
    .fetch_all(db)
    .await?;
    Ok(rows.iter().map(crate::users::ProfileRow::public).collect())
}

/// (id, kind, name, topic, position, category_id)
type ChannelRow = (String, String, String, Option<String>, i64, Option<String>);

pub async fn list_spaces(db: &SqlitePool) -> Result<Vec<Space>, ApiError> {
    let spaces: Vec<(String, String, Option<String>)> =
        sqlx::query_as("SELECT id, name, icon_url FROM spaces ORDER BY created_at, id").fetch_all(db).await?;
    let members = space_members(db).await?;
    let mut out = Vec::with_capacity(spaces.len());
    for (id, name, icon_url) in spaces {
        let cats: Vec<(String, String, i64)> =
            sqlx::query_as("SELECT id, name, position FROM categories WHERE space_id = ? ORDER BY position, id")
                .bind(&id)
                .fetch_all(db)
                .await?;
        let chans: Vec<ChannelRow> = sqlx::query_as(
            "SELECT id, kind, name, topic, position, category_id FROM channels WHERE space_id = ? AND kind != 'thread' \
             ORDER BY position, id",
        )
        .bind(&id)
        .fetch_all(db)
        .await?;
        let mut categories: Vec<Category> = cats
            .into_iter()
            .map(|(cid, name, position)| Category { id: cid, name, position, channels: vec![] })
            .collect();
        for (cid, kind, name, topic, position, category_id) in chans {
            let channel = Channel {
                id: cid,
                kind: if kind == "voice" { ChannelKind::Voice } else { ChannelKind::Text },
                name,
                topic,
                position,
                space_id: id.clone(),
                category_id: category_id.clone(),
                // Live state, filled in by `Hub::fill_voice_status`.
                voice_status: None,
            };
            // Channels without a category are not representable in `Space` yet; none exist.
            if let Some(cat) = categories.iter_mut().find(|c| Some(&c.id) == category_id.as_ref()) {
                cat.channels.push(channel);
            }
        }
        let owner_id = space_owner(db, &id).await?;
        let emojis = crate::emoji::emojis_of(db, &id).await?;
        let stickers = crate::emoji::stickers_of(db, &id).await?;
        let nicknames = nicknames_of(db, &id).await?;
        let threads = crate::threads::threads_of(db, &id).await?;
        out.push(Space { id, name, icon_url, owner_id, categories, members: members.clone(), emojis, stickers, nicknames, threads });
    }
    Ok(out)
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/spaces", get(get_spaces))
        .route("/spaces/{id}/channels", post(create_channel))
        .route("/spaces/{id}/channels/{cid}", patch(update_channel).delete(delete_channel))
        .route("/spaces/{id}/members/{uid}/nickname", put(set_nickname))
}

async fn get_spaces(State(state): State<Arc<AppState>>, AuthUser(_): AuthUser) -> Result<Json<Vec<Space>>, ApiError> {
    let mut spaces = list_spaces(&state.db).await?;
    state.hub.fill_voice_status(&mut spaces);
    Ok(Json(spaces))
}

// ---- channel management (space owner only) -------------------------------------------------

const MAX_CHANNEL_NAME_LEN: usize = 100;
const MAX_TOPIC_LEN: usize = 1024;
const MAX_CHANNELS: i64 = 100;

#[derive(Deserialize)]
struct CreateChannel {
    name: String,
    kind: ChannelKind,
    category_id: String,
    #[serde(default)]
    topic: Option<String>,
}

#[derive(Deserialize)]
struct UpdateChannel {
    #[serde(default)]
    name: Option<String>,
    /// `Some("")` clears the topic; absent leaves it unchanged.
    #[serde(default)]
    topic: Option<String>,
}

fn invalid_name() -> ApiError {
    ApiError::bad_request("invalid_name", "Der Kanalname muss 1 bis 100 Zeichen lang sein.")
}

/// Text channels look like Discord's: lowercase, dashes instead of spaces. Voice keeps its spelling.
fn channel_name(raw: &str, kind: ChannelKind) -> Result<String, ApiError> {
    let clean: String = raw.chars().filter(|&c| !crate::auth::validate::is_hidden(c)).collect();
    let name = match kind {
        ChannelKind::Text => clean
            .trim()
            .to_lowercase()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-")
            .trim_start_matches('#')
            .to_owned(),
        ChannelKind::Voice => clean.split_whitespace().collect::<Vec<_>>().join(" "),
    };
    if name.is_empty() || name.chars().count() > MAX_CHANNEL_NAME_LEN {
        return Err(invalid_name());
    }
    Ok(name)
}

fn channel_topic(raw: &str) -> Result<Option<String>, ApiError> {
    let t: String = raw.chars().filter(|c| *c == '\n' || !c.is_control()).collect();
    let t = t.trim();
    if t.chars().count() > MAX_TOPIC_LEN {
        return Err(ApiError::bad_request("invalid_topic", "Das Thema darf höchstens 1024 Zeichen lang sein."));
    }
    Ok((!t.is_empty()).then(|| t.to_owned()))
}

pub async fn require_owner(db: &SqlitePool, space_id: &str, user_id: &str) -> Result<(), ApiError> {
    let exists: Option<i64> = sqlx::query_scalar("SELECT 1 FROM spaces WHERE id = ?").bind(space_id).fetch_optional(db).await?;
    if exists.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "space_not_found", "Dieser Space wurde nicht gefunden."));
    }
    if space_owner(db, space_id).await? != user_id {
        return Err(forbidden());
    }
    Ok(())
}

/// Broadcasts the space's new state and returns it.
async fn publish_space(state: &AppState, space_id: &str) -> Result<Space, ApiError> {
    let mut spaces = list_spaces(&state.db).await?;
    state.hub.fill_voice_status(&mut spaces);
    let space = spaces.into_iter().find(|s| s.id == space_id).ok_or_else(ApiError::internal)?;
    state.hub.send(&Audience::All, &ServerFrame::SpaceUpdate { space: space.clone() });
    Ok(space)
}

async fn create_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path(space_id): Path<String>,
    ApiJson(req): ApiJson<CreateChannel>,
) -> Result<(StatusCode, Json<Space>), ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let name = channel_name(&req.name, req.kind)?;
    let topic = match (&req.topic, req.kind) {
        (Some(t), ChannelKind::Text) => channel_topic(t)?,
        _ => None,
    };
    let cat: Option<i64> = sqlx::query_scalar("SELECT 1 FROM categories WHERE id = ? AND space_id = ?")
        .bind(&req.category_id)
        .bind(&space_id)
        .fetch_optional(&state.db)
        .await?;
    if cat.is_none() {
        return Err(ApiError::bad_request("invalid_category", "Diese Kategorie gibt es nicht."));
    }
    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM channels WHERE space_id = ? AND kind != 'thread'").bind(&space_id).fetch_one(&state.db).await?;
    if count >= MAX_CHANNELS {
        return Err(ApiError::bad_request("too_many_channels", "Ein Space hat höchstens 100 Kanäle."));
    }
    let position: i64 = sqlx::query_scalar("SELECT COALESCE(MAX(position) + 1, 0) FROM channels WHERE category_id = ?")
        .bind(&req.category_id)
        .fetch_one(&state.db)
        .await?;
    sqlx::query(
        "INSERT INTO channels (id, space_id, category_id, kind, name, topic, position) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(Uuid::now_v7().to_string())
    .bind(&space_id)
    .bind(&req.category_id)
    .bind(if req.kind == ChannelKind::Voice { "voice" } else { "text" })
    .bind(&name)
    .bind(&topic)
    .bind(position)
    .execute(&state.db)
    .await?;
    Ok((StatusCode::CREATED, Json(publish_space(&state, &space_id).await?)))
}

async fn channel_kind(db: &SqlitePool, space_id: &str, channel_id: &str) -> Result<ChannelKind, ApiError> {
    // Threads are managed through `/threads/{id}` (threads.rs), not as channels.
    let kind: Option<String> = sqlx::query_scalar("SELECT kind FROM channels WHERE id = ? AND space_id = ? AND kind != 'thread'")
        .bind(channel_id)
        .bind(space_id)
        .fetch_optional(db)
        .await?;
    match kind.as_deref() {
        Some("voice") => Ok(ChannelKind::Voice),
        Some(_) => Ok(ChannelKind::Text),
        None => Err(channel_not_found()),
    }
}

async fn update_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, channel_id)): Path<(String, String)>,
    ApiJson(req): ApiJson<UpdateChannel>,
) -> Result<Json<Space>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let kind = channel_kind(&state.db, &space_id, &channel_id).await?;
    // Both checked first: a bad topic must not leave the new name saved but never announced.
    let name = req.name.as_deref().map(|n| channel_name(n, kind)).transpose()?;
    let topic = match &req.topic {
        Some(t) if kind == ChannelKind::Text => Some(channel_topic(t)?),
        _ => None,
    };
    if let Some(name) = name {
        sqlx::query("UPDATE channels SET name = ? WHERE id = ?").bind(name).bind(&channel_id).execute(&state.db).await?;
    }
    if let Some(topic) = topic {
        sqlx::query("UPDATE channels SET topic = ? WHERE id = ?").bind(topic).bind(&channel_id).execute(&state.db).await?;
    }
    Ok(Json(publish_space(&state, &space_id).await?))
}

async fn delete_channel(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, channel_id)): Path<(String, String)>,
) -> Result<Json<Space>, ApiError> {
    require_owner(&state.db, &space_id, &claims.sub).await?;
    let kind = channel_kind(&state.db, &space_id, &channel_id).await?;
    if kind == ChannelKind::Text {
        let texts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM channels WHERE space_id = ? AND kind = 'text'")
            .bind(&space_id)
            .fetch_one(&state.db)
            .await?;
        if texts <= 1 {
            return Err(ApiError::bad_request("last_channel", "Der letzte Textkanal kann nicht gelöscht werden."));
        }
    } else if state.hub.voice_occupied(&channel_id) {
        return Err(ApiError::bad_request("channel_in_use", "In diesem Sprachkanal ist gerade jemand."));
    }
    let mut tx = state.db.begin().await?;
    // Reactions go with their messages (ON DELETE CASCADE); the channel's threads go with it.
    crate::threads::delete_children(&mut tx, &channel_id).await?;
    // Tombstones, so offline clients drop their copies too.
    sqlx::query("INSERT OR REPLACE INTO tombstones (message_id, channel_id, deleted_at) SELECT id, channel_id, ? FROM messages WHERE channel_id = ?")
        .bind(now_millis())
        .bind(&channel_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM messages WHERE channel_id = ?").bind(&channel_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM channels WHERE id = ?").bind(&channel_id).execute(&mut *tx).await?;
    tx.commit().await?;
    state.hub.bridge_clear(&channel_id);
    crate::attachments::purge_soon(&state);
    Ok(Json(publish_space(&state, &space_id).await?))
}

// ---- nicknames -----------------------------------------------------------------------------

async fn nicknames_of(db: &SqlitePool, space_id: &str) -> Result<BTreeMap<String, String>, ApiError> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT n.user_id, n.nickname FROM space_nicknames n JOIN users u ON u.id = n.user_id \
         WHERE n.space_id = ? AND u.email_verified_at IS NOT NULL",
    )
    .bind(space_id)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().collect())
}

#[derive(Deserialize)]
struct SetNickname {
    /// `null` or blank removes the nickname.
    #[serde(default)]
    nickname: Option<String>,
}

#[derive(serde::Serialize)]
struct NicknameOut {
    user_id: String,
    nickname: Option<String>,
}

/// Control and invisible characters stripped, whitespace runs collapsed; `None` when blank.
fn clean_nickname(raw: &str) -> Result<Option<String>, ApiError> {
    let clean: String = raw.chars().filter(|c| !c.is_control()).collect();
    let nick = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if nick.chars().count() > MAX_NICKNAME_LEN {
        return Err(ApiError::bad_request("invalid_nickname", "Der Spitzname darf höchstens 32 Zeichen lang sein."));
    }
    Ok((!nick.is_empty()).then_some(nick))
}

/// `PUT /spaces/{id}/members/{uid}/nickname` (`uid` may be `@me`): members set their own,
/// the space owner anyone's.
async fn set_nickname(
    State(state): State<Arc<AppState>>,
    AuthUser(claims): AuthUser,
    Path((space_id, uid)): Path<(String, String)>,
    ApiJson(req): ApiJson<SetNickname>,
) -> Result<Json<NicknameOut>, ApiError> {
    // Every change goes to all connected clients, so keep a looping client from flooding them.
    state.limiter.hit(crate::ratelimit::MESSAGE_ACTION_PER_USER, &claims.sub)?;
    let exists: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM spaces WHERE id = ?").bind(&space_id).fetch_optional(&state.db).await?;
    if exists.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "space_not_found", "Dieser Space wurde nicht gefunden."));
    }
    let user_id = if uid == "@me" { claims.sub.clone() } else { uid };
    // Members are the verified users (bots included: they show up in the member list too).
    let member: Option<i64> = sqlx::query_scalar("SELECT 1 FROM users WHERE id = ? AND email_verified_at IS NOT NULL")
        .bind(&user_id)
        .fetch_optional(&state.db)
        .await?;
    if member.is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "member_not_found", "Dieses Mitglied wurde nicht gefunden."));
    }
    if user_id != claims.sub {
        require_owner(&state.db, &space_id, &claims.sub).await?;
    }
    let nickname = match &req.nickname {
        Some(raw) => clean_nickname(raw)?,
        None => None,
    };
    let before: Option<String> =
        sqlx::query_scalar("SELECT nickname FROM space_nicknames WHERE space_id = ? AND user_id = ?")
            .bind(&space_id)
            .bind(&user_id)
            .fetch_optional(&state.db)
            .await?;
    if before != nickname {
        match &nickname {
            Some(n) => {
                sqlx::query(
                    "INSERT INTO space_nicknames (space_id, user_id, nickname, updated_at) VALUES (?, ?, ?, ?) \
                     ON CONFLICT (space_id, user_id) DO UPDATE SET nickname = excluded.nickname, \
                     updated_at = excluded.updated_at",
                )
                .bind(&space_id)
                .bind(&user_id)
                .bind(n)
                .bind(now_millis())
                .execute(&state.db)
                .await?;
            }
            None => {
                sqlx::query("DELETE FROM space_nicknames WHERE space_id = ? AND user_id = ?")
                    .bind(&space_id)
                    .bind(&user_id)
                    .execute(&state.db)
                    .await?;
            }
        }
        state.hub.send(
            &Audience::All,
            &ServerFrame::NicknameUpdate {
                space_id: space_id.clone(),
                user_id: user_id.clone(),
                nickname: nickname.clone(),
            },
        );
    }
    Ok(Json(NicknameOut { user_id, nickname }))
}

// ---- channel access ------------------------------------------------------------------------

/// A channel the caller may access, with who receives its events.
pub enum Scope {
    Space { space_id: String, kind: ChannelKind },
    Dm { kind: DmKind, members: Vec<String> },
}

impl Scope {
    pub fn audience(&self) -> Audience {
        match self {
            // Every verified user is a member of the (only) space.
            Self::Space { .. } => Audience::All,
            Self::Dm { members, .. } => Audience::Users(members.clone()),
        }
    }

    pub fn is_dm(&self) -> bool {
        matches!(self, Self::Dm { .. })
    }
}

pub fn channel_not_found() -> ApiError {
    ApiError::new(StatusCode::NOT_FOUND, "channel_not_found", "Dieser Kanal wurde nicht gefunden.")
}

pub fn forbidden() -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "forbidden", "Dafür fehlt dir die Berechtigung.")
}

/// Resolves `channel_id` for `user_id`: 404 if it does not exist or (for DMs) the user is not
/// a member, so DM ids are not probeable. Callers are verified users (tokens are only issued
/// after verification), which makes them members of every space.
pub async fn resolve(db: &SqlitePool, user_id: &str, channel_id: &str) -> Result<Scope, ApiError> {
    let space: Option<(String, String)> = sqlx::query_as("SELECT space_id, kind FROM channels WHERE id = ?")
        .bind(channel_id)
        .fetch_optional(db)
        .await?;
    if let Some((space_id, kind)) = space {
        let kind = if kind == "voice" { ChannelKind::Voice } else { ChannelKind::Text };
        return Ok(Scope::Space { space_id, kind });
    }
    let dm: Option<String> =
        sqlx::query_scalar("SELECT kind FROM dm_channels WHERE id = ?").bind(channel_id).fetch_optional(db).await?;
    let Some(kind) = dm else { return Err(channel_not_found()) };
    let members: Vec<String> =
        sqlx::query_scalar("SELECT user_id FROM dm_members WHERE channel_id = ? ORDER BY joined_at, user_id")
            .bind(channel_id)
            .fetch_all(db)
            .await?;
    if !members.iter().any(|m| m == user_id) {
        return Err(channel_not_found());
    }
    let kind = if kind == "group_dm" { DmKind::GroupDm } else { DmKind::Dm };
    Ok(Scope::Dm { kind, members })
}

/// Rejects interaction in a 1:1 DM where either side blocked the other.
pub async fn check_not_blocked(db: &SqlitePool, user_id: &str, scope: &Scope) -> Result<(), ApiError> {
    if let Scope::Dm { kind: DmKind::Dm, members } = scope
        && let Some(other) = members.iter().find(|m| *m != user_id)
        && crate::social::blocked_between(db, user_id, other).await?
    {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "user_blocked",
            "Mit dieser Person ist das nicht möglich.",
        ));
    }
    Ok(())
}
