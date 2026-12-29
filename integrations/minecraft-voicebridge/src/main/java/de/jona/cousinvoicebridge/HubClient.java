package de.jona.cousinvoicebridge;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * WebSocket-Verbindung zum Hub ({@code java.net.http.WebSocket}, keine Zusatzbibliothek).
 * Verbindet neu mit Backoff 1 s -> 30 s. Blockiert nie den Aufrufer und wirft nie nach aussen.
 * Callbacks des {@link Handler} laufen auf Threads des HttpClient.
 */
final class HubClient {

    interface Handler {
        /** Verbindung steht; hier hello + joins senden. */
        void onOpen();

        /** Verbindung weg (wird nur aufgerufen, wenn sie vorher offen war). */
        void onClosed();

        void onText(String text);

        void onBinary(byte[] data);
    }

    private static final long BACKOFF_MIN_MS = 1_000;
    private static final long BACKOFF_MAX_MS = 30_000;
    private static final long STABLE_AFTER_MS = 10_000;
    private static final long PING_INTERVAL_S = 15;
    private static final long DEAD_AFTER_MS = 45_000;
    /** Rahmen, die hoechstens auf das Senden warten duerfen, bevor Audio verworfen wird (~0,5 s). */
    private static final int MAX_PENDING_AUDIO = 25;
    /** Obergrenze fuer wartende Text-Rahmen, damit bei einem haengenden Socket nichts unbegrenzt waechst. */
    private static final int MAX_PENDING_TOTAL = 2_000;

    private final URI uri;
    private final String displayUrl;
    private final Logger log;
    private final Handler handler;
    private final ScheduledExecutorService exec;
    private final HttpClient http;

    private final Object lock = new Object();
    private volatile boolean running;
    private volatile WebSocket ws;
    private volatile long lastSeen;
    private volatile long lastErrorLog;
    private Attempt current;
    private long backoffMs = BACKOFF_MIN_MS;
    private boolean failureLogged;

    // Ausgehende Rahmen: java.net.http.WebSocket erlaubt nur ein offenes send gleichzeitig.
    private final Object sendLock = new Object();
    private CompletableFuture<?> sendTail = CompletableFuture.completedFuture(null);
    private final AtomicInteger pending = new AtomicInteger();

    HubClient(String hubUrl, String token, Logger log, Handler handler) {
        this.displayUrl = hubUrl;
        this.uri = URI.create(withToken(hubUrl, token));
        this.log = log;
        this.handler = handler;
        this.exec = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "CousinVoiceBridge-Hub");
            t.setDaemon(true);
            return t;
        });
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }

    static String withToken(String hubUrl, String token) {
        if (token == null || token.isEmpty()) {
            return hubUrl;
        }
        String sep = hubUrl.contains("?") ? "&" : "?";
        return hubUrl + sep + "token=" + URLEncoder.encode(token, StandardCharsets.UTF_8);
    }

    String displayUrl() {
        return displayUrl;
    }

    boolean isConnected() {
        return ws != null;
    }

    void start() {
        running = true;
        exec.execute(this::connect);
        exec.scheduleAtFixedRate(this::keepAlive, PING_INTERVAL_S, PING_INTERVAL_S, TimeUnit.SECONDS);
    }

    void stop() {
        running = false;
        WebSocket w;
        synchronized (lock) {
            w = ws;
            ws = null;
            current = null;
        }
        if (w != null) {
            try {
                w.sendClose(WebSocket.NORMAL_CLOSURE, "plugin disabled");
            } catch (Throwable ignored) {
                // egal, abort folgt
            }
            try {
                w.abort();
            } catch (Throwable ignored) {
                // egal
            }
        }
        exec.shutdownNow();
        try {
            http.shutdownNow();
        } catch (Throwable ignored) {
            // egal
        }
    }

    /** Text-Rahmen senden (nur wenn verbunden; sonst verworfen). */
    void sendText(String text) {
        WebSocket w = ws;
        if (w == null || pending.get() >= MAX_PENDING_TOTAL) {
            return;
        }
        enqueue(w, sock -> sock.sendText(text, true));
    }

    /** Audio-Rahmen senden; bei Rueckstau oder ohne Verbindung verworfen. */
    void sendAudio(byte[] frame) {
        WebSocket w = ws;
        if (w == null || pending.get() >= MAX_PENDING_AUDIO) {
            return;
        }
        enqueue(w, sock -> sock.sendBinary(ByteBuffer.wrap(frame), true));
    }

    private void enqueue(WebSocket w, Function<WebSocket, CompletableFuture<WebSocket>> op) {
        synchronized (sendLock) {
            pending.incrementAndGet();
            sendTail = sendTail
                    .handle((r, e) -> null)
                    .thenCompose(v -> {
                        if (w != ws) {
                            return CompletableFuture.<WebSocket>completedFuture(null);
                        }
                        try {
                            return op.apply(w);
                        } catch (Throwable t) {
                            return CompletableFuture.<WebSocket>failedFuture(t);
                        }
                    })
                    .whenComplete((r, e) -> pending.decrementAndGet());
        }
    }

    private void connect() {
        if (!running) {
            return;
        }
        Attempt attempt = new Attempt();
        synchronized (lock) {
            current = attempt;
        }
        try {
            http.newWebSocketBuilder()
                    .connectTimeout(Duration.ofSeconds(10))
                    .buildAsync(uri, attempt)
                    .whenComplete((w, e) -> {
                        if (e != null) {
                            attempt.finish(null, describe(e));
                        }
                    });
        } catch (Throwable t) {
            attempt.finish(null, describe(t));
        }
    }

    private void keepAlive() {
        WebSocket w = ws;
        if (w == null) {
            return;
        }
        if (System.currentTimeMillis() - lastSeen > DEAD_AFTER_MS) {
            Attempt a;
            synchronized (lock) {
                a = current;
            }
            if (a != null) {
                a.finish(w, "keine Antwort vom Hub");
            }
            return;
        }
        try {
            w.sendPing(ByteBuffer.allocate(0));
        } catch (Throwable ignored) {
            // ein frueherer Ping ist noch offen oder der Socket ist zu; der Timeout oben faengt das ab
        }
    }

    private static String describe(Throwable t) {
        Throwable c = t;
        while (c.getCause() != null && (c instanceof java.util.concurrent.CompletionException
                || c instanceof java.util.concurrent.ExecutionException)) {
            c = c.getCause();
        }
        String msg = c.getMessage();
        return c.getClass().getSimpleName() + (msg == null || msg.isEmpty() ? "" : ": " + msg);
    }

    /** Ein Verbindungsversuch; meldet sein Ende genau einmal. */
    private final class Attempt implements WebSocket.Listener {
        private final AtomicBoolean finished = new AtomicBoolean();
        private volatile boolean opened;
        private volatile long openedAt;
        private final StringBuilder text = new StringBuilder();
        private final ByteArrayOutputStream binary = new ByteArrayOutputStream();

        @Override
        public void onOpen(WebSocket webSocket) {
            synchronized (lock) {
                if (!running || current != this || finished.get()) {
                    webSocket.abort();
                    return;
                }
                opened = true;
                openedAt = System.currentTimeMillis();
                lastSeen = openedAt;
                ws = webSocket;
                failureLogged = false;
            }
            log.info("Mit dem Hub verbunden: " + displayUrl);
            webSocket.request(1);
            safe(handler::onOpen);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            lastSeen = System.currentTimeMillis();
            text.append(data);
            if (last) {
                String msg = text.toString();
                text.setLength(0);
                safe(() -> handler.onText(msg));
            } else if (text.length() > 1 << 20) {
                text.setLength(0);
                finish(webSocket, "Text-Rahmen zu gross");
                return null;
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket webSocket, ByteBuffer data, boolean last) {
            lastSeen = System.currentTimeMillis();
            byte[] chunk = new byte[data.remaining()];
            data.get(chunk);
            if (last && binary.size() == 0) {
                safe(() -> handler.onBinary(chunk));
            } else {
                binary.writeBytes(chunk);
                if (last) {
                    byte[] all = binary.toByteArray();
                    binary.reset();
                    safe(() -> handler.onBinary(all));
                } else if (binary.size() > 1 << 20) {
                    binary.reset();
                    finish(webSocket, "Binaer-Rahmen zu gross");
                    return null;
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onPing(WebSocket webSocket, ByteBuffer message) {
            lastSeen = System.currentTimeMillis();
            return WebSocket.Listener.super.onPing(webSocket, message);
        }

        @Override
        public CompletionStage<?> onPong(WebSocket webSocket, ByteBuffer message) {
            lastSeen = System.currentTimeMillis();
            webSocket.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            finish(webSocket, "geschlossen (" + statusCode + (reason == null || reason.isEmpty() ? "" : " " + reason) + ")");
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            finish(webSocket, describe(error));
        }

        void finish(WebSocket webSocket, String reason) {
            if (!finished.compareAndSet(false, true)) {
                return;
            }
            boolean wasOpen;
            boolean logFailure = false;
            long delay;
            synchronized (lock) {
                wasOpen = opened && ws == webSocket && webSocket != null;
                if (wasOpen) {
                    ws = null;
                }
                if (current == this) {
                    current = null;
                }
                if (!running) {
                    return;
                }
                if (!wasOpen && !failureLogged) {
                    failureLogged = true;
                    logFailure = true;
                }
                // Backoff erst zuruecksetzen, wenn die Verbindung eine Weile stand; sonst haemmert ein Hub,
                // der direkt wieder schliesst (z. B. falsches Token), jede Sekunde.
                if (wasOpen && System.currentTimeMillis() - openedAt >= STABLE_AFTER_MS) {
                    backoffMs = BACKOFF_MIN_MS;
                }
                delay = backoffMs;
                backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
            }
            if (webSocket != null) {
                try {
                    webSocket.abort();
                } catch (Throwable ignored) {
                    // egal
                }
            }
            if (wasOpen) {
                log.warning("Verbindung zum Hub getrennt: " + reason + "; neuer Versuch laeuft");
                safe(handler::onClosed);
            } else if (logFailure) {
                log.warning("Hub nicht erreichbar (" + displayUrl + "): " + reason
                        + "; versuche es weiter (Backoff bis 30 s), weitere Fehlversuche werden nicht geloggt");
            }
            try {
                exec.schedule(HubClient.this::connect, delay, TimeUnit.MILLISECONDS);
            } catch (Throwable ignored) {
                // Executor beendet (Plugin wird deaktiviert)
            }
        }

        private void safe(Runnable r) {
            try {
                r.run();
            } catch (Throwable t) {
                long now = System.currentTimeMillis();
                if (now - lastErrorLog > 60_000) { // hoechstens eine Meldung pro Minute
                    lastErrorLog = now;
                    log.log(Level.WARNING, "Fehler beim Verarbeiten eines Hub-Rahmens", t);
                }
            }
        }
    }
}
