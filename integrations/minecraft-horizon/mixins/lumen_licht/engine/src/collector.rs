//! Leitet Events aus aufeinanderfolgenden Abtastungen ab (wie `StateCollector.java`).
//! Eine Abtastung entspricht einem Spiel-Tick (50 ms).

use crate::json::Obj;
use crate::state::{Snapshot, UseKind, World};
use std::collections::HashSet;

pub const GRACE_TICKS: i32 = 40;
pub const LIGHTNING_RANGE: f64 = 96.0;
pub const EXPLOSION_RANGE: f64 = 24.0;
pub const MAX_PENDING_EVENTS: usize = 32;

#[derive(Default)]
pub struct Collector {
    pending: Vec<String>,
    in_world: bool,
    last_player: Option<i64>,
    last_dimension: Option<String>,
    grace: i32,
    was_dead: bool,
    respawn_pending: bool,
    last_health: Option<f32>,
    last_absorption: f32,
    last_hurt_time: i32,
    last_xp_level: Option<i32>,
    last_sleeping: bool,
    last_portal: bool,
    last_inv_total: Option<i64>,
    last_totems: Option<i32>,
    totem_window: i32,
    last_use: Option<(UseKind, Option<String>, i32)>,
    tick_counter: u64,
    done_advancements: Option<HashSet<String>>,
    advancement_warmup: i32,
    seen_bolts: HashSet<u32>,
}

fn event(name: &str, extra: impl FnOnce(&mut Obj)) -> String {
    let mut s = String::with_capacity(48);
    let mut o = Obj::new(&mut s);
    o.str("event", name);
    extra(&mut o);
    o.end();
    s
}

impl Collector {
    pub fn has_events(&self) -> bool {
        !self.pending.is_empty()
    }

    pub fn drop_events(&mut self) {
        self.pending.clear();
    }

    pub fn drain_events(&mut self) -> Vec<String> {
        std::mem::take(&mut self.pending)
    }

    /// Legt Events zurueck, die doch nicht gesendet werden konnten (vor neuere).
    pub fn restore(&mut self, mut events: Vec<String>) {
        events.append(&mut self.pending);
        events.truncate(MAX_PENDING_EVENTS);
        self.pending = events;
    }

    fn add(&mut self, ev: String) {
        if self.pending.len() < MAX_PENDING_EVENTS {
            self.pending.push(ev);
        }
    }

    /// Die naechste Abtastung prueft Fortschritte (jede 20.).
    pub fn wants_advancements(&self) -> bool {
        (self.tick_counter + 1) % 20 == 0
    }

    pub fn in_grace(&self) -> bool {
        self.grace > 0
    }

    /// Abgebauter Block (vom Glue in `predict_break`).
    pub fn block_break(&mut self, block: &str) {
        if !self.in_world || self.grace > 0 {
            return;
        }
        self.add(event("blockbreak", |o| o.str("block", block)));
    }

    /// Explosion in der Naehe (vom Glue beim Explosionspaket).
    pub fn explosion(&mut self, source: &str, distance: f64) {
        if !self.in_world || self.grace > 0 || !distance.is_finite() || distance > EXPLOSION_RANGE {
            return;
        }
        self.add(event("explosion", |o| {
            o.str("source", source);
            o.float("distance", distance as f32);
        }));
    }

    fn reset_baselines(&mut self) {
        self.last_health = None;
        self.last_absorption = 0.0;
        self.last_hurt_time = 0;
        self.last_xp_level = None;
        self.last_sleeping = false;
        self.last_portal = false;
        self.last_inv_total = None;
        self.last_totems = None;
        self.totem_window = 0;
        self.last_use = None;
    }

    /// Verarbeitet eine Abtastung (einmal pro Tick).
    pub fn observe(&mut self, snap: &Snapshot) {
        let Some(w) = &snap.world else {
            self.in_world = false;
            self.reset_baselines();
            self.last_player = None;
            self.seen_bolts.clear();
            return;
        };
        self.in_world = true;
        self.tick_counter += 1;

        let first_join = self.last_player.is_none();
        let dim_changed = !first_join && w.dimension != self.last_dimension;
        if first_join || dim_changed || self.last_player != Some(w.player_id) {
            if !first_join && !self.was_dead && !self.respawn_pending && dim_changed {
                let ends = |d: &Option<String>| d.as_deref().is_some_and(|d| d.ends_with(":the_end"));
                if ends(&w.dimension) || ends(&self.last_dimension) {
                    let to = w.dimension.clone();
                    self.add(event("portal", |o| {
                        o.str("kind", "end");
                        o.opt_str("to", to.as_deref());
                    }));
                }
            }
            if first_join {
                self.was_dead = false;
                self.respawn_pending = false;
                self.done_advancements = None;
                self.advancement_warmup = 100;
            }
            self.last_player = Some(w.player_id);
            self.reset_baselines();
            self.grace = GRACE_TICKS;
            // Blitze, die schon da sind, zaehlen nicht.
            self.seen_bolts = w.bolts.iter().map(|b| b.0).collect();
        }
        self.last_dimension = w.dimension.clone();

        let dead = w.dead || w.health <= 0.0;
        if dead && !self.was_dead {
            self.add(event("death", |_| {}));
            self.respawn_pending = true;
        } else if !dead && self.was_dead {
            self.add(event("respawn", |_| {}));
            self.respawn_pending = false;
            self.grace = self.grace.max(20);
            self.last_health = Some(w.health);
        }
        self.was_dead = dead;

        self.derive(snap, w, dead);
        if self.grace > 0 {
            self.grace -= 1;
        }
    }

    fn derive(&mut self, snap: &Snapshot, w: &World, dead: bool) {
        let grace = self.grace > 0;
        let screen_open = snap.screen.is_some();

        // hurt / heal
        if let Some(last) = self.last_health
            && !dead
            && !grace
        {
            let d = w.health - last;
            let abs_drop = self.last_absorption - w.absorption;
            let new_hit = w.hurt_time > self.last_hurt_time;
            if d < -0.01 || (abs_drop > 0.01 && new_hit) {
                let amount = (-d).max(0.0) + abs_drop.max(0.0);
                self.add(event("hurt", |o| o.float("amount", amount)));
            } else if d > 0.01 {
                self.add(event("heal", |o| o.float("amount", d)));
            }
        }
        self.last_health = Some(w.health);
        self.last_absorption = w.absorption;
        self.last_hurt_time = w.hurt_time;

        // levelup
        if let Some(last) = self.last_xp_level
            && w.xp_level > last
            && !grace
        {
            let lvl = w.xp_level;
            self.add(event("levelup", |o| o.int("level", i64::from(lvl))));
        }
        self.last_xp_level = Some(w.xp_level);

        // sleep
        if w.sleeping && !self.last_sleeping && !grace {
            self.add(event("sleep", |_| {}));
        }
        self.last_sleeping = w.sleeping;

        // Nether-Portal betreten
        if w.in_nether_portal && !self.last_portal && !grace {
            self.add(event("portal", |o| o.str("kind", "nether")));
        }
        self.last_portal = w.in_nether_portal;

        // Totem: Totem in der Hand verschwindet, kurz darauf ist Absorption aktiv
        if let Some(last) = self.last_totems
            && w.totems_in_hands < last
            && !screen_open
            && !grace
        {
            self.totem_window = 10;
        }
        if self.totem_window > 0 {
            if w.has_effect("minecraft:absorption") {
                self.add(event("totem", |_| {}));
                self.totem_window = 0;
            } else {
                self.totem_window -= 1;
            }
        }
        self.last_totems = Some(w.totems_in_hands);

        // eat / drink: Benutzung endet mit (fast) abgelaufener Restzeit
        let using = w.using_item.as_ref();
        if let Some((kind, item, remaining)) = &self.last_use
            && using.is_none()
            && *remaining <= 2
            && !grace
            && matches!(kind, UseKind::Eat | UseKind::Drink)
        {
            let name = if *kind == UseKind::Eat { "eat" } else { "drink" };
            let item = item.clone();
            self.add(event(name, |o| o.opt_str("item", item.as_deref())));
        }
        self.last_use = using.map(|u| (u.kind, u.item.clone(), u.remaining));

        // itempickup
        if let Some(last) = self.last_inv_total
            && w.inventory_total > last
            && !screen_open
            && !w.creative
            && !grace
        {
            let count = w.inventory_total - last;
            self.add(event("itempickup", |o| o.int("count", count)));
        }
        self.last_inv_total = Some(w.inventory_total);

        // Blitze
        for &(id, distance) in &w.bolts {
            if self.seen_bolts.insert(id) && distance.is_finite() && distance <= LIGHTNING_RANGE {
                self.add(event("lightning", |o| o.float("distance", distance as f32)));
            }
        }
        // Nur Blitze merken, die es noch gibt: ein spaeterer Einschlag am selben Ort
        // (Blitzableiter) zaehlt wieder.
        self.seen_bolts.retain(|id| w.bolts.iter().any(|b| b.0 == *id));

        // Fortschritte: einmal pro Sekunde
        if self.tick_counter % 20 == 0 {
            self.check_advancements(w);
        }
        if self.advancement_warmup > 0 {
            self.advancement_warmup -= 1;
        }
    }

    fn check_advancements(&mut self, w: &World) {
        let Some(list) = &w.advancements else {
            return;
        };
        let done: HashSet<String> = list.iter().map(|a| a.0.clone()).collect();
        let before = self.done_advancements.replace(done);
        let Some(before) = before else {
            return;
        };
        if self.advancement_warmup > 0 {
            return;
        }
        let fresh: Vec<&(String, &'static str)> =
            list.iter().filter(|a| !before.contains(&a.0)).collect();
        if fresh.is_empty() || fresh.len() > 3 {
            return;
        }
        let events: Vec<String> = fresh
            .iter()
            .map(|(id, frame)| {
                event("advancement", |o| {
                    o.str("id", id);
                    o.str("frame", frame);
                })
            })
            .collect();
        for e in events {
            self.add(e);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{Effect, Using};

    fn world() -> World {
        World {
            health: 20.0,
            max_health: 20.0,
            player_id: 7,
            dimension: Some("minecraft:overworld".into()),
            advancements: Some(vec![]),
            ..World::default()
        }
    }

    fn snap(w: &World) -> Snapshot {
        Snapshot {
            paused: false,
            screen: None,
            world: Some(w.clone()),
        }
    }

    /// Fuehrt `n` Ticks mit `w` aus.
    fn run(c: &mut Collector, w: &World, n: usize) {
        for _ in 0..n {
            c.observe(&snap(w));
        }
    }

    fn events(c: &mut Collector) -> Vec<String> {
        c.drain_events()
    }

    #[test]
    fn grace_after_join_suppresses_deltas() {
        let mut c = Collector::default();
        let mut w = world();
        run(&mut c, &w, 1);
        w.health = 10.0;
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty());
        c.block_break("minecraft:stone");
        assert!(events(&mut c).is_empty());
        run(&mut c, &w, GRACE_TICKS as usize);
        w.health = 7.5;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"hurt","amount":2.5}"#]);
        w.health = 9.0;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"heal","amount":1.5}"#]);
        c.block_break("minecraft:stone");
        assert_eq!(events(&mut c), vec![r#"{"event":"blockbreak","block":"minecraft:stone"}"#]);
    }

    #[test]
    fn absorption_hit_needs_new_hurt_time() {
        let mut c = Collector::default();
        let mut w = world();
        w.absorption = 4.0;
        run(&mut c, &w, GRACE_TICKS as usize + 1);
        w.absorption = 2.0;
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty(), "ohne Treffer-Animation kein hurt");
        w.absorption = 1.0;
        w.hurt_time = 10;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"hurt","amount":1}"#]);
    }

    #[test]
    fn death_respawn_and_levelup() {
        let mut c = Collector::default();
        let mut w = world();
        run(&mut c, &w, GRACE_TICKS as usize + 1);
        w.xp_level = 3;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"levelup","level":3}"#]);
        w.health = 0.0;
        w.dead = true;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"death"}"#]);
        w.health = 20.0;
        w.dead = false;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"respawn"}"#]);
        w.health = 15.0;
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty(), "Grace nach Respawn");
    }

    #[test]
    fn end_portal_and_nether_portal() {
        let mut c = Collector::default();
        let mut w = world();
        run(&mut c, &w, GRACE_TICKS as usize + 1);
        w.in_nether_portal = true;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"portal","kind":"nether"}"#]);
        w.in_nether_portal = false;
        w.dimension = Some("minecraft:the_end".into());
        run(&mut c, &w, 1);
        assert_eq!(
            events(&mut c),
            vec![r#"{"event":"portal","kind":"end","to":"minecraft:the_end"}"#]
        );
        w.dimension = Some("minecraft:the_nether".into());
        run(&mut c, &w, 1);
        assert_eq!(
            events(&mut c),
            vec![r#"{"event":"portal","kind":"end","to":"minecraft:the_nether"}"#]
        );
    }

    #[test]
    fn eat_drink_totem_pickup() {
        let mut c = Collector::default();
        let mut w = world();
        run(&mut c, &w, GRACE_TICKS as usize + 1);
        w.using_item = Some(Using {
            kind: UseKind::Eat,
            item: Some("minecraft:bread".into()),
            used: 30,
            remaining: 2,
            charge_duration: 0,
        });
        run(&mut c, &w, 1);
        w.using_item = None;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"eat","item":"minecraft:bread"}"#]);
        // abgebrochen -> kein Event
        w.using_item = Some(Using {
            kind: UseKind::Drink,
            item: Some("minecraft:potion".into()),
            used: 5,
            remaining: 27,
            charge_duration: 0,
        });
        run(&mut c, &w, 1);
        w.using_item = None;
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty());

        w.totems_in_hands = 1;
        run(&mut c, &w, 1);
        w.totems_in_hands = 0;
        run(&mut c, &w, 2);
        w.effects.push(Effect {
            id: "minecraft:absorption".into(),
            amplifier: 1,
            duration: 100,
            ambient: false,
        });
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"totem"}"#]);

        w.inventory_total = 5;
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"itempickup","count":5}"#]);
        w.creative = true;
        w.inventory_total = 9;
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty());
    }

    #[test]
    fn lightning_explosion_and_advancements() {
        let mut c = Collector::default();
        let mut w = world();
        w.bolts = vec![(1, 10.0)];
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty(), "Blitz beim Beitritt zaehlt nicht");
        w.bolts = vec![(1, 10.0), (2, 50.5), (3, 200.0)];
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"lightning","distance":50.5}"#]);
        run(&mut c, &w, 1);
        assert!(events(&mut c).is_empty());
        // Blitz 2 verschwindet, spaeter schlaegt am selben Ort (gleicher Schluessel) wieder einer ein.
        w.bolts = vec![(1, 10.0)];
        run(&mut c, &w, 1);
        w.bolts = vec![(1, 10.0), (2, 50.5)];
        run(&mut c, &w, 1);
        assert_eq!(events(&mut c), vec![r#"{"event":"lightning","distance":50.5}"#]);

        run(&mut c, &w, 120);
        c.explosion("creeper", 3.25);
        c.explosion("tnt", 30.0);
        assert_eq!(
            events(&mut c),
            vec![r#"{"event":"explosion","source":"creeper","distance":3.25}"#]
        );

        w.advancements = Some(vec![("minecraft:story/mine_stone".into(), "task")]);
        run(&mut c, &w, 20);
        assert_eq!(
            events(&mut c),
            vec![r#"{"event":"advancement","id":"minecraft:story/mine_stone","frame":"task"}"#]
        );
        // grosser Sprung (Resync) -> nichts
        w.advancements = Some(
            (0..10)
                .map(|i| (format!("minecraft:x/{i}"), "goal"))
                .collect(),
        );
        run(&mut c, &w, 20);
        assert!(events(&mut c).is_empty());
    }

    #[test]
    fn pending_events_are_capped() {
        let mut c = Collector::default();
        let w = world();
        run(&mut c, &w, GRACE_TICKS as usize + 1);
        for _ in 0..100 {
            c.block_break("minecraft:dirt");
        }
        assert_eq!(events(&mut c).len(), MAX_PENDING_EVENTS);
    }
}
