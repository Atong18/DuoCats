# Changelog

All notable changes to **DuoCats Core Edition** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2027-01-01

Changed 2027-01-01 15:48:00 UTC.

### Fixed
- **Sad-face squares, frozen or black screens** (`src/cat-render.js`): the one big shader took up to 18 s to build, with the graphics process blocked all the while; on slower machines Windows then reset the graphics driver and the browser showed its "lost picture" icon instead of the cats. It is now three short programs, built in the background by the features each look needs, on one shared canvas. On the same machine (RTX 5060 Ti) the first cat is ready in about half a second, and no call blocks for more than about 50 ms.
- **A simpler cat instead of none**: until the programs are ready, when the graphics chip is lost, or when it is on the browser's blocklist (`--ignore-gpu-blocklist` is gone from `app/src/main.rs`), the cats are drawn with plain strokes. After three losses within ten minutes it stays that way until the next start.
- **Detail follows the graphics chip** (`src/main.js`): it starts low and is raised by the measured drawing time, instead of starting at the highest level.
- **Page recovery** (`app/src/desk.rs`, `webview2-com`): when the page's process dies, the page is loaded again; when the whole browser process dies, the program restarts.
- **Long-distance connections** (`app/src/net.rs`): handshake steps were limited to 5 s, which slow relay routes can exceed; now 12 s, dialing 25 s, and silence 15 s before a connection counts as lost.
- **Status line while pairing** (`src/net.js`): tells "the other one was not found" from "not through yet" and "no relay reachable", and after a few tries suggests that the other side dials as well.

### Added
- **Peer-scoped offline mail & delivery receipts** (`app/src/net.rs`, `src/net.js`, `tests/mail.test.cjs`), contributed by [hentai-joshu](https://github.com/Atong18/DuoCats/pull/2): isolates pending mail queues per authenticated peer, adds reliable delivery acknowledgements and reconnect retry while maintaining backward compatibility with `v0.1.0`.
- **Passive Ed25519-signed single-exe upgrade** (`app/src/upgrade/`, `upgrade.html`, `src/upgrade-modal.js`, `app/src/bin/duocats_upgrade_admin.rs`): zero-polling passive upgrade over isolated Iroh ALPN (`duocats/upgrade-v1`) and offline signed token (`duoup1:...`), locked to `https://github.com/Atong18/DuoCats/releases/download/`, with dedicated upgrade confirmation popup, opt-in default auto-upgrade switch, full PE/COFF + SHA-256 validation, same-volume `ReplaceFileW` atomic swap, and frontend readiness handshake with automatic `.bak` rollback.
- **PolyForm Noncommercial License 1.0.0 & embedded third-party notices** (`LICENSE`, `app/Cargo.toml`, `index.html`): switches `v0.2.0+` to `PolyForm-Noncommercial-1.0.0` while preserving `v0.1.0` and PR #1/#2 MIT contributor attribution and embedding third-party license texts inside the single executable.
- **macOS app** (`app/src/desk_macos.rs`, `scripts/package-macos.sh`, `.github/workflows/desktop.yml`), contributed by [hentai-joshu](https://github.com/Atong18/DuoCats/pull/1): transparent click-through overlay, menu bar icon, several screens and Spaces, text input, packaging.
- **macOS, brought level with Windows** (changed 2027-01-01 16:09:23 UTC): three taps of the right Option key switch modes; the cat steps aside while you type; it pushes windows being dragged; middle-click pounce; scrolling; quick trackpad taps are no longer missed; opening the app again shows the menu; the page is loaded again when its process dies. None of it needs a permission. One package for Apple silicon and Intel, macOS 13 or later.
- **Sounds on macOS before 15.4** (`src/sound.js`, `src/calls/*.mp3`), which cannot play Ogg; text no longer gets selected while playing with a cat in WebKit (`src/style.css`).
- **Both platforms are built and started for every pull request and every push to `main`** (`.github/workflows/desktop.yml`); the meaning of keys is now decided in one place for both (`app/src/habit.rs`).
- **Siamese (`xian`), Husky (`ha`), and Samoyed (`sa`)** (`src/looks.js`, `src/skins.js`), and barks for the dogs (CC0, see `src/calls/SOURCES.md`).
- **Soccer** (`src/soccer.js`, `src/things.js`, `src/world.js`): yarn ball, two goals, dribbling, shooting, stealing, first to 5; the offline playmate plays too.
- **Middle-click pounce** (`src/main.js`, `app/src/desk.rs`): hold to aim, release to leap.
- **Authorship marks of AT SCIENCE LAB** (2027-01-01 16:28:57 UTC): in `LICENSE`, source headers, the settings page, the file properties on Windows and the Mac, and some less obvious places. They are plain constants: nothing is collected or sent. Both READMEs now thank the author of Cat Cursor and the contributors by name.
- **复制排查信息** (copy diagnostics) in Settings → Pair.
- The `state` message carries a version number, so that soccer is only offered when both sides have it. Connects with `0.1.0`, where new looks show up as a black or orange cat.

**Why:** people reported sad-face squares, a black screen, and failing long-distance connections; three more looks, soccer, the pounce, and lasting Mac support were asked for.

## [0.1.0] - 2026-12-30

Initial open-source release of **DuoCats Core Edition**.

### Added
- Transparent, click-through Windows desktop overlay built with Tauri v2 (`app/`), featuring always-on-top self-recovery, multi-monitor roam toggle, and system tray controls.
- Three-mode focus controller cycled via `3× Right Alt` (or tray / settings): **Stay** (`常驻`), **Work** (`工作`, hides during continuous typing and fullscreen apps), and **Hide** (`隐藏`).
- Zero-server encrypted peer-to-peer networking powered by Iroh 1.7.0 with 12-digit pairing codes, 200,000-round SHA-256 identity derivation, connection-bound proof handshake, first-peer pinning with explicit stranger approval, physical-NIC proxy/VPN bypass (`way.rs`), and custom relay support via `DUO_RELAY`.
- Two classic cats in the core roster: Black Cat (`mo`) and Orange Cat (`nuo`), with natural cursor following, click paw taps, scroll roll/climb, shake cuddle, idle behaviors, and direct petting/lifting.
- Three classic tactile toys: **Red String Tug-of-War** (`rope`), **Paper Note Ball** (`paper`), and **Cozy Blanket** (`cloth`).
- Right-click hand-drawn bubble menu, partner placement options (Follow Cursor / Bottom-Right / Fixed), settings panel, and offline AI playmate (`src/partner.js`).
- Zero-dependency local Web Sandbox (`server.mjs`), binding to `127.0.0.1:5270` by default with opt-in `--lan` support.
- Hardened security baseline: strict WebView CSP, restricted navigation origin, constant-time pairing proof verification, bounded reassembly and outbox queues, and DOM-safe rendering without `innerHTML` sinks.
- Bilingual GitHub Pages introduction site (`docs/`) with metadata-stripped demo video preview, promo banner, and open-source documentation (`README.md`, `README.en.md`, `SECURITY.md`, `LICENSE`).

### Added - 2026-12-30 08:54:34 UTC
- **Hold & drag to push** (`src/push.js`, `src/main.js`, `src/cat-motion.js`, `src/cat-pose.js`): while a window is dragged with the left button, the cat runs behind it, puts both paws on the edge, and pushes along; when the window turns back, it runs round to the other side. While anything else is dragged, it pushes at the cursor. Held without moving, it heaves against it. The other cat is shoved along when it is in the way. A plain click still taps.
- Desktop host (`app/src/desk.rs`) reports the release of the left button and, while it is held, the frame rectangle of the window under it (never its title or contents; the rectangle stays on this computer). Adds the `Win32_Graphics_Dwm` feature of the `windows` crate.
- The note window in the web sandbox can be moved by its header.
- New peer action `push` (begins / ends), validated like all others. Earlier `0.1.0` builds ignore it and stay compatible.

**Why:** holding the left button used to do nothing beyond the first tap. An earlier, unreleased attempt rolled a ball of thread out of nowhere; what was wanted is the pushing itself, so the ball is gone.

### Intentionally Excluded from Core Edition
- Remote cursor towing / `SetCursorPos` automation.
- Extended breeds, skins, yarn-ball soccer, dried fish, quick chat drawer, and `2× Right Ctrl` chat hotkey (previewed only as part of the extended desktop concept in the demo video).
