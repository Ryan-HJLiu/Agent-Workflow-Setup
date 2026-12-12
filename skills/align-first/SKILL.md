---
name: align-first
description: >-
  Pause before taking any action, restate the user's goals and underlying problem in your own words,
  surface hidden assumptions, and list concrete open questions that need clarification.
  Serves as a fast pre-alignment and sanity-check complement to grill-me and grill-with-docs.
  适用于“先别动手”“用你自己的话说说我的目标和问题是什么”、需求开工前快速对齐共识、或作为 grill-me / grill-with-docs 的前置补充。
---

# Align First (`align-first`)

在动手执行、修改代码或进入深度盘问之前，先用自己的话复述理解、暴露隐含假设并列出关键未知项，确保双方对「目标」与「根因问题」的理解从一开始就没有跑偏。

本技能定位为 `grill-me` / `grill-with-docs` 的轻量前置补充（或收尾前的最终共识核对）：
- **`align-first`**：先停手，用 1 轮紧凑输出校验大方向、核心问题与关键缺口。
- **`grill-me` / `grill-with-docs`**：在大方向确认无误后，逐条深挖边界条件、状态机、异常分支与架构取舍。

---

## 执行规则

1. **硬门禁（先停手）**
   - 严禁修改业务代码、严禁创建分支、严禁派发执行 Worker。
   - 若上下文涉及本地仓库，仅允许做最小必要的只读查阅，以减少脱离事实的猜测。

2. **用自己的话重构，禁止复读原话**
   - 必须脱离用户原句的字面表述，换用具体、自明、客观的语言重述“对象、现状、期望结果与因果关系”。
   - 禁止笼统复述“你想优化体验”“你想解决这个问题”这类空话。

3. **按固定 4 块结构输出**
   1. **我认为你的目标是什么（Goals）**
      - 明确写出最终要交付什么形态、给谁用、做到什么状态算达成。
   2. **我认为你想解决的核心问题是什么（Core Problem）**
      - 明确写出当前卡点、痛点或现状与期望之间的具体落差，区分表象诉求与底层根因。
   3. **我默认补全的假设与边界（Assumptions & Scope）**
      - 显式列出当前理解中隐含的前提条件、默认约束以及推测的“不做范围（Non-Goals）”，方便用户直接纠偏。
   4. **还不确定、需要你补充的信息（Open Questions）**
      - 仅列出真正会改变方向或方案选型的关键未知项，控制在 **3 ~ 5 条**编号短问。
      - 每条问题注明该项答案会影响什么决策（避免无关琐碎追问）。

4. **等待确认并平滑衔接下游技能**
   - 输出完上述 4 块后**立即停止并等待用户回复纠偏或补充**。
   - 用户确认大方向无误后：
     - 若仍存在多处复杂设计取舍或状态边界，衔接 `grill-me`（通用方案）或 `grill-with-docs`（代码库方案）继续深挖；
     - 若需求已充分清晰，直接进入 `to-spec` 或开始执行。
