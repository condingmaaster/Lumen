package de.jona.lumenlicht;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Schickt JSON per HTTP POST an Lumen (nur 127.0.0.1:47823).
 * Laeuft komplett auf einem eigenen Daemon-Thread; der Spiel-Thread ruft nur {@link #trySend} auf,
 * das sofort zurueckkehrt. Hoechstens eine Anfrage gleichzeitig.
 */
final class LumenSender {
    static final String HOST = "127.0.0.1";
    static final int PORT = 47823;
    static final URI ENDPOINT = URI.create("http://" + HOST + ":" + PORT + "/minecraft/state");

    private static final long BACKOFF_MS = 5_000;
    private static final long TOKEN_RETRY_MS = 10_000;

    private final ScheduledExecutorService exec;
    private final HttpClient http;
    private final AtomicBoolean inFlight = new AtomicBoolean(false);
    private final Path tokenFile = tokenPath();

    private volatile String token;
    private volatile long backoffUntil;

    LumenSender() {
        exec = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "LumenLicht-Sender");
            t.setDaemon(true);
            t.setPriority(Thread.MIN_PRIORITY);
            return t;
        });
        http = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofMillis(500))
                .proxy(HttpClient.Builder.NO_PROXY)
                .followRedirects(HttpClient.Redirect.NEVER)
                .executor(exec)
                .build();
        // Token sofort und danach alle 10 s neu lesen, solange keiner da ist.
        exec.scheduleWithFixedDelay(this::reloadTokenIfMissing, 0, TOKEN_RETRY_MS, TimeUnit.MILLISECONDS);
    }

    /** true, wenn ein Token vorhanden ist und Lumen gerade nicht im Backoff steckt. */
    boolean ready(long now) {
        return token != null && now >= backoffUntil && !inFlight.get();
    }

    boolean backingOff(long now) {
        return token == null || now < backoffUntil;
    }

    /**
     * Versucht, den Body zu senden. Gibt false zurueck (ohne zu blockieren), wenn gerade nicht gesendet
     * werden kann; der Aufrufer behaelt dann seine Events fuer den naechsten Versuch.
     */
    boolean trySend(String body) {
        String tok = token;
        if (tok == null || System.currentTimeMillis() < backoffUntil) return false;
        if (!inFlight.compareAndSet(false, true)) return false;
        try {
            HttpRequest req = HttpRequest.newBuilder(ENDPOINT)
                    .timeout(Duration.ofMillis(1_000))
                    .header("Content-Type", "application/json")
                    .header("X-Lumen-Token", tok)
                    .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                    .build();
            http.sendAsync(req, HttpResponse.BodyHandlers.discarding())
                    .whenComplete((resp, err) -> {
                        try {
                            if (err != null) {
                                backoffUntil = System.currentTimeMillis() + BACKOFF_MS;
                            } else if (resp.statusCode() == 401 || resp.statusCode() == 403) {
                                // Token falsch/veraltet: neu einlesen, kurz Pause.
                                token = null;
                                backoffUntil = System.currentTimeMillis() + BACKOFF_MS;
                                exec.execute(this::reloadTokenIfMissing);
                            } else if (resp.statusCode() >= 400) {
                                backoffUntil = System.currentTimeMillis() + BACKOFF_MS;
                            }
                        } catch (Throwable ignored) {
                            // nie in irgendetwas hineinwerfen
                        } finally {
                            inFlight.set(false);
                        }
                    });
            return true;
        } catch (Throwable t) {
            inFlight.set(false);
            backoffUntil = System.currentTimeMillis() + BACKOFF_MS;
            return false;
        }
    }

    void shutdown() {
        try {
            exec.shutdownNow();
        } catch (Throwable ignored) {
        }
    }

    private void reloadTokenIfMissing() {
        if (token != null) return;
        try {
            if (tokenFile != null && Files.isRegularFile(tokenFile) && Files.size(tokenFile) < 4096) {
                String t = Files.readString(tokenFile, StandardCharsets.UTF_8).trim();
                if (!t.isEmpty() && t.chars().allMatch(c -> c > 0x20 && c < 0x7f)) {
                    token = t;
                    backoffUntil = 0;
                }
            }
        } catch (Throwable ignored) {
            // Datei fehlt / nicht lesbar: in 10 s erneut
        }
    }

    /** Windows: %APPDATA%\Lumen\minecraft-token, macOS: ~/Library/Application Support/Lumen, sonst $XDG_CONFIG_HOME bzw. ~/.config/Lumen. */
    static Path tokenPath() {
        try {
            String os = System.getProperty("os.name", "").toLowerCase(java.util.Locale.ROOT);
            String home = System.getProperty("user.home", ".");
            Path base;
            if (os.contains("win")) {
                String appdata = System.getenv("APPDATA");
                base = appdata != null && !appdata.isBlank() ? Path.of(appdata) : Path.of(home, "AppData", "Roaming");
            } else if (os.contains("mac")) {
                base = Path.of(home, "Library", "Application Support");
            } else {
                String xdg = System.getenv("XDG_CONFIG_HOME");
                base = xdg != null && !xdg.isBlank() ? Path.of(xdg) : Path.of(home, ".config");
            }
            return base.resolve("Lumen").resolve("minecraft-token");
        } catch (Throwable t) {
            return null;
        }
    }
}
