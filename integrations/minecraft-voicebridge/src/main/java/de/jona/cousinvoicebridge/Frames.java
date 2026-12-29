package de.jona.cousinvoicebridge;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Rahmen zwischen Plugin und Hub (siehe integrations/voice-bridge/PROTOCOL.md).
 * Reine Hilfsklasse ohne Bukkit-/SVC-Abhaengigkeiten, damit sie ohne Server testbar ist.
 *
 * <pre>
 * plugin -> hub: 0x01 | keyLen:u8 | key (utf-8) | uuid (16 Byte, msb+lsb, big endian) | opus
 * hub -> plugin: 0x02 | keyLen:u8 | key | opus
 * </pre>
 */
public final class Frames {

    public static final byte MIC = 0x01;
    public static final byte HUB_AUDIO = 0x02;

    private Frames() {
    }

    /** Ein Audio-Rahmen eines Spielers aus Minecraft. */
    public record MicFrame(String key, UUID uuid, byte[] opus) {
    }

    /** Der Mix der anderen Orte fuer eine Gruppe. */
    public record HubAudio(String key, byte[] opus) {
    }

    /** {"t":"speakers",...} */
    public record Speakers(String group, List<String> names) {
    }

    /** UTF-8 des Gruppen-Schluessels; 1..255 Byte. */
    public static byte[] keyBytes(String key) {
        if (key == null || key.isEmpty()) {
            throw new IllegalArgumentException("Gruppen-Schluessel ist leer");
        }
        byte[] b = key.getBytes(StandardCharsets.UTF_8);
        if (b.length > 255) {
            throw new IllegalArgumentException("Gruppen-Schluessel laenger als 255 Byte: " + key);
        }
        return b;
    }

    // ---------------------------------------------------------------- binaer

    public static byte[] encodeMic(String key, UUID uuid, byte[] opus) {
        return encodeMic(keyBytes(key), uuid, opus);
    }

    /** Variante mit bereits kodiertem Schluessel (spart die UTF-8-Kodierung pro Rahmen). */
    public static byte[] encodeMic(byte[] key, UUID uuid, byte[] opus) {
        ByteBuffer buf = ByteBuffer.allocate(2 + key.length + 16 + opus.length);
        buf.put(MIC).put((byte) key.length).put(key);
        buf.putLong(uuid.getMostSignificantBits()).putLong(uuid.getLeastSignificantBits());
        buf.put(opus);
        return buf.array();
    }

    /** Gegenstueck zu {@link #encodeMic}; null, wenn der Rahmen nicht passt. */
    public static MicFrame decodeMic(byte[] data) {
        if (data == null || data.length < 2 || data[0] != MIC) {
            return null;
        }
        int keyLen = data[1] & 0xFF;
        if (keyLen == 0 || data.length < 2 + keyLen + 16) {
            return null;
        }
        ByteBuffer buf = ByteBuffer.wrap(data);
        String key = new String(data, 2, keyLen, StandardCharsets.UTF_8);
        buf.position(2 + keyLen);
        UUID uuid = new UUID(buf.getLong(), buf.getLong());
        byte[] opus = new byte[buf.remaining()];
        buf.get(opus);
        return new MicFrame(key, uuid, opus);
    }

    public static byte[] encodeHubAudio(String key, byte[] opus) {
        byte[] k = keyBytes(key);
        ByteBuffer buf = ByteBuffer.allocate(2 + k.length + opus.length);
        buf.put(HUB_AUDIO).put((byte) k.length).put(k).put(opus);
        return buf.array();
    }

    /** Dekodiert einen 0x02-Rahmen vom Hub; null, wenn er nicht passt. */
    public static HubAudio decodeHubAudio(byte[] data) {
        if (data == null || data.length < 2 || data[0] != HUB_AUDIO) {
            return null;
        }
        int keyLen = data[1] & 0xFF;
        if (keyLen == 0 || data.length < 2 + keyLen) {
            return null;
        }
        String key = new String(data, 2, keyLen, StandardCharsets.UTF_8);
        int off = 2 + keyLen;
        byte[] opus = new byte[data.length - off];
        System.arraycopy(data, off, opus, 0, opus.length);
        return new HubAudio(key, opus);
    }

    // ---------------------------------------------------------------- text (JSON)

    public static String hello(String server, List<String> groupKeys) {
        StringBuilder sb = new StringBuilder("{\"t\":\"hello\",\"server\":").append(quote(server)).append(",\"groups\":[");
        for (int i = 0; i < groupKeys.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(quote(groupKeys.get(i)));
        }
        return sb.append("]}").toString();
    }

    public static String join(String group, UUID uuid, String name) {
        return "{\"t\":\"join\",\"group\":" + quote(group) + ",\"uuid\":" + quote(uuid.toString())
                + ",\"name\":" + quote(name) + "}";
    }

    public static String leave(String group, UUID uuid) {
        return "{\"t\":\"leave\",\"group\":" + quote(group) + ",\"uuid\":" + quote(uuid.toString()) + "}";
    }

    /** Liest einen speakers-Rahmen; null bei anderem Typ oder kaputtem JSON. */
    public static Speakers parseSpeakers(String json) {
        Object parsed;
        try {
            parsed = new JsonReader(json).readDocument();
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!(parsed instanceof Map<?, ?> obj) || !"speakers".equals(obj.get("t"))
                || !(obj.get("group") instanceof String group)) {
            return null;
        }
        List<String> names = new ArrayList<>();
        if (obj.get("names") instanceof List<?> list) {
            for (Object o : list) {
                if (o instanceof String s) {
                    names.add(s);
                }
            }
        }
        return new Speakers(group, Collections.unmodifiableList(names));
    }

    /** Typ eines Text-Rahmens ("t"), oder null. */
    public static String type(String json) {
        try {
            return new JsonReader(json).readDocument() instanceof Map<?, ?> m && m.get("t") instanceof String t ? t : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static String quote(String s) {
        StringBuilder sb = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                default -> {
                    if (c < 0x20 || c == 0x2028 || c == 0x2029) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        return sb.append('"').toString();
    }

    /** Kleiner JSON-Leser (Objekte, Arrays, Strings, Zahlen, true/false/null) fuer die wenigen Hub-Rahmen. */
    static final class JsonReader {
        private final String s;
        private int pos;
        private int depth;

        JsonReader(String s) {
            if (s == null) {
                throw new IllegalArgumentException("null");
            }
            this.s = s;
        }

        Object readDocument() {
            Object v = readValue();
            skipWs();
            if (pos != s.length()) {
                throw error("Zeichen nach dem Ende");
            }
            return v;
        }

        private Object readValue() {
            skipWs();
            if (pos >= s.length()) {
                throw error("unerwartetes Ende");
            }
            char c = s.charAt(pos);
            return switch (c) {
                case '{' -> readObject();
                case '[' -> readArray();
                case '"' -> readString();
                case 't' -> literal("true", Boolean.TRUE);
                case 'f' -> literal("false", Boolean.FALSE);
                case 'n' -> literal("null", null);
                default -> {
                    if (c == '-' || (c >= '0' && c <= '9')) {
                        yield readNumber();
                    }
                    throw error("unerwartetes Zeichen '" + c + "'");
                }
            };
        }

        private Map<String, Object> readObject() {
            enter();
            pos++; // {
            Map<String, Object> map = new LinkedHashMap<>();
            skipWs();
            if (peek() == '}') {
                pos++;
                depth--;
                return map;
            }
            while (true) {
                skipWs();
                if (peek() != '"') {
                    throw error("Schluessel erwartet");
                }
                String key = readString();
                skipWs();
                expect(':');
                map.put(key, readValue());
                skipWs();
                char c = next();
                if (c == '}') {
                    depth--;
                    return map;
                }
                if (c != ',') {
                    throw error("',' oder '}' erwartet");
                }
            }
        }

        private List<Object> readArray() {
            enter();
            pos++; // [
            List<Object> list = new ArrayList<>();
            skipWs();
            if (peek() == ']') {
                pos++;
                depth--;
                return list;
            }
            while (true) {
                list.add(readValue());
                skipWs();
                char c = next();
                if (c == ']') {
                    depth--;
                    return list;
                }
                if (c != ',') {
                    throw error("',' oder ']' erwartet");
                }
            }
        }

        private String readString() {
            pos++; // "
            StringBuilder sb = new StringBuilder();
            while (true) {
                char c = next();
                if (c == '"') {
                    return sb.toString();
                }
                if (c == '\\') {
                    char e = next();
                    switch (e) {
                        case '"' -> sb.append('"');
                        case '\\' -> sb.append('\\');
                        case '/' -> sb.append('/');
                        case 'b' -> sb.append('\b');
                        case 'f' -> sb.append('\f');
                        case 'n' -> sb.append('\n');
                        case 'r' -> sb.append('\r');
                        case 't' -> sb.append('\t');
                        case 'u' -> {
                            if (pos + 4 > s.length()) {
                                throw error("kurzes \\u");
                            }
                            try {
                                sb.append((char) Integer.parseInt(s.substring(pos, pos + 4), 16));
                            } catch (NumberFormatException ex) {
                                throw error("kaputtes \\u");
                            }
                            pos += 4;
                        }
                        default -> throw error("unbekanntes Escape \\" + e);
                    }
                } else if (c < 0x20) {
                    throw error("Steuerzeichen im String");
                } else {
                    sb.append(c);
                }
            }
        }

        private Double readNumber() {
            int start = pos;
            while (pos < s.length() && "+-0123456789.eE".indexOf(s.charAt(pos)) >= 0) {
                pos++;
            }
            try {
                return Double.valueOf(s.substring(start, pos));
            } catch (NumberFormatException e) {
                throw error("kaputte Zahl");
            }
        }

        private Object literal(String word, Object value) {
            if (!s.startsWith(word, pos)) {
                throw error("unbekanntes Wort");
            }
            pos += word.length();
            return value;
        }

        private void enter() {
            if (++depth > 32) {
                throw error("zu tief verschachtelt");
            }
        }

        private void skipWs() {
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (c != ' ' && c != '\t' && c != '\n' && c != '\r') {
                    return;
                }
                pos++;
            }
        }

        private char peek() {
            if (pos >= s.length()) {
                throw error("unerwartetes Ende");
            }
            return s.charAt(pos);
        }

        private char next() {
            char c = peek();
            pos++;
            return c;
        }

        private void expect(char c) {
            if (next() != c) {
                throw error("'" + c + "' erwartet");
            }
        }

        private IllegalArgumentException error(String msg) {
            return new IllegalArgumentException("JSON: " + msg + " bei " + pos);
        }
    }
}
