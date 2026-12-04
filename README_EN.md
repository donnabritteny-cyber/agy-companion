# Agy Companion

[简体中文](./README.md)

**Agy Companion** is a zero-dependency (Node >= 22) open-source native Sidecar UI plugin for Antigravity, built for zero background polling, modular toggles, and clean multi-plugin coexistence under the MIT License.

![Agy Companion 20s interactive feature demo](./assets/demo-en.webp)

> 🎬 Watch or download full 1080p MP4 with audio: [English MP4](https://github.com/donnabritteny-cyber/agy-companion/releases/download/v0.1.0/agy-companion-launch-en.mp4) · [中文版 MP4](https://github.com/donnabritteny-cyber/agy-companion/releases/download/v0.1.0/agy-companion-launch-zh.mp4)

## Features

### 1. Sidebar Profile & Dual-Arc Quota / GCP Credit Card
- Renders a compact `26px` avatar, display name, subscription tier pill (`Ultra / Pro / Plus / Team / Free / GCP`, switchable between **Pearl** and **Tinted** styles), email, and a `24px` split-zone dual-arc quota ring; hovering the upper or lower arc highlights **5h** or **Weekly** limits cleanly.
- **Subscription Mode**: Zero `setInterval` polling — fetches once on mount, auto-refreshes `1.2s` after an agent turn stops (via Antigravity's official `Stop` hook + live state observers, with one `3.5s` settle retry if server accounting lags), and refreshes on hover whenever cached data is `>= 2.5s` old.
- **GCP Credit Mode**: Auto-detects `usesGcpTos` or accepts manual override; click the gear button in the hover popover to calibrate **Current Credit (Remaining / Total)** and **Total Credit (Remaining / Total)**. Deducts estimated USD spend strictly on-demand from local SQLite `conversations/*.db` token metadata with zero cloud dependencies (`gcloud` / BigQuery not required).
- **Theme & Coexistence**: Light/Dark theme support, collapsed sidebar layout, host translation-patch skip attributes, and automatic yield when `agy-powertools` account switcher (`[data-agy-account-switcher]`) is active.

![Bottom-left split-zone dual-arc hover focus: Light Subscription mode (5h / Weekly limits) and Dark GCP Credits mode](./assets/showcase-hero.png)

### 2. Manual Multi-Account Switcher (macOS)
- Clicking the bottom-left profile card opens a compact (`276px`), opaque Material 3 segmented-card popover:
  - **Active Hero Card**: Gradient-ringed avatar, inline tier pill, `5H / 7D` window toggle, manual refresh, and crisp `Gemini` / `Claude/GPT` hairline meters (with amber/red low-quota states).
  - **Account List**: Compact `G` / `C` percentage readouts with automatic post-reset recovery estimates for inactive accounts, plus a subtle hover-revealed two-step remove action.
  - **Strict Manual-Only Control**: Zero surprise background auto-switching; prompts inline confirmation before switching if any conversation turn is running; supports **Add another account** via native `loginWithRedirect` and a **Settings** entry forwarding to the native Settings trigger.
- **Credential Isolation**: Backed-up credentials live in an isolated macOS Keychain service (`agy-companion-account`) written via stdin/JXA with Apple Partition ACLs. Metadata is persisted atomically to `plugin_data/agy-companion/accounts.json` (`0o600`), and raw credentials are never exposed to the renderer process.

![Manual multi-account switcher segmented popover in Light (5H) and Dark (7D) themes](./assets/showcase-accounts.png)

### 3. Sidebar "Follow up" Workbench & Quick List
- Adds a native-styled sidebar navigation item (**Follow up**) below Powertools to open a dedicated right-pane workbench alongside a collapsible inline sidebar list, with zero background LLM scanning.
- Supports `+` quick add, per-turn bookmark buttons, lightweight prefix capture (`TODO:` / `FOLLOW UP:` with instant Undo), `/c/<conversationId>` jump, and explicit **Continue** composer insertion.
- Supports natural-language capture: when Antigravity CLI is signed in, Hydrogen Low drafts a short title and note (memo-only requests finish cleanly; mixed requests let the orchestrator continue coding); otherwise falls back to the bundled `agy-companion-memo` MCP server.

![Sidebar Follow-up quick list and Bento workbench overview](./assets/showcase-followup.png)

### 4. Cross-Session Local Project Memory
- In **Follow up → Project Memory**, pick a workspace or enter its directory path, click **Open**, and save a startup summary (save empty text to stop injecting).
- Stored per canonical directory hash in `project-memory/<project-hash>/index.md` under a conservative `384`-byte UTF-8 budget.
- Read once by the `SessionStart` hook on new single-workspace conversations; skips empty summaries, unknown paths, and multi-directory workspaces. Updates take effect on new sessions.

### 5. Native Settings → Appearance Panel
- Injects a collapsible **Agy Companion** card at the bottom of Antigravity's native **Settings → Appearance** modal:
  - **Independent Module Toggles**: Enable or disable **Profile & account card**, **Follow up**, **Voice call**, **Minimal pill composer** (voice call supports **Orb / Ambient glow** with centered 3-dot mini capsule and backdrop mutual exclusion; Minimal pill composer transforms the native input in-place into a clean single-row pill with an unobtrusive external micro-bar underneath), and **Dual-Theme User Message Bubble** (off by default; configure independent presets, custom colors, `10%–100%` blend strength, **Default / Pill** shape toggle, contrast-safe text, and live preview separately for Light and Dark modes).
  - **Pro Badge Style Selector**: Switch live between **Pearl** (`pearl`) and **Tinted** (`tinted`) with inline swatches syncing across both the sidebar card and the account switcher.
  - Preferences persist via both `localStorage` and host `state.json`.

![Agy Companion card inside Settings → Appearance alongside Pearl vs Tinted badge variants](./assets/showcase-settings.png)

## Multi-Plugin Coexistence

The showcase below illustrates **Agy Companion** running alongside **Agy Powertools** (`agy-powertools`: `Powertools` nav entry, `Running` sidebar group, titlebar trigger) and **Obsidian Prism** (`obsidian-prism`: Daylight Crystal optical theme, elevated frosted composer, and interactive composer pixel mascots) with aligned sidebar dividers and zero layout collisions.

![Agy Companion running cleanly alongside Agy Powertools and Obsidian Prism](./assets/showcase-coexistence.png)

## Platform Support

| Module | macOS | Linux | Windows | Notes |
| :--- | :---: | :---: | :---: | :--- |
| Profile card, dual-arc quota & GCP credit estimator | ✅ | ✅ | ✅ | Requires local debugging port (`--remote-debugging-port=0`) |
| Follow-up workbench & sidebar list | ✅ | ✅ | ✅ | Includes `agy-companion-memo` MCP server & hooks |
| Local Project Memory | ✅ | ✅ | ✅ | Isolated per workspace hash at `SessionStart` |
| Settings → Appearance toggles & badge styles | ✅ | ✅ | ✅ | Instant live updates |
| **Manual multi-account switcher & add account** | ✅ | ⚠️ Graceful fallback | ⚠️ Graceful fallback | Keychain credential vault currently targets macOS |

## Directory Structure

```text
agy-companion/
├── plugin.json                    # Official Antigravity plugin manifest
├── hooks.json                     # SessionStart, PreInvocation, and Stop hook definitions
├── mcp_config.json                # agy-companion-memo MCP server config
├── package.json                   # Zero runtime deps, Node >= 22
├── rules/AGENTS.md                # Global memo routing rule
├── assets/                        # SVG plugin logo, interactive demo animations, and Light/Dark/coexistence screenshots
├── sidecars/daemon/
│   ├── sidecar.json               # Managed Sidecar config
│   └── main.mjs                   # Daemon entry: CDP hot-reload & RPC router
├── src/
│   ├── host/                      # Path resolution, store, pricing, SQLite reader, CDP bridge, keychain vault, accounts store, mac relaunch, MCP server
│   └── renderer/                  # Scoped CSS, i18n (zh-CN/zh-TW/en/ja), profile & account switcher, follow-up workbench, voice orb & Settings panel
├── scripts/                       # install.sh / install.ps1 / uninstall.sh / hooks & syntax check
└── tests/                         # node:test suites & open-source hygiene checks
```

## Installation (macOS / Linux / Windows)

Ensure Antigravity is launched with local debugging enabled (e.g. `--remote-debugging-port=0`).

```bash
# macOS / Linux (symlink for local development with live renderer hot-reload)
./scripts/install.sh --link

# macOS / Linux (copy install)
./scripts/install.sh

# Uninstall (preserves ~/.gemini/antigravity/plugin_data/agy-companion unless --purge-data is passed)
./scripts/uninstall.sh
```

```powershell
# Windows PowerShell
.\scripts\install.ps1
```

## GCP Credit Calibration

1. Hover over the **dual-arc ring** on the right side of the bottom-left profile card.
2. Click the **gear button** in the top-right corner of the hover popover.
3. Keep Display Mode on **Auto** (activates automatically when `usesGcpTos` is detected) or switch to **GCP Credits**, enter your Current and Total balances, and click **Save & Calibrate**.

## Verification

```bash
npm run check
npm test
```

## License

Released under the [MIT License](./LICENSE).
