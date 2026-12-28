package de.jona.lumenlicht;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientEntityEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.event.client.player.ClientPlayerBlockBreakEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.KeyMapping;

/**
 * Fabric-Adapter fuer Lumen Licht. Die eigentliche Logik steckt in {@link LumenCore}
 * (gemeinsam mit NeoForge und Forge, siehe ../minecraft-common).
 */
public final class LumenLichtClient implements ClientModInitializer {
    private final LumenCore core = new LumenCore();

    @Override
    public void onInitializeClient() {
        try {
            core.init(FabricLoader.getInstance().getConfigDir());

            core.setToggleKey(KeyMappingHelper.registerKeyMapping(LumenCore.createToggleKey(
                    KeyMapping.Category.register(LumenCore.keyCategoryId()))));

            ClientTickEvents.END_CLIENT_TICK.register(core::onEndTick);
            ClientPlayerBlockBreakEvents.AFTER.register((level, player, pos, state) -> core.onBlockBreak(state));
            ClientEntityEvents.ENTITY_LOAD.register((entity, level) -> core.onEntityLoad(entity, level));
            ClientEntityEvents.ENTITY_UNLOAD.register((entity, level) -> core.onEntityUnload(entity, level));
            ClientLifecycleEvents.CLIENT_STOPPING.register(mc -> core.shutdown());
        } catch (Throwable t) {
            LumenCore.LOG.error("[Lumen Licht] Initialisierung fehlgeschlagen, Mod bleibt inaktiv", t);
        }
    }
}
