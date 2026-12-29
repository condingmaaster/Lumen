package de.jona.cousinvoicebridge;

import de.maxhenkel.voicechat.api.Group;
import de.maxhenkel.voicechat.api.VoicechatApi;
import de.maxhenkel.voicechat.api.VoicechatConnection;
import de.maxhenkel.voicechat.api.VoicechatPlugin;
import de.maxhenkel.voicechat.api.VoicechatServerApi;
import de.maxhenkel.voicechat.api.audiochannel.StaticAudioChannel;
import de.maxhenkel.voicechat.api.events.EventRegistration;
import de.maxhenkel.voicechat.api.events.JoinGroupEvent;
import de.maxhenkel.voicechat.api.events.LeaveGroupEvent;
import de.maxhenkel.voicechat.api.events.MicrophonePacketEvent;
import de.maxhenkel.voicechat.api.events.VoicechatServerStartedEvent;
import de.maxhenkel.voicechat.api.packets.MicrophonePacket;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Simple-Voice-Chat-Seite der Bruecke: Gruppen anlegen, Mitglieder verfolgen, Mikrofon-Pakete
 * zum Hub schicken und den Mix vom Hub an die Gruppenmitglieder ausspielen.
 *
 * <p>Threads: {@link #tick()} und die Gruppenpflege laufen auf dem Haupt-Thread und sind die einzigen,
 * die {@link #members} veraendern. Mikrofon-Pakete (SVC-Netzwerk-Thread) und Hub-Rahmen
 * (HttpClient-Threads) lesen nur aus den nebenlaeufigen Maps.</p>
 */
final class VoiceBridge implements VoicechatPlugin, HubClient.Handler {

    static final String PLUGIN_ID = "cousinvoicebridge";
    private static final long SPEAKERS_SHOW_TICKS = 30; // 1,5 s

    record GroupDef(String key, String name, String password, byte[] keyBytes) {
    }

    /** Ein Spieler in einer Bruecken-Gruppe auf diesem Server. */
    static final class Member {
        final UUID uuid;
        final String key;
        final String name;
        volatile UUID worldId;
        volatile StaticAudioChannel channel;

        Member(UUID uuid, String key, String name) {
            this.uuid = uuid;
            this.key = key;
            this.name = name;
        }
    }

    private final CousinVoiceBridgePlugin plugin;
    private final Logger log;
    private final String serverName;
    private final Map<String, GroupDef> defs; // key -> def, Reihenfolge wie in der Konfiguration

    private volatile VoicechatServerApi api;
    /**
     * Erst nach VoicechatServerStartedEvent arbeiten: Vorher legt groupBuilder().build() nur eine
     * lose Gruppe an, die SVC nicht kennt. (SVC startet seinen Server im ersten Tick nach dem Laden
     * aller Plugins; da wir uns in onEnable registrieren, kommt das Ereignis immer bei uns an.)
     */
    private volatile boolean serverStarted;
    private volatile HubClient hub;
    /** SVC-Gruppen-ID -> Schluessel. */
    private final Map<UUID, String> groupKeys = new ConcurrentHashMap<>();
    /** Schluessel -> SVC-Gruppen-ID. */
    private final Map<String, UUID> groupIds = new ConcurrentHashMap<>();
    private final Map<UUID, Member> members = new ConcurrentHashMap<>();
    /** Feste Kanal-ID pro Spieler (fuer die Laufzeit des Plugins). */
    private final Map<UUID, UUID> channelIds = new ConcurrentHashMap<>();
    /** Pro Gruppe: Zaehler, damit ein spaeteres Leeren keine neuere Anzeige loescht. */
    private final Map<String, Integer> speakerGen = new ConcurrentHashMap<>();

    /** Auf dem Haupt-Thread gesetzt: hello ist auf der aktuellen Verbindung raus, join/leave duerfen folgen. */
    private volatile boolean helloSent;
    private volatile boolean groupFailureLogged;
    private long lastTickError;

    VoiceBridge(CousinVoiceBridgePlugin plugin, String serverName, List<GroupDef> defs) {
        this.plugin = plugin;
        this.log = plugin.getLogger();
        this.serverName = serverName;
        Map<String, GroupDef> m = new LinkedHashMap<>();
        for (GroupDef d : defs) {
            m.put(d.key(), d);
        }
        this.defs = m;
    }

    void setHub(HubClient hub) {
        this.hub = hub;
    }

    HubClient hub() {
        return hub;
    }

    boolean isVoicechatReady() {
        return api != null && serverStarted;
    }

    // ------------------------------------------------------------------ SVC

    @Override
    public String getPluginId() {
        return PLUGIN_ID;
    }

    @Override
    public void initialize(VoicechatApi voicechatApi) {
        // Bei einem spaeten Laden (Server laeuft schon) kommt kein VoicechatServerStartedEvent mehr.
        if (voicechatApi instanceof VoicechatServerApi serverApi) {
            api = serverApi;
        }
    }

    @Override
    public void registerEvents(EventRegistration registration) {
        registration.registerEvent(VoicechatServerStartedEvent.class, this::onServerStarted);
        // Lowest priority: runs after mute plugins, so a muted player isn't heard over the bridge either.
        registration.registerEvent(MicrophonePacketEvent.class, this::onMicrophone, Integer.MIN_VALUE);
        // Nur als Hinweis: Die Ereignisse kommen vor der Aenderung (abbrechbar); der naechste Tick gleicht ab.
        registration.registerEvent(JoinGroupEvent.class, e -> plugin.runNextTick(this::tick));
        registration.registerEvent(LeaveGroupEvent.class, e -> plugin.runNextTick(this::tick));
    }

    private void onServerStarted(VoicechatServerStartedEvent event) {
        api = event.getVoicechat();
        // SVC behaelt Gruppen nicht ueber Neustarts; alte IDs sind ungueltig.
        // Kanaele gehoeren zur alten SVC-Instanz und werden im naechsten Tick neu angelegt.
        plugin.runNextTick(() -> {
            serverStarted = true;
            groupKeys.clear();
            groupIds.clear();
            groupFailureLogged = false;
            for (Member m : members.values()) {
                m.channel = null;
            }
            tick();
        });
    }

    /** SVC-Netzwerk-Thread. Nur lesen, nie abbrechen: die Gruppe hoert sich in SVC ganz normal. */
    private void onMicrophone(MicrophonePacketEvent event) {
        try {
            HubClient h = hub;
            if (event.isCancelled() || h == null || !helloSent || !h.isConnected()) {
                return;
            }
            VoicechatConnection sender = event.getSenderConnection();
            if (sender == null) {
                return;
            }
            MicrophonePacket packet = event.getPacket();
            if (packet == null || packet.isWhispering()) {
                return;
            }
            Group group = sender.getGroup();
            if (group == null) {
                return;
            }
            String key = groupKeys.get(group.getId());
            if (key == null) {
                return;
            }
            UUID uuid = sender.getPlayer().getUuid();
            Member m = members.get(uuid);
            if (m == null || !m.key.equals(key)) {
                return; // join noch nicht gemeldet; der naechste Tick holt das nach
            }
            byte[] opus = packet.getOpusEncodedData();
            if (opus == null || opus.length == 0) {
                return;
            }
            h.sendAudio(Frames.encodeMic(defs.get(key).keyBytes(), uuid, opus));
        } catch (Throwable t) {
            // nie in SVC werfen
        }
    }

    // ------------------------------------------------------------------ Haupt-Thread

    /** Jede Sekunde (und nach Gruppen-Ereignissen): Gruppen sichern, Mitglieder abgleichen. */
    void tick() {
        VoicechatServerApi a = api;
        if (a == null || !serverStarted) {
            return;
        }
        try {
            ensureGroups(a);
            syncMembers(a);
        } catch (Throwable t) {
            long now = System.currentTimeMillis();
            if (now - lastTickError > 60_000) { // hoechstens eine Meldung pro Minute
                lastTickError = now;
                log.log(Level.WARNING, "Abgleich mit Simple Voice Chat fehlgeschlagen", t);
            }
        }
    }

    private void ensureGroups(VoicechatServerApi a) {
        for (GroupDef def : defs.values()) {
            UUID id = groupIds.get(def.key());
            if (id != null && a.getGroup(id) != null) {
                continue;
            }
            if (id != null) {
                groupKeys.remove(id);
                groupIds.remove(def.key());
            }
            Group group = findByName(a, def.name());
            boolean created = false;
            if (group == null) {
                Group.Builder b = a.groupBuilder()
                        .setName(def.name())
                        .setPersistent(true)
                        .setHidden(false)
                        .setType(Group.Type.OPEN);
                if (def.password() != null && !def.password().isEmpty()) {
                    b.setPassword(def.password());
                }
                group = b.build();
                created = group != null;
            }
            if (group == null) {
                if (!groupFailureLogged) {
                    groupFailureLogged = true;
                    log.warning("Gruppe '" + def.name() + "' konnte nicht angelegt werden (SVC-Server noch nicht bereit?)");
                }
                continue;
            }
            groupIds.put(def.key(), group.getId());
            groupKeys.put(group.getId(), def.key());
            log.info((created ? "Gruppe angelegt: " : "Vorhandene Gruppe uebernommen: ") + def.name() + " [" + def.key() + "]");
        }
    }

    private static Group findByName(VoicechatServerApi a, String name) {
        Group fallback = null;
        for (Group g : a.getGroups()) {
            if (name.equals(g.getName())) {
                if (g.isPersistent()) {
                    return g;
                }
                if (fallback == null) {
                    fallback = g;
                }
            }
        }
        return fallback;
    }

    private void syncMembers(VoicechatServerApi a) {
        Set<UUID> seen = new HashSet<>();
        for (Player p : Bukkit.getOnlinePlayers()) {
            UUID uuid = p.getUniqueId();
            VoicechatConnection conn = a.getConnectionOf(uuid);
            if (conn == null) {
                continue;
            }
            Group g = conn.getGroup();
            String key = g == null ? null : groupKeys.get(g.getId());
            if (key == null) {
                continue;
            }
            seen.add(uuid);
            Member m = members.get(uuid);
            if (m != null && !m.key.equals(key)) {
                removeMember(m);
                m = null;
            }
            if (m == null) {
                m = new Member(uuid, key, p.getName());
                members.put(uuid, m);
                if (helloSent) {
                    sendText(Frames.join(key, uuid, m.name));
                }
            }
            UUID worldId = p.getWorld().getUID();
            StaticAudioChannel ch = m.channel;
            if (ch == null || ch.isClosed() || !worldId.equals(m.worldId)) {
                UUID channelId = channelIds.computeIfAbsent(uuid, u -> UUID.randomUUID());
                m.channel = null;
                flush(ch);
                m.channel = a.createStaticAudioChannel(channelId, a.fromServerLevel(p.getWorld()), conn);
                m.worldId = worldId;
            }
        }
        for (Member m : new ArrayList<>(members.values())) {
            if (!seen.contains(m.uuid)) {
                removeMember(m);
            }
        }
        // Kanal-IDs von Spielern, die nicht mehr online sind, vergessen.
        channelIds.keySet().removeIf(u -> Bukkit.getPlayer(u) == null);
    }

    private void removeMember(Member m) {
        members.remove(m.uuid, m);
        StaticAudioChannel ch = m.channel;
        m.channel = null;
        flush(ch);
        if (helloSent) {
            sendText(Frames.leave(m.key, m.uuid));
        }
    }

    private void sendText(String text) {
        HubClient h = hub;
        if (h != null) {
            h.sendText(text);
        }
    }

    /** Ende des Audio-Stroms an den Client melden (leeres Paket), damit nichts nachhaengt. */
    private static void flush(StaticAudioChannel ch) {
        if (ch == null) {
            return;
        }
        try {
            if (!ch.isClosed()) {
                ch.flush();
            }
        } catch (Throwable ignored) {
            // Spieler weg oder SVC gestoppt
        }
    }

    /** Beim Abschalten: Kanaele loslassen. */
    void shutdown() {
        for (Member m : members.values()) {
            StaticAudioChannel ch = m.channel;
            m.channel = null;
            flush(ch);
        }
        members.clear();
        helloSent = false;
    }

    // ------------------------------------------------------------------ Hub (HttpClient-Threads)

    @Override
    public void onOpen() {
        plugin.runNextTick(() -> {
            HubClient h = hub;
            if (h == null || !h.isConnected()) {
                return;
            }
            h.sendText(Frames.hello(serverName, new ArrayList<>(defs.keySet())));
            helloSent = true;
            for (Member m : members.values()) {
                h.sendText(Frames.join(m.key, m.uuid, m.name));
            }
        });
    }

    @Override
    public void onClosed() {
        plugin.runNextTick(() -> helloSent = false);
    }

    @Override
    public void onBinary(byte[] data) {
        Frames.HubAudio audio = Frames.decodeHubAudio(data);
        if (audio == null || audio.opus().length == 0) {
            return;
        }
        for (Member m : members.values()) {
            if (!m.key.equals(audio.key())) {
                continue;
            }
            StaticAudioChannel ch = m.channel;
            if (ch != null && !ch.isClosed()) {
                try {
                    ch.send(audio.opus());
                } catch (Throwable ignored) {
                    // Spieler gerade weg; der naechste Tick raeumt auf
                }
            }
        }
    }

    @Override
    public void onText(String text) {
        if (!"speakers".equals(Frames.type(text))) {
            return;
        }
        Frames.Speakers sp = Frames.parseSpeakers(text);
        if (sp == null || !defs.containsKey(sp.group())) {
            return;
        }
        int gen = speakerGen.merge(sp.group(), 1, Integer::sum);
        Component bar = sp.names().isEmpty() ? Component.empty()
                : Component.text("🔊 " + String.join(", ", sp.names()));
        plugin.runNextTick(() -> {
            showActionBar(sp.group(), bar);
            if (!sp.names().isEmpty()) {
                plugin.runLater(() -> {
                    if (speakerGen.getOrDefault(sp.group(), 0) == gen) {
                        showActionBar(sp.group(), Component.empty());
                    }
                }, SPEAKERS_SHOW_TICKS);
            }
        });
    }

    private void showActionBar(String key, Component bar) {
        for (Member m : members.values()) {
            if (!m.key.equals(key)) {
                continue;
            }
            Player p = Bukkit.getPlayer(m.uuid);
            if (p != null) {
                p.sendActionBar(bar);
            }
        }
    }

    // ------------------------------------------------------------------ Status

    List<String> statusLines() {
        List<String> lines = new ArrayList<>();
        HubClient h = hub;
        lines.add("Hub: " + (h == null ? "aus (keine hub-url)" : (h.isConnected() ? "verbunden" : "getrennt") + " - " + h.displayUrl()));
        lines.add("Server-Name: " + serverName + ", Simple Voice Chat: " + (isVoicechatReady() ? "bereit" : "noch nicht gestartet"));
        for (GroupDef def : defs.values()) {
            UUID id = groupIds.get(def.key());
            List<String> names = new ArrayList<>();
            for (Member m : members.values()) {
                if (m.key.equals(def.key())) {
                    names.add(m.name);
                }
            }
            names.sort(String.CASE_INSENSITIVE_ORDER);
            lines.add("Gruppe " + def.key() + " \"" + def.name() + "\" " + (id == null ? "(fehlt)" : "(aktiv)")
                    + " - " + names.size() + " Mitglied(er)" + (names.isEmpty() ? "" : ": " + String.join(", ", names)));
        }
        return lines;
    }
}
