//! Request validation and recipient masking.

use std::collections::HashMap;
use std::str::FromStr;

use crate::templates::{Locale, Template};

const MAX_VAR_LEN: usize = 256;
const MAX_LINK_LEN: usize = 2048;
const MAX_EMAIL_LEN: usize = 254;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationError {
    pub code: &'static str,
    pub message: String,
}

impl ValidationError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

/// Validated send request.
#[derive(Debug, Clone)]
pub struct Valid {
    pub template: Template,
    pub locale: Locale,
    pub to: lettre::Address,
    pub vars: HashMap<String, String>,
}

pub fn validate(
    template: &str,
    to: &str,
    locale: Option<&str>,
    vars: HashMap<String, String>,
) -> Result<Valid, ValidationError> {
    let template = Template::parse(template).ok_or_else(|| {
        ValidationError::new("unknown_template", format!("unknown template '{template}'"))
    })?;
    let locale = match locale {
        None => Locale::De,
        Some(l) => Locale::parse(l)
            .ok_or_else(|| ValidationError::new("invalid_locale", "locale must be 'de' or 'en'"))?,
    };
    let to = validate_email(to)?;

    for key in vars.keys() {
        if !template.required_vars().contains(&key.as_str())
            && !template.optional_vars().contains(&key.as_str())
        {
            return Err(ValidationError::new(
                "unknown_var",
                format!(
                    "variable '{key}' is not used by template '{}'",
                    template.name()
                ),
            ));
        }
    }
    for key in template.required_vars() {
        match vars.get(*key) {
            Some(v) if !v.trim().is_empty() => {}
            _ => {
                return Err(ValidationError::new(
                    "missing_var",
                    format!("template '{}' requires variable '{key}'", template.name()),
                ));
            }
        }
    }
    for (key, value) in &vars {
        if value.chars().any(char::is_control) {
            return Err(ValidationError::new(
                "invalid_var",
                format!("variable '{key}' contains control characters"),
            ));
        }
        match key.as_str() {
            "link" => validate_link(value)?,
            "new_email" => {
                validate_email(value)?;
            }
            "state" if value != "enabled" && value != "disabled" => {
                return Err(ValidationError::new(
                    "invalid_var",
                    "variable 'state' must be 'enabled' or 'disabled'",
                ));
            }
            _ if value.chars().count() > MAX_VAR_LEN => {
                return Err(ValidationError::new(
                    "invalid_var",
                    format!("variable '{key}' is longer than {MAX_VAR_LEN} characters"),
                ));
            }
            _ => {}
        }
    }

    Ok(Valid {
        template,
        locale,
        to,
        vars,
    })
}

pub fn validate_email(s: &str) -> Result<lettre::Address, ValidationError> {
    let bad = || {
        ValidationError::new(
            "invalid_email",
            format!("'{s}' is not a valid email address"),
        )
    };
    if s.len() > MAX_EMAIL_LEN || s.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(bad());
    }
    let addr = lettre::Address::from_str(s).map_err(|_| bad())?;
    let domain = addr.domain();
    // Require a dotted hostname: no IP literals, no bare "localhost".
    if domain.starts_with('[')
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || addr.user().len() > 64
    {
        return Err(bad());
    }
    Ok(addr)
}

/// Links must be https. Plain http is allowed only for local development hosts.
fn validate_link(s: &str) -> Result<(), ValidationError> {
    let bad = |m: &str| ValidationError::new("invalid_link", m.to_owned());
    if s.len() > MAX_LINK_LEN {
        return Err(bad("link is too long"));
    }
    if s.chars()
        .any(|c| c.is_whitespace() || c == '"' || c == '<' || c == '>')
    {
        return Err(bad("link contains invalid characters"));
    }
    let rest = if let Some(r) = s.strip_prefix("https://") {
        r
    } else if let Some(r) = s.strip_prefix("http://") {
        let host = r.split(['/', '?', '#']).next().unwrap_or("");
        let host = host.rsplit_once(':').map_or(host, |(h, _)| h);
        if !(host == "localhost" || host == "127.0.0.1" || host.ends_with(".localhost")) {
            return Err(bad("link must use https (http only for localhost)"));
        }
        r
    } else {
        return Err(bad("link must start with https://"));
    };
    if rest.is_empty() || rest.starts_with('/') {
        return Err(bad("link has no host"));
    }
    Ok(())
}

/// Mask an address for the send log: `jona@gmail.com` -> `j***@gmail.com`.
pub fn mask_email(addr: &str) -> String {
    match addr.rsplit_once('@') {
        Some((local, domain)) => {
            let first: String = local.chars().take(1).collect();
            format!("{first}***@{domain}")
        }
        None => "***".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    }

    fn ok_verify() -> HashMap<String, String> {
        vars(&[
            ("username", "jona"),
            ("link", "https://lumen.example/v/abc"),
        ])
    }

    #[test]
    fn accepts_valid_request_and_defaults_locale() {
        let v = validate("verify_email", "jona@gmail.com", None, ok_verify()).unwrap();
        assert_eq!(v.template, Template::VerifyEmail);
        assert_eq!(v.locale, Locale::De);
        let v = validate("verify_email", "jona@gmail.com", Some("en"), ok_verify()).unwrap();
        assert_eq!(v.locale, Locale::En);
    }

    #[test]
    fn rejects_unknown_template_and_locale() {
        let e = validate("nope", "a@b.de", None, ok_verify()).unwrap_err();
        assert_eq!(e.code, "unknown_template");
        let e = validate("verify_email", "a@b.de", Some("fr"), ok_verify()).unwrap_err();
        assert_eq!(e.code, "invalid_locale");
    }

    #[test]
    fn rejects_bad_emails() {
        for bad in [
            "",
            "no-at",
            "a@b",
            "a@localhost",
            "a b@c.de",
            "a@[127.0.0.1]",
            "a@b.de\r\nBcc: x@y.de",
            "@b.de",
        ] {
            let e = validate("verify_email", bad, None, ok_verify()).unwrap_err();
            assert_eq!(e.code, "invalid_email", "{bad:?}");
        }
    }

    #[test]
    fn checks_required_unknown_and_invalid_vars() {
        let e = validate("verify_email", "a@b.de", None, vars(&[("username", "x")])).unwrap_err();
        assert_eq!(e.code, "missing_var");
        let e = validate(
            "new_device",
            "a@b.de",
            None,
            vars(&[
                ("username", "x"),
                ("device", "PC"),
                ("ip", "1.2.3.4"),
                ("time", " "),
            ]),
        )
        .unwrap_err();
        assert_eq!(e.code, "missing_var");
        let mut v = ok_verify();
        v.insert("foo".into(), "bar".into());
        assert_eq!(
            validate("verify_email", "a@b.de", None, v)
                .unwrap_err()
                .code,
            "unknown_var"
        );
        let mut v = ok_verify();
        v.insert("username".into(), "a\nb".into());
        assert_eq!(
            validate("verify_email", "a@b.de", None, v)
                .unwrap_err()
                .code,
            "invalid_var"
        );
        let mut v = ok_verify();
        v.insert("username".into(), "x".repeat(300));
        assert_eq!(
            validate("verify_email", "a@b.de", None, v)
                .unwrap_err()
                .code,
            "invalid_var"
        );
        let e = validate(
            "two_factor_changed",
            "a@b.de",
            None,
            vars(&[("username", "x"), ("state", "maybe"), ("time", "now")]),
        )
        .unwrap_err();
        assert_eq!(e.code, "invalid_var");
    }

    #[test]
    fn checks_links() {
        for (link, ok) in [
            ("https://lumen.example/v?t=1", true),
            ("http://localhost:5173/verify?t=1", true),
            ("http://127.0.0.1/x", true),
            ("http://lumen.example/x", false),
            ("javascript:alert(1)", false),
            ("https://", false),
            ("https:///path", false),
            ("https://a.de/\"onmouseover=x", false),
        ] {
            let v = vars(&[("username", "jona"), ("link", link)]);
            let r = validate("verify_email", "a@b.de", None, v);
            assert_eq!(r.is_ok(), ok, "{link}");
            if !ok {
                assert_eq!(r.unwrap_err().code, "invalid_link");
            }
        }
    }

    #[test]
    fn masks_recipients() {
        assert_eq!(mask_email("jona@gmail.com"), "j***@gmail.com");
        assert_eq!(mask_email("j@gmail.com"), "j***@gmail.com");
        assert_eq!(mask_email("ärger@web.de"), "ä***@web.de");
        assert_eq!(mask_email("garbage"), "***");
    }
}
