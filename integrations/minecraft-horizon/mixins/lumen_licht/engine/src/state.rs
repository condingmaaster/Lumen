//! Der Zustand, den der Spiel-Glue pro Abtastung liefert, und seine JSON-Form
//! (Feldreihenfolge wie `StateCollector.WORLD_FIELDS` im Fabric-Mod).

use crate::json::{self, Obj};

#[derive(Clone, Debug, PartialEq)]
pub struct Stack {
    pub id: String,
    pub count: i32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Effect {
    /// Mit Namensraum, z. B. `minecraft:speed`.
    pub id: String,
    pub amplifier: i32,
    /// Ticks, -1 = unendlich.
    pub duration: i32,
    pub ambient: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BossBar {
    pub name: String,
    pub progress: f32,
    pub color: &'static str,
}

/// Was der Spieler gerade benutzt (`usingItem`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UseKind {
    Bow,
    Crossbow,
    Eat,
    Drink,
    Block,
    Trident,
    Spear,
    Horn,
    Spyglass,
    Brush,
    Other,
}

impl UseKind {
    pub fn name(self) -> &'static str {
        match self {
            UseKind::Bow => "bow",
            UseKind::Crossbow => "crossbow",
            UseKind::Eat => "eat",
            UseKind::Drink => "drink",
            UseKind::Block => "block",
            UseKind::Trident => "trident",
            UseKind::Spear => "spear",
            UseKind::Horn => "horn",
            UseKind::Spyglass => "spyglass",
            UseKind::Brush => "brush",
            UseKind::Other => "other",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Using {
    pub kind: UseKind,
    pub item: Option<String>,
    /// Ticks seit Beginn der Benutzung.
    pub used: i32,
    /// Ticks bis zum Ende (`getUseItemRemainingTicks`).
    pub remaining: i32,
    /// Ladedauer der Armbrust in Ticks (nur `Crossbow`).
    pub charge_duration: i32,
}

impl Using {
    /// `usingItem.progress` wie im Fabric-Mod.
    pub fn progress(&self) -> f32 {
        let used = self.used.max(0) as f32;
        let p = match self.kind {
            UseKind::Bow => {
                // BowItem.getPowerForTime
                let mut f = used / 20.0;
                f = (f * f + f * 2.0) / 3.0;
                f.min(1.0)
            }
            UseKind::Crossbow => used / self.charge_duration.max(1) as f32,
            UseKind::Eat | UseKind::Drink | UseKind::Horn => {
                used / (self.used + self.remaining).max(1) as f32
            }
            UseKind::Trident | UseKind::Spear => (used / 10.0).min(1.0),
            UseKind::Block | UseKind::Spyglass | UseKind::Brush | UseKind::Other => 1.0,
        };
        round2(p.clamp(0.0, 1.0))
    }
}

/// Niederschlag am Spieler (`Biome.getPrecipitationAt`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Precipitation {
    None,
    Rain,
    Snow,
}

/// Alles, was nur in einer Welt existiert.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct World {
    pub health: f32,
    pub max_health: f32,
    pub absorption: f32,
    pub food: i32,
    pub saturation: f32,
    pub air: i32,
    pub max_air: i32,
    pub armor: i32,
    pub toughness: Option<f32>,
    pub xp_level: i32,
    pub xp_progress: f32,
    pub selected_slot: i32,
    pub hotbar: [Option<Stack>; 9],
    pub offhand: Option<Stack>,
    pub dimension: Option<String>,
    pub biome: Option<String>,
    pub biome_temperature: Option<f32>,
    /// Rohe Tageszeit (wird auf 0..24000 und 20er-Schritte gebracht).
    pub day_time: Option<i64>,
    pub sky_light: Option<i32>,
    pub block_light: Option<i32>,
    pub rain: f32,
    pub thunder: f32,
    /// None = unbekannt (Biom nicht geladen): wie Java dann Regen.
    pub precipitation: Option<Precipitation>,
    pub underwater: bool,
    pub in_lava: bool,
    pub on_fire: bool,
    pub freezing: f32,
    pub in_powder_snow: bool,
    pub effects: Vec<Effect>,
    pub sprinting: bool,
    pub sneaking: bool,
    pub swimming: bool,
    pub flying_elytra: bool,
    pub creative_flying: bool,
    pub game_mode: Option<String>,
    pub riding: Option<String>,
    pub sleeping: bool,
    pub hardcore: Option<bool>,
    pub boss_bar: Option<BossBar>,
    pub target_block: Option<String>,
    pub holding_item: Option<String>,
    pub using_item: Option<Using>,

    // --- nur fuer die Event-Ableitung, nicht im JSON ---
    /// Wechselt, wenn das Spiel einen neuen Spieler anlegt (Entity-ID).
    pub player_id: i64,
    pub dead: bool,
    /// `hurtTime` (zaehlt nach einem Treffer von 10 herunter).
    pub hurt_time: i32,
    /// Spieler steht in einem Netherportal.
    pub in_nether_portal: bool,
    /// Totems in Haupt- und Nebenhand.
    pub totems_in_hands: i32,
    /// Items im Inventar (ohne Ruestung) plus Nebenhand.
    pub inventory_total: i64,
    pub creative: bool,
    /// Blitze in der Welt: (Entity-ID, Entfernung zum Spieler).
    pub bolts: Vec<(u32, f64)>,
    /// Erledigte sichtbare Fortschritte (id, frame). None = noch keine Daten.
    pub advancements: Option<Vec<(String, &'static str)>>,
}

impl World {
    pub fn has_effect(&self, id: &str) -> bool {
        self.effects.iter().any(|e| e.id == id)
    }

    /// `weather` wie im Fabric-Mod.
    pub fn weather(&self) -> &'static str {
        if self.rain <= 0.2 {
            return "clear";
        }
        match self.precipitation.unwrap_or(Precipitation::Rain) {
            Precipitation::Snow => "snow",
            Precipitation::None => "clear",
            Precipitation::Rain => {
                if self.thunder > 0.5 {
                    "thunder"
                } else {
                    "rain"
                }
            }
        }
    }
}

/// Eine Abtastung. `world` ist None ausserhalb einer Welt.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snapshot {
    pub paused: bool,
    /// null, "pause", "inventory", "chest", "chat", "other".
    pub screen: Option<&'static str>,
    pub world: Option<World>,
}

pub fn round2(f: f32) -> f32 {
    if !f.is_finite() {
        return f;
    }
    (f * 100.0).round() / 100.0
}

const WORLD_FIELDS: &[&str] = &[
    "health",
    "maxHealth",
    "absorption",
    "food",
    "saturation",
    "air",
    "maxAir",
    "armor",
    "toughness",
    "xpLevel",
    "xpProgress",
    "selectedSlot",
    "hotbar",
    "offhand",
    "dimension",
    "biome",
    "biomeTemperature",
    "timeOfDay",
    "skyLight",
    "blockLight",
    "weather",
    "rainStrength",
    "underwater",
    "inLava",
    "onFire",
    "freezing",
    "inPowderSnow",
    "effects",
    "sprinting",
    "sneaking",
    "swimming",
    "flyingElytra",
    "creativeFlying",
    "gameMode",
    "riding",
    "sleeping",
    "hardcore",
    "bossBar",
    "targetBlock",
    "holdingItem",
    "usingItem",
];

fn stack(out: &mut String, s: &Option<Stack>) {
    match s {
        None => out.push_str("null"),
        Some(s) => {
            let mut o = Obj::new(out);
            o.str("id", &s.id);
            o.int("count", i64::from(s.count));
            o.end();
        }
    }
}

fn opt_i(out: &mut String, v: Option<i64>) {
    match v {
        Some(v) => json::int(out, v),
        None => out.push_str("null"),
    }
}

fn opt_f(out: &mut String, v: Option<f32>) {
    match v {
        Some(v) => json::float(out, v),
        None => out.push_str("null"),
    }
}

/// Schreibt das `state`-Objekt.
pub fn write_state(out: &mut String, s: &Snapshot) {
    let mut o = Obj::new(out);
    o.bool("inWorld", s.world.is_some());
    o.bool("paused", s.paused);
    o.opt_str("screen", s.screen);
    let Some(w) = &s.world else {
        for f in WORLD_FIELDS {
            o.null(f);
        }
        o.end();
        return;
    };
    o.float("health", w.health);
    o.float("maxHealth", w.max_health);
    o.float("absorption", w.absorption);
    o.int("food", i64::from(w.food));
    o.float("saturation", round2(w.saturation));
    o.int("air", i64::from(w.air));
    o.int("maxAir", i64::from(w.max_air));
    o.int("armor", i64::from(w.armor));
    opt_f(o.key("toughness"), w.toughness);
    o.int("xpLevel", i64::from(w.xp_level));
    o.float("xpProgress", round2(w.xp_progress));
    o.int("selectedSlot", i64::from(w.selected_slot));
    {
        let out = o.key("hotbar");
        out.push('[');
        for (i, s) in w.hotbar.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            stack(out, s);
        }
        out.push(']');
    }
    stack(o.key("offhand"), &w.offhand);
    o.opt_str("dimension", w.dimension.as_deref());
    o.opt_str("biome", w.biome.as_deref());
    opt_f(o.key("biomeTemperature"), w.biome_temperature.map(round2));
    opt_i(
        o.key("timeOfDay"),
        w.day_time.map(|t| (t.rem_euclid(24000) / 20) * 20),
    );
    opt_i(o.key("skyLight"), w.sky_light.map(i64::from));
    opt_i(o.key("blockLight"), w.block_light.map(i64::from));
    o.str("weather", w.weather());
    o.float("rainStrength", round2(w.rain));
    o.bool("underwater", w.underwater);
    o.bool("inLava", w.in_lava);
    o.bool("onFire", w.on_fire);
    o.float("freezing", round2(w.freezing));
    o.bool("inPowderSnow", w.in_powder_snow);
    {
        let out = o.key("effects");
        out.push('[');
        for (i, e) in w.effects.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            let mut eo = Obj::new(out);
            eo.str("id", &e.id);
            eo.int("amplifier", i64::from(e.amplifier));
            let d = if e.duration < 0 { -1 } else { (e.duration / 10) * 10 };
            eo.int("duration", i64::from(d));
            eo.bool("ambient", e.ambient);
            eo.end();
        }
        out.push(']');
    }
    o.bool("sprinting", w.sprinting);
    o.bool("sneaking", w.sneaking);
    o.bool("swimming", w.swimming);
    o.bool("flyingElytra", w.flying_elytra);
    o.bool("creativeFlying", w.creative_flying);
    o.opt_str("gameMode", w.game_mode.as_deref());
    o.opt_str("riding", w.riding.as_deref());
    o.bool("sleeping", w.sleeping);
    match w.hardcore {
        Some(h) => o.bool("hardcore", h),
        None => o.null("hardcore"),
    }
    match &w.boss_bar {
        None => o.null("bossBar"),
        Some(b) => {
            let mut bo = Obj::new(o.key("bossBar"));
            bo.str("name", &b.name);
            bo.float("progress", round2(b.progress));
            bo.str("color", b.color);
            bo.end();
        }
    }
    o.opt_str("targetBlock", w.target_block.as_deref());
    o.opt_str("holdingItem", w.holding_item.as_deref());
    match &w.using_item {
        None => o.null("usingItem"),
        Some(u) => {
            let mut uo = Obj::new(o.key("usingItem"));
            uo.str("kind", u.kind.name());
            uo.opt_str("item", u.item.as_deref());
            uo.float("progress", u.progress());
            uo.end();
        }
    }
    o.end();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outside_world_all_fields_null() {
        let mut s = String::new();
        write_state(
            &mut s,
            &Snapshot {
                paused: false,
                screen: None,
                world: None,
            },
        );
        assert!(s.starts_with(r#"{"inWorld":false,"paused":false,"screen":null,"health":null,"#));
        assert!(s.ends_with(r#""holdingItem":null,"usingItem":null}"#));
        assert_eq!(s.matches(":null").count(), 42);
    }

    #[test]
    fn world_state_shape() {
        let mut w = World {
            health: 19.5,
            max_health: 20.0,
            food: 18,
            saturation: 4.333,
            air: 300,
            max_air: 300,
            xp_progress: 0.4567,
            day_time: Some(24_000 * 3 + 6_013),
            rain: 1.0,
            thunder: 1.0,
            precipitation: Some(Precipitation::Rain),
            effects: vec![Effect {
                id: "minecraft:speed".into(),
                amplifier: 1,
                duration: 437,
                ambient: false,
            }],
            using_item: Some(Using {
                kind: UseKind::Bow,
                item: Some("minecraft:bow".into()),
                used: 10,
                remaining: 71990,
                charge_duration: 0,
            }),
            ..World::default()
        };
        w.hotbar[0] = Some(Stack {
            id: "minecraft:stone".into(),
            count: 64,
        });
        let mut s = String::new();
        write_state(
            &mut s,
            &Snapshot {
                paused: false,
                screen: Some("inventory"),
                world: Some(w),
            },
        );
        assert!(s.contains(r#""inWorld":true,"paused":false,"screen":"inventory","health":19.5,"maxHealth":20,"#));
        assert!(s.contains(r#""saturation":4.33,"#));
        assert!(s.contains(r#""xpProgress":0.46,"#));
        assert!(s.contains(r#""hotbar":[{"id":"minecraft:stone","count":64},null,null,null,null,null,null,null,null],"offhand":null,"#));
        assert!(s.contains(r#""timeOfDay":6000,"#));
        assert!(s.contains(r#""weather":"thunder","rainStrength":1,"#));
        assert!(s.contains(r#""effects":[{"id":"minecraft:speed","amplifier":1,"duration":430,"ambient":false}]"#));
        // Bogen nach 10 Ticks: f=0.5 -> (0.25+1)/3 = 0.4166 -> 0.42
        assert!(s.contains(r#""usingItem":{"kind":"bow","item":"minecraft:bow","progress":0.42}}"#));
    }

    #[test]
    fn weather_rules() {
        let mut w = World {
            rain: 0.5,
            thunder: 0.9,
            precipitation: Some(Precipitation::Snow),
            ..World::default()
        };
        assert_eq!(w.weather(), "snow");
        w.precipitation = Some(Precipitation::None);
        assert_eq!(w.weather(), "clear");
        w.precipitation = None;
        assert_eq!(w.weather(), "thunder");
        w.thunder = 0.1;
        assert_eq!(w.weather(), "rain");
        w.rain = 0.1;
        assert_eq!(w.weather(), "clear");
    }
}
