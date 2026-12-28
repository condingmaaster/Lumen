-- Profile cosmetics ("Nitro free": the same extras for everyone). All nullable, null = none/default.
-- Ids and fonts/effects are checked against the allow-lists in lumen-protocol; colors are #rrggbb.
ALTER TABLE users ADD COLUMN avatar_decoration TEXT;
ALTER TABLE users ADD COLUMN profile_effect TEXT;
ALTER TABLE users ADD COLUMN nameplate TEXT;
ALTER TABLE users ADD COLUMN profile_frame TEXT;
ALTER TABLE users ADD COLUMN name_font TEXT;
ALTER TABLE users ADD COLUMN name_effect TEXT;
ALTER TABLE users ADD COLUMN name_color TEXT;
ALTER TABLE users ADD COLUMN name_color2 TEXT;
ALTER TABLE users ADD COLUMN theme_primary TEXT;
ALTER TABLE users ADD COLUMN theme_secondary TEXT;
ALTER TABLE users ADD COLUMN pronouns TEXT;
