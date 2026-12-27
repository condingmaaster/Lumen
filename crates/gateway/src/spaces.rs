//! The default space, its channels, and channel access checks shared by REST and WS.

use std::sync::Arc;

use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use lumen_protocol::{Category, Channel, ChannelKind, DmKind, Space};
use sqlx::SqlitePool;

use crate::{AppState, error::ApiError, extract::AuthUser, now_millis, realtime::Audience};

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
        "UPDATE spaces SET owner_id = (SELECT id FROM users WHERE email_verified_at IS NOT NULL \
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
        "SELECT COALESCE(owner_id, (SELECT id FROM users WHERE email_verified_at IS NOT NULL \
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
            "SELECT id, kind, name, topic, position, category_id FROM channels WHERE space_id = ? ORDER BY position, id",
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
            };
            // Channels without a category are not representable in `Space` yet; none exist.
            if let Some(cat) = categories.iter_mut().find(|c| Some(&c.id) == category_id.as_ref()) {
                cat.channels.push(channel);
            }
        }
        let owner_id = space_owner(db, &id).await?;
        out.push(Space { id, name, icon_url, owner_id, categories, members: members.clone() });
    }
    Ok(out)
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/spaces", get(get_spaces))
}

async fn get_spaces(State(state): State<Arc<AppState>>, AuthUser(_): AuthUser) -> Result<Json<Vec<Space>>, ApiError> {
    Ok(Json(list_spaces(&state.db).await?))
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
