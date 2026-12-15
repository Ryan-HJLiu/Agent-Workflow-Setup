# 04. 新电脑安装清单文档

本文档供 AI Agent 与用户在新电脑上逐项核对安装、配置与验收状态。

## 1. 基础软件与运行时

| 软件 | 最低要求 | Windows 安装参考 | macOS 安装参考 | 验证命令 |
| :--- | :--- | :--- | :--- | :--- |
| Node.js | v20+（推荐 v24 LTS） | `winget install OpenJS.NodeJS.LTS` | `brew install node` | `node -v` |
| Git | 2.40+ | `winget install Git.Git` | `brew install git` | `git --version` |
| GitHub CLI (`gh`) | 2.60+ | `winget install GitHub.cli` | `brew install gh` | `gh auth status` |
| Paseo Desktop | 最新稳定版 | 从 `https://paseo.sh/download` 安装 | `brew install --cask paseo` 或官网下载 | 打开 Paseo Desktop 检查 Daemon 状态 |
| Magpie | 最新稳定版 | 从官网安装包安装 | 从官网安装包安装 | 打开 Magpie 检查资源库 |
| Antigravity (`agy`) | 最新版 | 按官方文档安装并登录 | 按官方文档安装并登录 | `agy --version` |
| Codex CLI (`codex`) | 最新版 | `npm install -g @openai/codex` | `npm install -g @openai/codex` | `codex --version` |
| 原生 Claude Code（可选） | 按需安装 | `npm install -g @anthropic-ai/claude-code` | `npm install -g @anthropic-ai/claude-code` | `claude --version` |

> **项目级 Linter（按仓库需要，不必全局强制预装）**：JS/TS 项目装 `@biomejs/biome`；Python 项目装 `ruff`；Go 项目使用随 Go 工具链自带的 `gofmt`。

## 2. 插件安装清单

| 宿主 | 插件名 | 用途 |
| :--- | :--- | :--- |
| Antigravity (`~/.gemini/config/plugins/`) | `pstack` | `poteto-mode`、`/interrogate`、`/thermos`、`/arena` 等核心工程剧本 |
| Antigravity | `gemini-api` | Gemini API / Live API / Omni Flash 官方开发规范 |
| Antigravity | `google-antigravity-sdk` | AGY SDK 多 Agent 开发指导 |
| Antigravity | `modern-web-guidance-plugin` | 现代 HTML/CSS/JS 与 Chrome 扩展开发规范 |
| Codex (`~/.codex/plugins/`) | `pstack` | Worker 侧 `$pstack:poteto-mode`、`$pstack:tdd` 等技能 |
| Paseo (`~/.paseo/plugins/`) | `genui` | Paseo 聊天界面 Inline UI 渲染组件 |

## 3. Paseo Profiles 清单（`Settings -> Host -> Agent profiles`）

数据源（含精确 `notes` 与 Antigravity 防递归 `systemPrompt`）：[profiles/paseo-profiles.json](../profiles/paseo-profiles.json)

| Profile 名称 | Provider | Model | Mode | Thinking | 适用场景（Notes 摘要） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `pstack-codex-sol` | `codex` | `gpt-6.2-sol` | `full-access` | `high` | feature / refactoring / swarm workers / no-comments |
| `pstack-codex-astra` | `codex` | `gpt-6.3-astra` | `full-access` | `xhigh` | bug-fix / perf-issue / hillclimb / strongest judgment / 阶段一 Medium 校核 / OpenAI 席位 |
| `pstack-claude-opus` | `antigravity` | `claude-opus-5-5` | `auto` | `high` | **稀缺额度专属**：仅用于阶段一 High 架构、阶段三 High-Risk `/interrogate` 与 `/thermos`、`arena` 只读裁判、发版前 `clean-slop` 诊断（须填入防递归 `systemPrompt`） |
| `pstack-gemini-neon` | `antigravity` | `gemini-4-neon` | `auto` | `xhigh` | `Standard` 审 Codex 代码默认主力、`arena` Google 席位、`High-Risk` 双审、重型只读调研（须填入防递归 `systemPrompt`） |
| `pstack-ui-verify` | `codex` | `gpt-6.1-terra` | `auto-review` | `high` | 前端 UI 与视觉截图 `Prove It Works` 验收 |

## 4. Magpie 资源库配置清单

### 4.1 共享指令（`资源库 / 指令`）
- Magpie 将共享指令保存在本机真实路径 `~/.config/magpie/library/instructions.md`（由 `bootstrap` 预填并反向硬链到仓库 `instructions/shared.md`），只需在 Magpie 中开启目标 Agent 开关（Codex、Antigravity、Cursor、OpenCode、Pi、omp）。
- 确认各 Agent 自有内容区未被覆盖：`GEMINI.md` 保留主控协议，`~/.codex/AGENTS.md` 保留 `pstack` 模型表。

### 4.2 技能库（`资源库 / 技能`）
- **高级选项**：`Skill 路由 = 开`、`启用方式 = 符号链接`、`存放位置 = 各 Agent 自己的目录`、`AGENT 自带同名技能时 = 每次询问`、`自动更新 = 开`。
- **仓库自带通用技能**：由 Magpie（或 `~/.agents/skills/`）正常托管（`agent-ready-codebase`、`align-first`、`clean-slop`、`evaluate-oss`），仓库侧通过 `bind` 反向硬链镜像备份；启用给 `Antigravity`、`Codex`、`Cursor`、`Pi`。
- **外部公开技能**（详见 [skills/external-skills.json](../skills/external-skills.json)）：
  - Matt Pocock 套件：`grill-me`、`grill-with-docs`、`grilling`、`domain-modeling`、`codebase-design`、`to-spec`、`to-tickets`、`handoff`、`setup-matt-pocock-skills`。
- **禁止托管项**：6 个 `paseo*` 技能在底部冲突提示中选择「保留 Agent 自己的」，不点击「交给 magpie 管理」。

### 4.3 MCP（`资源库 / MCP`）
- 开启 `magpie-artifacts` 与 `magpie-memory`，由 Magpie 自动写入新电脑的 `mcp_config.json`。

## 5. 最终验收清单

全部通过即表示新电脑复刻完成：

- [ ] `node scripts/sync-workflow-repo.mjs status` 显示全部受管镜像文件（当前 16 组）均为 `LINKED`（仓库反向硬链至本机真实唯一真源）
- [ ] `node scripts/sync-workflow-repo.mjs verify` 返回无 FAIL、无 WARN 项
- [ ] 当前仓库位于本机专属长期分支 `machine/<hostname>`（所有机器均各自一个分支，`main` 保留为受保护共享基线）
- [ ] `gh auth status` 显示已登录 GitHub
- [ ] `~/.agents/scripts/agent-guard-hook.mjs` 与 `workflow-retro.mjs` 存在，且 AGY 与 Codex 的 `hooks.json` 均已指向它们
- [ ] `~/.gemini/config/GEMINI.md`、`~/.codex/AGENTS.md` 同时包含角色自有区与 Magpie 共享指令区块；`~/.claude/CLAUDE.md` 已就位
- [ ] 运行 `evaluate-oss` 脚本对公开仓库（如 `anilbeesetti/nextplayer`）成功输出 OpenSSF Criticality Score
- [ ] 运行 `node "$HOME/.agents/scripts/workflow-retro.mjs" report` 退出码 0
- [ ] 在 Paseo 中测试 1 次主控 AGY 列出 `pstack-*` Profile 正常
