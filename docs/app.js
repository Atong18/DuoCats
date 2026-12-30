(() => {
  'use strict';

  const STORAGE_KEY = 'duocats_lang';

  const I18N = {
    zh: {
      htmlLang: 'zh-CN',
      title: 'DuoCats · 双猫核心版 — 两只小猫，两个指针，同一张温暖桌面',
      metaDesc: 'DuoCats 双猫核心版 v0.1.0：两只极简小猫，透明穿透 Windows 桌面，12 位配对码 Iroh 端到端加密直连，附零依赖本地网页沙盒。',
      copied: '已复制到剪贴板',
      copyFail: '复制失败，请手动选择命令',
      skip: '跳到正文',
      'brand.tag': 'Core v0.1.0',
      'nav.aria': '页面导航',
      'nav.demo': '演示',
      'nav.features': '特性',
      'nav.privacy': '隐私',
      'nav.start': '开始',
      'hero.kicker': '开源核心版 v0.1.0 · MIT · 零服务器 P2P',
      'hero.title': '两只小猫，两个指针，同一张温暖桌面。',
      'hero.lead': 'DuoCats 把黑猫 mo 和大橘 nuo 放到你透明穿透的 Windows 桌面上。它们跟着指针散步、打盹、玩红线与纸团，打字时安静让位；填上 12 位配对码即可通过 Iroh 端到端加密直连彼此。',
      'hero.ctaDownload': '下载 Windows 核心版',
      'hero.ctaDemo': '观看实机演示',
      'hero.ctaStart': '快速开始',
      'hero.factsAria': '关键规格',
      'hero.fact1': 'Windows 10/11 + WebView2',
      'hero.fact2': 'Iroh 1.7 · QUIC 端到端加密',
      'hero.fact3': '零截图 · 零键盘记录',
      'hero.bannerAlt': 'DuoCats 双猫宣传横幅：黑猫与大橘在米白色纸面背景上隔着红线互动',
      'hero.bannerBadge': 'DUOCATS CORE',
      'hero.bannerCaption': '黑猫 mo 与大橘 nuo · 原生向量姿态渲染 · 无真实照片或追踪脚本',
      'demo.eyebrow': '实机演示',
      'demo.title': '看看两只小猫在桌面上怎么玩',
      'demo.desc': '右侧清楚列出了开源核心版 v0.1.0 已包含的功能，以及视频中作为完整版构想展示、但并未打包进核心版的扩展内容。',
      'demo.videoLabel': '完整版桌面实机演示',
      'demo.videoAria': 'DuoCats 完整版桌面实机演示视频',
      'demo.videoFallback': '当前浏览器不支持 MP4 视频播放，可直接下载 docs/assets/demo.mp4 查看。',
      'demo.videoNote': 'H.264 / AAC · 720×1280 · 60fps · 元数据已清除',
      'demo.coreTitle': '开源核心版 v0.1.0 已包含',
      'demo.coreBadge': '本仓库可下载',
      'demo.core1': '黑猫 (mo) 与大橘 (nuo) 双猫形象，可在设置里随时切换互换',
      'demo.core2': '透明穿透 Windows 桌面层、置顶自恢复、多屏漫游与系统托盘',
      'demo.core3': '三连击右 Alt（3× Right Alt）循环切换：常驻 / 工作 / 隐藏',
      'demo.core4': 'Iroh 1.7.0 端到端加密 P2P、12 位配对码与首次配对锁定',
      'demo.core5': '三件经典手作玩具：红线拔河、纸团纸条、留给对方的小毯子',
      'demo.core6': '离线 AI 小猫陪练与零依赖本地网页沙盒（node server.mjs）',
      'demo.extTitle': '视频中展示的扩展构想',
      'demo.extBadge': '未打包进核心版',
      'demo.ext1': '更多猫狗品种、自定义皮肤与装扮切换',
      'demo.ext2': '毛线球踢球计分、小鱼干互动与中键蓄力扑击',
      'demo.ext3': '远程拖拽光标（出于安全原则，SetCursorPos 已从核心版彻底剔除）',
      'demo.ext4': '快捷聊天抽屉与双击右 Ctrl（2× Right Ctrl）聊天热键',
      'demo.extNote': '核心版刻意保持体积极小、代码透明且易审计，让任何人都能放心在自己的工作电脑上长期开启。',
      'features.eyebrow': '核心特性',
      'features.title': '克制、轻量、真的贴合日常桌面',
      'features.f1.title': '透明穿透桌面层',
      'features.f1.body': '无边框、无阴影、不占任务栏。只有指针移到小猫或展开菜单上时才响应点击，其余所有区域完全穿透到下方的编辑与浏览器窗口。',
      'features.f2.title': '3× Right Alt 三档专注模式',
      'features.f2.body': '连按三次右 Alt 在「常驻 / 工作 / 隐藏」之间切换。工作模式下检测到持续打字或全屏演示时，小猫会自动退到一旁不抢焦点。',
      'features.f3.title': '零服务器 Iroh 加密直连',
      'features.f3.body': '借助 Iroh 1.7.0 QUIC 与真实物理网卡 STUN 探测绕过代理干扰，自动穿透 NAT；必要时回退加密中继，也支持 DUO_RELAY 自定义节点。',
      'features.f4.title': '三件经典手作玩具',
      'features.f4.body': '保留最耐玩、最温暖的三种互动：同时发力的红线拔河、写 60 字揉成团扔过去的纸条，以及留到对方上线才收起的小毯子。',
      'features.toy1': '红线',
      'features.toy2': '纸团',
      'features.toy3': '小毯子',
      'features.f5.title': '离线 AI 小猫陪练',
      'features.f5.body': '对方不在线或想独自摸猫时，内置陪练猫会主动过来拉红线、拆纸团、窝在小毯子边，让桌面在离线状态下也一样生动。',
      'features.f6.title': '零依赖本地网页沙盒',
      'features.f6.body': '无需安装 npm 包，直接执行 node server.mjs 即可在 127.0.0.1:5270 启动浏览器双人沙盒，还可选 --lan 在家庭 Wi-Fi 内体验。',
      'privacy.eyebrow': '隐私与安全承诺',
      'privacy.title': '能留在你电脑里的，绝不向外多发一个字节',
      'privacy.desc': '桌宠类软件往往权限敏感。我们在核心版里主动裁剪掉高风险能力，并把网络与前端边界写进可审计的源码。',
      'privacy.p1.title': '零截图 · 零录屏',
      'privacy.p1.body': '从不截取屏幕像素，也不读取窗口标题、浏览历史或剪贴板内容，无任何遥测与统计 SDK。',
      'privacy.p2.title': '零键盘内容记录',
      'privacy.p2.body': '系统钩子只统计「连按三次右 Alt」以及打字节奏的时间戳（用于工作模式自动避让），绝不采集或发送任何具体字符。',
      'privacy.p3.title': '零远程控制鼠标',
      'privacy.p3.body': '可能带来安全隐患的光标拖拽功能（SetCursorPos）已从 Rust 宿主、IPC 与前端界面中彻底移除。',
      'privacy.p4.title': '强认证与首次配对锁定',
      'privacy.p4.body': '配对码经 200,000 轮 SHA-256 慢哈希派生身份；连接握手采用常量时间证明比对，并锁定首个通过验证的设备，陌生尝试须手动放行。',
      'privacy.stripTitle': '更多工程边界',
      'privacy.stripBody': '严格 WebView CSP 与 tauri.localhost 导航限制 · 分片重组 64 KiB 上限与 256 条发送队列上限 · 零动态 innerHTML · 网页沙盒默认仅监听 127.0.0.1',
      'privacy.stripLink': '阅读 SECURITY.md',
      'start.eyebrow': '快速开始',
      'start.title': '三分钟，把小猫请上桌面或浏览器',
      'start.tablistAria': '安装与启动方式',
      'start.tabWin': 'Windows 核心版',
      'start.tabWeb': '本地网页沙盒',
      'start.tabSrc': '从源码构建',
      'start.win1.title': '下载并启动 DuoCats.exe',
      'start.win1.body': '从 Releases 下载 DuoCats-core-win64.exe 直接运行；若系统提示缺少 WebView2，安装微软官方 WebView2 Runtime 即可。',
      'start.win2.title': '交换 12 位配对码直连',
      'start.win2.body': '右键小猫打开「设置 → 配对」，把你的 12 位配对码发给对方，或粘贴对方的码点「连上」。首次配对后自动锁定。',
      'start.win3.title': '可选：同一台电脑双开或自定义中继',
      'start.win3.body': '传 --new 可启动第二只独立身份的小猫测试互动；需要自建中继节点时，设置环境变量 DUO_RELAY。',
      'start.winCmdLabel': 'PowerShell 可选参数示例',
      'start.webIntro': '需要 Node.js 18+，无需 npm install。默认仅绑定回环地址 127.0.0.1:5270，打开两个标签页就能直接体验拔河、纸团与小毯子。',
      'start.webCmd1Label': '仅本机体验（推荐默认）',
      'start.webCmd2Label': '可信家庭局域网共享（切勿直接暴露公网）',
      'start.srcIntro': '环境要求：Rust 1.92+（Windows MSVC 工具链）与 WebView2。运行单元测试后即可编译轻量发布版二进制。',
      'start.srcCmdLabel': '测试并构建 Release 版本',
      'start.srcNote': '构建产物位于 app/target/release/duo-cats.exe。如需隐藏本机绝对路径，可在构建前通过 RUSTFLAGS 配置 --remap-path-prefix。',
      'start.copy': '复制',
      'start.shortcutsAria': '常用操作',
      'start.sc1': '常驻 / 工作 / 隐藏',
      'start.sc2Key': '右键小猫',
      'start.sc2': '手绘气泡菜单',
      'start.sc3Key': '点击 / 滚轮 / 晃动',
      'start.sc3': '拍爪 / 翻滚 / 贴贴',
      'start.sc4Key': 'TA 的位置',
      'start.sc4': '跟鼠标 / 右下角 / 不动',
      'footer.edition': '双猫核心版 v0.1.0',
      'footer.tagline': '开源、安静、零追踪的桌面双人小猫。',
      'footer.creditsLabel': '致谢与组件',
      'footer.musicCredit': '演示音乐：Kevin MacLeod — Fluffing a Duck, Carefree (CC BY 4.0)'
    },
    en: {
      htmlLang: 'en',
      title: 'DuoCats Core Edition — Two cats, two cursors, one cozy desktop',
      metaDesc: 'DuoCats Core v0.1.0: two minimalist cats on a transparent click-through Windows desktop, connected directly via Iroh encrypted P2P with a 12-digit code and a zero-dep web sandbox.',
      copied: 'Copied to clipboard',
      copyFail: 'Copy failed — please select manually',
      skip: 'Skip to content',
      'brand.tag': 'Core v0.1.0',
      'nav.aria': 'Page navigation',
      'nav.demo': 'Demo',
      'nav.features': 'Features',
      'nav.privacy': 'Privacy',
      'nav.start': 'Quick Start',
      'hero.kicker': 'Open-Source Core v0.1.0 · MIT · Zero-Server P2P',
      'hero.title': 'Two cats, two cursors, one cozy desktop.',
      'hero.lead': 'DuoCats places Black Cat (mo) and Orange Cat (nuo) on a transparent, click-through Windows overlay. They stroll with each cursor, nap, play with a red string and paper notes, step aside when you type, and pair directly over encrypted Iroh P2P with a 12-digit code.',
      'hero.ctaDownload': 'Download Windows Core',
      'hero.ctaDemo': 'Watch Demo',
      'hero.ctaStart': 'Quick Start',
      'hero.factsAria': 'Key specifications',
      'hero.fact1': 'Windows 10/11 + WebView2',
      'hero.fact2': 'Iroh 1.7 · QUIC E2E Encrypted',
      'hero.fact3': 'Zero Screenshots · Zero Keylogging',
      'hero.bannerAlt': 'DuoCats promo banner: Black Cat and Orange Cat playing across a red string on warm archival paper',
      'hero.bannerBadge': 'DUOCATS CORE',
      'hero.bannerCaption': 'Black Cat (mo) & Orange Cat (nuo) · Real vector pose engine · Zero personal photos or trackers',
      'demo.eyebrow': 'Preview',
      'demo.title': 'See how both cats live on the desktop',
      'demo.desc': 'Transparency matters. The right side breaks down exactly what ships in Open-Source Core v0.1.0 versus extended concept features shown in the preview video.',
      'demo.videoLabel': 'Full Desktop Experience Preview',
      'demo.videoAria': 'DuoCats full desktop experience preview video',
      'demo.videoFallback': 'Your browser cannot play MP4 video inline. You can download docs/assets/demo.mp4 directly.',
      'demo.videoNote': 'H.264 / AAC · 720×1280 · 60fps · Metadata stripped',
      'demo.coreTitle': "What's in Open-Source Core v0.1.0",
      'demo.coreBadge': 'In This Release',
      'demo.core1': 'Black Cat (mo) & Orange Cat (nuo), selectable and swappable in Settings',
      'demo.core2': 'Transparent click-through Windows overlay, topmost recovery, multi-monitor roam & tray menu',
      'demo.core3': '3-mode focus boss key (3× Right Alt): Stay / Work / Hide',
      'demo.core4': 'Iroh 1.7.0 encrypted P2P with 12-digit pairing code & first-peer pinning',
      'demo.core5': '3 tactile core toys: Red String tug-of-war, Paper Note ball & Cozy Blanket',
      'demo.core6': 'Offline AI playmate & zero-dependency local web sandbox (node server.mjs)',
      'demo.extTitle': 'Extended Vision Shown in Video',
      'demo.extBadge': 'Not Bundled in Core',
      'demo.ext1': 'Additional cat & dog breeds, custom skins, and outfits',
      'demo.ext2': 'Yarn-ball soccer scoring, dried fish, and middle-click charge pounce',
      'demo.ext3': 'Remote cursor towing (SetCursorPos is intentionally excluded from Core for safety)',
      'demo.ext4': 'Quick chat drawer and 2× Right Ctrl chat hotkey',
      'demo.extNote': 'Core Edition stays intentionally small, readable, and easy to audit so you can leave it running on a work machine with peace of mind.',
      'features.eyebrow': 'Core Features',
      'features.title': 'Lightweight, restrained, and built for real desks',
      'features.f1.title': 'Transparent Click-Through Overlay',
      'features.f1.body': 'Borderless, shadowless, and hidden from the taskbar. Only the cats and open menus capture clicks — everything else passes cleanly through to your apps.',
      'features.f2.title': '3× Right Alt Focus Control',
      'features.f2.body': 'Tap Right Alt three times to cycle Stay, Work, and Hide. In Work mode, the cat gracefully ducks aside during continuous typing or fullscreen apps.',
      'features.f3.title': 'Zero-Server Iroh Encrypted P2P',
      'features.f3.body': 'Uses Iroh 1.7.0 QUIC plus physical-NIC STUN discovery to bypass proxy detours and traverse NAT, with relay fallback and custom DUO_RELAY support.',
      'features.f4.title': '3 Tactile Core Toys',
      'features.f4.body': 'Keeps the three warmest desk rituals: shared Red String tug-of-war, crumpled 60-char Paper Notes, and a Cozy Blanket waiting for your partner.',
      'features.toy1': 'Red String',
      'features.toy2': 'Paper Note',
      'features.toy3': 'Cozy Blanket',
      'features.f5.title': 'Offline AI Playmate',
      'features.f5.body': 'When your partner is offline, the built-in AI cat strolls over to tug the string, unwrap notes, and curl up beside the blanket.',
      'features.f6.title': 'Zero-Dep Local Web Sandbox',
      'features.f6.body': 'No npm install required. Run node server.mjs to spin up a loopback-only sandbox at 127.0.0.1:5270, or pass --lan for home Wi-Fi play.',
      'privacy.eyebrow': 'Privacy & Security',
      'privacy.title': 'What belongs on your machine stays on your machine',
      'privacy.desc': 'Desktop companions touch sensitive UX surfaces. Core Edition cuts high-risk features up front and keeps every boundary auditable.',
      'privacy.p1.title': 'Zero Screenshots',
      'privacy.p1.body': 'Never captures screen pixels, window titles, browsing history, or clipboard data. Zero telemetry or analytics SDKs.',
      'privacy.p2.title': 'Zero Keylogging',
      'privacy.p2.body': 'The Windows hook observes only 3× Right Alt taps and typing-rhythm timestamps for Work mode — never character values.',
      'privacy.p3.title': 'Zero Remote Cursor Hijacking',
      'privacy.p3.body': 'Remote cursor towing (SetCursorPos) is completely stripped from the Rust host, IPC handlers, and frontend UI.',
      'privacy.p4.title': 'Hardened Pairing & Pinning',
      'privacy.p4.body': '200,000-round SHA-256 KDF, connection-bound proof verified in constant time, and first-peer pinning with explicit stranger approval.',
      'privacy.stripTitle': 'Additional Engineering Guards',
      'privacy.stripBody': 'Strict WebView CSP & tauri.localhost navigation guard · 64 KiB reassembly & 256-msg outbox bounds · Zero dynamic innerHTML · Loopback-default dev server',
      'privacy.stripLink': 'Read SECURITY.md',
      'start.eyebrow': 'Quick Start',
      'start.title': 'On your desktop or browser in three minutes',
      'start.tablistAria': 'Setup and launch methods',
      'start.tabWin': 'Windows Core',
      'start.tabWeb': 'Local Web Sandbox',
      'start.tabSrc': 'Build From Source',
      'start.win1.title': 'Download and launch DuoCats.exe',
      'start.win1.body': 'Grab DuoCats-core-win64.exe from Releases and run it directly. If Windows reports a missing WebView2 Runtime, install it from Microsoft.',
      'start.win2.title': 'Pair with a 12-digit code',
      'start.win2.body': 'Right-click your cat → Settings → Pair. Share your 12-digit code or paste your partner’s and click Connect. The first peer is pinned locally.',
      'start.win3.title': 'Optional: local dual instance or custom relay',
      'start.win3.body': 'Pass --new to spawn a second independent cat on one PC. Set DUO_RELAY to route fallback traffic through your own relay.',
      'start.winCmdLabel': 'Optional PowerShell flags',
      'start.webIntro': 'Requires Node.js 18+ with zero npm installs. Binds to 127.0.0.1:5270 by default — open two browser tabs to test pairing and toys.',
      'start.webCmd1Label': 'Loopback only (recommended default)',
      'start.webCmd2Label': 'Trusted home LAN (never expose to public internet)',
      'start.srcIntro': 'Requires Rust 1.92+ (Windows MSVC toolchain) and WebView2. Run unit tests, then build the compact release binary.',
      'start.srcCmdLabel': 'Test and compile Release build',
      'start.srcNote': 'Output lands at app/target/release/duo-cats.exe. Pass --remap-path-prefix via RUSTFLAGS to strip workspace paths from release strings.',
      'start.copy': 'Copy',
      'start.shortcutsAria': 'Controls and shortcuts',
      'start.sc1': 'Stay / Work / Hide',
      'start.sc2Key': 'Right-click cat',
      'start.sc2': 'Hand-drawn bubble menu',
      'start.sc3Key': 'Click / Scroll / Shake',
      'start.sc3': 'Paw tap / Roll / Cuddle',
      'start.sc4Key': 'Partner placement',
      'start.sc4': 'Follow / Corner / Fixed',
      'footer.edition': 'Core Edition v0.1.0',
      'footer.tagline': 'Open-source, calm, zero-tracking desktop cats.',
      'footer.creditsLabel': 'Credits & Stack',
      'footer.musicCredit': 'Demo music: Kevin MacLeod — Fluffing a Duck, Carefree (CC BY 4.0)'
    }
  };

  function getRepoUrl() {
    const host = window.location.hostname || '';
    if (host.endsWith('.github.io')) {
      const owner = host.slice(0, -'.github.io'.length);
      const seg = (window.location.pathname || '/').split('/').filter(Boolean)[0];
      if (owner && seg && seg !== '.' && seg !== '..' && /^[A-Za-z0-9-]+$/.test(owner) && /^[A-Za-z0-9_.-]+$/.test(seg)) {
        return `https://github.com/${owner}/${seg}`;
      }
    }
    return 'https://github.com/OWNER/DuoCats';
  }

  function applyRepoLinks() {
    const repoUrl = getRepoUrl();
    document.querySelectorAll('.js-repo-link').forEach((el) => {
      el.setAttribute('href', repoUrl);
    });
    document.querySelectorAll('.js-releases-link').forEach((el) => {
      el.setAttribute('href', `${repoUrl}/releases/latest`);
    });
    document.querySelectorAll('.js-doc-link').forEach((el) => {
      const rel = el.getAttribute('data-doc-path') || '';
      if (/^[a-zA-Z0-9._/-]+$/.test(rel)) {
        el.setAttribute('href', `${repoUrl}/${rel}`);
      }
    });
  }

  function readSavedLang() {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch {
      return null;
    }
    return null;
  }

  function saveLang(lang) {
    try {
      window.localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors in private or sandboxed contexts.
    }
  }

  function detectInitialLang() {
    const saved = readSavedLang();
    if (saved) return saved;
    const navLang = (navigator.language || '').toLowerCase();
    return navLang.startsWith('en') ? 'en' : 'zh';
  }

  let currentLang = detectInitialLang();
  let toastTimer = null;

  function applyLang(lang) {
    currentLang = lang === 'en' ? 'en' : 'zh';
    const dict = I18N[currentLang];

    document.documentElement.lang = dict.htmlLang;
    document.title = dict.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', dict.metaDesc);

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (Object.prototype.hasOwnProperty.call(dict, key)) {
        el.textContent = dict[key];
      }
    });

    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (Object.prototype.hasOwnProperty.call(dict, key)) {
        el.setAttribute('aria-label', dict[key]);
      }
    });

    document.querySelectorAll('[data-i18n-alt]').forEach((el) => {
      const key = el.getAttribute('data-i18n-alt');
      if (Object.prototype.hasOwnProperty.call(dict, key)) {
        el.setAttribute('alt', dict[key]);
      }
    });

    document.querySelectorAll('[data-lang-opt]').forEach((el) => {
      const isActive = el.getAttribute('data-lang-opt') === currentLang;
      el.classList.toggle('is-active', isActive);
    });

    const toggle = document.getElementById('lang-toggle');
    if (toggle) {
      toggle.setAttribute('aria-pressed', currentLang === 'en' ? 'true' : 'false');
    }
  }

  function showToast(message) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 2000);
  }

  function setupTabs() {
    const tabs = Array.from(document.querySelectorAll('.tablist [role="tab"]'));
    if (!tabs.length) return;

    function activate(tab, shouldFocus) {
      tabs.forEach((btn) => {
        const selected = btn === tab;
        btn.setAttribute('aria-selected', selected ? 'true' : 'false');
        btn.setAttribute('tabindex', selected ? '0' : '-1');
        const panelId = btn.getAttribute('aria-controls');
        const panel = panelId ? document.getElementById(panelId) : null;
        if (panel) panel.hidden = !selected;
      });
      if (shouldFocus) tab.focus();
    }

    tabs.forEach((btn, idx) => {
      btn.addEventListener('click', () => activate(btn, false));
      btn.addEventListener('keydown', (e) => {
        let next = -1;
        if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next >= 0) {
          e.preventDefault();
          activate(tabs[next], true);
        }
      });
    });
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'skip-link';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (!ok) throw new Error('execCommand copy failed');
  }

  function setupCopyButtons() {
    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.getAttribute('data-copy-target');
        const codeEl = targetId ? document.getElementById(targetId) : null;
        if (!codeEl) return;
        const text = codeEl.textContent || '';
        const dict = I18N[currentLang];
        try {
          await copyText(text);
          showToast(dict.copied);
        } catch {
          showToast(dict.copyFail);
        }
      });
    });
  }

  applyRepoLinks();
  applyLang(currentLang);
  setupTabs();
  setupCopyButtons();

  const langBtn = document.getElementById('lang-toggle');
  if (langBtn) {
    langBtn.addEventListener('click', () => {
      const next = currentLang === 'zh' ? 'en' : 'zh';
      saveLang(next);
      applyLang(next);
    });
  }
})();
