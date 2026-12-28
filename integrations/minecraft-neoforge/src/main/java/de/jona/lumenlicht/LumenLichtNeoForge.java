package de.jona.lumenlicht;

import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.EventPriority;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.loading.FMLPaths;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.GameShuttingDownEvent;
import net.neoforged.neoforge.event.entity.EntityJoinLevelEvent;
import net.neoforged.neoforge.event.entity.EntityLeaveLevelEvent;
import net.neoforged.neoforge.event.level.block.BreakBlockEvent;

/**
 * NeoForge-Adapter fuer Lumen Licht (nur Client). Die eigentliche Logik steckt in {@link LumenCore}
 * (gemeinsam mit Fabric und Forge, siehe ../minecraft-common). Keine Mixins: alles ueber NeoForge-Events.
 */
@Mod(value = LumenCore.MOD_ID, dist = Dist.CLIENT)
public final class LumenLichtNeoForge {
    private final LumenCore core = new LumenCore();

    public LumenLichtNeoForge(IEventBus modBus) {
        try {
            core.init(FMLPaths.CONFIGDIR.get());
            modBus.addListener(this::onRegisterKeys);

            IEventBus bus = NeoForge.EVENT_BUS;
            bus.addListener((ClientTickEvent.Post e) -> core.onEndTick(Minecraft.getInstance()));
            // LOWEST + keine abgebrochenen Events: feuert nur, wenn der Block wirklich abgebaut wird
            // (NeoForge bricht das Event schon vorab ab, wenn Vanilla den Abbau verweigern wuerde).
            bus.addListener(EventPriority.LOWEST, false, BreakBlockEvent.class, this::onBreakBlock);
            bus.addListener(EventPriority.LOWEST, false, EntityJoinLevelEvent.class, e -> {
                if (e.getLevel() instanceof ClientLevel level) core.onEntityLoad(e.getEntity(), level);
            });
            bus.addListener(EntityLeaveLevelEvent.class, e -> {
                if (e.getLevel() instanceof ClientLevel level) core.onEntityUnload(e.getEntity(), level);
            });
            bus.addListener((GameShuttingDownEvent e) -> core.shutdown());
        } catch (Throwable t) {
            LumenCore.LOG.error("[Lumen Licht] Initialisierung fehlgeschlagen, Mod bleibt inaktiv", t);
        }
    }

    private void onRegisterKeys(RegisterKeyMappingsEvent event) {
        try {
            KeyMapping.Category category = new KeyMapping.Category(LumenCore.keyCategoryId());
            event.registerCategory(category);
            KeyMapping key = LumenCore.createToggleKey(category);
            event.register(key);
            core.setToggleKey(key);
        } catch (Throwable t) {
            LumenCore.LOG.error("[Lumen Licht] Taste konnte nicht registriert werden", t);
        }
    }

    private void onBreakBlock(BreakBlockEvent e) {
        try {
            if (!e.getLevel().isClientSide()) return;
            Minecraft mc = Minecraft.getInstance();
            if (e.getPlayer() != mc.player || e.getState().isAir()) return;
            core.onBlockBreak(e.getState());
        } catch (Throwable ignored) {
        }
    }
}
