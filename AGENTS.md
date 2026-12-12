# Agent Operations Guide (`Agent-Workflow-Setup`)

本仓库是多模型 AI Agent 工作流的**备份镜像仓与新机复刻蓝图**。

## 1. 核心架构原则（本机真实文件为唯一真源）
- **本机真实运行文件是唯一真源（Host-Primary）**：Antigravity、Codex、Claude、Paseo 与 Magpie 在执行任务时始终直接读取各自原生路径下的真实文件。
- **本仓库目录平时不被任何运行时调用**：仓库中的配置、脚本、Hooks 与技能文件通过同盘硬链接（NTFS HardLink / POSIX HardLink，同一 inode）**反向指向本机真实运行文件**。
- **变更流向（主工作机 `main` 与其他机器 `machine/<hostname>` 一致）**：
  1. 直接修改本机真实运行文件（或在 Magpie 界面编辑共享指令/技能）；
  2. 仓库内映射文件因共享同一 inode 实时保持同步（若个别桌面软件以原子重命名覆盖原文件导致 inode 变化，运行一次 `bind` 即重新附着）；
  3. 核对 `git diff` 与脱敏扫描后，提交并推送到远端对应分支。

## 2. 公开仓库安全红线
- 严禁提交任何账号凭证、API Key、OAuth Token、私钥或机器登录态（如 `logins.json`、`auth.json`、`.paseo/config.json`、`mcp_config.json`、`library.json`）。
- 严禁提交任何公司内部或私有业务技能。`scripts/sync-workflow-repo.mjs` 仅按白名单映射通用自建技能（当前为 `align-first`、`clean-slop`、`evaluate-oss`）。
- 严禁在仓库文件中残留本机绝对用户名路径（如 `C:\Users\<name>` 或 `/Users/<name>`），统一使用 `$HOME` 或 `%USERPROFILE%`。

## 3. 分支与多机器协作策略
- **`main` 分支**：当前主工作机的完整工作流与底层配置备份。
- **其他机器独立分支（`machine/<hostname>` 或 `exp/<topic>`）**：在另一台新电脑克隆后，**必须从 `main` 切出新分支**（如 `node scripts/sync-workflow-repo.mjs bootstrap --branch machine/<hostname>`）。新机改动直接改该机真实文件 → 自动镜像到该机分支 → 推送远端；成熟改动经 PR / cherry-pick 回流 `main`，各机可随时 `git merge main` / `git rebase main` 吸收主线更新。

## 4. 日常提交前核验命令

```bash
node "C:/Agent-Workflow-Setup/scripts/sync-workflow-repo.mjs" bind
node "C:/Agent-Workflow-Setup/scripts/sync-workflow-repo.mjs" verify --repo-only
```

核对 `git diff` 无敏感信息后提交并推送至对应分支。

## 5. 新电脑自动复刻入口
在新电脑上接管本仓库时，按顺序阅读以下文档并严格执行 `docs/03-bootstrap-blueprint.md`，仅在账号登录与无 CLI 的 GUI 点选节点暂停请求人类操作：

1. `docs/01-workflow-and-stack.md` — 工作流与软硬件资产全貌
2. `docs/02-config-and-asset-inventory.md` — Host-Primary 反向映射机制与资产归类
3. `docs/03-bootstrap-blueprint.md` — 新电脑切分支、落盘并反向绑定执行蓝图
4. `docs/04-new-machine-checklist.md` — 软件、插件、Profile 与验收清单
