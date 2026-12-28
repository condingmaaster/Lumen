package de.jona.lumenlicht;

import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraftforge.client.event.RegisterKeyMappingsEvent;
import net.minecraftforge.event.GameShuttingDownEvent;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.event.entity.EntityJoinLevelEvent;
import net.minecraftforge.event.entity.EntityLeaveLevelEvent;
import net.minecraftforge.eventbus.api.listener.Priority;
import net.minecraftforge.fml.loading.FMLPaths;

/**
 * Forge-Adapter fuer Lumen Licht (nur Client). Die eigentliche Logik steckt in {@link LumenCore}
 * (gemeinsam mit Fabric und NeoForge, siehe ../minecraft-common).
 *
 * <p>Forge hat kein clientseitiges Event "Block abgebaut"; dafuer gibt es genau einen kleinen Mixin
 * ({@link de.jona.lumenlicht.mixin.MultiPlayerGameModeMixin}), der wie bei Fabric API direkt vor
 * {@code Block.destroy} in {@code MultiPlayerGameMode.destroyBlock} {@link #onBlockBreak} aufruft.
 */
public final class LumenLichtForgeClient {
    private static final LumenCore CORE = new LumenCore();

    private LumenLichtForgeClient() {}

    static void init() {
        try {
            CORE.init(FMLPaths.CONFIGDIR.get());

            RegisterKeyMappingsEvent.BUS.addListener(LumenLichtForgeClient::onRegisterKeys);
            TickEvent.ClientTickEvent.Post.BUS.addListener(e -> CORE.onEndTick(Minecraft.getInstance()));
            // LOWEST, nie selbst abbrechend: laeuft nur, wenn kein anderer Mod das Hinzufuegen abgebrochen hat.
            EntityJoinLevelEvent.BUS.addListener(Priority.LOWEST, false, e -> {
                if (e.getLevel() instanceof ClientLevel level) CORE.onEntityLoad(e.getEntity(), level);
            });
            EntityLeaveLevelEvent.BUS.addListener(e -> {
                if (e.getLevel() instanceof ClientLevel level) CORE.onEntityUnload(e.getEntity(), level);
            });
            GameShuttingDownEvent.BUS.addListener(e -> CORE.shutdown());
        } catch (Throwable t) {
            LumenCore.LOG.error("[Lumen Licht] Initialisierung fehlgeschlagen, Mod bleibt inaktiv", t);
        }
    }

    private static void onRegisterKeys(RegisterKeyMappingsEvent event) {
        try {
            KeyMapping key = LumenCore.createToggleKey(KeyMapping.Category.register(LumenCore.keyCategoryId()));
            event.register(key);
            CORE.setToggleKey(key);
        } catch (Throwable t) {
            LumenCore.LOG.error("[Lumen Licht] Taste konnte nicht registriert werden", t);
        }
    }

    /** Vom Mixin aufgerufen, direkt bevor der Client den Block entfernt (wie Fabric API AFTER). */
    public static void onBlockBreak(BlockState state) {
        try {
            CORE.onBlockBreak(state);
        } catch (Throwable ignored) {
        }
    }
}
