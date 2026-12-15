# 03. 新电脑同步与复刻方案描述与执行蓝图（AI Agent Runbook）

本文档是面向新电脑上 AI Agent 的端到端执行手册。核心原则：**每台电脑的本机真实运行文件是该机的唯一真源，本仓库通过反向硬链与之实时同步并承担 Git 备份；除账号登录与桌面 GUI 点选外，全部步骤由 Agent 自动执行并验证。**

---

## 执行前硬规则

1. **每台机器独占 `machine/<hostname>` 长期分支，`main` 为受保护共享基线**：克隆仓库后，必须从 `main` 切出本机专属分支（`machine/<hostname>`）并长期停留在该分支，不在同一台机器上为同一分支再建额外 `git worktree`（Git 不允许同一分支被多个工作区同时检出，且新建 worktree 会破坏硬链同 inode 同步）。
2. **仓库与用户目录保持同盘**：Windows 建议克隆到 `C:\Agent-Workflow-Setup`（与 `C:\Users\<user>` 同在 C 盘），macOS/Linux 建议克隆到 `~/Agent-Workflow-Setup`，确保免管理员权限建立同盘 HardLink。
3. **备份优先**：`bootstrap` 落盘到本机真实路径前会自动备份已有文件到 `~/.agents/backups/`，禁止手工删除用户原有配置。
4. **Hook 写入顺序**：若当前正通过已加载旧 Hook 的 Agent 执行复刻，先运行 `bootstrap --skip-hooks`，最后再落盘 `hooks.json`（或由用户在交互终端运行一次 `bootstrap --only-hooks`）。
5. **跨平台命令纪律**：Windows PowerShell 5.1 禁止使用 `&&`/`||` 链式语法，统一使用 `;` 并检查 `$LASTEXITCODE`。

---

## Phase 0：克隆与切出机器专属分支（Agent 自动执行）

1. 克隆仓库到与用户目录相同的磁盘分区：
   ```bash
   git clone https://github.com/Ryan-HJLiu/Agent-Workflow-Setup.git
   ```
2. 预演初始化并探测当前环境缺失项：
   ```bash
   node scripts/sync-workflow-repo.mjs bootstrap --branch machine/<hostname> --dry-run
   node scripts/sync-workflow-repo.mjs verify --json
   ```

---

## Phase 1：安装基础软件并完成登录

对照 [docs/04-new-machine-checklist.md](./04-new-machine-checklist.md)：

1. **Agent 自动安装缺失 CLI**：Windows 优先用 `winget`，macOS 用 `brew` 安装缺失的 `node`（≥20）、`git`、`gh`、`agy`、`codex`；检查 Paseo Desktop 与 Magpie 安装状态。
2. **【人类闸门 A：账号登录】**
   - 仅列出尚未登录的工具，请用户完成一次交互登录：
     - `gh auth login`
     - Antigravity / Codex 账号登录
     - 启动 Paseo Desktop 与 Magpie 完成初次初始化

---

## Phase 2：安装插件与初始化 pstack

1. 在 Antigravity 安装插件：`pstack`、`gemini-api`、`google-antigravity-sdk`、`modern-web-guidance-plugin`。
2. 在 Codex 安装插件：`pstack`。
3. 分别执行 `/setup-pstack`，核对模型映射与 `instructions/codex-AGENTS.md` 及 `profiles/paseo-profiles.json` 一致。
4. 在 Paseo 开启 Plugins 并安装 `genui`。

---

## Phase 3：落盘到本机真实路径并建立反向硬链（Agent 自动执行）

1. 执行初始化落盘与反向绑定（将仓库文件写入本机真实路径后，立即把仓库文件反向硬链指向这些本机真实文件）：
   ```bash
   node scripts/sync-workflow-repo.mjs bootstrap --branch machine/<hostname>
   ```
2. 核验实时镜像状态：
   ```bash
   node scripts/sync-workflow-repo.mjs status
   ```
   确认全部受管镜像文件（当前 16 组）显示 `LINKED`。

---

## Phase 4：桌面端 GUI 初始化（【人类闸门 B】）

Agent 在此暂停，向用户输出以下精确检查表：

1. **Paseo Desktop（`Settings -> Host -> Agent profiles`）**：
   - 严格对照 [profiles/paseo-profiles.json](../profiles/paseo-profiles.json) 创建 5 个 Profile：`pstack-codex-sol`、`pstack-codex-astra`（`gpt-6.3-astra`）、`pstack-claude-opus`（稀缺额度约束 + 防递归 `systemPrompt`）、`pstack-gemini-neon`（`Standard` 跨家族审 Codex 主力 + 防递归 `systemPrompt`）、`pstack-ui-verify`，确保 `Mode`、`Thinking`、`Notes` 与 `System prompt` 逐项一致。
2. **Magpie Desktop**：
   - **资源库 / 指令**：打开「默认」确认内容已与 `~/.config/magpie/library/instructions.md` 一致，开启 Codex、Antigravity、Cursor、OpenCode、Pi、omp 开关。
   - **资源库 / 技能**：
     - 确认高级设置：`Skill 路由 = 开`、`启用方式 = 符号链接`、`存放位置 = 各 Agent 自己的目录`、`同名冲突 = 每次询问`。
     - 确认 `agent-ready-codebase`、`align-first`、`clean-slop`、`evaluate-oss` 已在 Magpie 技能库（或 `~/.agents/skills/`）并勾选目标 Agent。
     - 按 [skills/external-skills.json](../skills/external-skills.json) 导入外部公开技能（Matt Pocock 套件），仅向 Antigravity 勾选高频通用子集。
     - 对底部 6 个 `paseo*` 冲突项点击「保留 Agent 自己的」，不移入 Magpie 托管。
   - **资源库 / MCP**：开启 `magpie-artifacts` 与 `magpie-memory`。

---

## Phase 5：重附着硬链、全量验收与推送本机分支（Agent 自动执行）

1. Magpie 初始化保存后，执行一次 `bind` 确保全部受管仓库文件（当前 16 组）均紧贴本机最新 inode，再跑全量验收：
   ```bash
   node scripts/sync-workflow-repo.mjs bind
   node scripts/sync-workflow-repo.mjs verify
   ```
2. 重启 Antigravity 与 Codex 会话使配置生效。
3. 确认 `verify --repo-only` 脱敏扫描为 PASS，将本机差异化配置提交并推送到专属分支：
   ```bash
   git push -u origin machine/<hostname>
   ```

---

## 日常更新与多分支协作（所有机器统一遵循）

1. **直接修改本机真实运行文件**（或在 Magpie 界面修改共享指令/技能），仓库目录固定停留在 `machine/<hostname>`，不切临时分支、不开额外 `git worktree`。
2. 准备备份到远端时，在仓库目录运行：
   ```bash
   node scripts/sync-workflow-repo.mjs bind
   node scripts/sync-workflow-repo.mjs verify --repo-only
   git diff --stat
   ```
3. 确认无敏感信息后直接提交并推送至本机分支 `git push origin machine/<hostname>`（GitHub Actions `verify-repo` 自动执行远端脱敏与结构校验）。
4. 跨机同步演进：当某台机器的改动成熟需升格为全机通用基线时，在 GitHub 上从 `machine/<hostname>` 向 `main` 发起 PR 合入；其余机器通过 `git fetch origin; git merge origin/main` 吸收更新后按需执行 `bootstrap`（自动备份旧本机文件并重新 `bind`）。
