//! Minimaler JSON-Schreiber, gleiches Zahlenformat wie der Fabric-Mod (`Json.java`):
//! hoechstens 3 Nachkommastellen, ganze Zahlen ohne ".0", NaN/Infinity als `null`.

use std::fmt::Write as _;

/// Schreibt eine Zahl wie `Json.number` im Fabric-Mod.
pub fn number(out: &mut String, d: f64) {
    if !d.is_finite() {
        out.push_str("null");
        return;
    }
    let r = (d * 1000.0).round() / 1000.0;
    if r == r.trunc() && r.abs() < 1e15 {
        let _ = write!(out, "{}", r as i64);
        return;
    }
    let s = format!("{r:.3}");
    let t = s.trim_end_matches('0').trim_end_matches('.');
    out.push_str(t);
}

pub fn float(out: &mut String, f: f32) {
    number(out, f64::from(f));
}

pub fn int(out: &mut String, i: i64) {
    let _ = write!(out, "{i}");
}

pub fn boolean(out: &mut String, b: bool) {
    out.push_str(if b { "true" } else { "false" });
}

pub fn string(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

pub fn opt_string(out: &mut String, s: Option<&str>) {
    match s {
        Some(s) => string(out, s),
        None => out.push_str("null"),
    }
}

/// Kleiner Objekt-Baustein: `{"a":1,"b":2}`.
pub struct Obj<'a> {
    out: &'a mut String,
    first: bool,
}

impl<'a> Obj<'a> {
    pub fn new(out: &'a mut String) -> Self {
        out.push('{');
        Obj { out, first: true }
    }
    /// Schreibt den Schluessel und gibt den Puffer fuer den Wert zurueck.
    pub fn key(&mut self, k: &str) -> &mut String {
        if !self.first {
            self.out.push(',');
        }
        self.first = false;
        string(self.out, k);
        self.out.push(':');
        self.out
    }
    pub fn str(&mut self, k: &str, v: &str) {
        string(self.key(k), v);
    }
    pub fn opt_str(&mut self, k: &str, v: Option<&str>) {
        opt_string(self.key(k), v);
    }
    pub fn int(&mut self, k: &str, v: i64) {
        int(self.key(k), v);
    }
    pub fn float(&mut self, k: &str, v: f32) {
        float(self.key(k), v);
    }
    pub fn num(&mut self, k: &str, v: f64) {
        number(self.key(k), v);
    }
    pub fn bool(&mut self, k: &str, v: bool) {
        boolean(self.key(k), v);
    }
    pub fn null(&mut self, k: &str) {
        self.key(k).push_str("null");
    }
    pub fn end(self) {
        self.out.push('}');
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(d: f64) -> String {
        let mut s = String::new();
        number(&mut s, d);
        s
    }

    #[test]
    fn numbers_like_the_fabric_mod() {
        assert_eq!(n(20.0), "20");
        assert_eq!(n(-3.0), "-3");
        assert_eq!(n(0.0), "0");
        assert_eq!(n(19.5), "19.5");
        assert_eq!(n(0.123456), "0.123");
        assert_eq!(n(0.1), "0.1");
        assert_eq!(n(f64::NAN), "null");
        assert_eq!(n(f64::INFINITY), "null");
        // f32 -> f64 wie Java (float)0.37 -> 0.37
        let mut s = String::new();
        float(&mut s, 0.37);
        assert_eq!(s, "0.37");
        let mut s = String::new();
        float(&mut s, 1.0e-4);
        assert_eq!(s, "0");
    }

    #[test]
    fn strings_are_escaped() {
        let mut s = String::new();
        string(&mut s, "a\"b\\c\nd\u{1}é");
        assert_eq!(s, "\"a\\\"b\\\\c\\nd\\u0001é\"");
    }

    #[test]
    fn objects() {
        let mut s = String::new();
        let mut o = Obj::new(&mut s);
        o.str("event", "hurt");
        o.float("amount", 2.5);
        o.null("x");
        o.end();
        assert_eq!(s, r#"{"event":"hurt","amount":2.5,"x":null}"#);
    }
}
