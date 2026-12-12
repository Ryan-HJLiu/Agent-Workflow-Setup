# 02. 配置文件与资产归类描述

本文档用于帮助 AI Agent 精确区分本机各类资产的唯一真源链接方式、归属边界与安全策略。

## 1. 唯一真源链接机制（Single Source of Truth）

为避免本机真实调用文件与仓库文件分成两份副本导致错位，本仓库对所有托管资产采用**直接链接**：

| 资产形态 | Windows（无管理员权限默认） | macOS / Linux | 实时同步效果 |
| :--- | :--- | :--- | :--- |
| 单文件（脚本、指令、Hooks） | 优先尝试 File Symlink；无开发者模式时自动降级为同盘 **NTFS HardLink（同 inode）** | File Symlink | 任意一侧修改即时反映到另一侧，`git diff` 直接可见 |
| 目录（自建技能目录） | **NTFS Junction**（无需管理员权限，支持跨盘） | Directory Symlink | 目录内新增、修改或删除文件双方实时一致 |
| Magpie 共享指令 (`instructions/shared.md`) | Magpie「共享指令 → 默认 → 保存在一个文件里…」直接绑定仓库内 `instructions/shared.md` | 同左 | Magpie 界面修改与仓库 `shared.md` 指向同一文件 |

> **原子写入断链检测**：若个别外部应用以“写临时文件再 rename 覆盖”方式修改单文件，可能导致 NTFS HardLink 断开成为独立副本。随时运行 `node scripts/sync-workflow-repo.mjs status` 即可通过比较文件 `dev + ino` 自动发现 `COPY_IN_SYNC` / `DRIFTED_COPY`，再执行 `link` 一键重新绑定。

## 2. 资产四分类矩阵

| 类别 | 包含内容 | 同步策略 | 理由 |
| :--- | :--- | :--- | :--- |
| A. 仓库托管核心资产 | `instructions/`（`shared.md`、`GEMINI.md`、`codex-AGENTS.md`、`CLAUDE.md`）、`skills/`（`clean-slop`、`evaluate-oss`）、`guard-scripts/`、`hooks/`、`profiles/paseo-profiles.json` | 纳入 Git 版本控制，本机路径以 Symlink / HardLink / Junction 实时绑定到仓库 | 纯文本、无密钥、唯一真源零错位 |
| B. 外部公开技能与插件 | `pstack` 等 CLI 插件、Matt Pocock 套件、`agent-ready-codebase` | 仅记录清单（`skills/external-skills.json` 与 `docs/04-new-machine-checklist.md`），新机通过官方源或 Magpie 拉取 | 保持上游可更新，避免囤积第三方大目录 |
| C. 软件自动生成的托管文件 | 6 个 Paseo 内置技能（`paseo*`）、Magpie 索引 `library.json`、`mcp_config.json`、`magpie-skills` 路由目录 | 严禁入仓；在新电脑由 Paseo 与 Magpie 自动生成与维护 | 包含本机绝对路径或随软件版本动态重写（含 `.paseo-managed-files.json` 校验） |
| D. 凭证、登录态与私有资产 | `logins.json`、`auth.json`、`.paseo/config.json`、`gh` token、工作/公司私有技能、`~/.paseo/worktrees/`、`~/.agents/logs/` | 严禁入仓；`.gitignore` 与内置扫描器双层拦截 | 防止向公开仓库泄露密钥、内网信息或设备标识 |

## 3. 仓库路径 ↔ 本机真实路径唯一真源映射表

| 仓库唯一真源 | 本机调用路径 | 绑定方式 |
| :--- | :--- | :--- |
| `guard-scripts/agent-guard-hook.mjs` | `~/.agents/scripts/agent-guard-hook.mjs` | Symlink / NTFS HardLink |
| `guard-scripts/workflow-retro.mjs` | `~/.agents/scripts/workflow-retro.mjs` | Symlink / NTFS HardLink |
| `instructions/GEMINI.md` | `~/.gemini/config/GEMINI.md` | Symlink / NTFS HardLink |
| `instructions/codex-AGENTS.md` | `~/.codex/AGENTS.md` | Symlink / NTFS HardLink |
| `instructions/CLAUDE.md` | `~/.claude/CLAUDE.md` | Symlink / NTFS HardLink |
| `instructions/shared.md` | Magpie「共享指令 → 保存在一个文件里…」 | Magpie 直接读写仓库文件 |
| `hooks/agy-hooks.json` | `~/.gemini/config/hooks.json` | Symlink / NTFS HardLink |
| `hooks/codex-hooks.json` | `~/.codex/hooks.json` | Symlink / NTFS HardLink |
| `skills/clean-slop/` | `~/.agents/skills/clean-slop`、`~/.claude/skills/clean-slop`（以及在 Magpie 中从该文件夹导入链接） | Junction / Dir Symlink |
| `skills/evaluate-oss/` | `~/.agents/skills/evaluate-oss`、`~/.claude/skills/evaluate-oss`（以及在 Magpie 中从该文件夹导入链接） | Junction / Dir Symlink |
| —（运行基线） | `~/.agents/logs/run-history.jsonl` | 若不存在则初始化空文件，绝不覆盖历史日志 |

## 4. Magpie 与 Paseo 技能归属边界

1. **自建技能（`clean-slop`、`evaluate-oss`）**：在 Magpie 中通过「从本机文件夹导入」直接链接到本仓库的 `skills/clean-slop` 与 `skills/evaluate-oss`（不要点「交给 magpie 管理」将其物理搬走），这样技能源文件永远留在 Git 仓库中实时同步。
2. **6 个 `paseo*` 内置技能**：由 Paseo daemon 随版本维护（含 `.paseo-managed-files.json`），在 Magpie 中点击「保留 Agent 自己的」，不移入 Magpie 托管。
3. **Antigravity 技能规模控制**：Magpie 的 Skill 路由对 Antigravity 不生效（Antigravity 拿到独立副本），仅向 Antigravity 勾选高频通用技能（约 10~15 个），避免与 `pstack` 撞名或膨胀上下文。
4. **Magpie 高级设置基线**：`Skill 路由 = 开`、`SKILLS 启用方式 = 符号链接`、`SKILLS 放在 = 各 Agent 自己的目录`、`AGENT 自带同名技能时 = 每次询问`、`自动更新 = 开`。
