# Agy Companion

[English](./README_EN.md)

**Agy Companion** 是一个面向 Antigravity 的开源原生 Sidecar UI 插件，零外部运行时依赖（Node >= 22）、零后台轮询、按模块自由开关，MIT 开源协议。

![Agy Companion 20 秒交互功能演示](./assets/demo-zh.webp)

> 🎬 完整 1080p 高清带配乐视频：[中文版 MP4](https://github.com/donnabritteny-cyber/agy-companion/releases/download/v0.1.0/agy-companion-launch-zh.mp4) · [English MP4](https://github.com/donnabritteny-cyber/agy-companion/releases/download/v0.1.0/agy-companion-launch-en.mp4)

## 核心功能

### 1. 左下角账户与双弧额度卡
- 展示 `26px` 头像、昵称、订阅等级胶囊（Ultra / Pro / Plus / Team / Free / GCP，支持**珠光 / 描边**切换）、邮箱与 `24px` 分区双弧环；鼠标在双弧环上下区域轻划可独立聚焦查看 **5 小时额度**与**周额度**详情。
- **订阅模式**：零后台定时轮询，仅在挂载首拉、官方 `Stop` 钩子/轮次结束 `1.2` 秒后自动刷新（若服务端尚未入账则在 `3.5` 秒后自动补拉一次），以及鼠标悬停且距上次刷新满 `2.5` 秒时即时更新。
- **GCP 赠金模式**：自动识别 `usesGcpTos` 或手动切换；悬停详情卡点击右上角齿轮即可校准「当前在用赠金（剩余 / 总额）」与「总赠金（剩余 / 总额）」，并基于本地 `~/.gemini/antigravity/conversations/*.db` 增量 Token 与内置定价表估算倒扣（不依赖 `gcloud` / BigQuery）。
- **视觉兼容与避让**：适配浅色 / 深色主题与侧栏折叠态；内置防翻译补丁属性；检测到 `agy-powertools` 账号切换器（`[data-agy-account-switcher]`）时主动避让。

![左下角双弧额度环上下分区悬停实时聚焦：浅色订阅模式（5 小时 / 周额度）与深色 GCP 赠金模式](./assets/showcase-hero.png)

### 2. 手动多账号切换（macOS）
- 点击左下角个人卡片弹出紧凑型 Material 3 分段卡片菜单（`276px` 实色浮层）：
  - **主账号卡**：渐变付费头像光环、内联等级胶囊、`5H / 周` 切换、手动刷新，以及 `Gemini` / `Claude/GPT` 无边框细线进度条（低额度自动高亮告警）。
  - **其余账号列表**：紧凑对比 `G` / `C` 余量并支持跨重置窗口自动恢复显示；悬停显现两步确认移除按钮（当前活跃账号不可移除）。
  - **严格仅手动切换**：绝不做无感知后台自动切号；若检测到当前有对话轮次正在运行，切换前弹出内联二次确认提示；支持原生 `loginWithRedirect` 流程直接「添加其他账号」及底部跳转原生「设置」。
- **安全与隔离**：备份凭据存储于独立的 macOS 钥匙串服务（`agy-companion-account`），采用 stdin/JXA 写入且内置 Apple Partition ACL；持久化清单 `plugin_data/agy-companion/accounts.json` 权限为 `0o600`，渲染层绝不读取或持有原始凭据，仅保留非敏感 `credHash` 用于一致性校验。

![手动多账号切换分段浮层：浅色（5H 视图）与深色（7D 视图）](./assets/showcase-accounts.png)

### 3. 侧栏「跟进」工作台与快捷列表
- 在 `Powertools` 下方提供原生同级「跟进」导航入口开启右侧工作台，同时保留左侧栏可折叠快捷跟进列表；零后台模型扫描。
- 支持侧栏 `+` 快速录入、消息旁书签按钮一键收藏、显式前缀（如 `TODO:` / `跟进:`）本地捕获（带撤销），点击跳转原对话 `/c/<conversationId>` 或点击「继续推进」将事项带入当前输入框。
- 支持自然语言记录：当已安装并登录 Antigravity CLI 时通过 Hydrogen Low 提炼短标题与备注，纯记录保存后即结束本轮，混合指令其余开发部分沿用当前编排器；CLI 不可用时自动走内置 `agy-companion-memo` MCP 工具保存。

![侧栏跟进快捷列表与右侧 Bento 工作台概览](./assets/showcase-followup.png)

### 4. 跨会话本地项目记忆
- 打开「**跟进 → 项目记忆**」，选择项目或输入工作区绝对路径，点击「打开」编辑并保存启动摘要（清空保存即可停止注入）。
- 按规范化目录路径哈希隔离保存至 `project-memory/<项目哈希>/index.md`，采用保守的 `384` UTF-8 字节上限。
- 仅在单工作区新会话的 `SessionStart` 钩子读取一次；无摘要、目录不可识别或同时挂载多个不同项目目录时不注入，更新自下一次新会话生效。

### 5. 原生「设置 → 外观」配置卡片
- 在 Antigravity 原生「**设置 → 外观**」底部自动挂载可折叠 **Agy Companion** 卡片：
  - **独立功能开关**：分别控制**左下角账号卡片**、**跟进功能**、**语音通话**、**极简胶囊输入框**（默认关闭，开启后将原生双行输入框原地重排为单行全圆角胶囊与外置极轻微信息栏，支持多行/附件自动过渡；语音通话支持切换**粒子球 / 背景光晕**两种形态）与**双主题用户消息气泡**（默认关闭，支持分别为浅色与深色模式独立配置主题预设/自定义取色、混合强度 `10%–100%`、默认/胶囊形状切换、对比字色自动适配与实时预览）。
  - **Pro 标签样式切换**：提供带微型对比预览的「**珠光 (`pearl`)** / **描边 (`tinted`)**」分段选项，实时联动左下角卡片与切换弹窗中的会员胶囊。
  - 配置同时写入 `localStorage` 与插件 `state.json`，即改即生效。

![设置外观中的 Agy Companion 开关卡片与珠光 / 描边徽章样式对比](./assets/showcase-settings.png)

## 多插件共存效果

下图展示了 **Agy Companion** 在原生 Antigravity 之外，与 **Agy Powertools**（`agy-powertools`：`Powertools` 导航入口、`Running` 侧栏运行组与顶栏快捷入口）以及 **Obsidian Prism**（`obsidian-prism`：白昼冷晶主题、悬浮磨砂输入框与交互像素宠物）同时启用时的界面共存效果——侧栏分割线、字距与层级自然衔接，互不冲突。

![Agy Companion 与 Agy Powertools、Obsidian Prism 多插件共存效果展示](./assets/showcase-coexistence.png)

## 平台支持矩阵

| 功能模块 | macOS | Linux | Windows | 说明 |
| :--- | :---: | :---: | :---: | :--- |
| 左下角账户与双弧额度 / GCP 赠金卡 | ✅ | ✅ | ✅ | 依赖开启本地调试端口（`--remote-debugging-port=0`） |
| 「跟进」工作台与侧栏快捷列表 | ✅ | ✅ | ✅ | 包含 `agy-companion-memo` MCP 工具与钩子 |
| 跨会话本地项目记忆 | ✅ | ✅ | ✅ | `SessionStart` 钩子按项目目录哈希隔离 |
| 「设置 → 外观」独立开关与标签样式 | ✅ | ✅ | ✅ | 无需重启插件即时切换 |
| **手动多账号切换与添加** | ✅ | ⚠️ 降级提示 | ⚠️ 降级提示 | 凭据保险库目前仅接入 macOS Keychain |

## 目录结构

```text
agy-companion/
├── plugin.json                    # Antigravity 官方插件清单
├── hooks.json                     # SessionStart、PreInvocation 与 Stop 钩子定义
├── mcp_config.json                # agy-companion-memo MCP 服务配置
├── package.json                   # 零运行时依赖，Node >= 22
├── rules/AGENTS.md                # 全局备忘触发路由规则
├── assets/                        # 插件 SVG 图标、交互演示动图与双主题 / 共存截图
├── sidecars/daemon/
│   ├── sidecar.json               # 托管 Sidecar 配置
│   └── main.mjs                   # 守护进程：CDP 热注入与 RPC 路由
├── src/
│   ├── host/                      # Host 侧：路径解析、存储、定价、SQLite 读取、CDP 桥、钥匙串凭据库、账号状态机、macOS 重启、MCP 服务
│   └── renderer/                  # Renderer 侧：样式表、4 语种 i18n、个人资料与切号弹窗、跟进工作台、语音粒子球与外观设置卡片
├── scripts/                       # install.sh / install.ps1 / uninstall.sh / 钩子与语法检查脚本
└── tests/                         # node:test 单元测试与开源卫生检查
```

## 安装与卸载

确保 Antigravity 已开启本地调试端口（如通过现有启动器或启动参数 `--remote-debugging-port=0`）。

### macOS / Linux

```bash
# 本地开发软链挂载（适合二次开发，变更实时热加载）
./scripts/install.sh --link

# 复制安装到全局插件目录
./scripts/install.sh

# 卸载（默认保留 ~/.gemini/antigravity/plugin_data/agy-companion 数据，加 --purge-data 一并清理）
./scripts/uninstall.sh
```

### Windows (PowerShell)

```powershell
.\scripts\install.ps1
```

## 校准 GCP 赠金

1. 将鼠标悬停在左下角卡片右侧的**双弧图标**上。
2. 点击弹出详情卡右上角的**齿轮图标**。
3. 保留运行模式为 **自动**（识别到 GCP ToS 时自动启用）或切换为 **GCP 赠金**，填写「当前赠金」和「总赠金」的剩余/总额数值后保存。

## 验证与测试

```bash
npm run check
npm test
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
