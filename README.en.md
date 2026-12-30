# DuoCats · Core Edition (`v0.1.0`)

**Two cats, two cursors, one cozy desktop.**

[中文说明](README.md) · [Security Policy](SECURITY.md) · [Changelog](CHANGELOG.md) · [GitHub Pages Site](docs/index.html)

![DuoCats Promo Banner](assets/promo-banner.png)

DuoCats is a lightweight, open-source desktop companion where two minimalist cats — Black Cat (**mo**) and Orange Cat (**nuo**) — live on a transparent, click-through Windows overlay. They follow each cursor, nap, play with tactile desk toys, and gracefully step aside when you type or enter fullscreen apps. Connect directly over **Iroh 1.7.0 encrypted P2P** with a **12-digit pairing code** and zero self-hosted servers, or run the zero-dependency local web sandbox straight in your browser.

> **Demo Video Scope Note**  
> [`docs/assets/demo.mp4`](docs/assets/demo.mp4) (and the GitHub Pages showcase) previews the **extended desktop experience**, which includes concept features that are **not bundled in Open-Source Core `v0.1.0`** (extra cat/dog breeds & skins, yarn-ball soccer, dried fish, quick chat drawer, and remote cursor towing which was intentionally excluded for safety). Core Edition stays small, auditable, and strictly minimal — see the breakdown below.

---

## What's in Core Edition `v0.1.0`

### Included

- **Transparent Click-Through Overlay (Windows):** Borderless, shadowless Tauri v2 overlay with always-on-top self-recovery, multi-monitor roam toggle, and system tray controls.
- **3-Mode Focus Control (`3× Right Alt`):** Cycle between **Stay** (`常驻`), **Work** (`工作`, automatically hides during continuous typing and fullscreen apps while passing clicks through), and **Hide** (`隐藏`).
- **Zero-Server Iroh Encrypted P2P:** 12-digit pairing code, 200,000-round SHA-256 identity derivation, connection-bound proof handshake, first-peer pinning with explicit stranger approval, physical-NIC proxy/VPN bypass (`way.rs`), relay fallback, and custom relay support via `DUO_RELAY`.
- **Two Classic Cats:** Black Cat (`mo`) and Orange Cat (`nuo`), selectable/swappable in Settings. Includes cursor following, click paw taps, scroll roll/climb, shake cuddle, idle naps/stretches, and direct petting or lifting of your partner's cat.
- **Three Classic Tactile Toys:**
  - **Red String Tug-of-War (`rope`):** Pull back and forth on a shared red string.
  - **Paper Note Ball (`paper`):** Jot a short note (up to 60 chars), crumple it into a ball, and toss it over.
  - **Cozy Blanket (`cloth`):** Leave a warm blanket waiting until your partner returns.
- **Hold & Drag to Push:** Drag a window with the left button and your cat runs behind it, puts both paws on the edge, and pushes along; turn back and it runs round to the other side. Drag anything else and it pushes at the cursor. Push into the other cat and that one is shoved along. In Work mode the cat does not grow for it.
- **Hand-Drawn Bubble Menu & Offline Playmate:** Right-click your cat for the sketched radial menu (Red String / Paper Note / Blanket / Settings), pick partner placement (Follow Cursor / Bottom-Right / Fixed), or play offline with the built-in AI partner (`src/partner.js`).
- **Zero-Dependency Local Web Sandbox (`server.mjs`):** Pure Node.js HTTP + WebSocket server binding to `127.0.0.1:5270` by default.

### Intentionally Excluded (Shown Only in Extended Video Preview)

- Remote cursor towing (`SetCursorPos` automation is completely removed from Core Edition).
- Additional cat/dog breeds, skins, yarn-ball soccer scoring, dried fish, and middle-click charge pounce.
- Quick chat drawer and `2× Right Ctrl` chat hotkey.

---

## Privacy & Security Highlights

See [SECURITY.md](SECURITY.md) for the full threat model and data-flow table.

- **Zero screenshots:** Never captures screen pixels, window titles, or clipboard contents.
- **Zero keylogging:** The Windows hook observes only `3× Right Alt` taps and typing-rhythm timestamps for Work mode — never character values.
- **Zero remote cursor hijacking:** `SetCursorPos` and cursor-towing IPC/UI are completely excluded.
- **Hardened P2P pairing:** 200,000-round SHA-256 KDF, TLS keying-material proof with constant-time comparison, and first-peer pinning with explicit stranger approval.
- **Strict WebView & DOM boundaries:** Tight CSP, navigation restricted to `tauri.localhost`, peer message validation, bounded frame/queue sizes, and zero dynamic `innerHTML` sinks.
- **Loopback-default sandbox:** `server.mjs` listens on `127.0.0.1` unless `--lan` or `HOST=0.0.0.0` is explicitly specified; `GET /info` is restricted to loopback / same-host requests.

---

## Quick Start

### 1. Windows Core Edition (`DuoCats.exe`)

1. Download `DuoCats-core-win64.exe` from this repository's **Releases** page. (If prompted, install the official [Microsoft WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).)
2. Launch `DuoCats-core-win64.exe`. Look for the cat icon in your system tray and your companion cat on screen.
3. **12-Digit P2P Pairing:**
   - Right-click your cat → **Settings** → **Pair**.
   - Share your 12-digit code with your partner, or paste theirs into the input field and click **Connect**.
   - To run two independent instances on one machine, pass `--new`: `DuoCats-core-win64.exe --new`.
4. **Custom Relay (Optional):** Set `DUO_RELAY` before launch to use your own Iroh relay:

```powershell
$env:DUO_RELAY = "https://your-relay.example.com"
.\DuoCats-core-win64.exe
```

### 2. Zero-Dependency Local Web Sandbox

Requires Node.js 18+. No `npm install` needed:

```bash
node server.mjs
```

- Listens on `http://127.0.0.1:5270` by default — open two browser tabs to test pairing and toys.
- Custom port: `node server.mjs 5280`
- Opt-in home LAN access (do not expose directly to the public internet):

```bash
node server.mjs --lan
```

(Or set `HOST=0.0.0.0`.)

### 3. Build From Source (Rust / Tauri v2)

Prerequisites: Rust 1.92+ (Windows MSVC toolchain) and WebView2.

```bash
cd app
cargo test
cargo build --release --features custom-protocol
```

The compiled executable is written to `app/target/release/duo-cats.exe`.  
For clean, reproducible binaries without local workspace paths embedded in panic strings, pass `--remap-path-prefix` via `RUSTFLAGS`.

---

## Controls & Shortcuts

| Action | Behavior |
|---|---|
| `3× Right Alt` | Cycle focus mode: **Stay** → **Work** → **Hide** |
| Right-click cat | Open hand-drawn menu (Red String / Paper Note / Blanket / Settings) |
| Click / Scroll / Shake | Paw tap, roll/climb, and gentle cuddle wiggle |
| Hold left button and drag | Push with both paws: against the edge of a window being moved, otherwise at the cursor |
| Pet or lift partner's cat | Direct playful interaction |
| Settings → Partner Placement | Choose **Follow Cursor**, **Bottom-Right**, or **Fixed** |

---

## GitHub Pages Site

The bilingual static landing page lives in `docs/` (zero external CDNs, fonts, or trackers) and deploys automatically via [`.github/workflows/pages.yml`](.github/workflows/pages.yml). Enable **Settings → Pages → Source: GitHub Actions** in your repository settings.

---

## Repository Layout

```text
DuoCats/
├── app/                   # Tauri v2 + Rust desktop host (overlay, Iroh P2P, NIC bypass)
├── src/                   # Frontend rendering, physics, toys, AI partner, vendored libs
├── assets/                # README promo banner (1280×640)
├── docs/                  # Bilingual GitHub Pages site & metadata-stripped demo video
├── .github/workflows/     # GitHub Pages deployment workflow
├── index.html             # Shared entry point for desktop & web sandbox
├── server.mjs             # Zero-dependency local HTTP + WebSocket sandbox server
├── SECURITY.md            # Threat model & vulnerability reporting
├── CHANGELOG.md           # Release history
└── LICENSE                # MIT License
```

---

## License & Credits

Released under the [MIT License](LICENSE).

Built with gratitude for these open-source projects and public-domain assets:

- [Iroh](https://iroh.computer/) — Encrypted QUIC P2P transport & relay network
- [Tauri v2](https://tauri.app/) — Lightweight desktop application framework
- [anime.js](https://animejs.com/) (MIT) — Smooth animation helpers
- [perfect-freehand](https://github.com/steveruizok/perfect-freehand) (MIT) — Hand-drawn stroke geometry
- [ZCOOL KuaiLe](https://github.com/googlefonts/zcool-kuaile) (SIL OFL-1.1) — Display typeface
- [Freesound](https://freesound.org/) (CC0) — Public-domain cat vocalizations (see `src/calls/SOURCES.md`)
- Demo video music: Kevin MacLeod — *Fluffing a Duck*, *Carefree* (CC BY 4.0)
