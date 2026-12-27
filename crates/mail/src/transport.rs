//! Mail transports: SMTP relay (production) or `.eml` files in an outbox (development).

use std::path::PathBuf;

use anyhow::{Context, Result};
use lettre::message::{Mailbox, MultiPart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

use crate::config::{SmtpTls, TransportConfig};

pub enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    File(PathBuf),
}

/// What the worker hands to a transport.
pub struct OutgoingMail<'a> {
    pub id: &'a str,
    pub to: &'a str,
    pub subject: &'a str,
    pub html: &'a str,
    pub text: &'a str,
}

impl Transport {
    pub fn from_config(cfg: &TransportConfig) -> Result<Self> {
        Ok(match cfg {
            TransportConfig::File { outbox } => {
                std::fs::create_dir_all(outbox)
                    .with_context(|| format!("creating outbox {}", outbox.display()))?;
                Transport::File(outbox.clone())
            }
            TransportConfig::Smtp {
                host,
                port,
                user,
                password,
                tls,
            } => {
                let mut b = match tls {
                    SmtpTls::StartTls => {
                        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host)?
                    }
                    SmtpTls::Tls => AsyncSmtpTransport::<Tokio1Executor>::relay(host)?,
                    SmtpTls::None => AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(host),
                }
                .port(*port);
                if let Some(user) = user {
                    b = b.credentials(Credentials::new(
                        user.clone(),
                        password.clone().unwrap_or_default(),
                    ));
                }
                Transport::Smtp(b.build())
            }
        })
    }

    pub async fn send(&self, from: &Mailbox, mail: &OutgoingMail<'_>) -> Result<()> {
        let msg = build_message(from, mail)?;
        match self {
            Transport::Smtp(t) => {
                t.send(msg).await.context("smtp send failed")?;
            }
            Transport::File(dir) => {
                let path = dir.join(format!("{}.eml", mail.id));
                tokio::fs::write(&path, msg.formatted())
                    .await
                    .with_context(|| format!("writing {}", path.display()))?;
                let links = extract_links(mail.text);
                tracing::info!(
                    path = %path.display(),
                    links = ?links,
                    "mail written to outbox"
                );
            }
        }
        Ok(())
    }
}

fn build_message(from: &Mailbox, mail: &OutgoingMail<'_>) -> Result<Message> {
    Message::builder()
        .from(from.clone())
        // Stable Message-ID derived from the job id (a missing one hurts spam scores).
        .message_id(Some(format!("<{}@{}>", mail.id, from.email.domain())))
        .to(mail.to.parse().context("invalid recipient")?)
        .subject(mail.subject)
        .multipart(MultiPart::alternative_plain_html(
            mail.text.to_owned(),
            mail.html.to_owned(),
        ))
        .context("building message")
}

/// Find http(s) links in a plain-text body (used for dev logging).
pub fn extract_links(text: &str) -> Vec<&str> {
    text.split_whitespace()
        .filter(|w| w.starts_with("https://") || w.starts_with("http://"))
        .collect()
}
