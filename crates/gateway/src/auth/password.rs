//! Argon2id password hashing. All hashing runs on the blocking thread pool.

use std::sync::OnceLock;

use anyhow::{Context, anyhow};
use argon2::{Algorithm, Argon2, PasswordHasher as _, PasswordVerifier as _, Version};

pub const MIN_LEN: usize = 10;
pub const MAX_LEN: usize = 256;

pub struct Passwords {
    params: argon2::Params,
    /// Hash of a random password, verified against when an account does not exist so that
    /// "unknown email" and "wrong password" take the same time.
    dummy: OnceLock<String>,
}

impl Passwords {
    pub fn new(params: argon2::Params) -> Self {
        Self { params, dummy: OnceLock::new() }
    }

    fn argon2(params: argon2::Params) -> Argon2<'static> {
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
    }

    pub async fn hash(&self, password: String) -> anyhow::Result<String> {
        let params = self.params.clone();
        tokio::task::spawn_blocking(move || {
            Self::argon2(params)
                .hash_password(password.as_bytes())
                .map(|h| h.to_string())
                .map_err(|e| anyhow!("argon2 hashing failed: {e}"))
        })
        .await
        .context("hashing task panicked")?
    }

    /// Verifies `password` against `hash`, or against a dummy hash when `hash` is `None`
    /// (always returning false in that case).
    pub async fn verify(&self, password: String, hash: Option<String>) -> anyhow::Result<bool> {
        let exists = hash.is_some();
        let hash = match hash {
            Some(h) => h,
            None => self.dummy_hash().await?,
        };
        let ok = tokio::task::spawn_blocking(move || {
            // Parameters come from the PHC string, so older hashes keep verifying after a cost change.
            Argon2::default().verify_password(password.as_bytes(), hash.as_str()).is_ok()
        })
        .await
        .context("verify task panicked")?;
        Ok(ok && exists)
    }

    async fn dummy_hash(&self) -> anyhow::Result<String> {
        if let Some(h) = self.dummy.get() {
            return Ok(h.clone());
        }
        let random = super::tokens::new_token().0;
        let h = self.hash(random).await?;
        Ok(self.dummy.get_or_init(|| h).clone())
    }
}
