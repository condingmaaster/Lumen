// Lumen Licht: liest den Spielzustand aus Horizons `Game` und gibt ihn an `lumen_licht_engine`.
//
// Wird von horizon-mixins als `pub(crate) mod lumen_licht { ... }` in
// `crates/horizon-client/src/game.rs` eingefuegt. Als Kindmodul von `game` darf es die privaten
// Felder von `Game` lesen. Nur lesen, nie schreiben; alles ohne unwrap/Indexierung.

use super::{Game, Screen};
use horizon_client::items::ItemStack;
use horizon_world::consumable::UseAnimation;
use lumen_licht_engine as engine;

const TOTEM: &str = "minecraft:totem_of_undying";
const BOSS_COLORS: [&str; 7] = ["pink", "blue", "red", "green", "yellow", "purple", "white"];

/// Hook `frame`: einmal pro Frame, in einer Welt oder nicht.
pub(super) fn frame(game: &mut Game<'_>) {
    if !engine::active() || !game.native_window() {
        return;
    }
    engine::frame(|query| snapshot(game, query));
}

/// Raw-Hook auf `remote::predict_break`: der Client baut einen Block ab.
pub(super) fn block_break(game: &Game<'_>, state: horizon_world::registry::BlockStateId) {
    if !engine::active() || !game.native_window() {
        return;
    }
    let name = &game.res.facts().get(state).name;
    engine::block_break(name);
}

/// Raw-Hook auf `lan_particles::remote_explode`: der Server meldet eine Explosion.
pub(super) fn explosion(game: &Game<'_>, packet: &horizon_protocol::packets::play::Explode) {
    // Ein Windstoss (Windkugel) bringt keine Blockpartikel mit und ist keine Explosion.
    if !engine::active() || !game.native_window() || packet.block_particles.is_empty() {
        return;
    }
    let center = packet.center;
    let Some(p) = game.player.as_ref() else { return };
    // Wie im Fabric-Mod: nur Explosionen mit erkennbarer Quelle (kein Bett, Anker, ...).
    let Some(source) = explosion_source(game, center) else { return };
    let me = [p.position.x, p.position.y, p.position.z];
    engine::explosion(source, distance(me, center));
}

fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    let (dx, dy, dz) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    (dx * dx + dy * dy + dz * dz).sqrt()
}

/// Was explodiert ist: das naechste passende Objekt am Explosionsort (das Explosionspaket kommt
/// vor dem Entfernen des Objekts an).
fn explosion_source(game: &Game<'_>, center: [f64; 3]) -> Option<&'static str> {
    const NEAR: f64 = 3.0;
    let mut best: Option<(f64, &'static str)> = None;
    let mut consider = |d: f64, source: &'static str| {
        if d <= NEAR && best.is_none_or(|(bd, _)| d < bd) {
            best = Some((d, source));
        }
    };
    for t in &game.tnts {
        consider(distance([t.position.x, t.position.y, t.position.z], center), "tnt");
    }
    for c in &game.crystals {
        consider(distance([c.position.x, c.position.y, c.position.z], center), "end_crystal");
    }
    for p in &game.creatures.projectiles {
        let source = match p.kind.id() {
            "minecraft:fireball" => "fireball",
            "minecraft:wither_skull" => "wither_skull",
            _ => continue,
        };
        consider(distance([p.position.x, p.position.y, p.position.z], center), source);
    }
    for m in &game.mobs {
        if m.removed {
            continue;
        }
        let source = match m.kind.id.trim_start_matches("minecraft:") {
            "creeper" => "creeper",
            "tnt" => "tnt",
            "end_crystal" => "end_crystal",
            "fireball" => "fireball",
            "wither_skull" => "wither_skull",
            "tnt_minecart" => "tnt",
            _ => continue,
        };
        consider(distance([m.position.x, m.position.y, m.position.z], center), source);
    }
    best.map(|b| b.1)
}

fn stack(s: Option<&ItemStack>) -> Option<engine::Stack> {
    let s = s?;
    (s.count > 0 && !s.item.is_empty() && &*s.item != "minecraft:air").then(|| engine::Stack {
        id: s.item.to_string(),
        count: i32::try_from(s.count).unwrap_or(i32::MAX),
    })
}

fn item_id(s: Option<&ItemStack>) -> Option<String> {
    stack(s).map(|s| s.id)
}

fn screen_kind(game: &Game<'_>) -> Option<&'static str> {
    if game.title.is_some() {
        return Some("other");
    }
    match game.screen {
        Screen::Playing => game.screen_over_playing().then_some("other"),
        Screen::Paused => Some("pause"),
        Screen::Chat => Some("chat"),
        Screen::Creative => Some("inventory"),
        Screen::Inventory => match game.remote_menu_type() {
            None => Some("inventory"),
            Some(t) if t.starts_with("minecraft:generic_9x") || t == "minecraft:shulker_box" => {
                Some("chest")
            }
            Some(_) => Some("other"),
        },
        _ => Some("other"),
    }
}

fn vehicle_kind(game: &Game<'_>, id: u32) -> Option<String> {
    if let Some(b) = game.boats.iter().find(|b| b.id == id) {
        Some(b.entity_type())
    } else if let Some(c) = game.carts.iter().find(|c| c.id == id) {
        Some(c.kind.id().to_string())
    } else if game.cushions.iter().any(|c| c.id == id) {
        Some("minecraft:cushion".into())
    } else {
        game.mobs
            .iter()
            .find(|m| m.id == id)
            .map(super::native_hooks::mob_kind)
    }
}

fn use_kind(game: &Game<'_>, stack: &ItemStack) -> engine::UseKind {
    use engine::UseKind as K;
    if horizon_client::spear::Kinetic::of(&stack.item).is_some() {
        return K::Spear;
    }
    match &*stack.item {
        "minecraft:bow" => return K::Bow,
        "minecraft:crossbow" => return K::Crossbow,
        "minecraft:trident" => return K::Trident,
        "minecraft:spyglass" => return K::Spyglass,
        "minecraft:goat_horn" => return K::Horn,
        "minecraft:brush" => return K::Brush,
        "minecraft:shield" => return K::Block,
        _ => {}
    }
    let animation = game
        .items()
        .get(&stack.item)
        .and_then(|info| info.consumable.as_ref())
        .map_or(UseAnimation::None, |c| c.animation);
    match animation {
        UseAnimation::Eat => K::Eat,
        UseAnimation::Drink => K::Drink,
        UseAnimation::Block => K::Block,
        UseAnimation::Bow => K::Bow,
        UseAnimation::Crossbow => K::Crossbow,
        UseAnimation::Trident => K::Trident,
        UseAnimation::Spear => K::Spear,
        UseAnimation::Spyglass => K::Spyglass,
        UseAnimation::TootHorn => K::Horn,
        UseAnimation::Brush => K::Brush,
        _ => K::Other,
    }
}

fn using(game: &Game<'_>) -> Option<engine::Using> {
    let (slot, ticks) = game.using?;
    let stack = game.stack_in(slot)?;
    let kind = use_kind(game, stack);
    let used = i32::try_from(ticks).unwrap_or(i32::MAX);
    Some(engine::Using {
        kind,
        item: item_id(Some(stack)),
        used,
        remaining: game.use_duration.saturating_sub(used),
        // CrossbowItem.getUseDuration = Ladedauer + 3
        charge_duration: game.use_duration.saturating_sub(3).max(1),
    })
}

fn advancements(game: &Game<'_>) -> Option<Vec<(String, &'static str)>> {
    if !game.adv.loaded {
        return None;
    }
    let mut out = Vec::new();
    for a in &game.adv.tree.list {
        let Some(display) = &a.display else { continue };
        if !game.adv.progress.done(a) {
            continue;
        }
        let frame = match display.frame {
            horizon_client::advancements::Frame::Task => "task",
            horizon_client::advancements::Frame::Goal => "goal",
            horizon_client::advancements::Frame::Challenge => "challenge",
        };
        out.push((a.id.clone(), frame));
    }
    Some(out)
}

fn snapshot(game: &mut Game<'_>, query: engine::Query) -> engine::Snapshot {
    let paused = game.pause;
    let screen = screen_kind(game);
    let in_world = game.title.is_none() && game.player.is_some() && !game.remote_loading();
    let world = if in_world { world(game, query) } else { None };
    engine::Snapshot {
        paused,
        screen,
        world,
    }
}

fn world(game: &mut Game<'_>, query: engine::Query) -> Option<engine::World> {
    // Attribute brauchen &mut (Cache), deshalb zuerst.
    let p = game.player.as_mut()?;
    let max_health = p.attribute("minecraft:max_health").unwrap_or(20.0) as f32;
    let armor = p
        .attribute("minecraft:armor")
        .or_else(|_| p.attribute("armor"))
        .unwrap_or(0.0) as i32;
    let toughness = p.attribute("minecraft:armor_toughness").ok().map(|v| v as f32);

    let game: &Game<'_> = game;
    let p = game.player.as_ref()?;
    let pos = p.position;
    let block = [pos.x.floor() as i32, pos.y.floor() as i32, pos.z.floor() as i32];

    let biome = game.world.chunks.get(&(block[0] >> 4, block[2] >> 4)).and_then(|c| {
        let index = c.biome(block[0], block[1], block[2]) as usize;
        world_biomes!(game).list.get(index)
    });
    let (block_light, sky_light) = game.native_light(block);
    let (rain, thunder) = game.native_weather();

    let mut hotbar: [Option<engine::Stack>; 9] = Default::default();
    for (i, h) in hotbar.iter_mut().enumerate() {
        *h = stack(game.inventory.get(i).and_then(Option::as_ref));
    }
    let inventory_total: i64 = game
        .inventory
        .iter()
        .take(36)
        .chain(std::iter::once(&game.offhand))
        .flatten()
        .map(|s| i64::from(s.count))
        .sum();
    let totems_in_hands = [game.held(), game.offhand.as_ref()]
        .into_iter()
        .flatten()
        .filter(|s| &*s.item == TOTEM)
        .map(|s| i32::try_from(s.count).unwrap_or(0))
        .sum();

    let effects = game
        .potions
        .effects
        .list
        .iter()
        .map(|e| engine::Effect {
            id: if e.id.contains(':') {
                e.id.to_string()
            } else {
                format!("minecraft:{}", e.id)
            },
            amplifier: e.amplifier,
            duration: e.duration,
            ambient: e.ambient,
        })
        .collect();

    let boss_bar = game
        .boss_overlay
        .bars(horizon_client::boss_overlay::now_millis())
        .into_iter()
        .next()
        .map(|b| engine::BossBar {
            name: b.name.plain(),
            progress: b.progress,
            color: BOSS_COLORS.get(b.color).copied().unwrap_or("white"),
        });

    let target_block = game.pick().map(|hit| {
        let state = game.world.block(hit.pos[0], hit.pos[1], hit.pos[2]);
        game.res.facts().get(state).name.to_string()
    });

    let bolts = game
        .bolts
        .iter()
        .map(|b| {
            // Schluessel ist der Einschlagsort: ein Blitz bewegt sich nicht, und die Entity-ID
            // kann bei lokalen Blitzen erst spaeter gesetzt werden.
            let [x, y, z] = b.at.map(f64::to_bits);
            let key = (x ^ y.rotate_left(21) ^ z.rotate_left(42)) as u32;
            (key, distance(b.at, [pos.x, pos.y, pos.z]))
        })
        .collect();

    Some(engine::World {
        health: p.health.health(),
        max_health,
        absorption: p.health.absorption(),
        food: p.health.food.food,
        saturation: p.health.food.saturation,
        air: p.air,
        max_air: 300,
        armor,
        toughness,
        xp_level: game.experience.level,
        xp_progress: game.experience.progress,
        selected_slot: i32::try_from(game.selected).unwrap_or(0),
        hotbar,
        offhand: stack(game.offhand.as_ref()),
        dimension: Some(game.dim.id().to_string()),
        biome: biome.map(|b| b.name.clone()),
        biome_temperature: biome.map(|b| b.temperature),
        day_time: Some(game.world.day_time),
        sky_light: Some(i32::from(sky_light)),
        block_light: Some(i32::from(block_light)),
        rain,
        thunder,
        precipitation: biome.map(|b| match b.snows_at(block[0], block[1], block[2]) {
            None => engine::Precipitation::None,
            Some(true) => engine::Precipitation::Snow,
            Some(false) => engine::Precipitation::Rain,
        }),
        underwater: p.is_under_water(),
        in_lava: p.is_in_lava(),
        on_fire: p.fire_ticks > 0 && !p.spectator,
        freezing: p.percent_frozen(),
        in_powder_snow: p.in_powder_snow,
        effects,
        sprinting: p.sprinting,
        sneaking: p.shift_key_down,
        swimming: p.swimming,
        flying_elytra: p.fall_flying,
        creative_flying: p.flying,
        game_mode: Some(game.mode.name().to_string()),
        riding: game.riding.and_then(|id| vehicle_kind(game, id)),
        sleeping: p.sleeping || game.sleeping.is_some(),
        hardcore: Some(game.level.hardcore),
        boss_bar,
        target_block,
        holding_item: item_id(game.held()),
        using_item: using(game),

        player_id: i64::from(p.entity_id),
        dead: p.health.dead_or_dying() || game.screen == Screen::Dead,
        hurt_time: p.health.hurt_animation_time,
        in_nether_portal: game.portals.player.process.is_some(),
        totems_in_hands,
        inventory_total,
        creative: game.creative,
        bolts,
        advancements: if query.advancements { advancements(game) } else { None },
    })
}
