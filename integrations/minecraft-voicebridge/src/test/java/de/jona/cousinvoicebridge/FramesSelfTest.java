package de.jona.cousinvoicebridge;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Selbsttest der Rahmen (ohne JUnit). Laeuft per {@code gradlew selfTest} bzw. bei {@code build}. */
public final class FramesSelfTest {

    private static int checks;

    public static void main(String[] args) {
        micFrameLayout();
        micRoundTrip();
        hubAudio();
        keyLimits();
        textFrames();
        speakers();
        tokenUrl();
        System.out.println("FramesSelfTest: " + checks + " Pruefungen bestanden");
    }

    private static void micFrameLayout() {
        UUID uuid = UUID.fromString("00112233-4455-6677-8899-aabbccddeeff");
        byte[] opus = {(byte) 0xF8, (byte) 0xFF, (byte) 0xFE};
        byte[] f = Frames.encodeMic("talk", uuid, opus);
        byte[] expected = {
                0x01, 4, 't', 'a', 'l', 'k',
                0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77,
                (byte) 0x88, (byte) 0x99, (byte) 0xAA, (byte) 0xBB, (byte) 0xCC, (byte) 0xDD, (byte) 0xEE, (byte) 0xFF,
                (byte) 0xF8, (byte) 0xFF, (byte) 0xFE};
        check(Arrays.equals(expected, f), "0x01-Layout: " + Arrays.toString(f));
    }

    private static void micRoundTrip() {
        UUID uuid = UUID.randomUUID();
        byte[] opus = new byte[120];
        for (int i = 0; i < opus.length; i++) {
            opus[i] = (byte) (i * 7);
        }
        String key = "grüppe-ä";
        Frames.MicFrame m = Frames.decodeMic(Frames.encodeMic(key, uuid, opus));
        check(m != null && m.key().equals(key) && m.uuid().equals(uuid) && Arrays.equals(m.opus(), opus), "0x01 Hin und zurueck");
        check(Frames.encodeMic(key, uuid, opus)[1] == key.getBytes(StandardCharsets.UTF_8).length, "keyLen in UTF-8-Bytes");
        check(Frames.decodeMic(new byte[]{0x01, 4, 't'}) == null, "0x01 zu kurz");
        check(Frames.decodeMic(Frames.encodeHubAudio("talk", opus)) == null, "0x02 ist kein 0x01");
    }

    private static void hubAudio() {
        byte[] opus = {1, 2, 3, 4, 5};
        byte[] f = Frames.encodeHubAudio("talk", opus);
        check(Arrays.equals(new byte[]{0x02, 4, 't', 'a', 'l', 'k', 1, 2, 3, 4, 5}, f), "0x02-Layout");
        Frames.HubAudio a = Frames.decodeHubAudio(f);
        check(a != null && a.key().equals("talk") && Arrays.equals(a.opus(), opus), "0x02 dekodieren");
        Frames.HubAudio empty = Frames.decodeHubAudio(new byte[]{0x02, 1, 'x'});
        check(empty != null && empty.key().equals("x") && empty.opus().length == 0, "0x02 ohne Opus");
        check(Frames.decodeHubAudio(new byte[]{0x02, 5, 't', 'a'}) == null, "0x02 keyLen zu gross");
        check(Frames.decodeHubAudio(new byte[]{0x02, 0}) == null, "0x02 leerer Schluessel");
        check(Frames.decodeHubAudio(new byte[]{0x01, 1, 'x'}) == null, "0x01 ist kein 0x02");
        check(Frames.decodeHubAudio(new byte[0]) == null, "leerer Rahmen");
        check(Frames.decodeHubAudio(null) == null, "null-Rahmen");
        // keyLen ist vorzeichenlos (bis 255)
        String longKey = "k".repeat(200);
        Frames.HubAudio l = Frames.decodeHubAudio(Frames.encodeHubAudio(longKey, opus));
        check(l != null && l.key().equals(longKey), "keyLen > 127");
    }

    private static void keyLimits() {
        Frames.keyBytes("k".repeat(255));
        check(true, "255 Byte erlaubt");
        expectIae(() -> Frames.keyBytes("k".repeat(256)), "256 Byte abgelehnt");
        expectIae(() -> Frames.keyBytes("ä".repeat(128)), "256 UTF-8-Byte abgelehnt");
        expectIae(() -> Frames.keyBytes(""), "leerer Schluessel abgelehnt");
    }

    private static void textFrames() {
        check(Frames.hello("lobby", List.of("talk", "build")).equals("{\"t\":\"hello\",\"server\":\"lobby\",\"groups\":[\"talk\",\"build\"]}"), "hello");
        check(Frames.hello("lobby", List.of()).equals("{\"t\":\"hello\",\"server\":\"lobby\",\"groups\":[]}"), "hello ohne Gruppen");
        UUID u = UUID.fromString("00112233-4455-6677-8899-aabbccddeeff");
        check(Frames.join("talk", u, "Jona").equals("{\"t\":\"join\",\"group\":\"talk\",\"uuid\":\"00112233-4455-6677-8899-aabbccddeeff\",\"name\":\"Jona\"}"), "join");
        check(Frames.leave("talk", u).equals("{\"t\":\"leave\",\"group\":\"talk\",\"uuid\":\"00112233-4455-6677-8899-aabbccddeeff\"}"), "leave");
        check(Frames.quote("a\"b\\c\n\u0001").equals("\"a\\\"b\\\\c\\n\\u0001\""), "Escaping");
        // eigenes JSON muss sich selbst lesen koennen
        check("join".equals(Frames.type(Frames.join("t", u, "we\"ird\\name"))), "join lesbar");
    }

    private static void speakers() {
        Frames.Speakers s = Frames.parseSpeakers("{\"t\":\"speakers\",\"group\":\"talk\",\"names\":[\"Anna (Discord)\",\"Ben (Lumen)\"]}");
        check(s != null && s.group().equals("talk") && s.names().equals(List.of("Anna (Discord)", "Ben (Lumen)")), "speakers");
        Frames.Speakers ws = Frames.parseSpeakers(" { \"names\" : [ \"Z\\u00fcl\\u00e4 \\\"Q\\\"\" ] , \"t\":\"speakers\", \"group\":\"talk\", \"x\": {\"y\":[1,2.5e3,true,null]} } ");
        check(ws != null && ws.names().equals(List.of("Zülä \"Q\"")), "speakers mit Escapes/Leerraum/Zusatzfeldern");
        Frames.Speakers emoji = Frames.parseSpeakers("{\"t\":\"speakers\",\"group\":\"talk\",\"names\":[\"\\ud83c\\udfae Max\"]}");
        check(emoji != null && emoji.names().get(0).equals("🎮 Max"), "Surrogat-Paare");
        Frames.Speakers none = Frames.parseSpeakers("{\"t\":\"speakers\",\"group\":\"talk\",\"names\":[]}");
        check(none != null && none.names().isEmpty(), "leere Sprecherliste");
        check(Frames.parseSpeakers("{\"t\":\"hello\",\"group\":\"talk\"}") == null, "anderer Typ");
        check(Frames.parseSpeakers("{\"t\":\"speakers\"}") == null, "ohne group");
        check(Frames.parseSpeakers("{\"t\":\"speakers\",\"group\":\"talk\",\"names\":[") == null, "kaputtes JSON");
        check(Frames.parseSpeakers("not json") == null, "kein JSON");
        check(Frames.parseSpeakers("[".repeat(100)) == null, "zu tief");
        check(Frames.type("{\"t\":\"speakers\"}").equals("speakers"), "type");
        check(Frames.type("{}") == null, "type fehlt");
    }

    private static void tokenUrl() {
        check(HubClient.withToken("ws://h:8750/mc", "a b&c").equals("ws://h:8750/mc?token=a+b%26c"), "Token-URL");
        check(HubClient.withToken("ws://h/mc?x=1", "t").equals("ws://h/mc?x=1&token=t"), "Token-URL mit Query");
        check(HubClient.withToken("ws://h/mc", "").equals("ws://h/mc"), "ohne Token");
    }

    private static void expectIae(Runnable r, String what) {
        try {
            r.run();
        } catch (IllegalArgumentException e) {
            check(true, what);
            return;
        }
        check(false, what);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            System.err.println("FEHLER: " + what);
            System.exit(1);
        }
    }
}
