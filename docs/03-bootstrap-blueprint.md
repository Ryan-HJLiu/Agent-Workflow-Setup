# 03. 新电脑同步与复刻方案描述与执行蓝图（AI Agent Runbook）

本文档是面向新电脑上 AI Agent 的端到端执行手册。核心原则：**凡能由 Agent 通过 CLI 和脚本自动完成的步骤，全部自动执行并验证；仅在账号登录、OAuth 授权与桌面 GUI 点选这 2 个闸门暂停请求人类操作。**

---

## 执行前硬规则

1. **先切机器专属分支，保护 `main` 基线**：主工作机的整套配置位于 `main` 分支。新电脑克隆仓库后，必须先从 `main` 切出新分支（命名规范：`machine/<hostname>`，例如 `machine/macbook-pro` 或 `machine/work-pc`），容许多机器环境差异与并行实验迭代。
2. **唯一真源建链，不做副本复制**：统一使用 `scripts/sync-workflow-repo.mjs link` 建立 Symlink / NTFS HardLink / Junction，保证本机真实调用文件与仓库保持实时同步。
3. **备份优先**：`link` 在替换任何已有目标文件前自动备份至 `~/.agents/backups/`，禁止手工删除用户原有配置。
4. **Hook 绑定顺序**：若当前正通过已加载旧 Hook 的 Agent 执行复刻，先执行 `link --skip-hooks`，最后再把 `hooks.json` 链接到位（或提示用户在交互终端运行一次 `link --only-hooks`）。
5. **跨平台命令纪律**：Windows PowerShell 5.1 禁止使用 `&&`/`||` 链式语法，统一使用 `;` 并检查 `$LASTEXITCODE`。

---

## Phase 0：克隆与切出机器专属分支（Agent 自动执行）

1. 克隆仓库到固定同盘路径（Windows 建议 `C:\Agent-Workflow-Setup`，确保与 `C:\Users\<user>` 同在 C 盘以支持免管理员 NTFS HardLink；macOS/Linux 建议 `~/Agent-Workflow-Setup`）：
   ```bash
   git clone https://github.com/Ryan-HJLiu/Agent-Workflow-Setup.git
   ```
2. 切出本机专属分支并运行初始探测：
   ```bash
   node scripts/sync-workflow-repo.mjs link --branch machine/<hostname> --dry-run
   node scripts/sync-workflow-repo.mjs verify --json
   ```

---

## Phase 1：安装基础软件并完成登录

对照 [docs/04-new-machine-checklist.md](./04-new-machine-checklist.md)：

1. **Agent 自动安装缺失 CLI**：在 Windows 优先用 `winget`，macOS 用 `brew` 安装缺失的 `node`（≥20）、`git`、`gh`、`agy`、`codex`；检查 Paseo Desktop 与 Magpie 安装状态。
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

## Phase 3：一键建立唯一真源实时链接（Agent 自动执行）

1. 预演检查将建立的全部链接与目标分支：
   ```bash
   node scripts/sync-workflow-repo.mjs link --branch machine/<hostname> --dry-run
   ```
2. 执行建链（自动备份已有文件，建立文件 Symlink/HardLink 与技能目录 Junction/Symlink）：
   ```bash
   node scripts/sync-workflow-repo.mjs link --branch machine/<hostname>
   ```
3. 核验实时链接状态：
   ```bash
   node scripts/sync-workflow-repo.mjs status
   ```
   确认指令、脚本、Hooks 与自建技能均显示 `LINKED`。

---

## Phase 4：桌面端 GUI 绑定（【人类闸门 B】）

Agent 在此暂停，向用户输出以下精确点选清单：

1. **Paseo Desktop（`Settings -> Host -> Agent profiles`）**：
   - 对照 [profiles/paseo-profiles.json](../profiles/paseo-profiles.json) 创建 5 个 Profile：`pstack-codex-sol`、`pstack-codex-astra`、`pstack-claude-opus`、`pstack-gemini-neon`、`pstack-ui-verify`。
2. **Magpie Desktop**：
   - **资源库 / 指令**：点击「默认」→「保存在一个文件里…」，直接选择本仓库的 `instructions/shared.md`，保存并开启各 Agent 开关（Magpie 会把共享指令写入已链接到本仓库的 `GEMINI.md` / `AGENTS.md` 标记区块）。
   - **资源库 / 技能**：
     - 确认高级设置：`Skill 路由 = 开`、`启用方式 = 符号链接`、`存放位置 = 各 Agent 自己的目录`、`同名冲突 = 每次询问`。
     - 从本仓库目录链接导入 `skills/clean-slop`、`skills/evaluate-oss`（**不要点击「交给 magpie 管理」将其移走**，保持唯一真源留在仓库中）。
     - 按 [skills/external-skills.json](../skills/external-skills.json) 导入外部公开技能（Matt Pocock 套件、`agent-ready-codebase`），仅向 Antigravity 勾选高频通用子集。
     - 对底部 6 个 `paseo*` 冲突项点击「保留 Agent 自己的」。
   - **资源库 / MCP**：开启 `magpie-artifacts` 与 `magpie-memory`。

---

## Phase 5：端到端自动验收与提交本机分支（Agent 自动执行）

1. 重启 Antigravity 与 Codex 会话以加载链接后的配置。
2. 再次运行链接健康检查（验证 Magpie 写入标记区块后未打断单文件 HardLink；若被打断自动 `link` 修复）与全量验收：
   ```bash
   node scripts/sync-workflow-repo.mjs status
   node scripts/sync-workflow-repo.mjs verify
   ```
3. 若本机在新分支上有差异化改动，先确认 `verify --repo-only` 安全脱敏扫描为 PASS，再提交并推送到远端新分支：
   ```bash
   git push -u origin machine/<hostname>
   ```

---

## 日常迭代与多分支回流工作流

- **在主工作机（`main` 分支）改动配置**：由于文件已直链，改完后直接跑 `node scripts/sync-workflow-repo.mjs status` 与 `verify --repo-only`，核对 `git diff` 无敏感信息后提交推送。
- **在其他机器（`machine/<hostname>` 分支）做新实验/适配**：
  - 吸收主线更新：`git fetch origin; git rebase origin/main`（或 `git merge origin/main`），之后跑一次 `status` 确认链接未断。
  - 将成熟改进回流主线：在 GitHub 上从 `machine/<hostname>` 向 `main` 发起 PR（或 `git cherry-pick` 指定 commit 到 `main`）。
