# Ecosystem Reuse, Type Derivation & Anti-Slop Patterns

按需查阅此参考表，用于第一阶段诊断时提出“标准库/成熟包替代手写轮子”与“状态机/错误处理重构”的具体方案。**原则：优先使用项目 `package.json` / `go.mod` / `Cargo.toml` 中已安装的依赖和语言标准库；若建议引入新包，只提议不擅自安装。**

---

## 1. 常见生态替代参考

### JavaScript / TypeScript
| 常见手写 Slop | 优先检查标准库 / 成熟高星替代 |
| :--- | :--- |
| 手写深拷贝 / debounce / throttle / groupBy / pick / omit | `structuredClone`、`Object.groupBy`，或 `es-toolkit` |
| 手写复杂日期加减 / 格式化 / 时区处理 | `Intl.DateTimeFormat` / `date-fns` |
| 手写字节大小格式化（B/KB/MB/GB） | `pretty-bytes` |
| 手写 Blob 下载触发逻辑 | `file-saver` |
| 手写安全 `JSON.parse` 包装 | `destr` |
| 重复手写 `fetch` 错误包装 / 重试 / JSON 解析 | `ofetch` / `ky` |
| 手写 URL 拼接 / query 编解码 | 原生 `URL` / `URLSearchParams` 或 `ufo` |
| 手写对象稳定哈希 / 缓存键序列化 | `ohash` |
| 重复手写通用 React 状态/DOM Hooks | `usehooks-ts` / `ahooks` |
| 冗长手写运行时入参字段校验 | `zod` / `valibot`（并直接复用 `z.infer<typeof Schema>`） |

### Go
| 常见手写 Slop | 优先检查标准库 / 成熟替代 |
| :--- | :--- |
| 手写切片去重 / 包含 / 排序 / Map 拷贝 | 标准库 `slices`、`maps`、`cmp` |
| 手写结构化日志包装层 | 标准库 `log/slog` |
| 手写并发限流 / 错即取消 WaitGroup | `golang.org/x/sync/errgroup`、`singleflight` |
| 复杂泛型集合转换 | `samber/lo`（仅在标准库循环明显更啰嗦时） |
| 冗长结构体字段校验 | `go-playground/validator` |
| 错误信息字符串拼接丢上下文 | 标准库 `errors.Is` / `errors.As` + `fmt.Errorf("...: %w", err)` |

### Rust
| 常见手写 Slop | 优先检查标准库 / 成熟替代 |
| :--- | :--- |
| 手写序列化 / 解析 | `serde` |
| 复杂迭代器分组 / 窗口 / 去重 | `itertools` |
| 手写业务错误枚举 Boilerplate | 库用 `thiserror`，应用层用 `anyhow` |
| 手写日期时间运算 | `jiff` / `chrono` |
| 手写枚举与字符串互转 | `strum` |
| 满屏 `.unwrap()` / 冗余 `match` 透传 | 优先 `?` 操作符、`ok_or_else`、`map_err` |

---

## 2. 类型复用优先清单

- **TypeScript**：优先 `z.infer<typeof Schema>`、`ReturnType<typeof fn>`、`Parameters<typeof fn>`、`ComponentProps<typeof Comp>`、`Pick`/`Omit`，避免把同一份 DTO 或第三方库返回结构手抄一遍。
- **Go**：直接复用依赖包导出的 struct/interface，或仅在消费边界定义最小窄接口（1~3 个方法），避免给每个具体实现套一层 1:1 镜像接口。
- **Rust**：优先实现/派生标准 Trait（`From`/`TryFrom`/`Display`/`AsRef`），避免冗余自定义转换方法。

---

## 3. 隐式状态机 → 显式状态机示例

### 典型 AI Slop（存在非法状态组合）
```ts
// 4 个布尔/可空字段存在 16 种组合，如 isLoading=true && isError=true && data!=null
type BadState = {
  isLoading: boolean;
  isError: boolean;
  isEmpty: boolean;
  data: Item[] | null;
  errorMessage?: string;
};
```

### 显式判别联合（非法状态不可表示）
```ts
type GoodState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "empty" }
  | { status: "ready"; items: readonly Item[] };
```

---

## 4. 典型 AI Slop 自检信号

- **废话注释**：用自然语言复述下一行代码本身在干什么（如 `// Increment counter by 1`）；相反，解释 **为什么不能删 / 历史坑** 的注释属于高价值信息，标 `别动`。
- **过度防御**：在已经由类型系统或上游边界验证过的内部纯函数里，反复做 `if (!x) return null` 或整段 `try { ... } catch (e) { console.error(e); return []; }` 吞错。
- **一跳封装**：只被调用一次、且不隐藏任何复杂度的薄包装函数或纯转发类。
- **为了凑数拆文件**：把强耦合的 40 行逻辑硬拆成 5 个互相跳转的小文件，反而降低 DX 和 AX（Agent 上下文跳转成本变高）。
