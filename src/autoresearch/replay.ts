/**
 * replay.ts — re-run historical tasks under a candidate strategy.
 *
 * Key fix: uses task.workspace_snapshot (stored at record time) instead of
 * scanning current workspace, so the comparison is strategy A vs strategy B
 * on identical inputs — not (strategy A + old workspace) vs (strategy B + new workspace).
 *
 * LLM calls go through train.ts (buildResearchMessages + callCopilot) so the
 * researcher prompt is identical to the one used during daily agent use.
 */
import { ContextBuilder } from '../agent/context-builder'
import { Evaluate } from './evaluate'
import { buildResearchMessages, callCopilot } from './train'
import { EvalRecord, StrategyConfig, TaskRecord, TaskScore } from '../types'

export class Replay {
  constructor(
    private readonly contextBuilder: ContextBuilder,
    private readonly evaluate: Evaluate,
  ) {}

  async run(
    tasks: TaskRecord[],
    baseline: StrategyConfig,
    candidate: StrategyConfig,
    significantDeltaThreshold: number
  ): Promise<EvalRecord> {
    const scores: TaskScore[] = []

    for (const task of tasks) {
      // Reproduce context using the snapshot from when the task originally ran
      const newContext = await this.contextBuilder.buildFromSnapshot(
        task.user_query, candidate, task.workspace_snapshot
      )
      const newOutput = await this.callModel(task.user_query, newContext.sections)
      if (!newOutput) continue

      const score = await this.evaluate.comparePair(
        task,
        task.output,   // baseline output (stored at record time)
        newOutput,     // candidate output (generated with candidate strategy + stored snapshot)
        candidate.rubric.dimensions
      )
      scores.push(score)
    }

    const deltas = scores.map(s => s.delta)
    const meanDelta = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0
    const winRate = deltas.length ? deltas.filter(d => d > 0).length / deltas.length : 0

    return {
      candidate_version: candidate.version,
      baseline_version: baseline.version,
      evaluated_at: new Date().toISOString(),
      replayed_tasks: tasks.map(t => t.task_id),
      llm_scores: scores,
      summary: {
        mean_delta: Math.round(meanDelta * 10) / 10,
        win_rate: Math.round(winRate * 100) / 100,
        significant: meanDelta >= significantDeltaThreshold,
        total_tasks: tasks.length,
      },
    }
  }

  private callModel(
    query: string,
    sections: TaskRecord['context_built']['sections']
  ): Promise<string | null> {
    // Uses the same prompt as DeepResearchAgent so baseline and candidate
    // outputs are comparable (same researcher framing, not just same query).
    return callCopilot(buildResearchMessages(query, sections))
  }
}
