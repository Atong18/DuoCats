# DuoCats · 双猫核心版 (`v0.2.0`)

**两只小猫，两个指针，同一张温暖桌面。**

[English README](README.en.md) · [安全与隐私说明](SECURITY.md) · [更新日志](CHANGELOG.md) · [GitHub Pages 介绍页](docs/index.html)

![DuoCats 双猫宣传横幅](assets/promo-banner.png)

DuoCats 是一款轻量级开源桌面双人互动小猫应用。两只画风极简的小猫（黑猫、大橘、暹罗，或者哈士奇、萨摩耶）会安静待在透明穿透的 Windows 桌面上，跟着各自指针轻跑、打盹、贴贴，并在打字或全屏工作时自动让位。通过 **12 位配对码** 与 **Iroh 1.7.0 端到端加密 P2P**，无需自建服务器即可点对点直连；同时自带零依赖本地网页沙盒，打开浏览器就能体验。

> **关于演示视频的范围说明**  
> 仓库中的 [`docs/assets/demo.mp4`](docs/assets/demo.mp4)（以及 GitHub Pages 介绍页）展示了完整版桌面实机体验预览，其中包含了部分**未打包进轻量开源核心版 `v0.2.0` 的扩展构想**（例如其余猫狗品种、小鱼干、快捷聊天抽屉、以及出于安全考量被主动移除的远程光标拖拽）。开源核心版刻意保持精简、透明且易于审计，具体边界见下方对照表。

---

## macOS 桌面端

需要 macOS 13 或更新，Apple 芯片和 Intel 共用一个包，和 Windows 用同一种 12 位配对码互连。

1. 下载 `DuoCats-macOS.zip` 并解压，把 `DuoCats.app` 拖进“应用程序”。
2. 程序没有经过 Apple 公证，第一次打开会被拦下。到 **系统设置 → 隐私与安全性**，在下方点 **仍要打开**。
3. 点菜单栏的小猫图标进入配对或设置。菜单栏挤不下图标时，再打开一次程序，菜单会直接弹出来。

不需要“辅助功能”“输入监控”“屏幕录制”这些权限。和 Windows 的差别：

| | Windows | macOS |
|---|---|---|
| 切换模式 | 连按三次右 Alt | 连按三次右 Option，或菜单栏 |
| 打字时躲开、推窗口、中键扑、滚轮 | 有 | 有 |
| 右键菜单 | 右键自己的猫 | 右键自己的猫，或菜单栏 |
| 开着代理或 VPN 时找真正的网卡直连 | 有 | 没有，由 Iroh 自己选路 |

自己构建：安装 Xcode Command Line Tools 和 Rust stable，在仓库根目录执行：

```sh
cargo build --manifest-path app/Cargo.toml --release --locked --features custom-protocol
bash scripts/package-macos.sh out
```

这样得到的包只适合当前这台 Mac 的芯片。通用包由 Actions 里的 **Desktop packages** 生成。如果设置了 `CARGO_TARGET_DIR`，把生成的 `duo-cats` 绝对路径作为打包脚本的第二个参数；输出目录里不能有同名的应用和压缩包。应用用了 Tauri 的 macOS 私有 API 来显示透明窗口。

## 核心版 `v0.2.0` 功能范围

### 已包含

- **透明穿透桌面层（Windows）**：基于 Tauri v2 构建的无边框、无阴影、透明鼠标穿透窗口，支持置顶自恢复、多屏漫游开关与系统托盘控制。
- **三档专注模式（`3× Right Alt`）**：连按三次右 Alt（或从托盘/设置）循环切换 **常驻**、**工作**（连续打字或全屏应用时自动避让并穿透点击）、**隐藏**。
- **零服务器 Iroh P2P 端到端直连**：12 位配对码、200,000 轮 SHA-256 身份派生、连接绑定证明握手、首次配对锁定与陌生设备手动审批、真实物理网卡绕过代理/VPN 直连探测（`way.rs`），支持中继回退与 `DUO_RELAY` 自定义中继。
- **五个形象**：黑猫（`mo`）、大橘（`nuo`）、暹罗（`xian`）、哈士奇（`ha`）、萨摩耶（`sa`），在设置面板里随时换，两只狗会汪汪叫；支持跟随指针、轻点拍爪、滚轮翻滚、摇晃贴贴、发呆/打盹/伸懒腰，以及直接抚摸/拎起对方的小猫。
- **三件经典手作玩具**：
  - **红线拔河（`rope`）**：两人同时拉住同一根红线互相拽。
  - **纸团纸条（`paper`）**：写一句短纸条（最多 60 字），揉成纸团扔过去拆开看。
  - **小毯子（`cloth`）**：给对方留一条小毯子，等 TA 回来时仍在桌面上。
- **踢球**：右键菜单点 **足球**，掉下来一个毛线球，屏幕两边各一个球门。走过去就能推着跑，左键射门，碰到对方脚下的球就能断，先进 5 个赢。对方不在时陪练会跟你踢。
- **中键扑**：按住鼠标中键，小猫伏低瞄准；松开就朝鼠标扑过去，扑中对方会把 TA 扑倒。
- **按住左键推窗口**：按住左键拖动窗口时，小猫跑到窗口后面那条边，两爪顶着边框跟着往前推；换方向它就绕到另一边。拖的不是窗口时，两爪顶在鼠标的位置往前推。推着碰到对方，会把对方往前顶。工作模式下小猫不会因此变大。
- **手绘右键气泡菜单与离线陪练**：右键点击小猫弹出手绘风格菜单（红线 / 纸团 / 毯子 / 足球 / 设置）；可设定对方小猫位置（跟着鼠标 / 右下角 / 不动）；断网或单人时可由离线 AI 小猫（`src/partner.js`）陪你玩。
- **零依赖本地网页沙盒（`server.mjs`）**：无需安装 npm 依赖，纯 Node.js 启动本地静态服务与 WebSocket 转发，默认仅监听 `127.0.0.1`。

### 刻意未包含（仅见于视频预览）

- 远程拖拽对方鼠标（`SetCursorPos` 自动化已从核心版彻底移除）。
- 其余猫狗品种、小鱼干。
- 快捷聊天抽屉与 `2× Right Ctrl` 聊天热键。

---

## 隐私与安全设计摘要

详细威胁模型与数据流说明请查阅 [SECURITY.md](SECURITY.md)。

- **零截图 · 零录屏**：不读取屏幕像素、窗口标题或剪贴板。
- **零键盘内容记录**：Windows 低级钩子仅用于检测 `3× Right Alt` 连击与打字节奏时间戳（用于工作模式自动避让），从不读取、保存或发送具体按键字符。
- **零远程控制鼠标**：`SetCursorPos` 与光标拖拽逻辑已从 Rust 与前端彻底剥离。
- **强认证 P2P 配对**：200,000 轮 SHA-256 慢哈希派生端点身份；握手证明绑定当前 TLS 密钥材料并采用常量时间比较；首个通过验证的设备会被锁定，其余尝试均须手动放行。
- **严格 WebView 与前端边界**：严格 CSP、限制导航域至 `tauri.localhost`、接收消息字段与范围校验、无动态 `innerHTML` 注入点、接收重组与发送队列均有容量上限。
- **本地网页沙盒默认回环**：`server.mjs` 默认仅绑定 `127.0.0.1`，仅在显式传入 `--lan` 或 `HOST=0.0.0.0` 时开放局域网监听；`/info` 限制本机/同源访问。

---

## 快速开始

### 1. Windows 核心版（`DuoCats.exe`）

1. 从本仓库 **Releases** 页面下载 `DuoCats-core-win64.exe`（若系统提示缺少组件，请先安装微软官方 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)）。
2. 双击启动，系统托盘会出现小猫图标，桌面角落会出现一只小黑猫或大橘。
3. **12 位配对码直连**：
   - 右键点击小猫 → **设置** → **配对**。
   - 一方复制自己的 12 位配对码发给对方；另一方粘贴到输入框并点击 **连上**。
   - 如需在同一台电脑上模拟两人，可加参数启动第二份实例：`DuoCats-core-win64.exe --new`。
4. **自定义中继（可选）**：如需指定自建 Iroh 中继节点，启动前设置环境变量 `DUO_RELAY`：

```powershell
$env:DUO_RELAY = "https://your-relay.example.com"
.\DuoCats-core-win64.exe
```

#### 连不上或画面不对时

- **两边换成同一版。** `v0.1.0` 和 `v0.2.0` 能互连，但踢球要两边都是 `v0.2.0`。
- **连不上**：先看设置 → 配对下面那行字，它会写明是没找到对方，还是自己这边上不了网。试了几次还不行，请对方也把你的码填进去，两边同时拨；仍不行就换手机热点试。
- **小猫变成一个哭脸方块，或者屏幕卡住变黑**：这是 `v0.1.0` 的问题，换成 `v0.2.0`。显卡跟不上时，新版会先画成简笔小猫，不会再出哭脸。
- **还有问题**：设置 → 配对 → **复制排查信息**，贴到 Issue 里。里面只有版本、显卡、屏幕和联网状态，没有配对码、名字和地址。

### 2. 本地网页沙盒（零依赖）

需要 Node.js 18+，无需 `npm install`：

```bash
node server.mjs
```

- 默认仅绑定 `http://127.0.0.1:5270`，打开两个浏览器标签页即可体验互动。
- 指定其他端口：`node server.mjs 5280`
- 在可信家庭局域网内共享（请勿直接暴露至公网）：

```bash
node server.mjs --lan
```

（也可使用环境变量 `HOST=0.0.0.0 node server.mjs`。）

### 3. 从源码构建（Rust / Tauri v2）

构建环境要求：Rust 1.92+（Windows MSVC 工具链）、WebView2。

```bash
cd app
cargo test
cargo build --release --features custom-protocol
```

构建产物位于 `app/target/release/duo-cats.exe`。  
如果希望生成不含本机构建路径字符串的发布二进制，可在构建前通过 `RUSTFLAGS` 配置路径重映射（`--remap-path-prefix`）。

---

## 常用操作与快捷键

| 操作 | 效果 |
|---|---|
| `3× Right Alt`（Mac：右 Option） | 循环切换专注模式：**常驻** → **工作** → **隐藏** |
| 右键点击小猫 | 打开手绘气泡菜单（红线 / 纸团 / 毯子 / 足球 / 设置） |
| 左键点击 / 滚轮 / 快速晃动 | 轻拍爪爪、翻滚爬高、晃晕贴贴 |
| 按住左键拖动 | 两爪顶着往前推：拖窗口时顶着窗口边框，其他时候顶在鼠标处 |
| 按住中键，再松开 | 伏低瞄准，朝鼠标扑过去 |
| 踢球时左键点击 | 射门 |
| 拖放/轻抚对方小猫 | 直接拎起或摸摸对方的小猫 |
| 设置 → 对方小猫位置 | 在 **跟着鼠标** / **右下角** / **不动** 间切换 |

---

## 在线介绍页与部署

仓库包含双语静态介绍页（`docs/`，无第三方 CDN 或追踪脚本），并附带 GitHub Pages 自动部署工作流 [`.github/workflows/pages.yml`](.github/workflows/pages.yml)。在仓库 **Settings → Pages** 中将 Source 设为 **GitHub Actions** 即可自动发布。

---

## 目录结构

```text
DuoCats/
├── app/                   # Tauri v2 + Rust 桌面端（透明窗口、Iroh P2P、物理网卡探测）
├── src/                   # 前端渲染、姿态物理、玩具、离线陪练与本地依赖
├── assets/                # README 宣传横幅（1280×640）
├── docs/                  # GitHub Pages 双语静态介绍页与元数据已清除的演示视频
├── scripts/               # macOS 打包脚本
├── .github/workflows/     # 两个平台的构建检查、GitHub Pages 部署
├── index.html             # 网页沙盒与桌面端共用入口
├── server.mjs             # 零依赖本地 HTTP + WebSocket 沙盒服务
├── SECURITY.md            # 威胁模型与漏洞反馈说明
├── CHANGELOG.md           # 版本更新记录
└── LICENSE                # MIT 许可证
```

---

## 单文件安全升级机制（零轮询 · 完全透明）

- **绝不主动触发**：客户端默认零轮询，绝不主动联网检查更新。
- **公钥硬编码与下载/重定向双白名单**：客户端仅内置作者 Ed25519 公钥（`55306833867247ad6d7e67af800111b29dc450a6723674148f34920b89441ade`），仅放行来自 `https://github.com/Atong18/DuoCats/releases/download/` 的无参数单文件 `.exe` 下载，并限制重定向仅允许 GitHub 官方发布与资产域名；所有下载包均须通过完整 Windows PE/COFF 节表与可执行入口点校验及 SHA-256 核对。
- **用户完全掌控与启动健康回滚**：设置 → **一起玩** 明牌提供「允许接收官方签名升级拉起」与「以后默认自动升级」（出厂默认关闭，仅用户在升级弹窗勾选或设置页手动开启后才静默更新），也支持粘贴离线签名码 `duoup1:...` 手动触发。替换采用同卷暂存 + Windows `ReplaceFileW` 原子替换，仅在新版前端主舞台就绪握手通过后才删除 `.bak`，否则自动回滚恢复旧版。

---

## 许可证与致谢

本项目自 `v0.2.0` 起采用 **[PolyForm Noncommercial License 1.0.0](LICENSE)**（`PolyForm-Noncommercial-1.0.0`，源码可见非商用协议）发布；允许个人学习、研究、测试及 [LICENSE](LICENSE) 规定的非商业与教育/科研/非营利机构用途，不允许超出许可范围的商业售卖与商用集成。此前 `v0.1.0` 及社区 PR #1/#2 贡献保留原有 MIT 署名与许可记录，第三方库与资源各自适用原许可（单文件桌面端设置页已内嵌对应许可正文）。

感谢以下开源项目与公共领域资源：

- [Iroh](https://iroh.computer/) — 端到端加密 QUIC P2P 传输与中继网络
- [Tauri v2](https://tauri.app/) — 轻量跨平台桌面应用框架
- [anime.js](https://animejs.com/)（MIT）— 流畅动画曲线
- [perfect-freehand](https://github.com/steveruizok/perfect-freehand)（MIT）— 手绘风格笔触轮廓
- [ZCOOL KuaiLe / 站酷快乐体](https://github.com/googlefonts/zcool-kuaile)（SIL OFL-1.1）— 可爱中文显示字体
- [Freesound](https://freesound.org/)（CC0）— 公共领域猫咪叫声采样（详见 `src/calls/SOURCES.md`）
- 演示视频背景音乐：Kevin MacLeod — *Fluffing a Duck*、*Carefree*（CC BY 4.0）

---

## 特别感谢

- 小猫的形象灵感来自 [Cat Cursor](https://www.catcursor.space/)，作者 Bitan Paul，推特 [@bitan_builds](https://x.com/bitan_builds)。喜欢这种小猫，欢迎去支持原作。
- 感谢 [@hentai-joshu](https://github.com/hentai-joshu) 贡献 macOS 版（[#1](https://github.com/Atong18/DuoCats/pull/1)），并提交断线重连的改进（[#2](https://github.com/Atong18/DuoCats/pull/2)）。

<p align="center">Made by <b>AT SCIENCE LAB</b></p>
