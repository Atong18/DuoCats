# Security Policy

## Scope & Threat Model

**DuoCats Core Edition (`v0.2.0`)** is a lightweight desktop companion and peer-to-peer toy app. Its security design prioritizes three principles: **no silent data collection**, **no remote system control**, and **authenticated, minimal-trust peer connections**.

### Supported Versions

| Version | Supported |
|---|---|
| `0.2.x` (Core Edition) | Yes |
| `0.1.x` | No, please update |

---

## Cryptographic Pairing & P2P Authentication

Desktop pairing uses [Iroh 1.7.0](https://iroh.computer/) over QUIC with TLS 1.3 transport encryption.

1. **Pairing Code & Slow KDF (`app/src/net.rs`)**
   - Each user holds a 12-character code drawn from a 32-symbol unambiguous alphabet (`23456789ABCDEFGHJKLMNPQRSTUVWXYZ`).
   - The listening endpoint identity (`SecretKey`) is derived with **200,000 chained rounds of SHA-256** (`"duo-cats pairing v1 {code}"` followed by iterated hashing). This increases brute-force cost against offline or online code guessing.
2. **Connection-Bound Proof Handshake**
   - Before application messages are accepted, the caller exports TLS keying material bound to the active QUIC connection (`export_keying_material`, label `"duo-cats proof"`) and computes a SHA-256 proof combining the ALPN (`duo-cats/4`), exported secret, and callee key material.
   - The receiver verifies the proof using **constant-time byte comparison** to resist timing side channels. Unverified peers are disconnected immediately (`WRONG`).
3. **First-Peer Pinning & Stranger Approval**
   - The first peer that proves knowledge of your pairing code is pinned locally as your expected partner.
   - Any subsequent connection arriving from a different endpoint identity — even if it knows the same pairing code — is blocked with `STRANGER` until you explicitly approve it inside Settings (**Pair → Let In / Block**).
4. **Network Discovery & Relay (`app/src/way.rs`, `DUO_RELAY`)**
   - To avoid routing local traffic through third-party VPN/TUN adapters, `way.rs` performs STUN discovery directly on the active physical network interface using public STUN servers (`stun.chat.bilibili.com`, `stun.miwifi.com`, `stun.hitv.com`, `stun.cloudflare.com`) and public DNS resolvers (`223.5.5.5`, `119.29.29.29`, `1.1.1.1`).
   - When direct P2P hole-punching succeeds, **both paired peers necessarily see each other's public or LAN IP address** (standard for direct peer-to-peer UDP/QUIC transport).
   - When direct NAT traversal fails, encrypted QUIC traffic may traverse Iroh relays or a custom relay specified via the `DUO_RELAY` environment variable. Because QUIC encryption is end-to-end, relays only see ciphertext and connection metadata (IP address, timing, packet sizes), never plaintext notes or state.

---

## Local Data & What Leaves Your Machine

| Data Category | Leaves Machine? | Notes |
|---|---|---|
| Screenshots / screen contents | **No** | Core Edition never captures screen pixels or window titles. |
| Typed text / keystrokes | **No** | See exact hook scope below. |
| Cat position, animation state, toy state | **Only to paired peer** | Sent over encrypted Iroh QUIC datagrams/streams (or local `server.mjs` WebSocket in sandbox mode). |
| IP address / connection endpoint | **Paired peer (and STUN / relay)** | Direct P2P exposes your IP address to your paired peer; relay fallback exposes it only as transport metadata to the relay. |
| Paper Note text (up to 60 chars) | **Only to paired peer** | Transmitted only when you actively toss a note to your partner. |
| Display name & chosen look (`mo` / `nuo` / `xian` / `ha` / `sa`) | **Only to paired peer** | Shared inside the authenticated session. |
| Local profile & pinned peer data | **No** | Stored locally under `%LOCALAPPDATA%\io.github.duocats.app`. |
| Telemetry / analytics / crash dumps | **No** | Zero tracking SDKs, zero phone-home endpoints. |
| Diagnostics text | **Only if you paste it somewhere** | Settings → Pair → **复制排查信息** puts a few lines on the clipboard: version, browser engine, graphics chip, screen size, and connection state. No pairing code, name, or address. |
| STUN discovery packets | **Public STUN servers** | Standard RFC 8489 binding requests to discover your reflexive UDP address/port. |

---

## Exact Windows Hook Scope

The Windows desktop app registers lightweight input hooks solely for local UX behavior:

- **Hotkey detection:** Detects `3× Right Alt` within a short window to cycle between **Stay**, **Work**, and **Hide** modes.
- **Typing cadence detection (Work mode):** Observes only *timestamps* of key activity so the cat steps aside while you are actively typing. Virtual key values are never logged, buffered, stored, or sent over the network.
- **Mouse buttons & wheel:** Observes left- and middle-button press/release, right-button press, and wheel steps so the cat can tap, push while the left button is held, aim and pounce with the middle one, or climb. Clicks still reach the program underneath, except a right-click on your own cat, which opens its menu.
- **Window being dragged:** While the left button is held, the app reads the frame rectangle of the window under it, so the cat can push at its edge. It never reads the title, contents, or owning program, does not keep the rectangle, and does not send it: your partner's app only learns that the cat is pushing and where the cat is.
- **Click-through hit testing:** Checks cursor coordinates against the rendered cat bounds and open menus to toggle `WS_EX_TRANSPARENT`.

## What the Mac App Reads

The Mac app (`app/src/desk_macos.rs`) installs no event tap and no key monitor, and asks for no Accessibility, Input Monitoring, or Screen Recording permission.

- **Keyboard:** the system's running count of key presses, to notice that somebody is typing, and whether Command or Control is down, so that shortcuts do not count. It never asks which key was pressed, with one exception: the state of the right Option key, for the three taps that switch modes.
- **Mouse:** position, buttons, and the system's count of clicks; scrolling through an AppKit monitor that only reports scroll events.
- **Window being dragged:** while the left button is held, the list of windows on screen is read once to find the one under the cursor, then only that window's frame. The app uses number, owner process, layer, and frame, never titles or contents, and sends none of it.

### Intentionally Excluded Capabilities

To keep the attack surface minimal and transparent for open-source users, the following capabilities are **intentionally removed** from DuoCats Core Edition:

- Remote cursor towing / `SetCursorPos` automation.
- Screen capture, window-title scraping, or clipboard reading.
- `2× Right Ctrl` quick-chat hotkey and chat drawer.
- Dynamic remote code execution, external CDN scripts, or plugin loading.

---

## Application & Sandbox Hardening

- **WebView2 CSP (`app/tauri.conf.json`):** Enforces `default-src 'none'`, `script-src 'self'`, `font-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'none'`, and restricts `connect-src` to `'self'`, `ipc:`, and `http://ipc.localhost`.
- **Navigation guard (`app/src/main.rs`):** Permits only `http`/`https` navigation targeting `tauri.localhost`.
- **Frame, queue & concurrency bounds (`app/src/net.rs`):** Caps reassembled frames at `64 KiB` (max `64` fragments), bounds the non-position outbound queue (`kind == 0`) to `256` entries, and bounds concurrent incoming handshakes.
- **DOM & peer validation (`src/*.js`):** Renders dynamic text with `textContent` / DOM APIs (no `innerHTML` sinks) and validates peer JSON types, finite coordinates, string lengths, and allowlisted toy/look IDs.
- **Local Web Sandbox (`server.mjs`):**
  - Binds to `127.0.0.1` by default (expose to LAN only with explicit `--lan` or `HOST=0.0.0.0`).
  - Restricts `GET /info` to loopback / same-host requests.
  - Enforces WebSocket FIN-bit validation, frame size limits, buffer caps, room limits, pairing-code rate limiting, and `msg.kind` allowlisting (`paper`, `cloth`, `blanket`) for queued notes.
  - **Note on LAN Sandbox:** `server.mjs` uses unencrypted `ws://` / `http://` intended strictly for loopback or trusted home LAN testing. Do **not** expose `server.mjs` directly to the public internet without a TLS reverse proxy and authentication.
- **GitHub Pages Site (`docs/`):** Static assets only, strict meta CSP, zero third-party fonts/scripts/analytics, and no dynamic `innerHTML`.

---

## Known Limitations

- Pairing codes are 12 characters consisting of 11 random symbols plus 1 check symbol (`55` bits of entropy over the 32-symbol alphabet). Treat your pairing code like a private password; rotate it immediately (**Settings → Pair → Renew Code**) if exposed.
- On Windows, the WebView2 Runtime must be installed locally; DuoCats does not bundle an installer for it.
- The Mac app is signed locally but not notarized by Apple, so Gatekeeper blocks the first launch until you allow it.
- Binary releases are unsigned unless built/signed by a distributor, so Windows SmartScreen may show an informational prompt.

---

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately through **GitHub Security Advisories** (`Security → Advisories → Report a vulnerability` in this repository). Include:

- Affected component and version (e.g., `app/src/net.rs`, `server.mjs`, `v0.2.0`).
- Steps to reproduce or a minimal proof of concept.
- Potential impact (privacy leak, authentication bypass, denial of service, code execution).

You can expect an initial acknowledgment as soon as a maintainer reviews the advisory.
