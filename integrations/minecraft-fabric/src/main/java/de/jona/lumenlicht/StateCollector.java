package de.jona.lumenlicht;

import net.minecraft.advancements.AdvancementHolder;
import net.minecraft.advancements.AdvancementProgress;
import net.minecraft.advancements.DisplayInfo;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.BossHealthOverlay;
import net.minecraft.client.gui.components.LerpingBossEvent;
import net.minecraft.client.gui.screens.ChatScreen;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.inventory.AbstractContainerScreen;
import net.minecraft.client.gui.screens.inventory.ContainerScreen;
import net.minecraft.client.gui.screens.inventory.CreativeModeInventoryScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.client.gui.screens.inventory.ShulkerBoxScreen;
import net.minecraft.client.multiplayer.ClientAdvancements;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.effect.MobEffectInstance;
import net.minecraft.world.effect.MobEffects;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.LightningBolt;
import net.minecraft.world.entity.ai.attributes.Attributes;
import net.minecraft.world.entity.boss.enderdragon.EndCrystal;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.entity.monster.Creeper;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.entity.projectile.hurtingprojectile.LargeFireball;
import net.minecraft.world.entity.projectile.hurtingprojectile.WitherSkull;
import net.minecraft.world.item.BowItem;
import net.minecraft.world.item.CrossbowItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.ItemUseAnimation;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.LightLayer;
import net.minecraft.world.level.biome.Biome;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Liest jeden Client-Tick (auf dem Spiel-Thread) den Zustand aus und leitet Events aus Aenderungen ab.
 * Alles hier ist billig (keine Weltsuchen, keine Allokationen ueber ein paar kleine Maps hinaus).
 */
final class StateCollector {
    /** Reihenfolge = Reihenfolge im JSON. Ausserhalb einer Welt sind alle ausser inWorld/paused/screen null. */
    static final String[] WORLD_FIELDS = {
            "health", "maxHealth", "absorption", "food", "saturation", "air", "maxAir", "armor", "toughness",
            "xpLevel", "xpProgress", "selectedSlot", "hotbar", "offhand", "dimension", "biome", "biomeTemperature",
            "timeOfDay", "skyLight", "blockLight", "weather", "rainStrength", "underwater", "inLava", "onFire",
            "freezing", "inPowderSnow", "effects", "sprinting", "sneaking", "swimming", "flyingElytra",
            "creativeFlying", "gameMode", "riding", "sleeping", "hardcore", "bossBar", "targetBlock",
            "holdingItem", "usingItem"
    };

    private static final int GRACE_TICKS = 40;          // nach Weltbeitritt/Respawn/Dimensionswechsel keine Delta-Events
    private static final double LIGHTNING_RANGE = 96.0;
    private static final double EXPLOSION_RANGE = 24.0;
    private static final int MAX_PENDING_EVENTS = 32;

    private final List<Map<String, Object>> pendingEvents = new ArrayList<>();

    // --- Basiswerte fuer Deltas ---
    private LocalPlayer lastPlayer;
    private String lastDimension;
    private int graceTicks;
    private boolean wasDead;
    private boolean respawnPending;
    private float lastHealth = -1;
    private float lastAbsorption;
    private int lastHurtTime;
    private int lastXpLevel = -1;
    private boolean lastSleeping;
    private float lastPortalIntensity;
    private int lastInvTotal = -1;
    private int lastTotems = -1;
    private int totemWindow;            // Ticks, in denen nach Totem-Verbrauch auf Absorption gewartet wird
    private boolean lastUsing;
    private ItemUseAnimation lastUseAnim;
    private String lastUseItem;
    private int lastUseRemaining;
    private int tickCounter;
    private Set<String> doneAdvancements;   // null = noch keine Basis
    private int advancementWarmup;

    private static Field bossEventsField;
    private static boolean bossReflectFailed;

    // ------------------------------------------------------------------ Events von aussen (Spiel-Thread)

    void addEvent(Map<String, Object> ev) {
        if (pendingEvents.size() < MAX_PENDING_EVENTS) pendingEvents.add(ev);
    }

    boolean hasEvents() {
        return !pendingEvents.isEmpty();
    }

    List<Map<String, Object>> drainEvents() {
        List<Map<String, Object>> out = new ArrayList<>(pendingEvents);
        pendingEvents.clear();
        return out;
    }

    void dropEvents() {
        pendingEvents.clear();
    }

    static Map<String, Object> event(String name) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("event", name);
        return m;
    }

    void onBlockBreak(BlockState state) {
        try {
            if (graceTicks > 0) return;
            Map<String, Object> e = event("blockbreak");
            e.put("block", BuiltInRegistries.BLOCK.getKey(state.getBlock()).toString());
            addEvent(e);
        } catch (Throwable ignored) {
        }
    }

    void onEntityLoad(Entity entity, ClientLevel level) {
        try {
            if (!(entity instanceof LightningBolt)) return;
            Minecraft mc = Minecraft.getInstance();
            LocalPlayer p = mc.player;
            if (p == null || level != mc.level) return;
            double d = Math.sqrt(entity.distanceToSqr(p));
            if (d > LIGHTNING_RANGE) return;
            Map<String, Object> e = event("lightning");
            e.put("distance", (float) d);
            addEvent(e);
        } catch (Throwable ignored) {
        }
    }

    void onEntityUnload(Entity entity, ClientLevel level) {
        try {
            Minecraft mc = Minecraft.getInstance();
            LocalPlayer p = mc.player;
            if (p == null || level != mc.level || graceTicks > 0) return;
            Entity.RemovalReason reason = entity.getRemovalReason();
            if (reason != Entity.RemovalReason.DISCARDED && reason != Entity.RemovalReason.KILLED) return;
            String source = null;
            if (entity instanceof PrimedTnt tnt) {
                if (tnt.getFuse() <= 2) source = "tnt";
            } else if (entity instanceof Creeper c) {
                if (!c.isDeadOrDying() && c.getSwelling(1.0f) > 0.5f) source = "creeper";
            } else if (entity instanceof EndCrystal) {
                source = "end_crystal";
            } else if (entity instanceof LargeFireball) {
                source = "fireball";
            } else if (entity instanceof WitherSkull) {
                source = "wither_skull";
            }
            if (source == null) return;
            double d = Math.sqrt(entity.distanceToSqr(p));
            if (d > EXPLOSION_RANGE) return;
            Map<String, Object> e = event("explosion");
            e.put("source", source);
            e.put("distance", (float) d);
            addEvent(e);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------ pro Tick

    /** Baut den Zustand (ohne Events). Leitet nebenbei Delta-Events ab. */
    Map<String, Object> collect(Minecraft mc) {
        Map<String, Object> s = new LinkedHashMap<>();
        LocalPlayer p = mc.player;
        ClientLevel level = mc.level;
        boolean inWorld = p != null && level != null;
        s.put("inWorld", inWorld);
        s.put("paused", mc.isPaused());
        s.put("screen", safe(() -> screenKind(mc.gui.screen())));

        if (!inWorld) {
            for (String f : WORLD_FIELDS) s.put(f, null);
            resetBaselines();
            lastPlayer = null;
            return s;
        }

        tickCounter++;
        String dimension = safe(() -> level.dimension().identifier().toString());

        // Neues Spielerobjekt (Weltbeitritt, Respawn, Dimensionswechsel) -> Basiswerte neu setzen
        if (p != lastPlayer) {
            boolean firstJoin = lastPlayer == null;
            if (!firstJoin && !wasDead && !respawnPending && dimension != null && lastDimension != null
                    && !dimension.equals(lastDimension)
                    && (dimension.endsWith(":the_end") || lastDimension.endsWith(":the_end"))) {
                Map<String, Object> e = event("portal");
                e.put("kind", "end");
                e.put("to", dimension);
                addEvent(e);
            }
            if (firstJoin) {
                wasDead = false;
                respawnPending = false;
                doneAdvancements = null;
                advancementWarmup = 100;
            }
            lastPlayer = p;
            resetBaselines();
            graceTicks = GRACE_TICKS;
        }
        lastDimension = dimension;

        float health = p.getHealth();
        boolean dead = p.isDeadOrDying() || health <= 0f;

        // --- Tod / Respawn ---
        if (dead && !wasDead) {
            addEvent(event("death"));
            respawnPending = true;
        } else if (!dead && wasDead) {
            addEvent(event("respawn"));
            respawnPending = false;
            graceTicks = Math.max(graceTicks, 20);
            lastHealth = health;
        }
        wasDead = dead;

        deriveDeltaEvents(mc, p, health, dead);
        if (graceTicks > 0) graceTicks--;

        // --- Werte ---
        s.put("health", health);
        s.put("maxHealth", p.getMaxHealth());
        s.put("absorption", p.getAbsorptionAmount());
        s.put("food", p.getFoodData().getFoodLevel());
        s.put("saturation", round2(p.getFoodData().getSaturationLevel()));
        s.put("air", p.getAirSupply());
        s.put("maxAir", p.getMaxAirSupply());
        s.put("armor", p.getArmorValue());
        s.put("toughness", safe(() -> (float) p.getAttributeValue(Attributes.ARMOR_TOUGHNESS)));
        s.put("xpLevel", p.experienceLevel);
        s.put("xpProgress", round2(p.experienceProgress));

        Inventory inv = p.getInventory();
        s.put("selectedSlot", inv.getSelectedSlot());
        List<Object> hotbar = new ArrayList<>(9);
        for (int i = 0; i < 9; i++) hotbar.add(stack(inv.getItem(i)));
        s.put("hotbar", hotbar);
        s.put("offhand", stack(p.getOffhandItem()));

        BlockPos pos = p.blockPosition();
        s.put("dimension", dimension);
        Holder<Biome> biome = safe(() -> level.getBiome(pos));
        s.put("biome", biome == null ? null : safe(biome::getRegisteredName));
        s.put("biomeTemperature", biome == null ? null : safe(() -> round2(biome.value().getBaseTemperature())));
        s.put("timeOfDay", safe(() -> (Math.floorMod(level.getOverworldClockTime(), 24000L) / 20L) * 20L));
        s.put("skyLight", safe(() -> level.getBrightness(LightLayer.SKY, pos)));
        s.put("blockLight", safe(() -> level.getBrightness(LightLayer.BLOCK, pos)));

        float rain = level.getRainLevel(1.0f);
        float thunder = level.getThunderLevel(1.0f);
        String weather = "clear";
        if (rain > 0.2f) {
            Biome.Precipitation prec = biome == null ? Biome.Precipitation.RAIN
                    : safe(() -> biome.value().getPrecipitationAt(pos, level.getSeaLevel()));
            if (prec == Biome.Precipitation.SNOW) weather = "snow";
            else if (prec == Biome.Precipitation.NONE) weather = "clear";
            else weather = thunder > 0.5f ? "thunder" : "rain";
            if (prec == Biome.Precipitation.SNOW && thunder > 0.5f) weather = "snow";
        }
        s.put("weather", weather);
        s.put("rainStrength", round2(rain));

        s.put("underwater", p.isUnderWater());
        s.put("inLava", p.isInLava());
        s.put("onFire", p.isOnFire());
        s.put("freezing", round2(p.getPercentFrozen()));
        s.put("inPowderSnow", p.isInPowderSnow);
        s.put("effects", effects(p.getActiveEffects()));
        s.put("sprinting", p.isSprinting());
        s.put("sneaking", p.isShiftKeyDown());
        s.put("swimming", p.isSwimming());
        s.put("flyingElytra", p.isFallFlying());
        s.put("creativeFlying", p.getAbilities().flying);
        s.put("gameMode", safe(() -> mc.gameMode == null ? null : mc.gameMode.getPlayerMode().getName()));
        Entity vehicle = p.getVehicle();
        s.put("riding", vehicle == null ? null : safe(() -> BuiltInRegistries.ENTITY_TYPE.getKey(vehicle.getType()).toString()));
        s.put("sleeping", p.isSleeping());
        s.put("hardcore", safe(() -> level.getLevelData().isHardcore()));
        s.put("bossBar", safe(() -> bossBar(mc)));
        s.put("targetBlock", safe(() -> targetBlock(mc, level)));
        s.put("holdingItem", itemId(p.getMainHandItem()));
        s.put("usingItem", safe(() -> usingItem(p)));
        return s;
    }

    private void resetBaselines() {
        lastHealth = -1;
        lastAbsorption = 0;
        lastHurtTime = 0;
        lastXpLevel = -1;
        lastSleeping = false;
        lastPortalIntensity = 0;
        lastInvTotal = -1;
        lastTotems = -1;
        totemWindow = 0;
        lastUsing = false;
        lastUseAnim = null;
        lastUseItem = null;
        lastUseRemaining = 0;
    }

    private void deriveDeltaEvents(Minecraft mc, LocalPlayer p, float health, boolean dead) {
        try {
            boolean grace = graceTicks > 0;

            // hurt / heal. Treffer auf Absorptionsherzen senken health nicht, daher zusaetzlich:
            // Absorption sinkt UND die Treffer-Animation (hurtTime) wurde gerade neu gestartet.
            float absorption = p.getAbsorptionAmount();
            int hurtTime = p.hurtTime;
            if (lastHealth >= 0 && !dead && !grace) {
                float d = health - lastHealth;
                float absDrop = lastAbsorption - absorption;
                boolean newHit = hurtTime > lastHurtTime;
                if (d < -0.01f || (absDrop > 0.01f && newHit)) {
                    Map<String, Object> e = event("hurt");
                    e.put("amount", Math.max(0f, -d) + Math.max(0f, absDrop));
                    addEvent(e);
                } else if (d > 0.01f) {
                    Map<String, Object> e = event("heal");
                    e.put("amount", d);
                    addEvent(e);
                }
            }
            lastHealth = health;
            lastAbsorption = absorption;
            lastHurtTime = hurtTime;

            // levelup
            int lvl = p.experienceLevel;
            if (lastXpLevel >= 0 && lvl > lastXpLevel && !grace) {
                Map<String, Object> e = event("levelup");
                e.put("level", lvl);
                addEvent(e);
            }
            lastXpLevel = lvl;

            // sleep
            boolean sleeping = p.isSleeping();
            if (sleeping && !lastSleeping && !grace) addEvent(event("sleep"));
            lastSleeping = sleeping;

            // Nether-Portal-Effekt beginnt
            float portal = p.portalEffectIntensity;
            if (portal > 0f && lastPortalIntensity <= 0f && !grace) {
                Map<String, Object> e = event("portal");
                e.put("kind", "nether");
                addEvent(e);
            }
            lastPortalIntensity = portal;

            // Totem: Totem in einer Hand verschwindet und kurz darauf ist Absorption aktiv
            int totems = countTotems(p);
            if (lastTotems >= 0 && totems < lastTotems && mc.gui.screen() == null && !grace) {
                totemWindow = 10;
            }
            if (totemWindow > 0) {
                if (p.hasEffect(MobEffects.ABSORPTION)) {
                    addEvent(event("totem"));
                    totemWindow = 0;
                } else {
                    totemWindow--;
                }
            }
            lastTotems = totems;

            // eat / drink: Benutzung endet mit (fast) abgelaufener Restzeit
            boolean using = p.isUsingItem();
            if (lastUsing && !using && lastUseRemaining <= 2 && !grace) {
                if (lastUseAnim == ItemUseAnimation.EAT || lastUseAnim == ItemUseAnimation.DRINK) {
                    Map<String, Object> e = event(lastUseAnim == ItemUseAnimation.EAT ? "eat" : "drink");
                    e.put("item", lastUseItem);
                    addEvent(e);
                }
            }
            if (using) {
                ItemStack use = p.getUseItem();
                lastUseAnim = use.getUseAnimation();
                lastUseItem = itemId(use);
                lastUseRemaining = p.getUseItemRemainingTicks();
            }
            lastUsing = using;

            // itempickup: Gesamtzahl der Items steigt, waehrend kein Bildschirm offen ist (nicht im Kreativmodus)
            int total = inventoryTotal(p.getInventory(), p);
            if (lastInvTotal >= 0 && total > lastInvTotal && mc.gui.screen() == null
                    && !p.isCreative() && !grace) {
                Map<String, Object> e = event("itempickup");
                e.put("count", total - lastInvTotal);
                addEvent(e);
            }
            lastInvTotal = total;

            // Fortschritte: einmal pro Sekunde
            if (tickCounter % 20 == 0) checkAdvancements(mc);
            if (advancementWarmup > 0) advancementWarmup--;
        } catch (Throwable ignored) {
        }
    }

    private void checkAdvancements(Minecraft mc) {
        ClientPacketListener conn = mc.getConnection();
        if (conn == null) return;
        ClientAdvancements adv = conn.getAdvancements();
        if (adv == null) return;
        Map<AdvancementHolder, AdvancementProgress> progress = adv.progress();
        Set<String> done = new HashSet<>();
        Map<String, String> frames = new LinkedHashMap<>();
        for (Map.Entry<AdvancementHolder, AdvancementProgress> en : progress.entrySet()) {
            AdvancementHolder h = en.getKey();
            if (en.getValue() == null || !en.getValue().isDone()) continue;
            DisplayInfo display = h.value().display().orElse(null);
            if (display == null) continue;  // Rezepte und unsichtbare Fortschritte ignorieren
            String id = h.id().toString();
            done.add(id);
            frames.put(id, display.type().getSerializedName());
        }
        Set<String> before = doneAdvancements;
        doneAdvancements = done;
        // Basis bilden: in den ersten Sekunden nach Beitritt und bei grossen Spruengen (Resync) keine Events
        if (before == null || advancementWarmup > 0) return;
        List<String> fresh = new ArrayList<>();
        for (String id : done) if (!before.contains(id)) fresh.add(id);
        if (fresh.isEmpty() || fresh.size() > 3) return;
        for (String id : fresh) {
            Map<String, Object> e = event("advancement");
            e.put("id", id);
            e.put("frame", frames.get(id));
            addEvent(e);
        }
    }

    // ------------------------------------------------------------------ Hilfen

    private static int countTotems(LocalPlayer p) {
        int n = 0;
        ItemStack main = p.getMainHandItem();
        ItemStack off = p.getOffhandItem();
        if (main.is(Items.TOTEM_OF_UNDYING)) n += main.getCount();
        if (off.is(Items.TOTEM_OF_UNDYING)) n += off.getCount();
        return n;
    }

    private static int inventoryTotal(Inventory inv, LocalPlayer p) {
        int total = 0;
        for (ItemStack st : inv.getNonEquipmentItems()) {
            if (!st.isEmpty()) total += st.getCount();
        }
        ItemStack off = p.getOffhandItem();
        if (!off.isEmpty()) total += off.getCount();
        return total;
    }

    private static String screenKind(Screen screen) {
        if (screen == null) return null;
        if (screen instanceof PauseScreen) return "pause";
        if (screen instanceof InventoryScreen || screen instanceof CreativeModeInventoryScreen) return "inventory";
        if (screen instanceof ContainerScreen || screen instanceof ShulkerBoxScreen) return "chest";
        if (screen instanceof ChatScreen) return "chat";
        if (screen instanceof AbstractContainerScreen<?>) return "other";
        return "other";
    }

    private static Map<String, Object> stack(ItemStack st) {
        if (st == null || st.isEmpty()) return null;
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", itemId(st));
        m.put("count", st.getCount());
        return m;
    }

    private static String itemId(ItemStack st) {
        if (st == null || st.isEmpty()) return null;
        try {
            return BuiltInRegistries.ITEM.getKey(st.getItem()).toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static List<Object> effects(Collection<MobEffectInstance> active) {
        List<Object> out = new ArrayList<>(active.size());
        for (MobEffectInstance inst : active) {
            try {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", inst.getEffect().getRegisteredName());
                m.put("amplifier", inst.getAmplifier());
                // auf 10 Ticks abgerundet, damit nicht jeder Tick als Aenderung zaehlt; -1 = unendlich
                m.put("duration", inst.isInfiniteDuration() ? -1 : (inst.getDuration() / 10) * 10);
                m.put("ambient", inst.isAmbient());
                out.add(m);
            } catch (Throwable ignored) {
            }
        }
        return out;
    }

    private static String targetBlock(Minecraft mc, ClientLevel level) {
        HitResult hit = mc.hitResult;
        if (!(hit instanceof BlockHitResult bhr) || hit.getType() != HitResult.Type.BLOCK) return null;
        BlockState st = level.getBlockState(bhr.getBlockPos());
        return BuiltInRegistries.BLOCK.getKey(st.getBlock()).toString();
    }

    private static Map<String, Object> usingItem(LocalPlayer p) {
        if (p.isBlocking()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("kind", "block");
            m.put("item", itemId(p.getUseItem()));
            m.put("progress", 1f);
            return m;
        }
        if (!p.isUsingItem()) return null;
        ItemStack use = p.getUseItem();
        ItemUseAnimation anim = use.getUseAnimation();
        int used = p.getTicksUsingItem();
        int remaining = p.getUseItemRemainingTicks();
        String kind;
        float progress;
        if (anim == ItemUseAnimation.BOW) {
            kind = "bow";
            progress = BowItem.getPowerForTime(used);
        } else if (anim == ItemUseAnimation.CROSSBOW) {
            kind = "crossbow";
            int dur = Math.max(1, CrossbowItem.getChargeDuration(use, p));
            progress = (float) used / dur;
        } else if (anim == ItemUseAnimation.EAT || anim == ItemUseAnimation.DRINK) {
            kind = anim == ItemUseAnimation.EAT ? "eat" : "drink";
            progress = (float) used / Math.max(1, used + remaining);
        } else if (anim == ItemUseAnimation.BLOCK) {
            kind = "block";
            progress = 1f;
        } else if (anim == ItemUseAnimation.TRIDENT) {
            kind = "trident";
            progress = Math.min(1f, used / 10f);
        } else if (anim == ItemUseAnimation.SPEAR) {
            kind = "spear";
            progress = Math.min(1f, used / 10f);
        } else if (anim == ItemUseAnimation.SPYGLASS) {
            kind = "spyglass";
            progress = 1f;
        } else if (anim == ItemUseAnimation.TOOT_HORN) {
            kind = "horn";
            progress = (float) used / Math.max(1, used + remaining);
        } else if (anim == ItemUseAnimation.BRUSH) {
            kind = "brush";
            progress = 1f;
        } else {
            kind = "other";
            progress = 1f;
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kind", kind);
        m.put("item", itemId(use));
        m.put("progress", round2(Math.max(0f, Math.min(1f, progress))));
        return m;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> bossBar(Minecraft mc) {
        if (bossReflectFailed) return null;
        BossHealthOverlay overlay = mc.gui.hud.getBossOverlay();
        if (overlay == null) return null;
        try {
            if (bossEventsField == null) {
                Field f = BossHealthOverlay.class.getDeclaredField("events");
                f.setAccessible(true);
                bossEventsField = f;
            }
            Map<?, LerpingBossEvent> events = (Map<?, LerpingBossEvent>) bossEventsField.get(overlay);
            if (events == null || events.isEmpty()) return null;
            LerpingBossEvent ev = events.values().iterator().next();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", ev.getName().getString());
            m.put("progress", round2(ev.getProgress()));
            m.put("color", ev.getColor().name().toLowerCase(java.util.Locale.ROOT));
            return m;
        } catch (Throwable t) {
            bossReflectFailed = true;
            LumenLichtClient.LOG.info("[Lumen Licht] Bossleiste nicht lesbar, Feld bleibt null: {}", t.toString());
            return null;
        }
    }

    private static float round2(float f) {
        return Math.round(f * 100f) / 100f;
    }

    private interface Sup<T> {
        T get() throws Throwable;
    }

    private static <T> T safe(Sup<T> s) {
        try {
            return s.get();
        } catch (Throwable t) {
            return null;
        }
    }
}
