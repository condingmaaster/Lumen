package de.jona.cousinvoicebridge;

import de.maxhenkel.voicechat.api.BukkitVoicechatService;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.command.PluginCommand;
import org.bukkit.command.TabCompleter;
import org.bukkit.configuration.file.FileConfiguration;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.logging.Level;
import java.util.regex.Pattern;

/** Simple-Voice-Chat-Addon: verbindet Bruecken-Gruppen mit dem Voice-Bridge-Hub (Lumen + Discord). */
public final class CousinVoiceBridgePlugin extends JavaPlugin implements TabCompleter {

    /** Wie Voicechat.GROUP_REGEX in SVC 2.6 (sonst wirft groupBuilder().build()). */
    private static final Pattern SVC_GROUP_NAME = Pattern.compile("^[^\\p{C}\\s][^\\p{C}]{0,23}$");

    private VoiceBridge bridge;
    private HubClient hub;
    private BukkitTask ticker;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        FileConfiguration cfg = getConfig();

        String serverName = cfg.getString("server-name", "minecraft").trim();
        List<VoiceBridge.GroupDef> groups = readGroups(cfg);
        if (groups.isEmpty()) {
            getLogger().warning("Keine gueltigen Gruppen in config.yml (groups) - es wird nichts verbunden.");
        }

        bridge = new VoiceBridge(this, serverName.isEmpty() ? "minecraft" : serverName, groups);

        BukkitVoicechatService service = getServer().getServicesManager().load(BukkitVoicechatService.class);
        if (service == null) {
            getLogger().severe("Simple Voice Chat (BukkitVoicechatService) nicht gefunden - Plugin wird deaktiviert.");
            getServer().getPluginManager().disablePlugin(this);
            return;
        }
        service.registerPlugin(bridge);

        String hubUrl = cfg.getString("hub-url", "").trim();
        String token = cfg.getString("token", "");
        if (isValidHubUrl(hubUrl)) {
            if (token == null || token.isEmpty()) {
                getLogger().warning("token ist leer - der Hub wird die Verbindung vermutlich ablehnen.");
            }
            hub = new HubClient(hubUrl, token, getLogger(), bridge);
            bridge.setHub(hub);
            hub.start();
        } else {
            getLogger().warning("hub-url fehlt oder ist keine ws://- bzw. wss://-Adresse - nur die Gruppen werden angelegt.");
        }

        ticker = getServer().getScheduler().runTaskTimer(this, bridge::tick, 20L, 20L);

        PluginCommand cmd = getCommand("voicebridge");
        if (cmd != null) {
            cmd.setExecutor(this);
            cmd.setTabCompleter(this);
        }
    }

    @Override
    public void onDisable() {
        if (ticker != null) {
            ticker.cancel();
            ticker = null;
        }
        if (hub != null) {
            try {
                hub.stop();
            } catch (Throwable t) {
                getLogger().log(Level.WARNING, "Fehler beim Trennen vom Hub", t);
            }
            hub = null;
        }
        if (bridge != null) {
            bridge.setHub(null);
            bridge.shutdown();
        }
    }

    private List<VoiceBridge.GroupDef> readGroups(FileConfiguration cfg) {
        List<VoiceBridge.GroupDef> out = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        Set<String> names = new HashSet<>();
        for (Map<?, ?> raw : cfg.getMapList("groups")) {
            Object k = raw.get("key");
            Object n = raw.get("name");
            Object pw = raw.get("password");
            String key = k == null ? "" : String.valueOf(k).trim();
            String name = n == null ? "" : String.valueOf(n).trim();
            String password = pw == null ? null : String.valueOf(pw);
            if (key.isEmpty() || name.isEmpty()) {
                getLogger().warning("Gruppe ohne key oder name in config.yml uebersprungen: " + raw);
                continue;
            }
            byte[] keyBytes;
            try {
                keyBytes = Frames.keyBytes(key);
            } catch (IllegalArgumentException e) {
                getLogger().warning(e.getMessage());
                continue;
            }
            if (!SVC_GROUP_NAME.matcher(name).matches()) {
                getLogger().warning("Ungueltiger Gruppenname fuer Simple Voice Chat (max. 24 Zeichen, kein Leerzeichen am Anfang): "
                        + name + " - uebersprungen");
                continue;
            }
            if (!keys.add(key) || !names.add(name)) {
                getLogger().warning("Doppelte Gruppe in config.yml uebersprungen: " + key + " / " + name);
                continue;
            }
            out.add(new VoiceBridge.GroupDef(key, name, password, keyBytes));
        }
        return out;
    }

    private static boolean isValidHubUrl(String url) {
        if (url == null || url.isEmpty()) {
            return false;
        }
        try {
            URI u = URI.create(url);
            String scheme = u.getScheme();
            return u.getHost() != null && ("ws".equalsIgnoreCase(scheme) || "wss".equalsIgnoreCase(scheme));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** Auf dem Haupt-Thread im naechsten Tick ausfuehren; still verworfen, wenn das Plugin aus ist. */
    void runNextTick(Runnable r) {
        runLater(r, 0L);
    }

    void runLater(Runnable r, long ticks) {
        if (!isEnabled()) {
            return;
        }
        try {
            Runnable safe = () -> {
                try {
                    r.run();
                } catch (Throwable t) {
                    getLogger().log(Level.WARNING, "Fehler in CousinVoiceBridge", t);
                }
            };
            if (ticks <= 0) {
                getServer().getScheduler().runTask(this, safe);
            } else {
                getServer().getScheduler().runTaskLater(this, safe, ticks);
            }
        } catch (Throwable ignored) {
            // Plugin wird gerade deaktiviert
        }
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (args.length == 0 || !"status".equalsIgnoreCase(args[0])) {
            sender.sendMessage("Benutzung: /" + label + " status");
            return true;
        }
        if (bridge == null) {
            sender.sendMessage("CousinVoiceBridge ist nicht aktiv.");
            return true;
        }
        sender.sendMessage("--- CousinVoiceBridge ---");
        for (String line : bridge.statusLines()) {
            sender.sendMessage(line);
        }
        return true;
    }

    @Override
    public List<String> onTabComplete(CommandSender sender, Command command, String alias, String[] args) {
        if (args.length == 1 && "status".startsWith(args[0].toLowerCase())) {
            return List.of("status");
        }
        return List.of();
    }
}
