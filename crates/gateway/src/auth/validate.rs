//! Input validation for account fields.

use crate::error::ApiError;

use super::password;

/// Trims and lowercases an email address and checks its rough shape.
pub fn normalize_email(raw: &str) -> Option<String> {
    let email = raw.trim().to_lowercase();
    if email.len() < 3 || email.len() > 254 || email.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let (local, domain) = email.rsplit_once('@')?;
    let domain_ok = domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains("..")
        && !domain.contains('@');
    (!local.is_empty() && local.len() <= 64 && domain_ok).then_some(email)
}

pub fn email(raw: &str) -> Result<String, ApiError> {
    normalize_email(raw)
        .ok_or_else(|| ApiError::bad_request("invalid_email", "Bitte gib eine gültige E-Mail-Adresse ein."))
}

pub fn username(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim();
    let ok = (3..=32).contains(&name.len())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.');
    if ok {
        Ok(name.to_owned())
    } else {
        Err(ApiError::bad_request(
            "invalid_username",
            "Der Benutzername muss 3–32 Zeichen lang sein und darf nur Buchstaben, Ziffern, _ und . enthalten.",
        ))
    }
}

pub fn new_password(pw: &str) -> Result<(), ApiError> {
    let len = pw.chars().count();
    if len < password::MIN_LEN {
        Err(ApiError::bad_request("password_too_short", "Das Passwort muss mindestens 10 Zeichen lang sein."))
    } else if len > password::MAX_LEN {
        Err(ApiError::bad_request("password_too_long", "Das Passwort darf höchstens 256 Zeichen lang sein."))
    } else {
        Ok(())
    }
}

/// Control characters plus invisible formatting ones (zero-width space, bidi overrides, BOM, soft
/// hyphen) that would let a name look blank or reversed. ZWJ/ZWNJ stay: emoji and some scripts need them.
pub fn is_hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{00AD}' | '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

/// Device names are free text from the client; keep them short and printable.
pub fn device_name(raw: Option<&str>) -> String {
    let name: String = raw.unwrap_or("").chars().filter(|c| !c.is_control()).take(64).collect();
    let name = name.trim();
    if name.is_empty() { "Unbekanntes Gerät".into() } else { name.into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_chars() {
        assert!(is_hidden('\u{200B}') && is_hidden('\u{202E}') && is_hidden('\n'));
        assert!(!is_hidden('\u{200D}') && !is_hidden('a') && !is_hidden('ä'));
    }

    #[test]
    fn emails() {
        assert_eq!(normalize_email("  Jona@Example.ORG ").as_deref(), Some("jona@example.org"));
        assert!(normalize_email("no-at-sign").is_none());
        assert!(normalize_email("a@b").is_none());
        assert!(normalize_email("a b@c.de").is_none());
        assert!(normalize_email("@c.de").is_none());
    }

    #[test]
    fn usernames() {
        assert!(username("jo_na.42").is_ok());
        assert!(username("jo").is_err());
        assert!(username("jona!").is_err());
        assert!(username(&"a".repeat(33)).is_err());
    }
}
