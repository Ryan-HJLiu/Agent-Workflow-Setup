# Agent-Workflow-Setup

面向 AI Agent 的跨模型开发工作流**唯一真源（Single Source of Truth）**与新电脑自动复刻蓝图。

本仓库记录了一套基于 **Google Antigravity (AGY) 主控编排 + Matt Pocock 上游对齐 + pstack / Paseo 跨模型交付 + Magpie 共享资产底座 + 确定性安全/Lint Hooks** 的完整本地工程配置。仓库文件直接通过 **Symlink / NTFS HardLink / NTFS Junction** 实时绑定到本机真实调用路径，消除副本错位；同时通过 **`main`（主工作机基线）+ 其他机器独立分支（`machine/<hostname>`）** 容许多机器差异与持续迭代。

## 新电脑快速开始（交给 AI Agent 执行）

在新电脑上安装任意支持读写文件与执行终端命令的基础 Agent（如 Antigravity CLI 或 Codex CLI）并克隆本仓库后，直接向 Agent 发送以下指令：

> 请读取本仓库的 `AGENTS.md` 与 `docs/03-bootstrap-blueprint.md`，从 `main` 切出以本机主机名命名的新分支（`machine/<hostname>`），按照执行蓝图自动帮我将整套工作流配置以软链/硬链唯一真源方式复刻到本机。能够通过命令行与 `scripts/sync-workflow-repo.mjs` 自动完成的步骤直接执行，仅在需要我本人登录账号或在 Paseo / Magpie 界面点击确认的节点暂停并给出明确指令，最后运行 `verify` 输出实测验收结果。

## 多机器分支协作模型

```mermaid
gitGraph
  commit id: "main: 主机基线"
  branch machine/macbook
  checkout machine/macbook
  commit id: "新机路径与实验微调"
  checkout main
  commit id: "主机演进工作流"
  checkout machine/macbook
  merge main id: "吸收主线更新"
  checkout main
  merge machine/macbook id: "成熟改动回流(PR)"
```

- **`main` 分支**：当前主工作机的整套工作流与底层配置基线。
- **其他机器分支（`machine/<hostname>` / `exp/<topic>`）**：另一台电脑上的个性化改动与新实验默认落在独立分支，不直接覆盖 `main`，成熟后再经 PR 合并回 `main`。

## 仓库结构

| 路径 | 用途 |
| :--- | :--- |
| [AGENTS.md](./AGENTS.md) | 本仓库的 Agent 操作守则、唯一真源规范、分支策略与安全红线 |
| [docs/01-workflow-and-stack.md](./docs/01-workflow-and-stack.md) | 四阶段多模型工作流、软件栈、插件、MCP 与 Hooks 全貌描述 |
| [docs/02-config-and-asset-inventory.md](./docs/02-config-and-asset-inventory.md) | 唯一真源链接机制（Symlink/HardLink/Junction）与资产四分类归属 |
| [docs/03-bootstrap-blueprint.md](./docs/03-bootstrap-blueprint.md) | 面向 AI Agent 的新电脑切分支 + 建链 + 自动验收执行蓝图 |
| [docs/04-new-machine-checklist.md](./docs/04-new-machine-checklist.md) | 软件安装命令、插件清单、Paseo Profile 参数表、Magpie 设置与验收项 |
| [instructions/](./instructions/) | 唯一真源指令文件：`shared.md`、`GEMINI.md`、`codex-AGENTS.md`、`CLAUDE.md` |
| [skills/](./skills/) | 自建通用技能唯一真源（`clean-slop`、`evaluate-oss`）与外部公开技能清单 |
| [guard-scripts/](./guard-scripts/) | 确定性守卫脚本 `agent-guard-hook.mjs` 与复盘聚合脚本 `workflow-retro.mjs` |
| [hooks/](./hooks/) | Antigravity 与 Codex 的 `hooks.json` 配置 |
| [profiles/paseo-profiles.json](./profiles/paseo-profiles.json) | Paseo 5 个 `pstack-*` 模型角色 Profile 精确定义 |
| [scripts/sync-workflow-repo.mjs](./scripts/sync-workflow-repo.mjs) | 零依赖收编（`adopt`）、建链（`link`）、链接体检（`status`）与验收（`verify`）脚本 |

## 常用维护命令（供 Agent 或终端执行）

```bash
# 1. 检查全部本机文件是否仍实时指向本仓库同一真源（检测 inode / symlink 断链）
node scripts/sync-workflow-repo.mjs status

# 2. 在新电脑切出机器专属分支并预演建链（不落盘）
node scripts/sync-workflow-repo.mjs link --branch machine/<hostname> --dry-run

# 3. 在新电脑正式建立唯一真源链接（覆盖旧文件前自动备份到 ~/.agents/backups/）
node scripts/sync-workflow-repo.mjs link --branch machine/<hostname>

# 4. 运行全量环境、链接与公开仓脱敏验收（支持 --json 供 Agent 解析）
node scripts/sync-workflow-repo.mjs verify
```

## 安全说明

本仓库为公开仓库，仅保存纯文本工作流规范、通用开源技能、Hooks 配置与无密钥脚本。任何登录凭证、OAuth 缓存、机器唯一标识、包含本机绝对路径的生成态文件以及私有业务技能均由 `.gitignore` 与内置安全扫描器双层拦截，不会进入版本控制。
