//! Mail templates: one shared HTML/text layout (minijinja, embedded at compile time)
//! filled with per-template, per-locale content built in Rust.
//!
//! Variables are inserted into plain strings here; the HTML layout auto-escapes every
//! value (template name ends in `.html`), the text layout does not escape. That way each
//! variable is escaped exactly once in HTML and stays readable in the text part.

use std::collections::HashMap;
use std::sync::OnceLock;

use minijinja::Environment;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Template {
    VerifyEmail,
    PasswordReset,
    PasswordChanged,
    EmailChangedOld,
    EmailChangedNew,
    NewDevice,
    AccountDeletion,
    TwoFactorChanged,
}

impl Template {
    pub const ALL: [Template; 8] = [
        Template::VerifyEmail,
        Template::PasswordReset,
        Template::PasswordChanged,
        Template::EmailChangedOld,
        Template::EmailChangedNew,
        Template::NewDevice,
        Template::AccountDeletion,
        Template::TwoFactorChanged,
    ];

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|t| t.name() == s)
    }

    pub fn name(self) -> &'static str {
        match self {
            Template::VerifyEmail => "verify_email",
            Template::PasswordReset => "password_reset",
            Template::PasswordChanged => "password_changed",
            Template::EmailChangedOld => "email_changed_old",
            Template::EmailChangedNew => "email_changed_new",
            Template::NewDevice => "new_device",
            Template::AccountDeletion => "account_deletion",
            Template::TwoFactorChanged => "two_factor_changed",
        }
    }

    /// Variables that must be present (and non-empty).
    pub fn required_vars(self) -> &'static [&'static str] {
        match self {
            Template::VerifyEmail => &["username", "link"],
            Template::PasswordReset => &["username", "link"],
            Template::PasswordChanged => &["username", "time"],
            Template::EmailChangedOld => &["username", "new_email", "link"],
            Template::EmailChangedNew => &["username", "link"],
            Template::NewDevice => &["username", "device", "ip", "time"],
            Template::AccountDeletion => &["username", "date", "link"],
            Template::TwoFactorChanged => &["username", "state", "time"],
        }
    }

    /// Variables that may be present. For security notices `link` is the
    /// "Das war ich nicht" / "secure my account" link.
    pub fn optional_vars(self) -> &'static [&'static str] {
        match self {
            Template::PasswordChanged | Template::NewDevice | Template::TwoFactorChanged => {
                &["link"]
            }
            _ => &[],
        }
    }

    /// Security-relevant notices get the "Das war ich nicht" box.
    pub fn is_security(self) -> bool {
        !matches!(
            self,
            Template::VerifyEmail | Template::PasswordReset | Template::EmailChangedNew
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    De,
    En,
}

impl Locale {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "de" => Some(Locale::De),
            "en" => Some(Locale::En),
            _ => None,
        }
    }

    fn code(self) -> &'static str {
        match self {
            Locale::De => "de",
            Locale::En => "en",
        }
    }
}

/// A fully rendered mail, ready to hand to a transport.
#[derive(Debug, Clone)]
pub struct Rendered {
    pub subject: String,
    pub html: String,
    pub text: String,
}

#[derive(Serialize)]
struct Detail {
    label: String,
    value: String,
}

#[derive(Serialize)]
struct Button {
    label: String,
    url: String,
}

#[derive(Serialize)]
struct Security {
    title: String,
    text: String,
    label: String,
    url: Option<String>,
}

#[derive(Serialize)]
struct Ctx {
    lang: &'static str,
    subject: String,
    brand: &'static str,
    heading: String,
    paragraphs: Vec<String>,
    details: Vec<Detail>,
    button: Option<Button>,
    link_hint: &'static str,
    security: Option<Security>,
    footer: String,
}

fn env() -> &'static Environment<'static> {
    static ENV: OnceLock<Environment<'static>> = OnceLock::new();
    ENV.get_or_init(|| {
        let mut env = Environment::new();
        // Escape only what HTML needs (& < > " '). minijinja's default also escapes `/`,
        // which is valid but makes links in hrefs harder to read for some clients/scanners.
        env.set_formatter(|out, state, value| {
            if matches!(state.auto_escape(), minijinja::AutoEscape::Html) && !value.is_safe() {
                let s = value.to_string();
                let mut buf = String::with_capacity(s.len());
                for c in s.chars() {
                    match c {
                        '&' => buf.push_str("&amp;"),
                        '<' => buf.push_str("&lt;"),
                        '>' => buf.push_str("&gt;"),
                        '"' => buf.push_str("&quot;"),
                        '\'' => buf.push_str("&#39;"),
                        c => buf.push(c),
                    }
                }
                out.write_str(&buf).map_err(minijinja::Error::from)
            } else {
                minijinja::escape_formatter(out, state, value)
            }
        });
        env.add_template("layout.html", include_str!("../templates/layout.html"))
            .expect("layout.html must compile");
        env.add_template("layout.txt", include_str!("../templates/layout.txt"))
            .expect("layout.txt must compile");
        env
    })
}

/// Render a template. `vars` must already be validated (see `validate`).
pub fn render(
    template: Template,
    locale: Locale,
    vars: &HashMap<String, String>,
) -> Result<Rendered, minijinja::Error> {
    let ctx = build(template, locale, vars);
    let env = env();
    let value = minijinja::Value::from(minijinja::value::Serde(&ctx));
    let html = env.get_template("layout.html")?.render(&value)?;
    let text = env.get_template("layout.txt")?.render(&value)?;
    Ok(Rendered {
        subject: ctx.subject,
        html,
        text,
    })
}

fn build(template: Template, locale: Locale, vars: &HashMap<String, String>) -> Ctx {
    let v = |k: &str| vars.get(k).cloned().unwrap_or_default();
    let link = vars.get("link").cloned().filter(|s| !s.is_empty());
    let user = v("username");
    let de = locale == Locale::De;

    let detail = |label: &str, value: String| Detail {
        label: label.to_owned(),
        value,
    };
    let button = |label: &str, url: Option<String>| {
        url.map(|url| Button {
            label: label.to_owned(),
            url,
        })
    };

    let greeting = if de {
        format!("Hallo {user},")
    } else {
        format!("Hi {user},")
    };

    // (subject, heading, paragraphs, details, button, footer reason)
    let (subject, heading, mut paragraphs, details, button, reason): (
        &str,
        &str,
        Vec<String>,
        Vec<Detail>,
        Option<Button>,
        &str,
    ) = match (template, de) {
        (Template::VerifyEmail, true) => (
            "Bestätige deine E-Mail-Adresse",
            "Willkommen bei Lumen!",
            vec![
                "schön, dass du da bist. Bitte bestätige deine E-Mail-Adresse, damit dein Account aktiviert wird.".into(),
            ],
            vec![],
            button("E-Mail bestätigen", link),
            "Du bekommst diese Mail, weil mit dieser Adresse ein Lumen-Account erstellt wurde.",
        ),
        (Template::VerifyEmail, false) => (
            "Confirm your email address",
            "Welcome to Lumen!",
            vec!["great to have you. Please confirm your email address to activate your account.".into()],
            vec![],
            button("Confirm email", link),
            "You are receiving this email because a Lumen account was created with this address.",
        ),
        (Template::PasswordReset, true) => (
            "Passwort zurücksetzen",
            "Neues Passwort festlegen",
            vec![
                "jemand (hoffentlich du) möchte das Passwort für deinen Lumen-Account zurücksetzen.".into(),
                "Der Link ist 30 Minuten gültig und kann nur einmal benutzt werden. Danach werden alle anderen Sitzungen abgemeldet.".into(),
            ],
            vec![],
            button("Passwort zurücksetzen", link),
            "Du bekommst diese Mail, weil für deinen Lumen-Account ein neues Passwort angefordert wurde.",
        ),
        (Template::PasswordReset, false) => (
            "Reset your password",
            "Choose a new password",
            vec![
                "someone (hopefully you) asked to reset the password of your Lumen account.".into(),
                "The link is valid for 30 minutes and can only be used once. All other sessions will be signed out afterwards.".into(),
            ],
            vec![],
            button("Reset password", link),
            "You are receiving this email because a password reset was requested for your Lumen account.",
        ),
        (Template::PasswordChanged, true) => (
            "Dein Passwort wurde geändert",
            "Passwort geändert",
            vec!["das Passwort deines Lumen-Accounts wurde gerade geändert.".into()],
            vec![detail("Zeitpunkt", v("time"))],
            None,
            "Du bekommst diese Mail, weil das Passwort deines Lumen-Accounts geändert wurde.",
        ),
        (Template::PasswordChanged, false) => (
            "Your password was changed",
            "Password changed",
            vec!["the password of your Lumen account was just changed.".into()],
            vec![detail("Time", v("time"))],
            None,
            "You are receiving this email because the password of your Lumen account was changed.",
        ),
        (Template::EmailChangedOld, true) => (
            "Deine E-Mail-Adresse wird geändert",
            "E-Mail-Adresse geändert",
            vec!["für deinen Lumen-Account wurde eine neue E-Mail-Adresse eingetragen. Künftige Mails gehen an die neue Adresse.".into()],
            vec![detail("Neue Adresse", v("new_email"))],
            None,
            "Du bekommst diese Mail, weil sie an die bisherige Adresse deines Lumen-Accounts geht.",
        ),
        (Template::EmailChangedOld, false) => (
            "Your email address is being changed",
            "Email address changed",
            vec!["a new email address was set for your Lumen account. Future emails will go to the new address.".into()],
            vec![detail("New address", v("new_email"))],
            None,
            "You are receiving this email because it is the previous address of your Lumen account.",
        ),
        (Template::EmailChangedNew, true) => (
            "Bestätige deine neue E-Mail-Adresse",
            "Neue E-Mail-Adresse bestätigen",
            vec!["bitte bestätige, dass diese Adresse künftig zu deinem Lumen-Account gehören soll.".into()],
            vec![],
            button("Adresse bestätigen", link),
            "Du bekommst diese Mail, weil diese Adresse für einen Lumen-Account eingetragen wurde.",
        ),
        (Template::EmailChangedNew, false) => (
            "Confirm your new email address",
            "Confirm new email address",
            vec!["please confirm that this address should belong to your Lumen account from now on.".into()],
            vec![],
            button("Confirm address", link),
            "You are receiving this email because this address was entered for a Lumen account.",
        ),
        (Template::NewDevice, true) => (
            "Neue Anmeldung bei Lumen",
            "Anmeldung von einem neuen Gerät",
            vec!["dein Lumen-Account wurde gerade auf einem Gerät benutzt, das wir noch nicht kannten.".into()],
            vec![
                detail("Gerät", v("device")),
                detail("IP-Adresse", v("ip")),
                detail("Zeitpunkt", v("time")),
            ],
            None,
            "Du bekommst diese Mail, weil sich jemand mit deinem Lumen-Account angemeldet hat.",
        ),
        (Template::NewDevice, false) => (
            "New sign-in to Lumen",
            "Sign-in from a new device",
            vec!["your Lumen account was just used on a device we haven't seen before.".into()],
            vec![
                detail("Device", v("device")),
                detail("IP address", v("ip")),
                detail("Time", v("time")),
            ],
            None,
            "You are receiving this email because someone signed in to your Lumen account.",
        ),
        (Template::AccountDeletion, true) => (
            "Dein Account wird gelöscht",
            "Account-Löschung angefordert",
            vec![
                "du hast die Löschung deines Lumen-Accounts angefordert. Nach Ablauf der Wartefrist werden dein Account und deine Daten endgültig gelöscht.".into(),
                "Bis dahin kannst du die Löschung jederzeit rückgängig machen.".into(),
            ],
            vec![detail("Endgültige Löschung am", v("date"))],
            button("Löschung abbrechen", link.clone()),
            "Du bekommst diese Mail, weil für deinen Lumen-Account eine Löschung angefordert wurde.",
        ),
        (Template::AccountDeletion, false) => (
            "Your account will be deleted",
            "Account deletion requested",
            vec![
                "you requested the deletion of your Lumen account. After the waiting period your account and data will be permanently deleted.".into(),
                "Until then you can cancel the deletion at any time.".into(),
            ],
            vec![detail("Permanent deletion on", v("date"))],
            button("Cancel deletion", link.clone()),
            "You are receiving this email because a deletion was requested for your Lumen account.",
        ),
        (Template::TwoFactorChanged, true) => {
            let on = v("state") == "enabled";
            (
                if on {
                    "Zwei-Faktor-Anmeldung aktiviert"
                } else {
                    "Zwei-Faktor-Anmeldung deaktiviert"
                },
                if on { "2FA ist jetzt an" } else { "2FA ist jetzt aus" },
                vec![if on {
                    "für deinen Lumen-Account ist die Zwei-Faktor-Anmeldung jetzt aktiviert. Bewahre deine Backup-Codes sicher auf.".into()
                } else {
                    "für deinen Lumen-Account wurde die Zwei-Faktor-Anmeldung deaktiviert. Dein Account ist dadurch weniger geschützt.".into()
                }],
                vec![detail("Zeitpunkt", v("time"))],
                None,
                "Du bekommst diese Mail, weil die Sicherheitseinstellungen deines Lumen-Accounts geändert wurden.",
            )
        }
        (Template::TwoFactorChanged, false) => {
            let on = v("state") == "enabled";
            (
                if on {
                    "Two-factor authentication enabled"
                } else {
                    "Two-factor authentication disabled"
                },
                if on { "2FA is now on" } else { "2FA is now off" },
                vec![if on {
                    "two-factor authentication is now enabled for your Lumen account. Keep your backup codes somewhere safe.".into()
                } else {
                    "two-factor authentication was disabled for your Lumen account. Your account is less protected now.".into()
                }],
                vec![detail("Time", v("time"))],
                None,
                "You are receiving this email because the security settings of your Lumen account were changed.",
            )
        }
    };

    paragraphs.insert(0, greeting);

    // Security notices: "Das war ich nicht" box. The account deletion mail already uses
    // `link` for its main button, so its box has no extra link.
    let security = template.is_security().then(|| {
        let url = if template == Template::AccountDeletion {
            None
        } else {
            vars.get("link").cloned().filter(|s| !s.is_empty())
        };
        if de {
            Security {
                title: "Das war ich nicht".into(),
                text: "Falls du das nicht warst, ändere sofort dein Passwort und melde alle Geräte ab.".into(),
                label: "Account sichern".into(),
                url,
            }
        } else {
            Security {
                title: "This wasn't me".into(),
                text: "If this wasn't you, change your password right away and sign out all devices.".into(),
                label: "Secure my account".into(),
                url,
            }
        }
    });

    let footer = if template.is_security() {
        reason.to_owned()
    } else if de {
        format!("{reason} Falls du das nicht warst, ignoriere sie einfach.")
    } else {
        format!("{reason} If this wasn't you, simply ignore it.")
    };

    Ctx {
        lang: locale.code(),
        subject: subject.to_owned(),
        brand: if de {
            "Lumen, der Chat von CousinSMP · lumen.cousinsmp.de"
        } else {
            "Lumen, the chat of CousinSMP · lumen.cousinsmp.de"
        },
        heading: heading.to_owned(),
        paragraphs,
        details,
        button,
        link_hint: if de {
            "Falls der Button nicht funktioniert, öffne diesen Link:"
        } else {
            "If the button doesn't work, open this link:"
        },
        security,
        footer,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn sample_vars(t: Template, evil: bool) -> HashMap<String, String> {
        let name = if evil {
            "<script>alert(1)</script>&\"x\""
        } else {
            "jona"
        };
        let mut m = HashMap::new();
        for k in t.required_vars().iter().chain(t.optional_vars()) {
            let val = match *k {
                "username" => name.to_owned(),
                "link" => "https://lumen.example/t?a=1&b=2".to_owned(),
                "state" => "enabled".to_owned(),
                "new_email" => "neu@example.com".to_owned(),
                other => format!("{other}-{name}"),
            };
            m.insert((*k).to_owned(), val);
        }
        m
    }

    #[test]
    fn every_template_renders_in_both_locales() {
        for t in Template::ALL {
            for l in [Locale::De, Locale::En] {
                let r = render(t, l, &sample_vars(t, false)).unwrap();
                assert!(!r.subject.is_empty());
                assert!(r.html.contains("Lumen"), "{t:?}");
                assert!(r.html.contains("jona"), "{t:?} {l:?}");
                assert!(r.text.contains("jona"), "{t:?} {l:?}");
                if t.required_vars().contains(&"link") || t.optional_vars().contains(&"link") {
                    assert!(r.text.contains("https://lumen.example/t?a=1&b=2"));
                    assert!(r.html.contains("https://lumen.example/t?a=1&amp;b=2"));
                }
                if t.is_security() {
                    let hint = if l == Locale::De {
                        "Das war ich nicht"
                    } else {
                        "This wasn&#39;t me"
                    };
                    assert!(r.html.contains(hint), "{t:?} {l:?}");
                }
            }
        }
    }

    #[test]
    fn vars_are_escaped_in_html_but_not_text() {
        for t in Template::ALL {
            for l in [Locale::De, Locale::En] {
                let r = render(t, l, &sample_vars(t, true)).unwrap();
                assert!(!r.html.contains("<script>"), "{t:?}");
                assert!(r.html.contains("&lt;script&gt;"), "{t:?}");
                assert!(r.text.contains("<script>alert(1)</script>"), "{t:?}");
            }
        }
    }

    #[test]
    fn two_factor_state_switches_text() {
        let mut v = sample_vars(Template::TwoFactorChanged, false);
        let on = render(Template::TwoFactorChanged, Locale::De, &v).unwrap();
        v.insert("state".into(), "disabled".into());
        let off = render(Template::TwoFactorChanged, Locale::De, &v).unwrap();
        assert!(on.subject.contains("aktiviert"));
        assert!(off.subject.contains("deaktiviert"));
    }
}
