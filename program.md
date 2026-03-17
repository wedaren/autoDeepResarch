# Context Evolution — Program Design

> 用 autoresearch 理念在 VSCode 插件内自动进化 deepresearch agent 的上下文构建策略

---

## 一句话描述

每次用 Deep Research 时，任务自动存档；夜间系统对策略做单变量变异，用存档重跑评分；只有显著改进才打扰人类。

---

## 与 Karpathy autoresearch 的对应关系

| autoresearch (原始) | 本项目 | 职责 |
|---|---|---|
| `prepare.py` | `src/autoresearch/prepare.ts` | 初始化种子任务，填充 replay log |
| `train.py` | `src/autoresearch/train.ts` | 统一 LLM 调用接口（Copilot API） |
| `generate.py` | `src/autoresearch/generate.ts` | 单变量变异 → 生成候选策略 |
| `replay.py` | `src/autoresearch/replay.ts` | 用存档 snapshot 重跑历史任务 |
| `evaluate.py` | `src/autoresearch/evaluate.ts` | A/B 配对评分（随机化顺序消偏） |
| `improve.py` | `src/autoresearch/improve.ts` | 夜间调度循环（generate→replay→evaluate） |
| 人工标注 | `src/webview/review-panel.ts` | 显著改进时的人类裁决 UI |

**核心区别**：autoresearch 进化的是模型权重；本项目进化的是**上下文构建策略**（`StrategyConfig`）。被进化的对象是结构化 JSON，每个字段直接映射到 `ContextBuilder` 的执行逻辑——变异效果可验证、可归因。

---

## 三条数据流

### 流程 A：日常使用（白天）

```
用户运行命令 contextEvolution.research
      │
      ▼
DeepResearchAgent.research(query)
      │
      ├─ contextBuilder.scanWorkspace()       → WorkspaceSnapshot
      ├─ contextBuilder.buildFromSnapshot()   → ContextBuilt（按 StrategyConfig 字段构建）
      ├─ train.callCopilot(buildResearchMessages())  → output
      │
      ├─ 展示结果给用户（新文档）
      └─ storage.writeTaskRecord()            → .context-evolution/replay-log/YYYY-MM-DD/{id}.json
```

**关键**：`workspace_snapshot` 和 `output` 都存入 TaskRecord，replay 时不需要当前 workspace。

---

### 流程 B：夜间进化（自动，默认 02:00）

```
improve.runCycle()
      │
      ├─ 读取最近 N 条 TaskRecord（readRecentTasks）
      │    若 < 3 条 → 跳过本轮
      │
      ├─ generate.mutate(baseline)            → candidate StrategyConfig
      │    单变量变异，随机选一个字段改动
      │    TRIM / ENRICH / REORDER / REPLACE
      │
      ├─ replay.run(tasks, baseline, candidate)
      │    for each task:
      │      contextBuilder.buildFromSnapshot(query, candidate, task.workspace_snapshot)
      │                                                          ↑ 用存档 snapshot，非当前 workspace
      │      train.callCopilot(buildResearchMessages())  → candidateOutput
      │      evaluate.comparePair(task, task.output, candidateOutput)
      │        ├─ 随机 swap A/B（消除位置偏差）
      │        ├─ train.callCopilot(buildJudgeMessages())
      │        └─ un-swap 分数 → TaskScore
      │
      ├─ 汇总 EvalRecord
      │    mean_delta >= threshold（默认 15） → 触发通知
      │    mean_delta < 0                    → 静默丢弃
      └─   0 ≤ delta < threshold             → 积累，本轮跳过
```

---

### 流程 C：人类裁决（按需）

```
VSCode 通知 "[AutoResearch] +18 avg improvement (v1.4.0-candidate)"
      │
      ▼
Review Webview Panel
      ├─ 汇总指标：mean_delta、win_rate、tasks
      ├─ 各维度条形图（baseline vs candidate）
      ├─ StrategyConfig 字段 diff（哪个字段从什么改成了什么）
      └─ 代表性任务评分列表 + judge reasoning
      │
      ├─ ✅ Merge   → baseline 归档，candidate 成为新 current.json
      ├─ ❌ Discard → 写入 human_review，标记丢弃
      └─ ⏸ Defer   → 下次再看
```

---

## 被进化的对象：StrategyConfig

```typescript
// .context-evolution/strategy/current.json
interface StrategyConfig {
  version: string               // semver: "1.3.0"
  created_at: string
  parent_version: string | null

  context: {
    section_order: SectionType[]       // context 各节的拼装顺序
    include_git_log: boolean
    include_open_files: boolean
    max_relevant_files: number         // 1–10
    file_relevance_method: 'keyword' | 'recency' | 'modified'
    token_budget: number               // 总 token 上限 (16000–64000)
    per_file_token_cap: number         // 单文件 token 上限 (1000–8000)
  }

  rubric: {
    dimensions: RubricDimension[]      // LLM Judge 和人类共用的评估维度
  }
}
```

**为什么是结构化 JSON 而非 prose**：`ContextBuilder` 直接读字段执行，没有字符串匹配、没有解析歧义。`generate.ts` 变异具体字段，每次改动可精确归因到单一变量。

---

## 文件系统布局（运行时数据）

```
{workspace}/.context-evolution/
├── strategy/
│   ├── current.json              ← 当前生效策略
│   ├── candidates/
│   │   └── 1.4.0-candidate.json
│   └── history/
│       └── 1.3.0.json
│
├── replay-log/                   ← 日常任务存档（每次 research 写入）
│   ├── 2026-03-15/
│   │   ├── abc123.json           ← TaskRecord（含 workspace_snapshot）
│   │   └── def456.json
│   └── 2026-03-16/
│
├── scores/                       ← 评估记录
│   └── 1.4.0-candidate.json      ← EvalRecord
│
└── checkpoints/                  ← 人类认可的历史版本
    └── 1.3.0.json
```

---

## 源码布局

```
src/
├── extension.ts                  ← 命令注册、依赖装配、ensureDefaultStrategy
│
├── types.ts                      ← 所有共享类型（StrategyConfig、TaskRecord、EvalRecord…）
│
├── agent/                        ← deepresearch agent（白天使用路径）
│   ├── context-builder.ts        ← scan workspace + buildFromSnapshot（按 StrategyConfig 字段）
│   └── deep-research-agent.ts    ← 读策略 → 构建 context → 调用 Copilot → 存 TaskRecord
│
├── autoresearch/                 ← 夜间自进化流水线
│   ├── train.ts                  ← 统一 Copilot 接口（callCopilot、buildResearchMessages、buildJudgeMessages）
│   ├── prepare.ts                ← 初始化种子任务（填充 replay log）
│   ├── generate.ts               ← 单变量变异 → StrategyConfig candidate
│   ├── replay.ts                 ← 用存档 snapshot 重跑历史任务
│   ├── evaluate.ts               ← A/B 配对评分（随机化顺序）
│   └── improve.ts                ← 夜间定时调度（generate → replay → evaluate）
│
├── storage/
│   └── storage-manager.ts        ← 纯 JSON 读写（strategy / replay-log / scores）
│
└── webview/
    └── review-panel.ts           ← 人类审查 UI（config diff + 评分报告 + 裁决按钮）
```

---

## VSCode 命令

| 命令 | 触发方式 | 说明 |
|---|---|---|
| `Context Evolution: Deep Research` | 命令面板 | 日常使用入口，输入 query 后运行 |
| `Context Evolution: Prepare: Seed Replay Log` | 命令面板 | 首次安装时运行，生成 5 条种子任务 |
| `Context Evolution: Run Evolution Now` | 命令面板 | 立即触发夜间进化循环（调试用） |
| `Context Evolution: Open Review Panel` | 命令面板 / 通知弹窗 | 打开待裁决的策略 diff 报告 |
| `Context Evolution: View Current Strategy` | 命令面板 | 在编辑器中查看当前 current.json |

---

## 关键设计决策

### 为什么每晚只变异一个字段
来自 autoresearch 的核心原则：同时改多个变量，无法归因哪个起作用。单变量变异让每次进化步骤可解释、可回滚。

### 为什么 replay 用存档 workspace_snapshot
若 replay 扫当前 workspace，对比的是 `(baseline + 过去 workspace)` vs `(candidate + 现在 workspace)`，差异无法归因到策略。存储 snapshot 后，两次运行的唯一变量是策略本身。

### 为什么评分时随机 A/B
LLM 存在系统性位置偏好（倾向选第一个或第二个输出）。每次随机 swap，评完后反转分数，可在统计层面抵消这个偏差。

### 为什么 train.ts 集中所有 LLM 调用
`deep-research-agent.ts`、`replay.ts`、`evaluate.ts` 三者都调用 Copilot。集中到 `train.ts` 后：① prompt 格式保证一致（日常 vs replay 产出可比）；② 换模型/加日志只改一个文件；③ 三个模块不再依赖 `vscode.lm`，职责更清晰。

### 为什么需要 prepare.ts
improve 循环需要 ≥3 条历史任务才能运行。新安装的插件 replay log 为空，第一个夜间周期永远被跳过。`prepare.ts` 运行 5 条代表性查询生成种子记录，让 improve 在第一夜就能运行。

### 为什么人类只做裁决，不做每轮评估
减少认知负担。只在 `mean_delta >= 15`（可配置）时打扰人类，日常进化过程完全自动。
