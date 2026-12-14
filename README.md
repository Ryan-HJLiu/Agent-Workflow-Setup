# Agent-Workflow-Setup

面向 AI Agent 的跨模型开发工作流**实时镜像备份仓**与新电脑自动复刻蓝图。

本仓库记录了一套基于 **Google Antigravity (AGY) 主控编排 + Matt Pocock 上游对齐 + pstack / Paseo 跨模型交付 + Magpie 共享资产底座 + 确定性安全/Lint Hooks** 的完整本地工程配置。

## 核心设计思想

- **本机真实运行文件为唯一真源（Host-Primary）**：Antigravity、Codex、Claude、Paseo、Magpie 始终读取各自原生路径下的真实文件，不改动软件原生习惯。
- **仓库文件反向硬链映射，实时零错位**：本仓库目录平时不被任何运行时直接调用；仓库内全部托管文件通过硬链接（同一 inode）指向本机真实运行文件（包括 4 个自建技能 `agent-ready-codebase`、`align-first`、`clean-slop`、`evaluate-oss`，Magpie `instructions.md`，以及双端 `hooks.json`）。修改本机真实文件后，仓库实时同步，直接 `git diff` 即可提交备份到远端。
- **每机一分支 + `main` 作受保护共享基线**：每台电脑（包含当前主工作机）固定停留在各自专属长期分支 `machine/<hostname>`，在仓库目录直接提交推送备份，不额外开 worktree 也不频繁开临时分支；`main` 仅作为受保护的跨机共享基线，成熟改动经 PR 回流 `main`。

```mermaid
flowchart LR
  Host["本机真实运行文件<br/>(唯一真源：GEMINI.md / AGENTS.md /<br/>Magpie library / hooks.json / scripts)"] <-->|同 inode 硬链实时镜像| Repo["本地备份仓<br/>Agent-Workflow-Setup<br/>(固定停留在本机 machine/host 分支)"]
  Repo -->|直接 push 本机分支| MachineBranch["origin/machine/hostname<br/>(自动跑 verify-repo CI)"]
  MachineBranch -->|成熟改动经 PR 回流| Main["origin/main<br/>(受 protect-main 保护的共享基线)"]
```

## 新电脑快速开始（交给 AI Agent 执行）

在新电脑上安装任意支持读写文件与执行终端命令的基础 Agent（如 Antigravity CLI 或 Codex CLI）并克隆本仓库到与用户目录同盘的位置（如 Windows 的 `C:\Agent-Workflow-Setup`、macOS/Linux 的 `~/Agent-Workflow-Setup`），直接向 Agent 发送以下指令：

> 请读取本仓库的 `AGENTS.md` 与 `docs/03-bootstrap-blueprint.md`，从 `main` 切出以本机主机名命名的新分支（`machine/<hostname>`），按照执行蓝图自动将工作流落盘到本机真实路径并把仓库文件反向硬链到本机真实文件。能够通过命令行与 `scripts/sync-workflow-repo.mjs` 自动完成的步骤直接执行，仅在需要我本人登录账号或在 Paseo / Magpie 界面点击确认的节点暂停并给出明确指令，最后运行 `verify` 输出实测验收结果。

## 仓库结构

| 路径 | 用途 |
| :--- | :--- |
| [AGENTS.md](./AGENTS.md) | 仓库级 Agent 操作守则、Host-Primary 映射原则、分支策略与脱敏红线 |
| [docs/01-workflow-and-stack.md](./docs/01-workflow-and-stack.md) | 四阶段多模型工作流、软件栈、插件、MCP 与 Hooks 全貌描述 |
| [docs/02-config-and-asset-inventory.md](./docs/02-config-and-asset-inventory.md) | Host-Primary 反向硬链映射表（16 组同 inode 文件）与资产四分类归属 |
| [docs/03-bootstrap-blueprint.md](./docs/03-bootstrap-blueprint.md) | 面向 AI Agent 的新电脑切分支 + 落盘 + 反向绑定自动复刻蓝图 |
| [docs/04-new-machine-checklist.md](./docs/04-new-machine-checklist.md) | 软件安装命令、插件清单、Paseo Profile 参数表、Magpie 设置与验收项 |
| [instructions/](./instructions/) | 映射自本机真实指令文件：`shared.md`、`GEMINI.md`、`codex-AGENTS.md`、`CLAUDE.md` |
| [skills/](./skills/) | 映射自本机的 4 个自建工程技能（`agent-ready-codebase`、`align-first`、`clean-slop`、`evaluate-oss`）及外部公开技能清单 |
| [guard-scripts/](./guard-scripts/) | 映射自 `~/.agents/scripts/` 的 `agent-guard-hook.mjs` 与 `workflow-retro.mjs` |
| [hooks/](./hooks/) | 映射自 `~/.gemini/config/hooks.json` 与 `~/.codex/hooks.json` |
| [profiles/paseo-profiles.json](./profiles/paseo-profiles.json) | Paseo 5 个 `pstack-*` 模型角色 Profile 精确定义 |
| [scripts/sync-workflow-repo.mjs](./scripts/sync-workflow-repo.mjs) | 零依赖反向绑定（`bind`）、新机落盘初始化（`bootstrap`）、状态体检（`status`）与验收（`verify`）脚本 |

## 常用维护命令（供 Agent 或终端执行）

```bash
# 1. 将仓库文件反向硬链到本机真实文件（不修改本机文件；也可重连被原子保存打断的 inode）
node scripts/sync-workflow-repo.mjs bind

# 2. 检查全部受管文件（当前 16 组）与本机真实文件的 inode 实时绑定状态
node scripts/sync-workflow-repo.mjs status

# 3. 在新电脑切出机器专属分支，落盘到本机真实路径并建立反向硬链
node scripts/sync-workflow-repo.mjs bootstrap --branch machine/<hostname>

# 4. 运行全量环境、实时镜像与公开仓脱敏验收（支持 --json 供 Agent 解析）
node scripts/sync-workflow-repo.mjs verify
```

## 安全说明

本仓库为公开仓库，仅保存纯文本工作流规范、通用开源技能、Hooks 配置与无密钥脚本。任何登录凭证、OAuth 缓存、机器唯一标识、包含本机绝对路径的生成态文件以及私有业务技能均由 `.gitignore` 与内置安全扫描器双层拦截，不会进入版本控制。
