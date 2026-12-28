package de.jona.lumenlicht;

import com.mojang.blaze3d.platform.InputConstants;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientEntityEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.event.client.player.ClientPlayerBlockBreakEvents;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.Map;

/**
 * Lumen Licht: sendet den Minecraft-Zustand an die lokale Lumen-App (127.0.0.1:47823).
 * Protokoll: siehe PROTOKOLL.md. Nichts hier darf je eine Exception ins Spiel werfen.
 */
public final class LumenLichtClient implements ClientModInitializer {
    public static final String MOD_ID = "lumenlicht";
    public static final int PROTOCOL_VERSION = 1;
    static final Logger LOG = LoggerFactory.getLogger("lumenlicht");

    private static final long HEARTBEAT_MS = 1_000;

    private final LumenConfig config = new LumenConfig();
    private final StateCollector collector = new StateCollector();
    private LumenSender sender;
    private KeyMapping toggleKey;

    private String lastSentState;
    private long lastSendMs;
    private long seq;

    @Override
    public void onInitializeClient() {
        try {
            config.load();
            sender = new LumenSender();

            toggleKey = KeyMappingHelper.registerKeyMapping(new KeyMapping(
                    "key.lumenlicht.toggle",
                    InputConstants.UNKNOWN.getValue(),
                    KeyMapping.Category.register(Identifier.fromNamespaceAndPath(MOD_ID, "main"))));

            ClientTickEvents.END_CLIENT_TICK.register(this::onEndTick);
            ClientPlayerBlockBreakEvents.AFTER.register((level, player, pos, state) -> {
                if (config.enabled) collector.onBlockBreak(state);
            });
            ClientEntityEvents.ENTITY_LOAD.register((entity, level) -> {
                if (config.enabled) collector.onEntityLoad(entity, level);
            });
            ClientEntityEvents.ENTITY_UNLOAD.register((entity, level) -> {
                if (config.enabled) collector.onEntityUnload(entity, level);
            });
            ClientLifecycleEvents.CLIENT_STOPPING.register(mc -> {
                if (sender != null) sender.shutdown();
            });
            LOG.info("[Lumen Licht] bereit (Ziel {}, Token-Datei {})", LumenSender.ENDPOINT, LumenSender.tokenPath());
        } catch (Throwable t) {
            LOG.error("[Lumen Licht] Initialisierung fehlgeschlagen, Mod bleibt inaktiv", t);
        }
    }

    private void onEndTick(Minecraft mc) {
        try {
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
