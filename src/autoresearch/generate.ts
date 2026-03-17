/**
 * generate.ts — produce one mutated StrategyConfig candidate from the current strategy.
 *
 * Mirrors generate.py in Karpathy's autoresearch pipeline.
 * Single-variable mutation: one field changed per cycle so improvements are attributable.
 */
import { MutationPlan, MutationType, RelevanceMethod, SectionType, StrategyConfig } from '../types'

export class Generate {
  /** Returns the candidate and the plan that produced it. */
  mutate(current: StrategyConfig): { candidate: StrategyConfig; plan: MutationPlan } {
    const plan = this.selectMutation(current)
    const candidate = this.applyMutation(current, plan)
    return { candidate, plan }
  }

  private selectMutation(strategy: StrategyConfig): MutationPlan {
    const ctx = strategy.context

    // All possible single-variable mutations; filter no-ops before sampling
    const options: MutationPlan[] = [
      // TRIM — reduce context to test minimal necessary set
      {
        type: 'TRIM',
        description: 'Reduce max_relevant_files to test minimal necessary set',
        field: 'max_relevant_files',
        before: ctx.max_relevant_files,
        after: Math.max(1, ctx.max_relevant_files - 2),
      },
      {
        type: 'TRIM',
        description: 'Disable git_log to measure its contribution',
        field: 'include_git_log',
        before: ctx.include_git_log,
        after: false,
      },
      {
        type: 'TRIM',
        description: 'Reduce token_budget to test with tighter constraints',
        field: 'token_budget',
        before: ctx.token_budget,
        after: Math.max(16000, ctx.token_budget - 8000),
      },
      {
        type: 'TRIM',
        description: 'Reduce per_file_token_cap to include more files in budget',
        field: 'per_file_token_cap',
        before: ctx.per_file_token_cap,
        after: Math.max(1000, ctx.per_file_token_cap - 1000),
      },

      // ENRICH — expand context to test broader coverage
      {
        type: 'ENRICH',
        description: 'Increase max_relevant_files for broader coverage',
        field: 'max_relevant_files',
        before: ctx.max_relevant_files,
        after: Math.min(10, ctx.max_relevant_files + 2),
      },
      {
        type: 'ENRICH',
        description: 'Enable open_files to add immediate editor context',
        field: 'include_open_files',
        before: ctx.include_open_files,
        after: true,
      },
      {
        type: 'ENRICH',
        description: 'Enable git_log to add recent change context',
        field: 'include_git_log',
        before: ctx.include_git_log,
        after: true,
      },
      {
        type: 'ENRICH',
        description: 'Increase per_file_token_cap for more complete file content',
        field: 'per_file_token_cap',
        before: ctx.per_file_token_cap,
        after: Math.min(8000, ctx.per_file_token_cap + 1000),
      },

      // REORDER — move relevant_files earlier so query context comes first
      {
        type: 'REORDER',
        description: 'Put relevant_files before file_tree (query-first ordering)',
        field: 'section_order',
        before: ctx.section_order,
        after: moveToFront(ctx.section_order, 'relevant_files'),
      },
      {
        type: 'REORDER',
        description: 'Put file_tree first for workspace-first ordering',
        field: 'section_order',
        before: ctx.section_order,
        after: moveToFront(ctx.section_order, 'file_tree'),
      },

      // REPLACE — swap the relevance algorithm
      {
        type: 'REPLACE',
        description: 'Switch file_relevance_method to next algorithm',
        field: 'file_relevance_method',
        before: ctx.file_relevance_method,
        after: nextRelevanceMethod(ctx.file_relevance_method),
      },
    ]

    const valid = options.filter(o => JSON.stringify(o.before) !== JSON.stringify(o.after))
    return valid[Math.floor(Math.random() * valid.length)]
  }

  private applyMutation(current: StrategyConfig, plan: MutationPlan): StrategyConfig {
    const [major, minor] = current.version.split('.').map(Number)
    const newVersion = `${major}.${minor + 1}.0-candidate`
    return {
      ...current,
      version: newVersion,
      created_at: new Date().toISOString(),
      parent_version: current.version,
      context: { ...current.context, [plan.field]: plan.after },
    }
  }
}

function moveToFront(order: SectionType[], type: SectionType): SectionType[] {
  return [type, ...order.filter(s => s !== type)]
}

function nextRelevanceMethod(current: RelevanceMethod): RelevanceMethod {
  const cycle: RelevanceMethod[] = ['keyword', 'recency', 'modified']
  return cycle[(cycle.indexOf(current) + 1) % cycle.length]
}
