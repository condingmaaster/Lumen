# Spike: WebRTC in Tauri unter Linux (27.12.2026)

**Frage:** Funktioniert Voice (WebRTC) in der Linux-Webview von Tauri (WebKitGTK 2.54, Debian 13)?

**Ergebnis: Nein.** Debians WebKitGTK ist ohne WebRTC gebaut (`libwebkit2gtk-4.1` linkt kein
`libgstwebrtc`, kein `webrtcbin`). Auch mit `enable-webrtc` + Permission-Handler bleibt
`typeof RTCPeerConnection === "undefined"`.

| Funktion | ohne Einstellungen | mit WebRTC-Einstellungen + Permission-Handler |
|---|---|---|
| `RTCPeerConnection` | fehlt | fehlt |
| `createOffer` / Loopback | nein | nein |
| `getUserMedia({audio})` | NotAllowedError | funktioniert |
| `getDisplayMedia` | vorhanden | vorhanden, braucht Nutzer-Klick (ungetestet) |

**Weg A (LiveKit Rust SDK im App-Kern):** lädt ein fertiges libwebrtc (~149 MiB von den
livekit/rust-sdks-Releases), braucht zum Linken aber clang 21 (Debian 13 hat clang 19).
Dazu käme eigener Audio-/Video-/Screenshare-Code in Rust.

**Entscheidung:** Desktop-Hülle mit **Electron** (Weg B). Die Oberfläche (`apps/client`) und
`livekit-client` laufen unverändert, Voice/Webcam/Screenshare funktionieren auf Linux und Windows.
