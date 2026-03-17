# Context Evolution — 使用场景手册

> 本手册以真实使用场景为主线，覆盖从首次安装到策略成熟进化的完整生命周期。

---

## 目录

1. [安装与初始化](#1-安装与初始化)
2. [第一次 Deep Research](#2-第一次-deep-research)
3. [日常使用：积累 Replay Log](#3-日常使用积累-replay-log)
4. [收到进化通知：审查候选策略](#4-收到进化通知审查候选策略)
5. [手动触发进化循环](#5-手动触发进化循环)
6. [查看与理解当前策略](#6-查看与理解当前策略)
7. [配置项说明](#7-配置项说明)
8. [进化历史与文件结构](#8-进化历史与文件结构)
9. [典型进化路径示例](#9-典型进化路径示例)
10. [常见问题](#10-常见问题)

---

## 1. 安装与初始化

### 1.1 前置条件

- VSCode 1.90+，已安装 GitHub Copilot 扩展并登录
- 你的项目已用 `git init`（可选，有 git 历史则上下文更丰富）

### 1.2 扩展激活

打开任意 workspace 后，扩展在后台自动激活（`onStartupFinished`）。
首次激活时，若 `.context-evolution/strategy/current.json` 不存在，
系统自动创建**默认策略**并写入：

```json
{
  "version": "1.0.0",
  "context": {
    "section_order": ["file_tree", "relevant_files", "open_files", "git_log"],
    "include_git_log": true,
    "include_open_files": true,
    "max_relevant_files": 5,
    "file_relevance_method": "keyword",
    "token_budget": 32000,
    "per_file_token_cap": 3000
  },
  "rubric": { ... }
}
```

控制台会输出：`[ContextEvolution] Default strategy created`

### 1.3 确认激活

打开 VSCode 命令面板（`Cmd+Shift+P`），输入 `Context Evolution`，
应看到以下 4 条命令：

| 命令 | 说明 |
|------|------|
| `Context Evolution: Deep Research` | 执行一次 deep research |
| `Context Evolution: Run Evolution Now` | 立即手动触发夜间进化循环 |
| `Context Evolution: Open Review Panel` | 打开待审候选策略 |
| `Context Evolution: View Current Strategy` | 查看当前策略 JSON |

---

## 2. 第一次 Deep Research

### 场景描述

你在一个中等规模的 TypeScript 项目（约 50 个文件）中工作，
想快速理解某个模块的设计意图和潜在问题。

### 操作步骤

**Step 1** — 打开命令面板，执行 `Context Evolution: Deep Research`

**Step 2** — 在弹出的输入框中输入查询：

```
ContextBuilder 的 buildFromSnapshot 方法为什么要分离 scan 和 build？
```

**Step 3** — 等待进度条：

```
Building context...   ██████░░░░  Scanning workspace...
                      ████████░░  Calling model...
                      ██████████  Done
```

**Step 4** — 输出以新标签页打开（Markdown 格式）

**后台静默发生的事（用户无感知）**

系统在输出展示后，将以下内容写入 `.context-evolution/replay-log/2026-03-16/abc123.json`：

```json
{
  "task_id": "abc123",
  "timestamp": "2026-03-16T10:23:00Z",
  "strategy_version": "1.0.0",
  "user_query": "ContextBuilder 的 buildFromSnapshot 方法为什么要分离 scan 和 build？",
  "workspace_snapshot": {
    "root_path": "/your/project",
    "git_branch": "main",
    "git_recent_commits": ["a1b2c3 fix: replay uses stored snapshot", ...],
    "open_files": ["/your/project/src/agent/context-builder.ts"]
  },
  "context_built": {
    "files_included": ["src/agent/context-builder.ts", "src/types.ts"],
    "total_tokens": 18432,
    "build_time_ms": 340
  },
  "output": "## 分离的原因\n\n...",
  "output_tokens": 512
}
```

> 这条记录将成为未来夜间进化的测试用例。

---

## 3. 日常使用：积累 Replay Log

### 策略进化需要足够多的真实任务

系统需要至少 **3 条**任务记录才会触发夜间进化（默认要求，可降低）。
建议使用一周后（积累 10–20 条）再关注进化结果，样本越多，评估越稳定。

### 什么查询适合作为 Deep Research

| 适合 | 不适合 |
|------|--------|
| "这个模块的设计意图是什么？" | "帮我写一个函数" |
| "为什么要用 snapshot 而不是直接扫 workspace？" | "列出所有 TODO" |
| "这几个类之间的依赖关系如何？" | 单行代码补全 |
| "这次重构引入了哪些潜在风险？" | 格式化代码 |

Deep Research 的价值在于需要**综合多个文件、git 历史、代码上下文**才能回答的问题。

### 多样化查询让进化更有意义

如果每天的查询都一样，replay log 分布会过于集中，进化无法发现普适改进。
建议涵盖：

- 架构理解类：`"这个 service 层的职责边界在哪里？"`
- 变更影响类：`"最近三次提交对 StorageManager 有什么影响？"`
- 问题排查类：`"evaluate.ts 里 A/B swap 的逻辑是否正确？"`
- 决策支持类：`"我应该把 Replay 的并发上限设为多少？"`

---

## 4. 收到进化通知：审查候选策略

### 场景描述

某天早上打开 VSCode，右下角弹出通知：

```
[AutoResearch] +18 avg improvement found (1.4.0-candidate)
                                    [Review Now]  [Later]
```

### 4.1 点击 Review Now

打开 **Strategy Review** 面板，分三个区域：

---

#### 区域一：汇总指标

```
Strategy Review
1.0.0 → 1.4.0-candidate  ·  12 tasks replayed  ·  2026-03-17

┌─ Summary ───────────────────────────────────────────┐
│  Mean score delta    +18.3                           │
│  Win rate            75%                             │
│  Tasks evaluated     12                              │
└─────────────────────────────────────────────────────┘
```

- **Mean score delta**：candidate 在 12 条任务上的平均分提升，正数为优
- **Win rate**：candidate 在多少比例的任务上胜过 baseline（75% = 9/12 任务更好）

---

#### 区域二：分维度对比

```
┌─ By dimension ──────────────────────────────────────┐
│  ●Baseline  ●Candidate                               │
│                                                      │
│  深度     ████░░░░░░████████  +6.2                  │
│  广度     ███████░░░██████░░  +1.4                  │
│  一致性   ████████░░████████  +0.3                  │
│  可操作性 ██████░░░░████████  +8.1                  │
└─────────────────────────────────────────────────────┘
```

这里能看出候选策略在哪个维度提升最显著。
本例中 **可操作性 +8.1** 是主要贡献，说明这次变异让产出更能指导下一步行动。

---

#### 区域三：What changed（config diff 表）

```
┌─ What changed ──────────────────────────────────────┐
│  Field                Before          After          │
│  ─────────────────────────────────────────────────  │
│  section_order        [file_tree,     [relevant_     │
│                        relevant_       files,        │
│                        open_files,     file_tree,    │
│                        git_log]        open_files,   │
│                                        git_log]      │  ← 红色
│                                                      │  ← 绿色
│  include_git_log      true            true           │  ← 灰色（未变）
│  include_open_files   true            true           │
│  max_relevant_files   5               5              │
│  file_relevance_...   "keyword"       "keyword"      │
│  token_budget         32000           32000          │
│  per_file_token_cap   3000            3000           │
└─────────────────────────────────────────────────────┘
```

这是最关键的部分：**只有一个字段变了**（`section_order`），
这次变异把 `relevant_files` 移到了第一位，即"先给 model 看与查询最相关的文件"。

---

#### 区域四：任务评分列表

```
┌─ Task scores ───────────────────────────────────────────────────────┐
│  Task     Before  After   Δ    Reasoning                            │
│  ──────────────────────────────────────────────────────────────── │
│  abc123    62      81    +19   Candidate put the most relevant      │
│                                file first; model cited specific     │
│                                line numbers in its analysis.        │
│  def456    71      74     +3   Minor improvement; both answers     │
│                                were adequate.                       │
│  ghi789    58      77    +19   Baseline buried the relevant file    │
│                                after workspace overview; model      │
│                                missed key interface definition.     │
└─────────────────────────────────────────────────────────────────────┘
```

---

### 4.2 做出裁决

**判断依据**：

1. **What changed 表只改了一个字段** — 单变量，可归因 ✓
2. **Win rate 75%** — 大多数任务都更好 ✓
3. **可操作性维度提升最大** — 符合你对 deep research 输出的期望 ✓
4. **Judge reasoning 合理** — "模型能引用具体行号" 说明是真实改进，非偶然 ✓

点击 **✅ Merge**，可选填备注：

```
先展示相关文件效果很好，下次可以试试把 open_files 也往前移
```

合并后：
- `current.json` 更新为 `1.4.0`
- 旧的 `1.0.0` 备份到 `strategy/history/`
- 面板关闭

---

### 4.3 什么时候应该 Discard

| 情况 | 建议操作 |
|------|---------|
| Win rate < 40% | Discard |
| Judge reasoning 描述的改进和 config diff 对不上 | Discard（可能是噪声） |
| 改进集中在 1–2 个不典型的任务上 | Defer，等更多数据 |
| 你对这个维度的提升不感兴趣（e.g., 广度提升但你要的是深度） | Discard + 备注 |
| mean_delta 刚好踩在阈值边缘（15–17） | Defer |

---

## 5. 手动触发进化循环

### 场景：你不想等到凌晨 2 点

```
命令面板 → Context Evolution: Run Evolution Now
```

进度通知显示：

```
[AutoResearch] Running improve cycle...
```

控制台输出（开发者工具可见）：

```
[AutoResearch] Starting improve cycle (generate → replay → evaluate)
[AutoResearch] Candidate 1.5.0-candidate — TRIM: Reduce max_relevant_files to test minimal necessary set
[AutoResearch] Candidate written to candidates/1.5.0-candidate.json
[AutoResearch] Done. Δ=-3.2, win_rate=42%
```

本次 delta 为负，系统静默丢弃，不弹通知。这是正常现象——大多数变异不会带来改进。

### 何时手动触发有意义

- **积累了一批新任务后**：刚做完一个功能模块，有 5–10 条相关查询，想立刻评估
- **修改了 rubric 后**：想看新评估标准下的得分表现
- **调试系统本身时**：验证进化循环是否正常工作

---

## 6. 查看与理解当前策略

```
命令面板 → Context Evolution: View Current Strategy
```

打开一个只读 JSON 标签：

```json
{
  "version": "1.4.0",
  "created_at": "2026-03-17T02:00:00Z",
  "parent_version": "1.0.0",
  "context": {
    "section_order": ["relevant_files", "file_tree", "open_files", "git_log"],
    "include_git_log": true,
    "include_open_files": true,
    "max_relevant_files": 5,
    "file_relevance_method": "keyword",
    "token_budget": 32000,
    "per_file_token_cap": 3000
  },
  "rubric": {
    "dimensions": [
      { "name": "深度", "max_score": 25, "description": "..." },
      { "name": "广度", "max_score": 25, "description": "..." },
      { "name": "一致性", "max_score": 25, "description": "..." },
      { "name": "可操作性", "max_score": 25, "description": "..." }
    ]
  }
}
```

### 字段速查

| 字段 | 含义 | 默认值 | 进化可改 |
|------|------|--------|---------|
| `section_order` | context 各节排列顺序 | `[file_tree, relevant_files, open_files, git_log]` | ✓ REORDER |
| `include_git_log` | 是否包含近期 git 提交 | `true` | ✓ TRIM/ENRICH |
| `include_open_files` | 是否包含当前编辑器打开的文件 | `true` | ✓ ENRICH |
| `max_relevant_files` | 最多纳入多少个相关文件 | `5` | ✓ TRIM/ENRICH |
| `file_relevance_method` | 相关文件筛选算法 | `keyword` | ✓ REPLACE |
| `token_budget` | context 总 token 上限 | `32000` | ✓ TRIM |
| `per_file_token_cap` | 单个文件最多读多少 token | `3000` | ✓ TRIM/ENRICH |

### `file_relevance_method` 的三种算法

| 值 | 逻辑 |
|----|------|
| `keyword` | 查询关键词在文件内容中出现次数排序 |
| `recency` | 按文件最后修改时间排序（最近改动的文件优先） |
| `modified` | 关键词匹配 + 按修改时间加权（两者结合） |

---

## 7. 配置项说明

在 VSCode 设置中搜索 `Context Evolution`：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `contextEvolution.evolutionHour` | `2` | 每天凌晨几点触发进化循环（0–23） |
| `contextEvolution.replayWindowDays` | `7` | 取最近多少天的任务重跑 |
| `contextEvolution.maxReplayTasks` | `20` | 每次最多重跑多少条任务（太多会消耗大量 API 额度） |
| `contextEvolution.significantDeltaThreshold` | `15` | mean_delta 达到多少分才弹通知（越高越保守） |

### 推荐配置组合

**保守型**（每周审查一次，只接受明显改进）：
```json
{
  "contextEvolution.evolutionHour": 3,
  "contextEvolution.replayWindowDays": 14,
  "contextEvolution.maxReplayTasks": 20,
  "contextEvolution.significantDeltaThreshold": 20
}
```

**激进型**（快速迭代，接受小幅改进）：
```json
{
  "contextEvolution.evolutionHour": 1,
  "contextEvolution.replayWindowDays": 3,
  "contextEvolution.maxReplayTasks": 10,
  "contextEvolution.significantDeltaThreshold": 10
}
```

---

## 8. 进化历史与文件结构

项目根目录下会生成 `.context-evolution/` 文件夹：

```
.context-evolution/
├── strategy/
│   ├── current.json           ← 当前生效策略
│   ├── candidates/
│   │   └── 1.5.0-candidate.json   ← 待评估或已评估的候选
│   └── history/
│       └── 1.0.0.json         ← 被 merge 替换前的旧版本
│
├── replay-log/
│   ├── 2026-03-15/
│   │   ├── abc123.json        ← 每条任务一个文件
│   │   └── def456.json
│   └── 2026-03-16/
│       └── ghi789.json
│
├── scores/
│   └── 1.4.0-candidate.json   ← 评估结果（含 human_review）
│
└── checkpoints/               ← 手动备份用，不自动写入
```

### 是否应该提交到 git？

| 文件夹 | 建议 |
|--------|------|
| `strategy/current.json` | ✓ 提交（团队共享策略） |
| `strategy/history/` | ✓ 提交（保留进化路径） |
| `replay-log/` | ✗ 不提交（包含完整代码内容，体积大，且属于个人使用记录） |
| `scores/` | 可选（提交可追溯进化曲线） |
| `candidates/` | ✗ 不提交（临时文件） |

推荐在 `.gitignore` 中添加：
```
.context-evolution/replay-log/
.context-evolution/strategy/candidates/
```

---

## 9. 典型进化路径示例

以下是一个项目使用 3 周后的真实进化轨迹：

```
v1.0.0 (初始默认)
  context: {
    section_order: [file_tree, relevant_files, open_files, git_log]
    max_relevant_files: 5,  file_relevance_method: keyword
  }
  │
  │  第 3 天夜间：REORDER — relevant_files 移到最前
  │  评估：mean_delta +18, win_rate 75%  → 人类 Merge ✅
  ▼
v1.4.0
  context: {
    section_order: [relevant_files, file_tree, open_files, git_log]  ← 变化
    max_relevant_files: 5
  }
  │
  │  第 6 天夜间：ENRICH — max_relevant_files 5→7
  │  评估：mean_delta +3, win_rate 55%  → 未达阈值，跳过
  │
  │  第 7 天夜间：TRIM — include_git_log: true→false
  │  评估：mean_delta -8, win_rate 30%  → 静默丢弃
  │
  │  第 9 天夜间：REPLACE — file_relevance_method: keyword→modified
  │  评估：mean_delta +11, win_rate 60%  → 未达阈值，跳过（接近）
  │
  │  第 12 天夜间：ENRICH — per_file_token_cap: 3000→4000
  │  评估：mean_delta +21, win_rate 80%  → 人类 Merge ✅
  ▼
v1.13.0
  context: {
    section_order: [relevant_files, file_tree, open_files, git_log]
    per_file_token_cap: 4000  ← 变化
  }
  │
  │  第 15 天夜间：ENRICH — max_relevant_files 5→7
  │  评估：mean_delta +16, win_rate 67%  → 人类 Review，Defer ⏸
  │  （备注：样本量只有 8 条，下次再看）
  │
  ...
```

**观察到的规律**：
- `section_order` 和 `per_file_token_cap` 的改进最稳定
- `include_git_log` 关掉后效果变差，说明 git 历史对这个项目有价值
- `max_relevant_files` 增加效果时好时坏，和当前任务类型相关

---

## 10. 常见问题

**Q: 扩展激活后什么都没发生？**

检查 VSCode 输出面板（选择 `Context Evolution` 频道）。
若显示 `No Copilot models available`，确认 GitHub Copilot 扩展已启用且已登录。

---

**Q: 使用了 2 周，始终没收到进化通知？**

可能原因：
1. **任务太少** — 查看 `.context-evolution/replay-log/`，若每天少于 2 条，系统会跳过
2. **阈值太高** — 默认 15 分，可降低至 10 分
3. **变异结果持续为负** — 查看控制台日志，若每晚都是 `Δ=-x`，说明默认策略已经较优，正常

---

**Q: 可以手动编辑 current.json 吗？**

可以，但要注意：
- 修改后下次进化以你手改的版本为 baseline
- 若破坏了 JSON 结构，扩展会报错找不到策略
- 建议通过 Merge 流程演进，而非手动修改（便于追溯）

---

**Q: 每次进化会消耗多少 Copilot 额度？**

一次完整循环 = 重跑 N 条任务（每条 1 次模型调用）+ N 次 Judge 调用。
默认 `maxReplayTasks=20`，即最多 40 次调用/天。
减小 `maxReplayTasks` 可降低用量，但评估稳定性也会下降。

---

**Q: replay-log 会无限增长吗？**

目前没有自动清理机制。系统只读取最近 `replayWindowDays` 天的记录，
旧记录不影响功能但会占用磁盘。可手动删除 `replay-log/` 下的旧日期文件夹。

---

**Q: 进化的 rubric 维度可以自定义吗？**

可以直接编辑 `current.json` 中的 `rubric.dimensions`。
例如，针对文档类查询可改为：

```json
"dimensions": [
  { "name": "准确性", "description": "技术描述是否正确无误", "max_score": 40 },
  { "name": "清晰度", "description": "表达是否易于理解", "max_score": 30 },
  { "name": "完整性", "description": "是否覆盖所有关键点", "max_score": 30 }
]
```

修改 rubric 后，历史评分与新评分不可横向比较，建议作为新的 baseline 重新积累。
