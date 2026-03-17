// ── Structured Strategy (the object being evolved) ────────────────────────

export type SectionType = 'file_tree' | 'git_log' | 'open_files' | 'relevant_files'
export type RelevanceMethod = 'keyword' | 'recency' | 'modified'
export type MutationType = 'TRIM' | 'ENRICH' | 'REORDER' | 'REPLACE'

export interface RubricDimension {
  name: string
  description: string
  max_score: number
}

/**
 * StrategyConfig — the object being evolved by autoresearch.
 * Stored as JSON so every field is directly readable and mutable.
 * ContextBuilder reads typed fields; no string-matching on prose.
 */
export interface StrategyConfig {
  version: string               // semver: "1.3.0"
  created_at: string
  parent_version: string | null

  // Structured, evolvable context-building parameters
  context: {
    section_order: SectionType[]       // ordering of context sections
    include_git_log: boolean
    include_open_files: boolean
    max_relevant_files: number         // 1–10
    file_relevance_method: RelevanceMethod
    token_budget: number               // total tokens (16000–64000)
    per_file_token_cap: number         // max tokens per file (1000–8000)
  }

  // Evaluation rubric (used by LLM judge and human reviewer)
  rubric: {
    dimensions: RubricDimension[]
  }
}

// ── Workspace & Context ────────────────────────────────────────────────────

export interface WorkspaceSnapshot {
  root_path: string
  file_tree: string
  git_branch: string
  git_recent_commits: string[]
  open_files: string[]
}

export interface ContextSection {
  type: SectionType
  label: string
  content: string
  tokens: number
  source_path?: string
}

export interface ContextBuilt {
  files_included: string[]
  sections: ContextSection[]
  total_tokens: number
  build_time_ms: number
}

// ── Task Record (replay log entry written after each daily use) ────────────

export interface TaskRecord {
  task_id: string
  timestamp: string
  strategy_version: string
  user_query: string
  workspace_snapshot: WorkspaceSnapshot  // stored for accurate replay
  context_built: ContextBuilt
  output: string
  output_tokens: number
}

// ── Evaluation ─────────────────────────────────────────────────────────────

export interface TaskScore {
  task_id: string
  baseline_score: number
  candidate_score: number
  delta: number
  reasoning: string
  dimension_breakdown: Record<string, { baseline: number; candidate: number }>
}

export interface EvalSummary {
  mean_delta: number
  win_rate: number
  significant: boolean
  total_tasks: number
}

export interface HumanReview {
  reviewed_at: string
  decision: 'merge' | 'discard' | 'defer'
  notes: string
}

export interface EvalRecord {
  candidate_version: string
  baseline_version: string
  evaluated_at: string
  replayed_tasks: string[]
  llm_scores: TaskScore[]
  summary: EvalSummary
  human_review?: HumanReview
}

// ── Mutation ───────────────────────────────────────────────────────────────

export interface MutationPlan {
  type: MutationType
  description: string
  field: keyof StrategyConfig['context']
  before: unknown
  after: unknown
}
