# Context Evolution — Architecture

> 用 autoresearch 理念自动进化 deepresearch agent 的上下文构建策略

---

## 核心理念

日常使用 deepresearch agent 时，每次任务自动成为测试用例。
夜间对上下文构建策略进行变异 → 重跑历史任务 → 配对评分 → 人类裁决。
策略本身在真实使用中不断进化，无需人工构造测试集。

```
白天：真实任务 → 当前策略产出 → 存入 replay log（含 workspace snapshot）
夜间：generate 变异候选 → replay 重跑 → evaluate 配对评分
人工：VSCode Webview 展示 config diff + 评分报告 → 人类裁决 merge/丢弃
```

---

## 系统分层

```
┌─────────────────────────────────────────────────────────┐
│                    VSCode Extension                      │
│                                                          │
│  ┌─────────────────┐     ┌──────────────────────────┐   │
│  │  agent/          │     │  autoresearch/            │   │
│  │  DeepResearch    │     │  (夜间自动运行)            │   │
│  │                  │     │                           │   │
│  │ ContextBuilder   │     │  train.ts                 │   │
│  │ (buildFrom       │     │  (统一 Copilot 接口)       │   │
│  │  Snapshot)       │◄────│                           │   │
│  │                  │     │  prepare.ts               │   │
│  │ DeepResearch     │     │  (初始化种子任务)           │   │
│  │ Agent            │     │                           │   │
│  └────────┬─────────┘     │  generate.ts              │   │
│           │               │  (变异候选策略)            │   │
│  ┌────────▼─────────┐     │                           │   │
│  │  train.ts        │     │  replay.ts                │   │
│  │  callCopilot()   │     │  (用存储 snapshot 重跑)    │   │
│  └────────┬─────────┘     │                           │   │
│           │               │  evaluate.ts              │   │
│  ┌────────▼─────────┐     │  (A/B 配对评分)            │   │
│  │  vscode.lm API   │     │                           │   │
│  └────────┬─────────┘     │  improve.ts               │   │
│           │               │  (夜间调度循环)            │   │
│           │               └────────────┬─────────────┘   │
│  ┌────────▼─────────┐                  │                  │
│  │  replay-log/     │                  │                  │
│  │  TaskRecord      │                  ▼                  │
│  │  (含 snapshot)   │     ┌──────────────────────────┐   │
│  └──────────────────┘     │  Human Review Webview     │   │
│                           │  (config diff + scores)   │   │
│  ┌──────────────────────────────────────────────┐     │   │
│  │              Storage Layer                    │     │   │
│  │  strategy/   replay-log/   scores/   ckpts/  │     │   │
│  └──────────────────────────────────────────────┘     │   │
└─────────────────────────────────────────────────────────┘
```

---

## 核心数据结构

### StrategyConfig — 被进化的对象

```typescript
// .context-evolution/strategy/current.json
// 结构化 JSON，每个字段直接控制 ContextBuilder 的执行行为

interface StrategyConfig {
  version: string               // semver: "1.3.0"
  created_at: string
  parent_version: string | null

  // 被进化的参数（generate.ts 每次只变异其中一个字段）
  context: {
    section_order: SectionType[]       // context 各节的拼装顺序
    include_git_log: boolean
    include_open_files: boolean
    max_relevant_files: number         // 1–10
    file_relevance_method: 'keyword' | 'recency' | 'modified'
    token_budget: number               // 总 token 上限 (16000–64000)
    per_file_token_cap: number         // 单文件 token 上限 (1000–8000)
  }

  // 评估 rubric（LLM Judge 和人类共用）
  rubric: {
    dimensions: RubricDimension[]
  }
}
```

> **为什么是结构化 JSON 而非 prose**
> ContextBuilder 直接读字段执行——没有字符串匹配、没有解析歧义。
> generate.ts 变异具体字段，每次改动可精确归因。

### TaskRecord — 日常使用的快照

```typescript
// .context-evolution/replay-log/{date}/{task_id}.json

interface TaskRecord {
  task_id: string
  timestamp: string
  strategy_version: string

  user_query: string
  workspace_snapshot: WorkspaceSnapshot  // 记录时的 workspace 状态

  context_built: {
    files_included: string[]
    sections: ContextSection[]
    total_tokens: number
    build_time_ms: number
  }

  output: string
  output_tokens: number
}
```

> **为什么存 workspace_snapshot**
> replay.ts 用存储的 snapshot 而非当前 workspace 重跑任务，
> 保证 baseline vs candidate 的对比是纯策略差异，不混入 workspace 变化。

### EvalRecord — 每次评估结果

```typescript
// .context-evolution/scores/{candidate_version}.json

interface EvalRecord {
  candidate_version: string
  baseline_version: string
  evaluated_at: string
  replayed_tasks: string[]

  llm_scores: {
    task_id: string
    baseline_score: number
    candidate_score: number
    delta: number
    reasoning: string
    dimension_breakdown: Record<string, { baseline: number; candidate: number }>
  }[]

  summary: {
    mean_delta: number
    win_rate: number
    significant: boolean   // mean_delta >= threshold（默认 15）
    total_tasks: number
  }

  human_review?: {
    reviewed_at: string
    decision: 'merge' | 'discard' | 'defer'
    notes: string
  }
}
```

---

## 三大核心流程

### 流程 A：日常使用（白天）

```
用户触发 contextEvolution.research 命令
    │
    ▼
DeepResearchAgent 读取 current.json 策略
    │
    ▼
ContextBuilder.scanWorkspace()  ← 扫描一次，结果复用
    │
    ▼
ContextBuilder.buildFromSnapshot(query, strategy, snapshot)
    │
    ├── 按 context.section_order 依次构建各 section
    ├── 每个 section 类型是否包含由 include_* 字段控制
    ├── relevant_files 数量由 max_relevant_files 控制
    └── 按 token_budget 裁剪
    │
    ▼
vscode.lm 调用（Copilot 模型）
    │
    ▼
输出展示给用户
    │
    ▼
TaskRecord（含 workspace_snapshot）静默写入 replay-log
```

### 流程 B：夜间进化（自动）— autoresearch 闭环

```
improve.ts 定时触发（默认 02:00）
    │
    ▼
generate.ts: 从 current strategy 变异一个字段 → v_candidate
    │
    ├── 变异类型（随机选，过滤 no-op）：
    │   ├── TRIM    减小 max_relevant_files / token_budget / per_file_token_cap
    │   ├── ENRICH  增大相关参数 / 启用 include_* 开关
    │   ├── REORDER 调整 section_order
    │   └── REPLACE 切换 file_relevance_method
    │
    ▼
replay.ts: 取最近 N 条 TaskRecord，用 v_candidate 重跑
    │
    ├── buildFromSnapshot(task.user_query, candidate, task.workspace_snapshot)
    │                                                  ↑
    │                              使用存储的 snapshot（非当前 workspace）
    │
    ▼
evaluate.ts: 对每条任务做配对评分
    │
    ├── 随机 swap A/B 消除位置偏差
    ├── 评完后 un-swap 回 baseline/candidate 方向
    └── 每个输出使用 8000 char（非截断的 2000）
    │
    ▼
汇总 EvalRecord
    │
    ├── mean_delta >= threshold → 触发通知，等待人类审查
    ├── mean_delta < 0          → 静默丢弃
    └── 0 <= delta < threshold  → 积累更多数据，本轮跳过
```

### 流程 C：人类裁决（按需）

```
VSCode 通知："AutoResearch: +18 avg improvement found (v1.4.0-candidate)"
    │
    ▼
打开 Human Review Webview Panel
    │
    ├── 上方：汇总指标（mean delta、win rate、tasks）
    ├── 右上：各维度 baseline vs candidate 对比条形图
    ├── 中间：config diff 表（明确显示哪个字段从什么改成了什么）
    └── 下方：代表性任务评分列表 + judge reasoning
    │
    ▼
人类操作
    │
    ├── ✅ Merge   → 归档 baseline，v_candidate 成为新 current.json
    ├── ❌ Discard → 标记丢弃，记录原因
    └── ⏸ Defer   → 下次再看
```

---

## 文件系统布局

```
.context-evolution/           # workspace 根目录下
├── strategy/
│   ├── current.json          # 当前生效策略（StrategyConfig JSON）
│   ├── candidates/
│   │   └── 1.4.0-candidate.json
│   └── history/
│       ├── 1.0.0.json
│       └── 1.3.0.json
│
├── replay-log/               # 日常任务快照
│   ├── 2026-03-15/
│   │   ├── abc123.json
│   │   └── def456.json
│   └── 2026-03-16/
│
├── scores/                   # 评估记录
│   └── 1.4.0-candidate.json
│
└── checkpoints/              # 人类认可的版本存档
    └── 1.3.0.json
```

---

## 模块职责

| 模块 | 文件 | 职责 |
|------|------|------|
| `callCopilot` / `buildResearchMessages` / `buildJudgeMessages` | `src/autoresearch/train.ts` | 统一 Copilot LLM 接口，所有模块的 LLM 调用入口 |
| `Prepare` | `src/autoresearch/prepare.ts` | 运行 5 条种子查询填充 replay log，保证 improve 首夜可运行 |
| `ContextBuilder` | `src/agent/context-builder.ts` | 扫 workspace、按 StrategyConfig 字段构建 context、`buildFromSnapshot` 支持 replay |
| `DeepResearchAgent` | `src/agent/deep-research-agent.ts` | 调 train.ts → callCopilot、记录 TaskRecord（含 snapshot） |
| `Generate` | `src/autoresearch/generate.ts` | 单变量变异 → 生成 v_candidate |
| `Replay` | `src/autoresearch/replay.ts` | 用存储 snapshot 重跑历史任务，调 train.ts |
| `Evaluate` | `src/autoresearch/evaluate.ts` | A/B 配对评分（随机化顺序、8k char 上限），调 train.ts |
| `Improve` | `src/autoresearch/improve.ts` | 夜间定时调度 generate → replay → evaluate |
| `StorageManager` | `src/storage/storage-manager.ts` | 读写所有持久化数据（纯 JSON） |
| `ReviewPanel` | `src/webview/review-panel.ts` | 人类审查 UI（config diff 表 + 评分报告） |

---

## 关键设计决策

### 为什么策略是结构化 JSON 而非 prose 文本
早期版本用 Markdown 文本存策略，ContextBuilder 靠字符串匹配（`includes('git_log')`）解析。
变异器改写文本后，执行路径实际不变——进化的是假策略。
结构化 JSON 让每个字段直接映射到执行逻辑，变异效果可验证、可归因。

### 为什么 replay 使用存储的 workspace_snapshot
如果 replay 扫当前 workspace，对比的是：
`(baseline strategy + 过去 workspace)` vs `(candidate strategy + 现在 workspace)`
差异无法归因到策略。存储 snapshot 后，两次 context 构建的唯一变量是策略本身。

### 为什么用随机 A/B 而非固定 baseline=A
LLM 存在系统性位置偏好（倾向选第一个或第二个）。
每次随机 swap，评完后反转分数，可在统计层面抵消这个偏差。

### 为什么每晚只变异一个字段
来自 autoresearch 的经验：同时改多个变量，无法归因哪个起作用。
单变量变异让每次进化步骤可解释、可回滚。

### 为什么人类只做裁决，不做每轮评估
减少认知负担。人类只在系统认为"有显著发现"时介入，
日常进化过程完全自动，无需关注。
