-- External login providers linked to an account (currently only Discord).
-- Accounts created through a provider have password_hash = '!discord' (never a valid
-- Argon2 hash, so password login always fails) until a password is set via reset.

CREATE TABLE user_identities (
    provider         TEXT NOT NULL CHECK (provider IN ('discord')),
    provider_user_id TEXT NOT NULL,
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Provider-side name, shown in the settings. Refreshed on every login.
    username         TEXT NOT NULL,
    created_at       INTEGER NOT NULL,
    PRIMARY KEY (provider, provider_user_id),
    UNIQUE (user_id, provider)
);
