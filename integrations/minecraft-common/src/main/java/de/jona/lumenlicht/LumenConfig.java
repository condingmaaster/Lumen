package de.jona.lumenlicht;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/** config/lumenlicht.json: {"enabled": true, "rateHz": 20} */
final class LumenConfig {
    static final int MAX_RATE_HZ = 20;

    volatile boolean enabled = true;
    volatile int rateHz = MAX_RATE_HZ;

    private final Path file;

    /** @param configDir der Konfigurationsordner des Loaders (z. B. {@code .minecraft/config}) */
    LumenConfig(Path configDir) {
        this.file = configDir.resolve("lumenlicht.json");
    }

    void load() {
        try {
            if (!Files.isRegularFile(file)) {
                save();
                return;
            }
            JsonElement root = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            if (root != null && root.isJsonObject()) {
                JsonObject o = root.getAsJsonObject();
                if (o.has("enabled")) enabled = o.get("enabled").getAsBoolean();
                if (o.has("rateHz")) rateHz = clampRate(o.get("rateHz").getAsInt());
            }
        } catch (Throwable t) {
            LumenCore.LOG.warn("[Lumen Licht] config/lumenlicht.json nicht lesbar, nutze Standardwerte: {}", t.toString());
        }
    }

    void save() {
        try {
            Files.createDirectories(file.getParent());
            String json = "{\n  \"enabled\": " + enabled + ",\n  \"rateHz\": " + rateHz + "\n}\n";
            Files.writeString(file, json, StandardCharsets.UTF_8);
        } catch (Throwable t) {
            LumenCore.LOG.warn("[Lumen Licht] config/lumenlicht.json nicht schreibbar: {}", t.toString());
        }
    }

    static int clampRate(int hz) {
        return Math.max(1, Math.min(MAX_RATE_HZ, hz));
    }
}
