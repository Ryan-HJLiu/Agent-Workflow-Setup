# 01. 工作流与软硬件资产全貌描述

本文档向 AI Agent 说明整套多模型开发工作流的阶段边界、角色分工、确定性护栏与底层软件栈。

## 1. 总体架构

```mermaid
flowchart TD
  U["用户（唯一交互入口：顶层 AGY 会话）"] --> S0["阶段零：仓库接入摸底<br/>agent-ready-codebase -> 补齐基础设施与 Linter"]
  S0 --> S1["阶段一：需求对齐、选型与分级出方案<br/>align-first -> evaluate-oss -> grill-with-docs -> 分级多Agent设计融合 -> to-spec -> 人类闸门 1"]
  S1 --> S2["阶段二：跨模型开发（Paseo Worktree + poteto-mode）<br/>codex-sol / codex-astra (6.3) / ui-verify / arena"]
  S2 --> S3["阶段三：风险分流审查与深度去 Slop<br/>Standard: gemini-neon | High-Risk: claude-opus + gemini-neon + /thermos | clean-slop -> 人类闸门 2/3"]
  S3 --> S4["阶段四：Merge-ready PR 交付与复盘进化<br/>workflow-retro.mjs -> run-history.jsonl"]
  H["确定性安全与 Lint 守卫<br/>agent-guard-hook.mjs（AGY + Codex 双端）"] -.-> S2 & S3
  M["Magpie 资源库<br/>共享指令 + 技能库 + Skill 路由 + MCP"] -.-> U & S2 & S3
```

## 2. 五阶段工作流职责与 4 个自建 Skill 分工

| 阶段 | 执行主体 | 核心动作 | 门禁与产物 |
| :--- | :--- | :--- | :--- |
| 阶段零：仓库接入摸底 | 顶层 AGY 主控 | 新仓库首次接入或存量老仓大改前，运行 `agent-ready-codebase` 体检 9 支柱 × 5 级成熟度，补齐 `AGENTS.md`、`.env.example`、单行测试/构建、确定性 Linter 与 `docs/specs/` | 确保全局 Lint Hooks 开箱激活，校验闭环可用 |
| 阶段一：需求对齐与选型 | 顶层 AGY 主控（按风险分级调度只读顾问/委员会） | 小需求先跑 1 轮 `align-first` 极速校偏；模糊/跨模块需求经 `align-first` 后进 `grill-with-docs` 深挖边界；凡引入新开源库/框架强制跑 `evaluate-oss` 排雷；`to-spec` 前按风险分级决定方案产出方式（**Low** 单 Agent、**Medium** 调 `paseo-advisor` 拉 `pstack-codex-astra` 校核、**High** 调 `paseo-committee` 或设计态 `arena` 并行拉 `pstack-claude-opus` + `pstack-codex-astra` 独立出方案并对比嫁接，主控逐项核验源码剔除 Codex/GPT 防御性冗余、过度设计、细节臆测与越界扩张）；最后 `to-spec` 落盘到 `docs/specs/YYYY-MM-DD-<slug>.md` | 严禁改业务代码；**人类闸门 1**：等待用户显式批准 Spec |
| 阶段二：开发执行期 | AGY 调度 → Paseo Worker | 读取 `poteto-mode/SKILL.md`；用 Paseo `create_workspace(isolation: "worktree")` 建隔离工作树；按任务类型与额度分级派发对应模型 Profile（高风险 `arena` 赛马默认开 2 个 Worktree 由 `pstack-codex-astra` + `pstack-gemini-neon` 双雄实现、`pstack-claude-opus` 担任只读跨家族裁判），`notifyOnFinish: true` 等待唤醒（新增第三方开源依赖同样经 `evaluate-oss` 把关） | 严禁嵌套 `git worktree`；新仓库先初始化确定性 Linter；完成前须提供真实运行输出 |
| 阶段三：对抗审查与清理 | AGY 主控 + 异构家族审查者 | 风险分级 `/interrogate`：**Trivial**（≤15 行无逻辑变更）主控自核、**Standard**（≤150 行常规改动）由 `pstack-gemini-neon` 审 Codex 代码（零 Claude 额度消耗）+ `pstack` 原生 `/deslop`、**High-Risk**（>150 行或涉 `auth/`/`crypto/`/支付权限/Schema 迁移/并发状态机）由 `pstack-claude-opus` + `pstack-gemini-neon` 双异构审查并叠加 `/thermos`；输出 3 维评分（`task-compliance`、`behavior-proof`、`test-quality`）；大需求收尾 / 合分支 / 发版前叠加 `clean-slop`（三态诊断 → 人类审批 → 零回归重构） | `task-compliance` 仅 `1.0` 放行；无歧义缺陷最多 2 轮静默打回；**人类闸门 2** 裁决产品二义性；**人类闸门 3** 保留最终合并权（严禁自动 Merge） |
| 阶段四：记录与复盘 | AGY 主控 + `workflow-retro.mjs` | 每次交付追加 1 行结果记录到 `~/.agents/logs/run-history.jsonl`；同类坑 ≥2 次或满 10 次任务提醒复盘；聚合 `hook-audit.jsonl` 与 `docs/review-memory.md` 推动规则/Lint/Hook 进化 | 变更全局配置后同步回写 `Agent-Workflow-Setup` 对应机器分支 |

## 3. 多模型角色映射与额度分级策略（Paseo Profiles）

详细结构化定义（含 `modeId`、`notes` 与 Antigravity 子 Agent 防递归 `systemPrompt`）见 [profiles/paseo-profiles.json](../profiles/paseo-profiles.json)。

- **额度分级原则**：Codex Plus 池（`gpt-6.3-astra` / `gpt-6.2-sol` / `gpt-6.1-terra`）与 Antigravity Gemini 池（`gemini-4-neon`）互为跨厂商充裕主力池，承担全部日常开发与 `Standard` 级别交叉审查；Google One Pro 自带的 `3p` Claude 池（`claude-opus-5-5`）额度稀缺，严格限定仅用于阶段一 `High` 级架构定型、阶段三 `High-Risk` 审查与 `/thermos`、`arena` 只读跨家族裁判及核心发版前 `clean-slop` 诊断。

| Profile 名称 | Provider / 模型 | Mode | Thinking | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| `pstack-codex-sol` | `codex/gpt-6.2-sol` | `full-access` | `high` | 常规 Feature 实现、重构、`swarm` 并发 Worker、`no-comments` 清理 |
| `pstack-codex-astra` | `codex/gpt-6.3-astra` | `full-access` | `xhigh` | 复杂 Bug 修复、性能调优、`hillclimb`、阶段一 `Medium` 方案校核、审 Gemini/Claude 代码、强判断任务、`arena` OpenAI 席位 |
| `pstack-claude-opus` | `antigravity/claude-opus-5-5` | `auto` | `high` | **稀缺额度专属**：阶段一 `High` 级架构定型、阶段三 `High-Risk` `/interrogate` 与 `/thermos` 审查、`arena` 只读跨家族裁判、核心发版前 `clean-slop` 诊断（禁用于常规 `Standard` PR） |
| `pstack-gemini-neon` | `antigravity/gemini-4-neon` | `auto` | `xhigh` | `Standard` 常规 Codex PR 默认跨家族 `/interrogate` 审查主力、`arena` Google 席位、`High-Risk` 双异构审查第二席、重型只读架构调研 |
| `pstack-ui-verify` | `codex/gpt-6.1-terra` | `auto-review` | `high` | 前端 UI 画面渲染、交互流程与视觉截图 `Prove It Works` 验收 |

## 4. 防递归与指令分层机制

- **共享层（Magpie 共享指令）**：存放所有模型通用的沟通自明性、零客套反馈、编码测试规范、安全合并红线与 Linter/Skill 约定，写入各 Agent 原生文件的 `<!-- magpie:begin -->` ~ `<!-- magpie:end -->` 标记区块。
- **角色自有层**：
  - `~/.gemini/config/GEMINI.md`（标记区块上方）：存放主控编排协议，并在第 1 节声明**防递归铁律**（仅顶层主控会话生效；经 Paseo 派发出的 `claude-opus` / `gemini-neon` 等子 Agent 必须直接完成分配任务并汇报，严禁启动需求对齐或再次派单）。
  - `~/.codex/AGENTS.md`（标记区块上方）：存放 `$pstack:*` 技能优先级与 Codex `pstack` 模型路由表。
  - `~/.claude/CLAUDE.md`：存放原生 Claude Code CLI 的子 Agent 防递归声明与个人通用规范镜像。

## 5. 基础软件、插件与确定性守卫清单

| 层别 | 组件 | 作用 |
| :--- | :--- | :--- |
| 基础运行时 | Node.js 20+（源机 v24.22.3）、Git、GitHub CLI (`gh`) | 执行 Hook 与工具脚本、Worktree 隔离、GitHub API 鉴权（`evaluate-oss` 与 PR 操作） |
| 桌面编排与资产底座 | Paseo Desktop（含 `genui` 插件）、Magpie | 多模型 Worktree 编排、Inline UI、共享指令热同步、技能库与 Skill 路由、`magpie-artifacts` / `magpie-memory` MCP |
| 底层模型 CLI | Antigravity (`agy`)、Codex CLI (`codex`)、可选原生 Claude Code (`claude`) / Cursor / OpenCode / Pi / omp | 实际执行代码编辑、终端命令与跨模型推理的运行体 |
| 插件体系 | AGY：`pstack`、`gemini-api`、`google-antigravity-sdk`、`modern-web-guidance-plugin`；Codex：`pstack` | 提供 `poteto-mode`、`interrogate`、`thermos`、`arena`、Web 与 Gemini API 规范 |
| 确定性守卫 | `~/.agents/scripts/agent-guard-hook.mjs`（挂载于 AGY 与 Codex 的 `PreToolUse` / `PostToolUse` / `Stop`） | 物理拦截直推 `main`/`master`、自动 `gh pr merge`、硬编码密钥、嵌套 `git worktree`、破坏性 `rm`/`reset --hard`、篡改 Hook/daemon 配置；编辑后自动执行仓库已配置的 Biome / ESLint / Ruff / `gofmt` |
| 复盘统计 | `~/.agents/scripts/workflow-retro.mjs` | 追加 `run-history.jsonl`、聚合 `hook-audit.jsonl` 并输出 30 天复盘报告 |
