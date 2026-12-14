# 02. 配置文件与资产归类描述

本文档说明本机真实运行文件（唯一真源）与本仓库镜像文件之间的反向映射机制、资产四分类边界及 Magpie / Paseo 技能归属规则。

## 1. Host-Primary 反向硬链映射机制

- **唯一真源在本机**：所有工具（Antigravity、Codex、Claude、Paseo、Magpie）照常读写各自原生路径，不修改任何软件的默认目录布局。
- **仓库文件反向硬链至本机**：仓库内为普通目录结构，每个受管文件通过**同盘硬链接（NTFS HardLink / POSIX HardLink）**指向对应的本机真实文件。
  - **为什么使用文件级 HardLink 而不是目录 Junction**：Git 会将指向外部目录的 Junction / Symlink 存为 `120000` 路径指针，无法将文件内容推送到 GitHub；而文件级 HardLink 在 Git 眼中是标准 `100644` 常规文件，既能与本机真实文件共享同一 inode 实时同步，又能完整推送可读源码到 GitHub，且在 Windows 上无需管理员权限。
  - **受保护文件零侵入**：因为 `bind` 只重建仓库侧的文件入口指向本机真实文件，**完全不修改或删除本机受保护的 `~/.gemini/config/hooks.json` 与 `~/.codex/hooks.json`**，在安全 Hook 开启状态下也能 100% 合法完成同 inode 绑定。
  - **原子保存重连提示**：若某些桌面软件（如 Magpie）保存文件时采用“写临时文件再 `rename` 覆盖原文件”，本机新文件会获得新 inode。在提交 Git 前执行一次 `node scripts/sync-workflow-repo.mjs bind` 即可将仓库侧重新附着到最新 inode，绝不覆盖本机真源。

## 2. 16 组实时镜像映射表（仓库文件 → 本机真实唯一真源）

| 仓库镜像文件（平时不被调用） | 指向的本机真实唯一真源 | 说明 |
| :--- | :--- | :--- |
| `instructions/shared.md` | `~/.config/magpie/library/instructions.md` | Magpie 共享指令（默认）源文件 |
| `instructions/GEMINI.md` | `~/.gemini/config/GEMINI.md` | Antigravity 主控协议 + Magpie 区块 |
| `instructions/codex-AGENTS.md` | `~/.codex/AGENTS.md` | Codex Worker 规则 + pstack 模型表 + Magpie 区块 |
| `instructions/CLAUDE.md` | `~/.claude/CLAUDE.md` | 原生 Claude Code 角色边界 + 个人通用规范 |
| `guard-scripts/agent-guard-hook.mjs` | `~/.agents/scripts/agent-guard-hook.mjs` | AGY + Codex 双端确定性安全与 Lint Hook |
| `guard-scripts/workflow-retro.mjs` | `~/.agents/scripts/workflow-retro.mjs` | 交付结果记录与周期复盘聚合脚本 |
| `hooks/agy-hooks.json` | `~/.gemini/config/hooks.json` | Antigravity 生命周期 Hook 注册 |
| `hooks/codex-hooks.json` | `~/.codex/hooks.json` | Codex 生命周期 Hook 注册 |
| `skills/agent-ready-codebase/SKILL.md` | `~/.agents/skills/agent-ready-codebase/SKILL.md` | 自建代码库 Agent-Readiness 体检与补全技能主指令 |
| `skills/agent-ready-codebase/references/rubric-and-templates.md` | `~/.agents/skills/agent-ready-codebase/references/rubric-and-templates.md` | Factory AI 9 支柱 × 5 级评分标尺与模板 |
| `skills/agent-ready-codebase/scripts/audit-readiness.mjs` | `~/.agents/skills/agent-ready-codebase/scripts/audit-readiness.mjs` | 代码库成熟度自动审计脚本 |
| `skills/align-first/SKILL.md` | `~/.config/magpie/library/skills/align-first/SKILL.md` | 自建 `grill-me` 前置对齐技能主指令（无 Magpie 时回退 `~/.agents/skills/`） |
| `skills/clean-slop/SKILL.md` | `~/.config/magpie/library/skills/clean-slop/SKILL.md` | 自建去 AI Slop 技能主指令（无 Magpie 时回退 `~/.agents/skills/`） |
| `skills/clean-slop/references/ecosystem-and-patterns.md` | `~/.config/magpie/library/skills/clean-slop/references/ecosystem-and-patterns.md` | 自建去 AI Slop 生态与模式参考 |
| `skills/evaluate-oss/SKILL.md` | `~/.config/magpie/library/skills/evaluate-oss/SKILL.md` | 自建开源项目 6 维筛选技能主指令 |
| `skills/evaluate-oss/scripts/score-repo.mjs` | `~/.config/magpie/library/skills/evaluate-oss/scripts/score-repo.mjs` | 自建开源项目 OpenSSF 量化评估脚本 |

## 3. 资产四分类矩阵

| 类别 | 包含内容 | 同步策略 | 理由 |
| :--- | :--- | :--- | :--- |
| A. 仓库镜像备份资产 | 上表 16 组核心文件 + `profiles/paseo-profiles.json` + 文档、CI 与同步脚本 | 通过 `bind` 与本机真实文件保持同 inode，Git 提交备份到远端 | 纯文本、无密钥、实时镜像无副本错位 |
| B. 外部公开技能与插件 | `pstack` 等 CLI 插件、Matt Pocock 套件 | 仅记录清单（`skills/external-skills.json` 与 `docs/04-new-machine-checklist.md`），新机通过官方源或 Magpie 拉取 | 保持上游可更新，避免在备份仓囤积第三方大目录 |
| C. 软件自动生成的托管文件 | 6 个 Paseo 内置技能（`paseo*`）、Magpie 索引 `library.json`、`mcp_config.json`、`magpie-skills` 路由目录 | 严禁入仓；在每台电脑由 Paseo 与 Magpie 自动生成与维护 | 包含本机绝对路径或随软件版本动态重写（含 `.paseo-managed-files.json` 校验） |
| D. 凭证、登录态与私有资产 | `logins.json`、`auth.json`、`.paseo/config.json`、`gh` token、工作/公司私有技能、`~/.paseo/worktrees/`、`~/.agents/logs/` | 严禁入仓；`.gitignore` 与 `bind`/`verify` 内置扫描双层拦截 | 防止向公开仓库泄露密钥、内网信息或设备标识 |

## 4. Magpie 与 Paseo 技能归属边界

1. **自建技能（`agent-ready-codebase`、`align-first`、`clean-slop`、`evaluate-oss`）**：照常由 **Magpie 技能库**（`~/.config/magpie/library/skills/`）或 `~/.agents/skills/` 直接托管并分发给各 Agent；本仓库反向硬链到对应真实文件进行实时备份，无需改动 Magpie 的导入方式。
2. **6 个 `paseo*` 内置技能**：由 Paseo daemon 自动维护（含 `.paseo-managed-files.json`），在 Magpie 中选择「保留 Agent 自己的」，不移入 Magpie 托管。
3. **Antigravity 技能规模控制**：Magpie 的 Skill 路由对 Antigravity 不生效，仅向 Antigravity 勾选高频通用技能（约 10~15 个），避免与 `pstack` 撞名或膨胀上下文。
4. **Magpie 高级设置基线**：`Skill 路由 = 开`、`SKILLS 启用方式 = 符号链接`、`SKILLS 放在 = 各 Agent 自己的目录`、`AGENT 自带同名技能时 = 每次询问`、`自动更新 = 开`。
