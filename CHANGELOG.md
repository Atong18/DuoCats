# Changelog

All notable changes to **DuoCats Core Edition** will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added - 2026-12-30 08:54:34 UTC
- **Hold & drag to push** (`src/push.js`, `src/main.js`, `src/cat-motion.js`, `src/cat-pose.js`): while a window is dragged with the left button, the cat runs behind it, puts both paws on the edge, and pushes along; when the window turns back, it runs round to the other side. While anything else is dragged, it pushes at the cursor. Held without moving, it heaves against it. The other cat is shoved along when it is in the way. A plain click still taps.
- Desktop host (`app/src/desk.rs`) reports the release of the left button and, while it is held, the frame rectangle of the window under it (never its title or contents; the rectangle stays on this computer). Adds the `Win32_Graphics_Dwm` feature of the `windows` crate.
- The note window in the web sandbox can be moved by its header.
- New peer action `push` (begins / ends), validated like all others. Earlier `0.1.0` builds ignore it and stay compatible.

**Why:** holding the left button used to do nothing beyond the first tap. An earlier, unreleased attempt rolled a ball of thread out of nowhere; what was wanted is the pushing itself, so the ball is gone.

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

### Intentionally Excluded from Core Edition
- Remote cursor towing / `SetCursorPos` automation.
- Extended breeds, skins, yarn-ball soccer, dried fish, quick chat drawer, and `2× Right Ctrl` chat hotkey (previewed only as part of the extended desktop concept in the demo video).
