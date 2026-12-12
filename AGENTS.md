# Agent Operations Guide (`Agent-Workflow-Setup`)

本仓库是公开的多模型 AI Agent 工作流**唯一真源（Single Source of Truth）**与跨机同步蓝图。本机真实调用文件通过符号链接（Symlink）、NTFS 硬链接（HardLink，同 inode）或目录联接（Junction）直接绑定到本仓库，避免双份副本错位。

## 1. 公开仓库安全红线
- 严禁提交任何账号凭证、API Key、OAuth Token、私钥或机器登录态（如 `logins.json`、`auth.json`、`.paseo/config.json`、`mcp_config.json`、`library.json`）。
- 严禁提交任何公司内部或私有业务技能。`scripts/sync-workflow-repo.mjs` 仅按显式白名单收编通用自建技能（当前为 `clean-slop`、`evaluate-oss`）。
- 严禁在仓库文件中残留本机绝对用户名路径（如 `C:\Users\<name>` 或 `/Users/<name>`），统一使用 `$HOME` 或 `%USERPROFILE%`。

## 2. 分支与多机器协作策略
- **`main` 分支**：当前主工作机的基线工作流与底层配置。
- **其他机器独立分支（`machine/<hostname>` 或 `exp/<topic>`）**：在另一台新电脑克隆并接入本仓库时，**必须从 `main` 切出新分支**（如 `git checkout -b machine/macbook-pro` 或通过 `node scripts/sync-workflow-repo.mjs link --branch machine/<hostname>`）。各机器的差异化调整与实验改动提交在各自新分支上，成熟后通过 PR / cherry-pick 回流 `main`，也可随时 `git merge main` / `git rebase main` 吸收主线更新。

## 3. 日常维护与实时链接核验
由于本机配置已直链至本仓库，日常修改无需手动复制副本。提交前只需核验链接未被打断且脱敏扫描通过：

```bash
node "C:/Agent-Workflow-Setup/scripts/sync-workflow-repo.mjs" status
node "C:/Agent-Workflow-Setup/scripts/sync-workflow-repo.mjs" verify --repo-only
```

若 `status` 提示某文件因外部软件原子重命名变成 `DRIFTED_COPY` / `COPY_IN_SYNC`，运行 `link` 重新恢复实时链接即可。核对 `git diff` 无敏感信息后提交并推送至对应分支。

## 4. 新电脑自动复刻入口
在新电脑上接管本仓库时，先完整阅读以下文档并按 `docs/03-bootstrap-blueprint.md` 自动执行，仅在账号登录与 GUI 点选节点暂停请求人类配合：

1. `docs/01-workflow-and-stack.md` — 工作流与软硬件资产全貌
2. `docs/02-config-and-asset-inventory.md` — 唯一真源链接架构与资产归类
3. `docs/03-bootstrap-blueprint.md` — 新电脑建链与分支复刻执行蓝图（核心 Runbook）
4. `docs/04-new-machine-checklist.md` — 软件、插件、Profile 与验收清单
