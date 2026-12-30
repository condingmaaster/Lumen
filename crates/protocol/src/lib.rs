//! Shared wire types between the Lumen gateway, clients and bots (see `docs/protocol.md`).
//!
//! Every frame on the realtime WebSocket is one JSON object tagged by `op`.
//! IDs are UUID v7 strings, timestamps unix milliseconds.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;

pub const MAX_MESSAGE_LEN: usize = 4000;
pub const MAX_BIO_LEN: usize = 190;
pub const MAX_CUSTOM_STATUS_LEN: usize = 128;
/// Longest voice channel status text, in chars (after trimming).
pub const MAX_VOICE_STATUS_LEN: usize = 60;
pub const MAX_DISPLAY_NAME_LEN: usize = 32;
pub const MAX_PRONOUNS_LEN: usize = 40;
/// Reply previews are truncated to this many characters.
pub const REPLY_PREVIEW_LEN: usize = 200;

// ---- profile cosmetics (free for everyone; mirrored in apps/client/src/lib/cosmetics.ts) ------

/// Animated frames around the avatar (`PublicUser::avatar_decoration`).
pub const AVATAR_DECORATIONS: &[&str] = &[
    "nebula", "goldkrone", "flammen", "frost", "kirschblueten", "pixelherzen", "creeper", "enderaugen", "sternenstaub",
    "neonpuls", "diamant", "regenbogen",
];
/// Full-card overlays on the profile (`PublicUser::profile_effect`).
pub const PROFILE_EFFECTS: &[&str] = &[
    "schneefall", "gluehwuermchen", "sternschnuppen", "bluetenregen", "pixelkonfetti", "polarlicht",
    "funkenregen", "blasen", "herbstlaub", "matrixregen", "mandelbulb", "menger-schwamm", "gyroid-tunnel",
    "chrom-tropfen", "sierpinski-pyramide", "kugelfeld", "gyroskop", "kugelpackung", "julia-tanz",
    "mandelbrot-zoom", "newton-fraktal", "kaleidoskop", "moire-ringe", "vasarely", "marmor", "ebru",
    "glasmosaik", "truchet-labyrinth", "hypnose-spirale", "quasikristall", "kristallfraktal", "seifenhaut",
    "bauhaus", "raumgitter", "hex-puls", "konturlinien", "goldener-schnitt", "spirograph", "chaos-spiel",
    "harmonograph", "sehnenbilder", "low-poly", "kreispackung", "isometrie", "mondrian", "drachenkurve",
    "hilbert-pfad", "punktraster", "moire-linien", "sternpolygone", "wachstumslinien", "substrat", "aquarell",
    "chladni", "clifford-attraktor", "zahnraeder", "fadenkunst", "mandala-pinsel", "tesserakt", "pulslinien",
    "flammenmeer", "lavalampe", "kaustik", "eisblumen", "rauchschwaden", "gewitter", "teslaspulen",
    "glutsturm", "regenscheibe", "plasmakugel", "polarsturm", "tornado", "magmaboden", "leuchtwellen",
    "tintenwolke", "quecksilber", "kristallhoehle", "sonnenmeer", "lichtschaechte", "dampfschlote",
    "wasserfall", "windhauch", "siedeblasen", "schneesterne", "sandsturm", "silvesternacht", "kuerbislaterne",
    "spukwald", "konzertlicht", "pochendes-herz", "zornesglut", "diwali-lichter", "riesenrad", "zen-teich",
    "bass-tunnel", "christbaumkugel", "osterei", "konfettisturm", "tanzflaeche", "siegerpokal",
    "geburtstagstorte", "atemzug", "rosenbluete", "zuckerwatte", "hexenkessel", "sektperlen",
    "schwarzlicht-party", "weihnachtsstern", "regenbogenfahne", "lampionfest", "luftballons",
    "konfettikanone", "luftschlangen", "wunderkerzen", "neujahrs-countdown", "fledermaeuse", "geisterspuk",
    "spinnennetz", "trauerwolke", "lichterkette", "geschenkregen", "kuekenschlupf", "herzregen",
    "amors-pfeile", "wutanfall", "liebesbriefe", "reaktionsflut", "notenwirbel", "bassdrop", "knicklichter",
    "level-up", "muenzregen", "kamelle", "himmelslaternen", "pinata", "schwarzes-loch", "wurmloch",
    "sternennebel", "spiralgalaxie", "supernova", "pulsar", "hyperraum", "ringplanet", "komet",
    "sonnenfinsternis", "quasar", "kosmisches-netz", "meteorschauer", "aurora-vorhang", "sternengeburt",
    "doppelstern", "gezeitenriss", "gasriese", "sternbilder", "dyson-sphaere", "sternhaufen",
    "magnetosphaere", "galaktischer-kern", "sonnensturm", "schoepfungssaeulen", "zauberkreis", "arkanportal",
    "drachenatem", "heiliges-licht", "fluchnebel", "schwebekristall", "zaubertrank", "lebensblume",
    "aetherfaeden", "seelenfeuer", "runenwand", "manastrom", "zeitzauber", "blutmond", "beschwoerung",
    "schattenranken", "transmutation", "orakelauge", "drachenschuppen", "runensphaere", "phoenixfluegel",
    "leylinien", "schutzschild", "regenbogenprisma", "dimensionsriss", "feenstaub", "irrwische", "runenorbit",
    "zauberspur", "alchemiesymbole", "kristallwuchs", "geisterschar", "feuerball", "frostnova", "heilzauber",
    "seelenketten", "arkane-geschosse", "lichtfalter", "zauberbuch", "teleportstrahl", "tarotreigen",
    "elementarkugeln", "feenring", "himmelsdrache", "engelsfedern", "seelensog", "zauberduell",
    "kristallsplitter", "zaubersanduhr", "drachenei", "mc-seelensand", "mc-karmesinwald", "mc-pilzinsel",
    "mc-endstadt", "mc-tiefes-dunkel", "mc-amethystgeode", "mc-wuerfelsonne", "mc-mangroven", "mc-eiszapfen",
    "mc-wuestentempel", "mc-tafelberge", "mc-korallenriff", "mc-ueppige-hoehle", "mc-wolkenflug",
    "mc-basaltdelta", "mc-mondphasen", "mc-biomwandel", "mc-roentgenblick", "mc-honigwaben", "mc-netherstern",
    "mc-dorfnacht", "mc-leuchtkalmar", "mc-hoehlenflug", "mc-blockozean", "mc-chunkladen", "mc-tropfstein",
    "mc-schleimsumpf", "mc-witherschaedel", "mc-schatztruhe", "mc-creeperwerk", "mc-mondnacht",
    "mc-bienenflug", "mc-axolotl", "mc-phantome", "mc-ghast", "mc-abbau", "mc-wurftrank", "mc-blumenwiese",
    "mc-papageien", "mc-regenbogenschaf", "mc-creeper", "mc-lohe", "mc-tropenfische", "mc-endkristalle",
    "mc-smaragdregen", "mc-blitzableiter", "mc-magierfaenge", "mc-pfeilhagel", "mc-schneegolem",
    "mc-elytraflug", "blaetterdach", "alpengluehen", "duenenmeer", "fata-morgana", "nebelwald", "superzelle",
    "seerosenteich", "weizenfeld", "mohnwiese", "leuchtpilze", "wolkenmeer", "herbstwald", "monsun",
    "salzsee", "bambushain", "pollenflug", "regenbogenschauer", "morgentau", "canyonflug", "brandung",
    "winternacht", "dahlie", "hurrikan", "eisbruch", "vulkaninsel", "rankenwerk", "sonnenblume",
    "blumenwiese", "pusteblume", "taunetz", "libellen", "bienenstock", "kolibri", "pfuetzenregen",
    "hagelsturm", "steppenlaeufer", "wurzelwerk", "jahreszeiten", "mottenlicht", "ahornsamen",
    "wasserlaeufer", "metamorphose", "wolfsmond", "kaktusbluete", "lotusbluete", "fruehlingserwachen",
    "lawine", "grashalme", "eulennacht", "sonnentau", "laserschau", "neonring-tunnel", "demo-plasma",
    "copper-balken", "neon-leuchtschild", "outrun-strasse", "discokugel", "ziegel-brecher", "pong-duell",
    "pixel-schlange", "blockstapel", "lichtrennen", "led-laufschrift", "kirmes-lauflicht", "pixelfeuer",
    "neon-knoten", "vhs-band", "cyber-flug", "rotozoomer", "led-wand", "testbild", "pixel-sonnenuntergang",
    "neon-ozean", "datamosh", "glasfaser", "infinity-spiegel", "phosphor-makro", "mode7-piste",
    "arcade-titel", "farbzyklus", "neon-pyramide", "vektor-asteroiden", "schwebeverkehr", "pixel-laeufer",
    "neon-flipper", "laser-spiegel", "vektorroehre", "labyrinth-loeser", "arcade-hud", "eckentreffer",
    "neon-graffiti", "kassettendeck", "synth-tasten", "disketten", "neon-billard", "spielautomat",
    "sinus-scroller", "raketenabwehr", "vektor-panzer", "rohr-schoner", "vogelschwarm", "feuerwerk-finale",
    "sandfall", "lebensgarten", "lorenz-attraktor", "aizawa-wirbel", "stroemungsfeld", "gravitationstanz",
    "fraktalbaum", "eiskristall-dla", "turing-muster", "magnetfeld", "dna-helix", "galaxienrotation",
    "synthwave-flug", "wackelpudding", "voronoi-zellen", "ameisenstrasse", "schleimpilz", "pendelwelle",
    "blitzschlag", "doppelpendel", "lava-lampe", "punktwolke-morph", "vorhang-riss", "kolbenmotor",
    "radarschirm", "oszilloskop", "hologlobus", "fusionsreaktor", "schweissroboter", "drohnenshow",
    "nixieroehren", "vitalmonitor", "blaupause", "platinenflug", "datentunnel", "leiterbahnen",
    "laserscanner", "fliessband", "datenpakete", "3d-drucker", "teilchenkollision", "roboterauge",
    "raketenstart", "erdorbit", "triebwerk", "spektrumanalyse", "morsefunk", "robo-gesicht", "neuronetz",
    "windkanal", "lidar-scan", "zielvisier", "maschinenhalle", "waermebild", "serverraum", "ferrofluid",
    "kontrollpult", "fallblatt", "stiftplotter", "rohrpost", "dampfmaschine", "holokarte", "funkturm",
    "quantenrechner", "siliziumwafer", "festplatte", "supraleiter", "kugelbahn", "windpark", "satellitenzug",
    "defragmentierung", "magnetbahn", "lochstreifen", "riesenqualle", "leuchtplankton", "gletscherspalte",
    "eisberg", "eissee-nacht", "korallenriff", "tiefseegraben", "snells-fenster", "monsterwelle",
    "prismeneis", "mahlstrom", "schwarzer-raucher", "eisgrotte", "hohe-see", "tiefenrausch", "perlmutt",
    "nebensonnen", "leviathan", "leuchtturm", "eismond", "frostblase", "seeanemone", "polarnacht",
    "blaues-loch", "quallenschwarm", "koederball", "kelpwald", "mantas", "anglerfisch", "walgesang",
    "seepferdchen", "eisschollen", "pinguine", "korallenwuchs", "krake", "krillwolke", "meeresschnee",
    "eisriss", "gletscherabbruch", "sonar", "taucherlampe", "zitteraal", "nautilus", "staatsqualle",
    "eisloch", "eiszapfen", "wellengang", "eisregen", "fliegende-fische", "muschelperle", "portalwirbel",
    "endtor-sterne", "verzauberung", "beacon-strahl", "diamant-erz", "voxel-flug", "nether-asche",
    "ozean-monument", "synthwave", "neonregen", "crt-glitch", "holofolie", "lagerfeuer", "lorenfahrt",
    "redstone-netz", "xp-orbs", "tnt-kette", "burgbau", "ender-partikel", "vaporwave", "hacker-terminal",
    "pixel-shooter", "pixel-sakura", "totem-schild", "pixeldrache",
];
/// Backgrounds behind the name in member and DM lists (`PublicUser::nameplate`).
pub const NAMEPLATES: &[&str] = &["nebula", "sonnenuntergang", "ozean", "lava", "smaragd", "ender", "gold", "polarlicht"];
/// Decorative frames around the whole profile card (`PublicUser::profile_frame`).
pub const PROFILE_FRAMES: &[&str] = &["goldranke", "pixelrahmen", "obsidian", "eiskristall", "nebula", "holz"];
/// Fonts for the display name (`PublicUser::name_font`).
pub const NAME_FONTS: &[&str] = &["pixel", "mono", "serif", "rund", "schrift", "kompakt", "orbit", "block"];
/// How the display name is painted (`PublicUser::name_effect`).
/// The `fx-…` ones are the message text effects (client `lib/textfx.ts`). A style and a text effect
/// can be combined as "style+fx-…" (checked in the gateway).
pub const NAME_EFFECTS: &[&str] = &[
    "solid", "gradient", "neon", "toon", "pop", "shimmer", "fx-regenbogen", "fx-welle", "fx-wackeln", "fx-huepfen", "fx-gluehen", "fx-neon", "fx-glitzer", "fx-feuer", "fx-glitch", "fx-pixel",
];

// ---- objects --------------------------------------------------------------------------------

/// Status as others see it.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UserStatus {
    Online,
    Idle,
    Dnd,
    Offline,
}

/// Status a client may set for itself. `invisible` is shown to others as `offline`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OwnStatus {
    Online,
    Idle,
    Dnd,
    Invisible,
}

impl OwnStatus {
    pub fn visible(self) -> UserStatus {
        match self {
            Self::Online => UserStatus::Online,
            Self::Idle => UserStatus::Idle,
            Self::Dnd => UserStatus::Dnd,
            Self::Invisible => UserStatus::Offline,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PublicUser {
    pub id: String,
    pub username: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub banner_url: Option<String>,
    pub accent_color: Option<String>,
    pub bio: Option<String>,
    pub created_at: i64,
    // Cosmetics, all optional (see the allow-lists above); `default` keeps older payloads readable.
    #[serde(default)]
    pub avatar_decoration: Option<String>,
    #[serde(default)]
    pub profile_effect: Option<String>,
    #[serde(default)]
    pub nameplate: Option<String>,
    #[serde(default)]
    pub profile_frame: Option<String>,
    #[serde(default)]
    pub name_font: Option<String>,
    #[serde(default)]
    pub name_effect: Option<String>,
    /// `#rrggbb`; the main color of every effect, `name_color2` is the second for `gradient`/`shimmer`.
    #[serde(default)]
    pub name_color: Option<String>,
    #[serde(default)]
    pub name_color2: Option<String>,
    /// Profile theme: the card becomes a gradient from primary to secondary (`#rrggbb`).
    #[serde(default)]
    pub theme_primary: Option<String>,
    #[serde(default)]
    pub theme_secondary: Option<String>,
    /// Max [`MAX_PRONOUNS_LEN`] characters.
    #[serde(default)]
    pub pronouns: Option<String>,
    /// Bot account (e.g. the Discord updates mirror): cannot log in, shown with a "BOT" badge.
    #[serde(default)]
    pub bot: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Me {
    #[serde(flatten)]
    pub user: PublicUser,
    pub email: String,
    /// False for accounts created through Discord until a password is set via reset.
    #[serde(default = "yes")]
    pub has_password: bool,
    /// Name of the linked Discord account, if any.
    #[serde(default)]
    pub discord_username: Option<String>,
    /// "Lesebestätigungen senden". Reciprocal: when off, the user's reads are not shared and they
    /// see no one else's either (delivered still works both ways).
    #[serde(default = "yes")]
    pub read_receipts: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Presence {
    pub user_id: String,
    pub status: UserStatus,
    pub custom_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Space {
    pub id: String,
    pub name: String,
    pub icon_url: Option<String>,
    pub owner_id: String,
    pub categories: Vec<Category>,
    /// All members (every verified user is a member of the default space).
    pub members: Vec<PublicUser>,
    /// Custom emoji of this space (also usable in every other space and in DMs).
    #[serde(default)]
    pub emojis: Vec<CustomEmoji>,
    #[serde(default)]
    pub stickers: Vec<Sticker>,
    /// Per-space nicknames: member user id → nickname (1–32 chars). Members without one are absent.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub nicknames: std::collections::BTreeMap<String, String>,
    /// Threads of this space's text channels (never part of `categories`). Missing from older gateways.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub threads: Vec<Thread>,
}

/// Longest thread name, in characters.
pub const MAX_THREAD_NAME_LEN: usize = 60;
/// Default thread name: this many characters of the root message.
pub const THREAD_NAME_FROM_ROOT_LEN: usize = 40;

/// A thread ("Thread"): a side conversation hanging off one message (`root_message_id`) of a space
/// text channel (`parent_id`). Its messages use the thread id as `channel_id` everywhere (send, edit,
/// delete, reactions, pins, typing …); who may read and write is the parent channel's business.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Thread {
    pub id: String,
    pub space_id: String,
    pub parent_id: String,
    pub root_message_id: String,
    /// 1–[`MAX_THREAD_NAME_LEN`] characters.
    pub name: String,
    /// `None` once the account is gone.
    pub creator_id: Option<String>,
    pub created_at: i64,
    /// Messages in the thread still on the server (they are purged after 7 days like all others).
    pub message_count: i64,
    /// Newest message in the thread (kept beyond the purge), `None` while it has none.
    pub last_message_at: Option<i64>,
    /// The root message was deleted (or purged); the thread stays readable.
    #[serde(default)]
    pub root_deleted: bool,
}

pub const MAX_NICKNAME_LEN: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Category {
    pub id: String,
    pub name: String,
    pub position: i64,
    pub channels: Vec<Channel>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChannelKind {
    Text,
    Voice,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Channel {
    pub id: String,
    pub kind: ChannelKind,
    pub name: String,
    pub topic: Option<String>,
    pub position: i64,
    pub space_id: String,
    pub category_id: Option<String>,
    /// Voice channels only: short status text set by someone connected (≤ `MAX_VOICE_STATUS_LEN`
    /// chars). Live state like voice states: cleared when the last Lumen user leaves.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voice_status: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DmKind {
    Dm,
    GroupDm,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DmChannel {
    pub id: String,
    pub kind: DmKind,
    /// Group DMs only.
    pub name: Option<String>,
    /// Group DMs only.
    pub owner_id: Option<String>,
    /// Everyone except the receiving user.
    pub recipients: Vec<PublicUser>,
    pub last_message_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReplyPreview {
    pub id: String,
    pub author: PublicUser,
    /// Truncated to [`REPLY_PREVIEW_LEN`] characters.
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub id: String,
    pub channel_id: String,
    pub author: PublicUser,
    pub content: String,
    /// Echoed to the sender only; `null` for everyone else.
    pub nonce: Option<String>,
    pub reply_to: Option<ReplyPreview>,
    pub reactions: Vec<Reaction>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    /// Pinned in its channel ("Angeheftet"). Missing from older gateways.
    #[serde(default)]
    pub pinned: bool,
    /// An event card ("Zusagen") attached to the message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<Event>,
    /// A poll ("Umfrage") attached to the message. Missing from older gateways.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    pub created_at: i64,
    pub edited_at: Option<i64>,
}

/// Longest poll question, in characters.
pub const MAX_POLL_QUESTION_LEN: usize = 300;
/// Longest poll answer option, in characters.
pub const MAX_POLL_OPTION_LEN: usize = 80;
/// A poll has between this many ...
pub const MIN_POLL_OPTIONS: usize = 2;
/// ... and this many answer options.
pub const MAX_POLL_OPTIONS: usize = 10;

/// A poll on a message: the question, its options (in order; the index is the option id) and
/// who voted for which.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Poll {
    pub question: String,
    /// Several answers allowed; otherwise a new vote replaces the old one.
    pub multi: bool,
    /// Closed by its author: no more votes.
    #[serde(default)]
    pub closed: bool,
    pub options: Vec<PollOption>,
}

/// One answer option of a poll.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PollOption {
    pub text: String,
    /// Everyone who voted for this option, oldest first. "I voted" = contains my id.
    pub voter_ids: Vec<String>,
}

/// What a client sends to attach a poll to a new message.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NewPoll {
    pub question: String,
    pub options: Vec<String>,
    #[serde(default)]
    pub multi: bool,
}

/// Longest event title / place, in characters.
pub const MAX_EVENT_TEXT_LEN: usize = 100;

/// A simple event card on a message: when, where, and who said yes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Event {
    pub title: String,
    /// Start time, unix ms.
    pub starts_at: i64,
    pub place: Option<String>,
    /// Everyone who said "Zusagen", oldest first. Count = length; "I said yes" = contains my id.
    pub rsvp_user_ids: Vec<String>,
}

/// What a client sends to attach an event to a new message.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NewEvent {
    pub title: String,
    pub starts_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
}

/// A file sent with a message. `url` is relative to the gateway (like avatar urls).
/// Only `image/*` types are shown inline; everything else is a download.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Attachment {
    pub id: String,
    pub filename: String,
    pub content_type: String,
    pub size: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub url: String,
    /// A large file (chunked upload above the normal cap, up to 5 GB). It is never shown inline or
    /// collected automatically: recipients download it on demand through
    /// `POST /attachments/{id}/download`, and it stays on the server until `expires_at` at the latest.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub large: bool,
    /// Large files only: when the server deletes the file (unix ms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// Large files only: the file is no longer on the server (expired, deleted by the sender, or every
    /// recipient has it).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub gone: bool,
    /// Large files only: how many recipients downloaded it completely.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivered: Option<i64>,
    /// Large files in DMs/groups only: how many recipients there are ("angekommen bei 2/3"). `None` in
    /// space channels, which have no member list: `delivered` is then a download count.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recipients: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Reaction {
    /// A unicode emoji, or `c:<emoji id>` for a custom emoji.
    pub emoji: String,
    pub user_ids: Vec<String>,
    /// The subset of `user_ids` whose reaction is a super reaction (burst).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub burst_user_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct VoiceState {
    pub user_id: String,
    /// A space voice channel or a dm/group_dm channel (calls).
    pub channel_id: String,
    pub self_mute: bool,
    pub self_deaf: bool,
    pub video: bool,
    pub streaming: bool,
    pub joined_at: i64,
    /// Set for people the voice bridge carries in from Discord or Minecraft (`user_id` is then
    /// `bridge:dc:<discord id>` / `bridge:mc:<uuid>`, not a Lumen account).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bridge: Option<BridgeMember>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BridgeMember {
    pub source: BridgeSource,
    pub name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BridgeSource {
    Discord,
    Minecraft,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Call {
    pub channel_id: String,
    pub started_by: String,
    pub started_at: i64,
    /// User ids still being rung.
    pub ringing: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FriendKind {
    Friend,
    Incoming,
    Outgoing,
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Friend {
    pub user: PublicUser,
    pub kind: FriendKind,
    pub since: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Session {
    pub id: String,
    pub device_name: String,
    pub ip: String,
    pub created_at: i64,
    pub last_used_at: i64,
    pub current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Tombstone {
    pub channel_id: String,
    pub message_id: String,
    pub deleted_at: i64,
}

/// How far one member of a DM or group DM got: the newest message their client received over
/// the socket (`delivered_*`) and the newest one they saw (`read_*`). Message ids are UUID v7, so
/// "message X is delivered/read" means `X <= delivered_id / read_id`. `read_*` is `null` when the
/// member or the receiving user has read receipts turned off.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReadState {
    pub channel_id: String,
    pub user_id: String,
    pub delivered_id: Option<String>,
    pub delivered_at: Option<i64>,
    pub read_id: Option<String>,
    pub read_at: Option<i64>,
}

/// Someone deleted all their messages up to `purged_at`: every client drops its local copies.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AuthorPurge {
    pub user_id: String,
    pub purged_at: i64,
}

/// Distinguishes an absent field (`None`) from an explicit `null` (`Some(None)`).
/// Use with `#[serde(default, with = "double_option")]`.
pub mod double_option {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
        Option::<T>::deserialize(d).map(Some)
    }

    pub fn serialize<T: Serialize, S: Serializer>(v: &Option<Option<T>>, s: S) -> Result<S::Ok, S::Error> {
        match v {
            Some(inner) => inner.serialize(s),
            None => s.serialize_none(),
        }
    }
}

// ---- frames ---------------------------------------------------------------------------------

/// Frames sent by a client to the gateway.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ClientFrame {
    /// First frame on a connection. `token` is an access token from `/auth/login` or `/auth/refresh`.
    /// `since` = newest `created_at` the client has locally (for tombstones).
    Hello {
        protocol: u32,
        token: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        since: Option<i64>,
    },
    Ping,
    SendMessage {
        channel_id: String,
        nonce: String,
        content: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply_to: Option<String>,
        /// Ids of pending uploads (`POST /channels/{id}/attachments`), max 10.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        attachments: Vec<String>,
        /// An event card for the message; the text may then be empty.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        event: Option<NewEvent>,
        /// A poll for the message; the text may then be empty.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        poll: Option<NewPoll>,
    },
    Typing {
        channel_id: String,
    },
    /// `custom_status`: absent = keep the current one, `null` = clear.
    SetPresence {
        status: OwnStatus,
        #[serde(default, skip_serializing_if = "Option::is_none", with = "double_option")]
        custom_status: Option<Option<String>>,
    },
    VoiceJoin {
        channel_id: String,
        #[serde(default)]
        self_mute: bool,
        #[serde(default)]
        self_deaf: bool,
    },
    VoiceUpdate {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        self_mute: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        self_deaf: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        video: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        streaming: Option<bool>,
    },
    VoiceLeave,
    CallRing {
        channel_id: String,
    },
    CallDecline {
        channel_id: String,
    },
    /// Plays a soundboard sound for everyone in the voice channel the sender is connected to.
    SoundboardPlay {
        channel_id: String,
        sound_id: String,
    },
    /// DMs only: `message_id` (in `channel_id`) arrived on this client.
    MarkDelivered {
        channel_id: String,
        message_id: String,
    },
    /// DMs only: `message_id` was in view in a focused window (also counts as delivered).
    MarkRead {
        channel_id: String,
        message_id: String,
    },
}

/// Frames sent by the gateway to a client.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ServerFrame {
    Ready(Box<Ready>),
    Pong,
    Error { code: ErrorCode, message: String },
    MessageCreate { message: Message },
    MessageUpdate { message: Message },
    MessageDelete { channel_id: String, message_id: String },
    MessagesPurged { user_id: String, purged_at: i64 },
    ReactionUpdate { channel_id: String, message_id: String, reactions: Vec<Reaction> },
    /// A message was pinned or unpinned. A deleted message is unpinned without this frame.
    PinUpdate { channel_id: String, message_id: String, pinned: bool },
    /// Someone said yes to / withdrew from an event; always the full list.
    RsvpUpdate { channel_id: String, message_id: String, rsvp_user_ids: Vec<String> },
    /// Someone voted / unvoted, or the poll was closed; always the full poll.
    PollUpdate { channel_id: String, message_id: String, poll: Poll },
    Typing { channel_id: String, user_id: String },
    PresenceUpdate { presence: Presence },
    UserUpdate { user: PublicUser },
    /// A space's channels or settings changed (full snapshot).
    SpaceUpdate { space: Space },
    DmCreate { dm: DmChannel },
    DmUpdate { dm: DmChannel },
    DmDelete { channel_id: String },
    FriendUpdate { friend: Friend },
    FriendRemove { user_id: String },
    VoiceStateUpdate { state: VoiceState },
    VoiceStateRemove { user_id: String, channel_id: String },
    /// A voice channel's status text changed; `None` = cleared. `user_id`: who set/cleared it
    /// (`None` when it was cleared because the channel emptied).
    VoiceStatusUpdate { channel_id: String, status: Option<String>, user_id: Option<String> },
    CallUpdate { call: Call },
    CallEnd { channel_id: String },
    /// A space's soundboard changed (full list).
    SoundboardUpdate { space_id: String, sounds: Vec<Sound> },
    /// `sound_id` is a soundboard sound id or a built-in `default:<key>`; each client plays it locally.
    /// Also sent (to everyone but the joiner) when someone joins with a personal join sound.
    SoundboardPlay { channel_id: String, sound_id: String, user_id: String },
    /// A space's custom emoji changed (full list).
    EmojiUpdate { space_id: String, emojis: Vec<CustomEmoji> },
    /// A space's stickers changed (full list).
    StickerUpdate { space_id: String, stickers: Vec<Sticker> },
    /// A member's nickname in a space was set (`Some`) or removed (`None`).
    NicknameUpdate { space_id: String, user_id: String, nickname: Option<String> },
    /// A thread was started.
    ThreadCreate { thread: Thread },
    /// A thread was renamed, got or lost a message, or its root message was deleted (full thread).
    ThreadUpdate { thread: Thread },
    /// A thread and its messages were deleted.
    ThreadDelete { thread_id: String, parent_id: String, space_id: String },
    /// Another member's marker in a DM moved (coalesced: at most about once a second per member and DM).
    ReadState(ReadState),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Ready {
    pub protocol: u32,
    pub session_id: String,
    pub user: Me,
    pub spaces: Vec<Space>,
    pub dms: Vec<DmChannel>,
    pub friends: Vec<Friend>,
    pub presences: Vec<Presence>,
    pub voice_states: Vec<VoiceState>,
    pub calls: Vec<Call>,
    pub tombstones: Vec<Tombstone>,
    /// All of them, every time: one small row per user who ever used "delete all my messages".
    #[serde(default)]
    pub author_purges: Vec<AuthorPurge>,
    /// The other members' markers in all my DMs and group DMs.
    #[serde(default)]
    pub read_states: Vec<ReadState>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    BadFrame,
    NotIdentified,
    ProtocolMismatch,
    MessageTooLong,
    /// The hello token was missing, invalid or expired; the gateway closes the connection.
    Unauthorized,
    /// Not a member of / no access to the channel.
    Forbidden,
    NotFound,
    InvalidRequest,
    RateLimited,
    Internal,
}

// ---- soundboard -----------------------------------------------------------------------------

pub const MAX_SOUND_NAME_LEN: usize = 32;
pub const MAX_SOUNDS_PER_SPACE: usize = 48;
pub const MAX_SOUND_BYTES: usize = 512 * 1024;
pub const MAX_SOUND_MS: u32 = 5200;
/// Built-in sounds every client synthesizes itself; usable as `sound_id` and join sound.
pub const DEFAULT_SOUND_IDS: [&str; 7] = [
    "default:ding",
    "default:trommelwirbel",
    "default:creeper",
    "default:levelup",
    "default:applaus",
    "default:huch",
    "default:tada",
];

/// A custom soundboard sound of a space (the audio file is served from `url`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Sound {
    pub id: String,
    pub space_id: String,
    pub name: String,
    pub emoji: Option<String>,
    /// 0–100, applied on playback.
    pub volume: u8,
    pub duration_ms: u32,
    pub url: String,
    pub created_by: Option<String>,
    pub created_at: i64,
}

// ---- custom emoji and stickers --------------------------------------------------------------

pub const MAX_EMOJI_BYTES: usize = 256 * 1024;
pub const MAX_EMOJIS_PER_SPACE: usize = 100;
pub const MAX_STICKER_BYTES: usize = 512 * 1024;
pub const MAX_STICKERS_PER_SPACE: usize = 60;

/// A custom emoji. In message text it is written `<:name:id>` (`<a:name:id>` when animated),
/// as a reaction its key is `c:<id>`. `url` is relative to the gateway.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CustomEmoji {
    pub id: String,
    pub space_id: String,
    /// `[a-z0-9_]{2,32}`, unique per space.
    pub name: String,
    pub animated: bool,
    pub url: String,
}

/// A sticker. It is sent as a message whose whole content is `<sticker:id>`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Sticker {
    pub id: String,
    pub space_id: String,
    pub name: String,
    /// Optional related unicode emoji.
    pub emoji: Option<String>,
    pub animated: bool,
    pub url: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_frame_round_trips_with_op_tag() {
        let json = r#"{"op":"hello","protocol":1,"token":"eyJ.abc.def"}"#;
        let frame: ClientFrame = serde_json::from_str(json).unwrap();
        assert_eq!(
            frame,
            ClientFrame::Hello { protocol: 1, token: "eyJ.abc.def".into(), since: None }
        );
        assert_eq!(serde_json::to_string(&frame).unwrap(), json);
    }

    #[test]
    fn unauthorized_error_code_is_snake_case() {
        let json = serde_json::to_string(&ErrorCode::Unauthorized).unwrap();
        assert_eq!(json, r#""unauthorized""#);
    }

    #[test]
    fn ready_is_flat_and_me_flattens_user() {
        let user = PublicUser {
            id: "u".into(),
            username: "a".into(),
            display_name: None,
            avatar_url: None,
            banner_url: None,
            accent_color: None,
            bio: None,
            created_at: 1,
            avatar_decoration: None,
            profile_effect: None,
            nameplate: None,
            profile_frame: None,
            name_font: None,
            name_effect: None,
            name_color: None,
            name_color2: None,
            theme_primary: None,
            theme_secondary: None,
            pronouns: None,
            bot: false,
        };
        let frame = ServerFrame::Ready(Box::new(Ready {
            protocol: 1,
            session_id: "s".into(),
            user: Me { user, email: "a@b.de".into(), has_password: true, discord_username: None, read_receipts: true },
            spaces: vec![],
            dms: vec![],
            friends: vec![],
            presences: vec![],
            voice_states: vec![],
            calls: vec![],
            tombstones: vec![],
            author_purges: vec![],
            read_states: vec![],
        }));
        let v: serde_json::Value = serde_json::to_value(&frame).unwrap();
        assert_eq!(v["op"], "ready");
        assert_eq!(v["session_id"], "s");
        assert_eq!(v["user"]["email"], "a@b.de");
        assert_eq!(v["user"]["username"], "a");
        assert_eq!(serde_json::from_value::<ServerFrame>(v).unwrap(), frame);
    }

    #[test]
    fn op_names_match_spec() {
        let f = ServerFrame::MessageDelete { channel_id: "c".into(), message_id: "m".into() };
        assert_eq!(serde_json::to_value(&f).unwrap()["op"], "message_delete");
        let f = ServerFrame::Typing { channel_id: "c".into(), user_id: "u".into() };
        assert_eq!(serde_json::to_string(&f).unwrap(), r#"{"op":"typing","channel_id":"c","user_id":"u"}"#);
        let f: ClientFrame = serde_json::from_str(r#"{"op":"set_presence","status":"invisible"}"#).unwrap();
        assert_eq!(f, ClientFrame::SetPresence { status: OwnStatus::Invisible, custom_status: None });
        let f: ClientFrame =
            serde_json::from_str(r#"{"op":"set_presence","status":"dnd","custom_status":null}"#).unwrap();
        assert_eq!(f, ClientFrame::SetPresence { status: OwnStatus::Dnd, custom_status: Some(None) });
        let f: ClientFrame = serde_json::from_str(r#"{"op":"voice_leave"}"#).unwrap();
        assert_eq!(f, ClientFrame::VoiceLeave);
        let f: ClientFrame = serde_json::from_str(r#"{"op":"mark_read","channel_id":"c","message_id":"m"}"#).unwrap();
        assert_eq!(f, ClientFrame::MarkRead { channel_id: "c".into(), message_id: "m".into() });
        let f: ClientFrame = serde_json::from_str(r#"{"op":"mark_delivered","channel_id":"c","message_id":"m"}"#).unwrap();
        assert_eq!(f, ClientFrame::MarkDelivered { channel_id: "c".into(), message_id: "m".into() });
        let f = ServerFrame::PinUpdate { channel_id: "c".into(), message_id: "m".into(), pinned: true };
        assert_eq!(
            serde_json::to_string(&f).unwrap(),
            r#"{"op":"pin_update","channel_id":"c","message_id":"m","pinned":true}"#
        );
    }

    #[test]
    fn thread_frames_and_spaces_without_threads() {
        let thread = Thread {
            id: "t".into(),
            space_id: "s".into(),
            parent_id: "c".into(),
            root_message_id: "m".into(),
            name: "Hafen".into(),
            creator_id: Some("u".into()),
            created_at: 1,
            message_count: 2,
            last_message_at: Some(3),
            root_deleted: false,
        };
        let f = ServerFrame::ThreadCreate { thread: thread.clone() };
        let v = serde_json::to_value(&f).unwrap();
        assert_eq!((v["op"].as_str(), v["thread"]["parent_id"].as_str()), (Some("thread_create"), Some("c")));
        assert_eq!(serde_json::from_value::<ServerFrame>(v).unwrap(), f);
        let f = ServerFrame::ThreadDelete { thread_id: "t".into(), parent_id: "c".into(), space_id: "s".into() };
        assert_eq!(serde_json::to_value(&f).unwrap()["op"], "thread_delete");
        assert_eq!(serde_json::to_value(ServerFrame::ThreadUpdate { thread }).unwrap()["op"], "thread_update");
        // A space from an older gateway has no threads; an empty list is left out.
        let space: Space = serde_json::from_value(serde_json::json!({
            "id": "s", "name": "S", "icon_url": null, "owner_id": "u", "categories": [], "members": []
        }))
        .unwrap();
        assert!(space.threads.is_empty());
        assert!(serde_json::to_value(&space).unwrap().get("threads").is_none());
    }

    #[test]
    fn read_state_is_flat_and_read_receipts_default_on() {
        let f = ServerFrame::ReadState(ReadState {
            channel_id: "c".into(),
            user_id: "u".into(),
            delivered_id: Some("m".into()),
            delivered_at: Some(1),
            read_id: None,
            read_at: None,
        });
        let v = serde_json::to_value(&f).unwrap();
        assert_eq!(v["op"], "read_state");
        assert_eq!((v["channel_id"].as_str(), v["delivered_id"].as_str()), (Some("c"), Some("m")));
        assert_eq!(v["read_id"], serde_json::Value::Null);
        assert_eq!(serde_json::from_value::<ServerFrame>(v).unwrap(), f);
        // A `Me` from an older gateway has no setting: receipts are on.
        let me: Me = serde_json::from_value(serde_json::json!({
            "id": "u", "username": "a", "display_name": null, "avatar_url": null, "banner_url": null,
            "accent_color": null, "bio": null, "created_at": 1, "email": "a@b.de"
        }))
        .unwrap();
        assert!(me.read_receipts);
    }

    #[test]
    fn message_from_older_gateway_is_not_pinned() {
        let m: Message = serde_json::from_value(serde_json::json!({
            "id": "m", "channel_id": "c", "content": "hi", "nonce": null, "reply_to": null, "reactions": [],
            "created_at": 1, "edited_at": null,
            "author": { "id": "u", "username": "a", "display_name": null, "avatar_url": null, "banner_url": null,
                "accent_color": null, "bio": null, "created_at": 1 }
        }))
        .unwrap();
        assert!(!m.pinned && m.attachments.is_empty());
    }

    /// Every effect in the client's picker (profileFx/*.meta.ts) must be accepted here, or saving it fails.
    #[test]
    fn profile_effects_cover_the_client_picker() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../apps/client/src/components/profileFx");
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut missing = Vec::new();
        for e in entries.flatten() {
            let path = e.path();
            if !path.to_string_lossy().ends_with(".meta.ts") {
                continue;
            }
            let src = std::fs::read_to_string(&path).unwrap();
            for part in src.split("id: '").skip(1) {
                let id = part.split('\'').next().unwrap();
                if !PROFILE_EFFECTS.contains(&id) {
                    missing.push(id.to_string());
                }
            }
        }
        assert!(missing.is_empty(), "profile effects missing from PROFILE_EFFECTS: {missing:?}");
    }
}
