//! HTTP-POST an Lumen auf einem eigenen Thread (wie `LumenSender.java`).
//!
//! Der Spiel-Thread ruft nur [`Sender::try_send`] auf; das kehrt sofort zurueck. Hoechstens eine
//! Anfrage gleichzeitig. Verbindung nur zu der beim Start uebergebenen Adresse (127.0.0.1:47823).

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use crate::Config;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const BACKOFF_MS: u64 = 5_000;
pub const TOKEN_RETRY_MS: u64 = 10_000;
pub const CONFIG_RELOAD_MS: u64 = 2_000;
pub const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
pub const REQUEST_TIMEOUT: Duration = Duration::from_millis(1_000);
pub const PATH: &str = "/minecraft/state";

/// Monotone Millisekunden seit dem ersten Aufruf.
pub fn mono_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// `~/.config/Lumen/minecraft-token` ($XDG_CONFIG_HOME beachtet), Windows `%APPDATA%\Lumen`,
/// macOS `~/Library/Application Support/Lumen`.
pub fn token_path() -> Option<PathBuf> {
    let nonblank = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty() && !v.to_string_lossy().trim().is_empty());
    let home = nonblank("HOME").or_else(|| nonblank("USERPROFILE")).map(PathBuf::from);
    let base = if cfg!(windows) {
        nonblank("APPDATA")
            .map(PathBuf::from)
            .or_else(|| home.map(|h| h.join("AppData").join("Roaming")))?
    } else if cfg!(target_os = "macos") {
        home?.join("Library").join("Application Support")
    } else {
        nonblank("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| home.map(|h| h.join(".config")))?
    };
    Some(base.join("Lumen").join("minecraft-token"))
}

/// Liest und prueft das Token: getrimmt, hoechstens 4 KiB, nur druckbares ASCII ohne Leerzeichen.
pub fn read_token(path: &std::path::Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 4096 {
        return None;
    }
    let raw = std::fs::read(path).ok()?;
    let text = std::str::from_utf8(&raw).ok()?;
    let t = text.trim();
    if t.is_empty() || !t.bytes().all(|b| (0x21..0x7f).contains(&b)) {
        return None;
    }
    Some(t.to_owned())
}

struct Shared {
    addr: SocketAddr,
    token_path: Option<PathBuf>,
    config_path: Option<PathBuf>,
    enabled: AtomicBool,
    rate_hz: AtomicU32,
    slot: Mutex<Option<String>>,
    wake: Condvar,
    in_flight: AtomicBool,
    has_token: AtomicBool,
    backoff_until: AtomicU64,
    stop: AtomicBool,
}

pub struct Sender {
    shared: Arc<Shared>,
}

impl Drop for Sender {
    fn drop(&mut self) {
        self.shared.stop.store(true, Ordering::SeqCst);
        self.shared.wake.notify_all();
    }
}

/// Ergebnis einer Anfrage.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Status(u16),
    Failed,
}

impl Sender {
    /// Startet den Sende-Thread. None, wenn das nicht geht (der Mod bleibt dann still).
    /// `config_path`: `config/lumenlicht.json`, wird auf dem Sende-Thread alle 2 s gelesen.
    pub fn start(
        addr: SocketAddr,
        token_path: Option<PathBuf>,
        config_path: Option<PathBuf>,
    ) -> Option<Sender> {
        let defaults = Config::default();
        let shared = Arc::new(Shared {
            addr,
            token_path,
            config_path,
            enabled: AtomicBool::new(defaults.enabled),
            rate_hz: AtomicU32::new(defaults.rate_hz),
            slot: Mutex::new(None),
            wake: Condvar::new(),
            in_flight: AtomicBool::new(false),
            has_token: AtomicBool::new(false),
            backoff_until: AtomicU64::new(0),
            stop: AtomicBool::new(false),
        });
        let worker = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("LumenLicht-Sender".into())
            .stack_size(256 * 1024)
            .spawn(move || run(&worker))
            .ok()?;
        Some(Sender { shared })
    }

    /// Kein Token oder Lumen im Backoff: der Aufrufer verwirft dann seine Events.
    pub fn backing_off(&self, now: u64) -> bool {
        !self.shared.has_token.load(Ordering::SeqCst)
            || now < self.shared.backoff_until.load(Ordering::SeqCst)
    }

    /// Token da, kein Backoff, keine Anfrage unterwegs.
    pub fn ready(&self, now: u64) -> bool {
        !self.backing_off(now) && !self.shared.in_flight.load(Ordering::SeqCst)
    }

    /// Uebergibt `body` an den Sende-Thread. false (ohne zu blockieren), wenn gerade nicht
    /// gesendet werden kann.
    pub fn try_send(&self, body: String) -> bool {
        if self.backing_off(mono_ms()) {
            return false;
        }
        if self
            .shared
            .in_flight
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return false;
        }
        match self.shared.slot.try_lock() {
            Ok(mut slot) => {
                *slot = Some(body);
                drop(slot);
                self.shared.wake.notify_one();
                true
            }
            Err(_) => {
                self.shared.in_flight.store(false, Ordering::SeqCst);
                false
            }
        }
    }

    /// Aktuelle Einstellungen aus `config/lumenlicht.json` (oder Standard).
    pub fn config(&self) -> Config {
        Config {
            enabled: self.shared.enabled.load(Ordering::Relaxed),
            rate_hz: self.shared.rate_hz.load(Ordering::Relaxed),
        }
    }

    pub fn in_flight(&self) -> bool {
        self.shared.in_flight.load(Ordering::SeqCst)
    }
}

fn run(s: &Shared) {
    let mut token: Option<String> = None;
    let mut next_token_try = 0u64;
    let mut next_config = 0u64;
    loop {
        if s.stop.load(Ordering::SeqCst) {
            return;
        }
        let now = mono_ms();
        if now >= next_config {
            next_config = now + CONFIG_RELOAD_MS;
            if let Some(path) = &s.config_path {
                let c = Config::load_from(path);
                s.enabled.store(c.enabled, Ordering::Relaxed);
                s.rate_hz.store(c.rate_hz, Ordering::Relaxed);
            }
        }
        if token.is_none() && now >= next_token_try {
            token = s.token_path.as_deref().and_then(read_token);
            s.has_token.store(token.is_some(), Ordering::SeqCst);
            if token.is_none() {
                next_token_try = now + TOKEN_RETRY_MS;
            }
        }

        // Auf Arbeit warten (oder auf den naechsten Token-Versuch).
        let job = {
            let Ok(mut slot) = s.slot.lock() else { return };
            if slot.is_none() && !s.stop.load(Ordering::SeqCst) {
                let mut wait = next_config.saturating_sub(mono_ms()).clamp(1, CONFIG_RELOAD_MS);
                if token.is_none() {
                    wait = wait.min(next_token_try.saturating_sub(mono_ms()).max(1));
                }
                match s.wake.wait_timeout(slot, Duration::from_millis(wait)) {
                    Ok((g, _)) => slot = g,
                    Err(_) => return,
                }
            }
            slot.take()
        };
        let Some(body) = job else { continue };

        let outcome = match &token {
            Some(t) => post(s.addr, t, &body),
            None => Outcome::Failed,
        };
        match outcome {
            Outcome::Status(401 | 403) => {
                // Token falsch/veraltet: neu einlesen, 5 s Pause.
                token = None;
                s.has_token.store(false, Ordering::SeqCst);
                next_token_try = 0;
                s.backoff_until.store(mono_ms() + BACKOFF_MS, Ordering::SeqCst);
            }
            Outcome::Status(code) if code >= 400 => {
                s.backoff_until.store(mono_ms() + BACKOFF_MS, Ordering::SeqCst);
            }
            Outcome::Status(_) => {}
            Outcome::Failed => {
                s.backoff_until.store(mono_ms() + BACKOFF_MS, Ordering::SeqCst);
            }
        }
        s.in_flight.store(false, Ordering::SeqCst);
    }
}

fn left(deadline: Instant) -> Duration {
    deadline
        .saturating_duration_since(Instant::now())
        .max(Duration::from_millis(1))
}

/// Ein HTTP/1.1-POST, `Connection: close`. Liefert den Statuscode.
pub fn post(addr: SocketAddr, token: &str, body: &str) -> Outcome {
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) else {
        return Outcome::Failed;
    };
    let _ = stream.set_nodelay(true);
    let head = format!(
        "POST {PATH} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nX-Lumen-Token: {token}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let mut req = head.into_bytes();
    req.extend_from_slice(body.as_bytes());
    if stream.set_write_timeout(Some(left(deadline))).is_err() || stream.write_all(&req).is_err() {
        return Outcome::Failed;
    }
    let _ = stream.flush();

    let mut buf = [0u8; 512];
    let mut len = 0;
    loop {
        if Instant::now() >= deadline || stream.set_read_timeout(Some(left(deadline))).is_err() {
            return Outcome::Failed;
        }
        match stream.read(&mut buf[len..]) {
            Ok(0) => break,
            Ok(n) => {
                len += n;
                if buf[..len].windows(2).any(|w| w == b"\r\n") || len == buf.len() {
                    break;
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => return Outcome::Failed,
        }
    }
    parse_status(&buf[..len]).map_or(Outcome::Failed, Outcome::Status)
}

fn parse_status(head: &[u8]) -> Option<u16> {
    let line = head.split(|&b| b == b'\r' || b == b'\n').next()?;
    let line = std::str::from_utf8(line).ok()?;
    let mut parts = line.split(' ');
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    let code: u16 = parts.next()?.parse().ok()?;
    (100..600).contains(&code).then_some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;

    struct Req {
        head: String,
        body: String,
    }

    /// Mini-Server auf einem freien Port; antwortet der Reihe nach mit `codes`.
    fn mock(codes: Vec<u16>) -> (SocketAddr, mpsc::Receiver<Req>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for code in codes {
                let Ok((mut c, _)) = l.accept() else { return };
                c.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                let mut data = Vec::new();
                let mut buf = [0u8; 4096];
                let (head, body) = loop {
                    let n = c.read(&mut buf).unwrap();
                    data.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&data).to_string();
                    if let Some(i) = text.find("\r\n\r\n") {
                        let head = text[..i].to_string();
                        let cl: usize = head
                            .lines()
                            .find_map(|l| l.strip_prefix("Content-Length: "))
                            .unwrap()
                            .parse()
                            .unwrap();
                        if data.len() >= i + 4 + cl {
                            break (head, text[i + 4..i + 4 + cl].to_string());
                        }
                    }
                };
                let _ = write!(c, "HTTP/1.1 {code} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                tx.send(Req { head, body }).unwrap();
            }
        });
        (addr, rx)
    }

    fn token_file(name: &str, content: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("lumen-licht-test-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("minecraft-token");
        std::fs::write(&p, content).unwrap();
        p
    }

    fn wait_until(mut f: impl FnMut() -> bool) -> bool {
        let end = Instant::now() + Duration::from_secs(3);
        while Instant::now() < end {
            if f() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        false
    }

    #[test]
    fn token_validation() {
        assert_eq!(read_token(&token_file("ok", "  abc123\n")), Some("abc123".into()));
        assert_eq!(read_token(&token_file("space", "ab c")), None);
        assert_eq!(read_token(&token_file("empty", "\n")), None);
        assert_eq!(read_token(&token_file("big", &"a".repeat(4097))), None);
        assert_eq!(read_token(&token_file("max", &"a".repeat(4096))).map(|t| t.len()), Some(4096));
        assert_eq!(read_token(std::path::Path::new("/nonexistent/lumen/token")), None);
    }

    #[test]
    fn status_parsing() {
        assert_eq!(parse_status(b"HTTP/1.1 204 No Content\r\n"), Some(204));
        assert_eq!(parse_status(b"HTTP/1.0 401 Unauthorized\r\n"), Some(401));
        assert_eq!(parse_status(b"garbage"), None);
    }

    #[test]
    fn sends_post_with_token_and_body() {
        let (addr, rx) = mock(vec![204]);
        let s = Sender::start(addr, Some(token_file("send", "tok-1\n")), None).unwrap();
        assert!(wait_until(|| s.ready(mono_ms())), "Token wird gelesen");
        assert!(s.try_send(r#"{"v":1}"#.into()));
        let r = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(r.head.starts_with("POST /minecraft/state HTTP/1.1\r\n"), "{}", r.head);
        assert!(r.head.contains("\r\nX-Lumen-Token: tok-1"));
        assert!(r.head.contains("\r\nContent-Type: application/json"));
        assert_eq!(r.body, r#"{"v":1}"#);
        assert!(wait_until(|| !s.in_flight()));
        assert!(!s.backing_off(mono_ms()), "204 ist ok");
    }

    #[test]
    fn only_one_request_in_flight() {
        // Listener, der nie antwortet: die Anfrage haengt bis zum Timeout (1 s).
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let s = Sender::start(addr, Some(token_file("flight", "t")), None).unwrap();
        assert!(wait_until(|| s.ready(mono_ms())));
        assert!(s.try_send("a".into()));
        assert!(!s.try_send("b".into()), "zweite Anfrage wird abgelehnt");
        drop(l);
    }

    #[test]
    fn unauthorized_rereads_token_and_backs_off() {
        let (addr, rx) = mock(vec![401]);
        let path = token_file("401", "alt");
        let s = Sender::start(addr, Some(path.clone()), None).unwrap();
        assert!(wait_until(|| s.ready(mono_ms())));
        std::fs::write(&path, "neu").unwrap();
        assert!(s.try_send("x".into()));
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(wait_until(|| !s.in_flight()));
        assert!(s.backing_off(mono_ms()), "Pause nach 401");
        assert!(!s.try_send("y".into()));
        // Das Token wurde sofort neu gelesen (Backoff laeuft aber weiter).
        assert!(wait_until(|| s.shared.has_token.load(Ordering::SeqCst)));
        assert!(s.shared.backoff_until.load(Ordering::SeqCst) > mono_ms() + 3_000);
    }

    #[test]
    fn unreachable_backs_off() {
        // Freien Port holen und sofort wieder freigeben -> Verbindung wird abgelehnt.
        let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let s = Sender::start(addr, Some(token_file("refused", "t")), None).unwrap();
        assert!(wait_until(|| s.ready(mono_ms())));
        assert!(s.try_send("x".into()));
        assert!(wait_until(|| !s.in_flight()));
        assert!(s.backing_off(mono_ms()));
    }

    #[test]
    fn server_error_backs_off() {
        let (addr, rx) = mock(vec![500]);
        let s = Sender::start(addr, Some(token_file("500", "t")), None).unwrap();
        assert!(wait_until(|| s.ready(mono_ms())));
        assert!(s.try_send("x".into()));
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(wait_until(|| !s.in_flight()));
        assert!(s.backing_off(mono_ms()));
    }

    #[test]
    fn missing_token_means_backing_off() {
        let addr = "127.0.0.1:9".parse().unwrap();
        let s = Sender::start(addr, Some(PathBuf::from("/nonexistent/lumen/minecraft-token")), None).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        assert!(s.backing_off(mono_ms()));
        assert!(!s.try_send("x".into()));
    }
}
