//! Lumen Licht fuer Horizon: die spielunabhaengige Haelfte des Mods.
//!
//! Der Glue im Spiel (`game::lumen_licht`) baut pro Tick einen [`Snapshot`] und ruft [`frame`] auf.
//! Hier passiert alles andere: Events ableiten, JSON bauen, Rate/Heartbeat, Senden auf einem
//! eigenen Thread. Nur `std`, keine weiteren Abhaengigkeiten. Protokoll:
//! `integrations/minecraft-fabric/PROTOKOLL.md` im Lumen-Repository.
//!
//! Absturzsicher: jeder Einstieg faengt Panics ab und schaltet den Mod danach still ab;
//! der Spiel-Thread wartet nie (nur `try_lock`, Senden auf eigenem Thread).

pub mod collector;
pub mod json;
pub mod sender;
pub mod state;

pub use state::{BossBar, Effect, Precipitation, Snapshot, Stack, UseKind, Using, World};

use collector::Collector;
use sender::{Sender, mono_ms};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const PROTOCOL_VERSION: u32 = 1;
pub const PORT: u16 = 47823;
pub const HEARTBEAT_MS: u64 = 1_000;
pub const MAX_RATE_HZ: u32 = 20;
/// Abstand zwischen zwei Abtastungen: ein Spiel-Tick. Im Mittel genau 20 pro Sekunde.
pub const SAMPLE_INTERVAL: Duration = Duration::from_millis(50);

/// `config/lumenlicht.json` (wie beim Fabric-Mod): `{"enabled": true, "rateHz": 20}`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    pub rate_hz: u32,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            enabled: true,
            rate_hz: MAX_RATE_HZ,
        }
    }
}

impl Config {
    /// Liest die wenigen Schluessel ohne JSON-Bibliothek; Unbekanntes bleibt beim Standard.
    pub fn parse(text: &str) -> Config {
        let mut c = Config::default();
        let value = |key: &str| -> Option<&str> {
            let i = text.find(&format!("\"{key}\""))?;
            let rest = &text[i + key.len() + 2..];
            let rest = rest.trim_start().strip_prefix(':')?.trim_start();
            let end = rest
                .find(|ch: char| ch == ',' || ch == '}' || ch.is_whitespace())
                .unwrap_or(rest.len());
            Some(&rest[..end])
        };
        match value("enabled") {
            Some("false") => c.enabled = false,
            Some("true") => c.enabled = true,
            _ => {}
        }
        if let Some(r) = value("rateHz").and_then(|v| v.parse::<i64>().ok()) {
            c.rate_hz = r.clamp(1, i64::from(MAX_RATE_HZ)) as u32;
        }
        c
    }

    /// Fehlt die Datei oder ist sie zu gross/unlesbar: Standard.
    pub fn load_from(path: &std::path::Path) -> Config {
        match std::fs::metadata(path) {
            Ok(m) if m.is_file() && m.len() <= 64 * 1024 => std::fs::read_to_string(path)
                .map(|t| Config::parse(&t))
                .unwrap_or_default(),
            _ => Config::default(),
        }
    }
}

/// Zustand zwischen den Abtastungen. Getrennt vom globalen Einstieg, damit testbar.
pub struct Driver {
    pub collector: Collector,
    sender: Option<Sender>,
    seq: u64,
    last_sent_state: Option<String>,
    last_send_ms: Option<u64>,
    next_sample: Option<Instant>,
    was_enabled: bool,
}

impl Driver {
    pub fn new(sender: Option<Sender>) -> Driver {
        Driver {
            collector: Collector::default(),
            sender,
            seq: 0,
            last_sent_state: None,
            last_send_ms: None,
            next_sample: None,
            was_enabled: true,
        }
    }

    fn config(&self) -> Config {
        self.sender.as_ref().map_or(Config::default(), Sender::config)
    }

    /// Ist es Zeit fuer die naechste Abtastung? Abgeschaltet (`enabled: false`) wird gar nicht
    /// abgetastet; beim Wiedereinschalten faengt die Ableitung neu an (wie ein Weltbeitritt).
    pub fn want_sample(&mut self, now: Instant) -> bool {
        if self.sender.is_none() {
            return false;
        }
        let enabled = self.config().enabled;
        if enabled != self.was_enabled {
            self.was_enabled = enabled;
            self.collector = Collector::default();
            self.last_sent_state = None;
        }
        if !enabled {
            return false;
        }
        match self.next_sample {
            Some(next) if now < next => false,
            Some(next) if now.duration_since(next) < SAMPLE_INTERVAL => {
                // Im Takt bleiben, auch wenn die Bilder nicht genau auf 50 ms fallen.
                self.next_sample = Some(next + SAMPLE_INTERVAL);
                true
            }
            _ => {
                self.next_sample = Some(now + SAMPLE_INTERVAL);
                true
            }
        }
    }

    /// Eine Abtastung verarbeiten und ggf. senden (`LumenLichtClient.onEndTick`).
    pub fn tick(&mut self, snap: &Snapshot) {
        self.collector.observe(snap);
        let Some(sender) = &self.sender else {
            self.collector.drop_events();
            return;
        };
        let now = mono_ms();

        // Lumen nicht erreichbar / kein Token: nichts serialisieren, Events verwerfen.
        if sender.backing_off(now) {
            self.collector.drop_events();
            self.last_sent_state = None;
            return;
        }
        // Anfrage laeuft noch: Events bleiben fuer den naechsten Tick.
        if !sender.ready(now) {
            return;
        }
        let min_gap = 1000 / u64::from(self.config().rate_hz.clamp(1, MAX_RATE_HZ));
        if let Some(last) = self.last_send_ms
            && now.saturating_sub(last) + 5 < min_gap
        {
            return;
        }

        let mut state_json = String::with_capacity(2048);
        state::write_state(&mut state_json, snap);
        let changed = self.last_sent_state.as_deref() != Some(state_json.as_str());
        let heartbeat = self.last_send_ms.is_none_or(|l| now.saturating_sub(l) >= HEARTBEAT_MS);
        if !changed && !heartbeat && !self.collector.has_events() {
            return;
        }

        let events = self.collector.drain_events();
        let body = envelope(self.seq + 1, unix_ms(), &state_json, &events);
        if sender.try_send(body) {
            self.seq += 1;
            self.last_sent_state = Some(state_json);
            self.last_send_ms = Some(now);
        } else {
            // Doch nicht gesendet (Backoff begann gerade): Events fuer den naechsten Versuch.
            self.collector.restore(events);
        }
    }
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// `{"v":1,"seq":..,"time":..,"state":{..},"events":[..]}`
pub fn envelope(seq: u64, time: u64, state_json: &str, events: &[String]) -> String {
    let mut body = String::with_capacity(state_json.len() + 64 + events.iter().map(|e| e.len() + 1).sum::<usize>());
    body.push_str("{\"v\":");
    json::int(&mut body, i64::from(PROTOCOL_VERSION));
    body.push_str(",\"seq\":");
    json::int(&mut body, seq as i64);
    body.push_str(",\"time\":");
    json::int(&mut body, time as i64);
    body.push_str(",\"state\":");
    body.push_str(state_json);
    body.push_str(",\"events\":[");
    for (i, e) in events.iter().enumerate() {
        if i > 0 {
            body.push(',');
        }
        body.push_str(e);
    }
    body.push_str("]}");
    body
}

// ---------------------------------------------------------------- globaler Einstieg (Spiel-Thread)

static DRIVER: Mutex<Option<Driver>> = Mutex::new(None);
static DISABLED: AtomicBool = AtomicBool::new(false);

fn with_driver(f: impl FnOnce(&mut Driver)) {
    if DISABLED.load(Ordering::Relaxed) {
        return;
    }
    let result = catch_unwind(AssertUnwindSafe(|| {
        // Nie warten: ist der Zustand gerade belegt, faellt diese Runde aus.
        let Ok(mut guard) = DRIVER.try_lock() else { return };
        let driver = guard.get_or_insert_with(|| {
            // Token und config/lumenlicht.json (relativ zum Spielordner, in dem BuildMC Horizon
            // startet) liest der Sende-Thread, nicht der Spiel-Thread.
            Driver::new(Sender::start(
                SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, PORT)),
                sender::token_path(),
                Some(std::path::PathBuf::from("config/lumenlicht.json")),
            ))
        });
        f(driver);
    }));
    if result.is_err() {
        DISABLED.store(true, Ordering::Relaxed);
        eprintln!("[Lumen Licht] interner Fehler, Mod fuer diese Sitzung abgeschaltet");
    }
}

/// Was der Glue fuer diese Abtastung zusaetzlich liefern soll.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Query {
    /// Erledigte Fortschritte einsammeln (nur einmal pro Sekunde noetig).
    pub advancements: bool,
}

/// Einmal pro Frame aufrufen. `build` wird nur ~20x pro Sekunde ausgefuehrt.
/// Panics in `build` schalten den Mod ab, statt das Spiel zu stoeren.
pub fn frame(build: impl FnOnce(Query) -> Snapshot) {
    with_driver(|d| {
        if d.want_sample(Instant::now()) {
            let query = Query {
                advancements: d.collector.wants_advancements(),
            };
            let snap = build(query);
            d.tick(&snap);
        }
    });
}

/// Der Spieler hat einen Block abgebaut (`block` mit Namensraum).
pub fn block_break(block: &str) {
    with_driver(|d| d.collector.block_break(block));
}

/// Explosion in `distance` Bloecken Entfernung.
pub fn explosion(source: &str, distance: f64) {
    with_driver(|d| d.collector.explosion(source, distance));
}

/// Ob der Mod ueberhaupt arbeitet (fuer den Glue: teure Abfragen sparen).
pub fn active() -> bool {
    !DISABLED.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    #[test]
    fn config_parsing() {
        assert_eq!(Config::parse(""), Config::default());
        assert_eq!(
            Config::parse("{\n  \"enabled\": false,\n  \"rateHz\": 5\n}\n"),
            Config {
                enabled: false,
                rate_hz: 5
            }
        );
        assert_eq!(Config::parse(r#"{"rateHz":99}"#).rate_hz, 20);
        assert_eq!(Config::parse(r#"{"rateHz":0}"#).rate_hz, 1);
    }

    #[test]
    fn sampling_keeps_twenty_per_second() {
        let s = Sender::start("127.0.0.1:9".parse().unwrap(), None, None).unwrap();
        let mut d = Driver::new(Some(s));
        let t0 = Instant::now();
        for fps_ms in [7u64, 16, 33] {
            d.next_sample = None;
            let n = (0..=(10_000 / fps_ms))
                .filter(|i| d.want_sample(t0 + Duration::from_millis(i * fps_ms)))
                .count();
            assert!((199..=202).contains(&n), "{fps_ms} ms/Bild: {n} Abtastungen in 10 s");
        }
    }

    #[test]
    fn config_file_switches_the_mod() {
        let dir = std::env::temp_dir().join(format!("lumen-licht-cfg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cfg = dir.join("lumenlicht.json");
        std::fs::write(&cfg, "{\"enabled\": false, \"rateHz\": 4}").unwrap();
        let s = Sender::start("127.0.0.1:9".parse().unwrap(), None, Some(cfg.clone())).unwrap();
        let wait = |s: &Sender, want: bool| {
            let end = Instant::now() + Duration::from_secs(4);
            while s.config().enabled != want {
                assert!(Instant::now() < end, "Konfiguration nicht gelesen");
                std::thread::sleep(Duration::from_millis(10));
            }
        };
        wait(&s, false);
        assert_eq!(s.config().rate_hz, 4);
        let mut d = Driver::new(Some(s));
        assert!(!d.want_sample(Instant::now()));
        std::fs::write(&cfg, "{\"enabled\": true}").unwrap();
        wait(d.sender.as_ref().unwrap(), true);
        assert!(d.want_sample(Instant::now()));
        assert_eq!(Config::load_from(&dir.join("fehlt.json")), Config::default());
    }

    #[test]
    fn envelope_shape() {
        let b = envelope(3, 1700000000000, "{\"inWorld\":false}", &["{\"event\":\"death\"}".into()]);
        assert_eq!(
            b,
            r#"{"v":1,"seq":3,"time":1700000000000,"state":{"inWorld":false},"events":[{"event":"death"}]}"#
        );
    }

    /// Ende-zu-Ende: Driver + Sender gegen einen Mini-Server auf einem freien Port.
    #[test]
    fn driver_sends_state_changes_events_and_heartbeats() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            for c in l.incoming() {
                let Ok(mut c) = c else { return };
                let mut data = Vec::new();
                let mut buf = [0u8; 8192];
                loop {
                    let n = c.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    data.extend_from_slice(&buf[..n]);
                    let t = String::from_utf8_lossy(&data).to_string();
                    if let Some(i) = t.find("\r\n\r\n") {
                        let cl: usize = t[..i]
                            .lines()
                            .find_map(|l| l.strip_prefix("Content-Length: "))
                            .and_then(|v| v.parse().ok())
                            .unwrap_or(0);
                        if data.len() >= i + 4 + cl {
                            let _ = c.write_all(b"HTTP/1.1 204 No Content\r\n\r\n");
                            let _ = tx.send(t[i + 4..i + 4 + cl].to_string());
                            break;
                        }
                    }
                }
            }
        });
        let dir = std::env::temp_dir().join(format!("lumen-licht-drv-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("minecraft-token"), "tok\n").unwrap();
        let sender = Sender::start(addr, Some(dir.join("minecraft-token")), None).unwrap();
        let mut d = Driver::new(Some(sender));

        // Titelbildschirm
        let title = Snapshot::default();
        let wait_ready = |d: &Driver| {
            let end = Instant::now() + Duration::from_secs(3);
            while Instant::now() < end {
                if d.sender.as_ref().unwrap().ready(mono_ms()) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            panic!("Sender nicht bereit");
        };
        wait_ready(&d);
        d.tick(&title);
        let first = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(first.starts_with(r#"{"v":1,"seq":1,"time":"#), "{first}");
        assert!(first.contains(r#""state":{"inWorld":false,"paused":false,"screen":null,"health":null"#));
        assert!(first.ends_with(r#""events":[]}"#));

        // Unveraendert und vor dem Heartbeat: nichts.
        wait_ready(&d);
        std::thread::sleep(Duration::from_millis(60));
        d.tick(&title);
        assert!(rx.recv_timeout(Duration::from_millis(200)).is_err());

        // Welt betreten: Zustand aendert sich -> sofort senden.
        let w = World {
            health: 20.0,
            max_health: 20.0,
            player_id: 1,
            dimension: Some("minecraft:overworld".into()),
            ..World::default()
        };
        let mut snap = Snapshot {
            world: Some(w),
            ..Snapshot::default()
        };
        std::thread::sleep(Duration::from_millis(60));
        d.tick(&snap);
        let second = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(second.contains(r#""seq":2,"#) && second.contains(r#""inWorld":true"#), "{second}");

        // Nach der Grace-Zeit: Schaden -> hurt-Event im naechsten Paket.
        for _ in 0..collector::GRACE_TICKS {
            d.collector.observe(&snap);
        }
        snap.world.as_mut().unwrap().health = 17.0;
        wait_ready(&d);
        std::thread::sleep(Duration::from_millis(60));
        d.tick(&snap);
        let third = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(third.contains(r#""seq":3,"#), "{third}");
        assert!(third.ends_with(r#""events":[{"event":"hurt","amount":3}]}"#), "{third}");

        // Heartbeat nach 1 s ohne Aenderung.
        wait_ready(&d);
        std::thread::sleep(Duration::from_millis(1_050));
        d.tick(&snap);
        let fourth = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(fourth.contains(r#""seq":4,"#), "{fourth}");
    }

    #[test]
    fn global_entry_survives_panics() {
        // Ohne Token/Lumen passiert nichts; eine Panic im Glue schaltet nur den Mod ab.
        frame(|_| panic!("Glue-Fehler"));
        frame(|_| Snapshot::default());
        block_break("minecraft:stone");
        // Je nach Zeitpunkt wurde build gar nicht aufgerufen (Sender fehlt / Intervall);
        // wurde er aufgerufen, ist der Mod jetzt aus. Beides darf das Spiel nicht stoeren.
        let _ = active();
    }
}
