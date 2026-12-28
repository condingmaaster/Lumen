package de.jona.lumenlicht;

import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.level.block.state.BlockState;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/**
 * Loader-unabhaengiger Kern von Lumen Licht: sendet den Minecraft-Zustand an die lokale Lumen-App
 * (127.0.0.1:47823). Protokoll: siehe PROTOKOLL.md. Nichts hier darf je eine Exception ins Spiel werfen.
 *
 * <p>Die Loader-Adapter (Fabric, NeoForge, Forge) rufen nur {@link #init}, {@link #onEndTick},
 * {@link #onBlockBreak}, {@link #onEntityLoad}, {@link #onEntityUnload} und {@link #shutdown} auf.
 */
public final class LumenCore {
    public static final String MOD_ID = "lumenlicht";
    public static final int PROTOCOL_VERSION = 1;
    public static final String TOGGLE_KEY = "key.lumenlicht.toggle";
    static final Logger LOG = LoggerFactory.getLogger("lumenlicht");

    private static final long HEARTBEAT_MS = 1_000;

    private final StateCollector collector = new StateCollector();
    private LumenConfig config;
    private LumenSender sender;
    private KeyMapping toggleKey;

    private String lastSentState;
    private long lastSendMs;
    private long seq;

    /** Liest {@code <configDir>/lumenlicht.json} und startet den Sender-Thread. */
    public void init(Path configDir) {
        try {
            config = new LumenConfig(configDir);
            config.load();
            sender = new LumenSender();
            LOG.info("[Lumen Licht] bereit (Ziel {}, Token-Datei {})", LumenSender.ENDPOINT, LumenSender.tokenPath());
        } catch (Throwable t) {
            config = null;
            sender = null;
            LOG.error("[Lumen Licht] Initialisierung fehlgeschlagen, Mod bleibt inaktiv", t);
        }
    }

    /** Kategorie-ID der Steuerung: {@code lumenlicht:main} (Uebersetzung {@code key.category.lumenlicht.main}). */
    public static Identifier keyCategoryId() {
        return Identifier.fromNamespaceAndPath(MOD_ID, "main");
    }

    /** Die An/Aus-Taste, standardmaessig nicht belegt. Der Adapter registriert sie beim Loader. */
    public static KeyMapping createToggleKey(KeyMapping.Category category) {
        return new KeyMapping(TOGGLE_KEY, InputConstants.UNKNOWN.getValue(), category);
    }

    public void setToggleKey(KeyMapping key) {
        this.toggleKey = key;
    }

    private boolean enabled() {
        return config != null && config.enabled;
    }

    public void onBlockBreak(BlockState state) {
        if (enabled()) collector.onBlockBreak(state);
    }

    public void onEntityLoad(Entity entity, ClientLevel level) {
        if (enabled()) collector.onEntityLoad(entity, level);
    }

    public void onEntityUnload(Entity entity, ClientLevel level) {
        if (enabled()) collector.onEntityUnload(entity, level);
    }

    public void shutdown() {
        try {
            if (sender != null) sender.shutdown();
        } catch (Throwable ignored) {
        }
    }

    /** Am Ende jedes Client-Ticks auf dem Spiel-Thread aufrufen. */
    public void onEndTick(Minecraft mc) {
        try {
            if (config == null) return;
            handleToggle(mc);
            if (!config.enabled || sender == null) {
                collector.dropEvents();
                return;
            }
            long now = System.currentTimeMillis();

            Map<String, Object> state = collector.collect(mc);

            // Lumen nicht erreichbar / kein Token: nichts serialisieren, Events verwerfen (veraltet).
            if (sender.backingOff(now)) {
                collector.dropEvents();
                lastSentState = null;
                return;
            }
            if (!sender.ready(now)) return; // Anfrage laeuft noch: Events bleiben fuer den naechsten Tick

            long minGap = 1000L / LumenConfig.clampRate(config.rateHz);
            if (now - lastSendMs < minGap - 5) return;

            String stateJson = Json.write(state);
            boolean changed = !stateJson.equals(lastSentState);
            boolean heartbeat = now - lastSendMs >= HEARTBEAT_MS;
            if (!changed && !heartbeat && !collector.hasEvents()) return;

            List<Map<String, Object>> events = collector.drainEvents();
            StringBuilder body = new StringBuilder(stateJson.length() + 160);
            body.append("{\"v\":").append(PROTOCOL_VERSION)
                .append(",\"seq\":").append(++seq)
                .append(",\"time\":").append(now)
                .append(",\"state\":").append(stateJson)
                .append(",\"events\":");
            Json.append(body, events);
            body.append('}');

            if (sender.trySend(body.toString())) {
                lastSentState = stateJson;
                lastSendMs = now;
            }
        } catch (Throwable t) {
            // niemals ins Spiel werfen
        }
    }

    private void handleToggle(Minecraft mc) {
        try {
            if (toggleKey == null) return;
            boolean toggled = false;
            while (toggleKey.consumeClick()) toggled = !toggled;
            if (!toggled) return;
            config.enabled = !config.enabled;
            config.save();
            lastSentState = null;
            collector.dropEvents();
            if (mc.gui != null && mc.gui.hud != null) {
                mc.gui.hud.setOverlayMessage(Component.translatable(
                        config.enabled ? "lumenlicht.toggle.on" : "lumenlicht.toggle.off"), false);
            }
        } catch (Throwable ignored) {
        }
    }
}
