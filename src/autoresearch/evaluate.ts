/**
 * evaluate.ts — LLM judge for paired output comparison.
 *
 * Mirrors evaluate.py in Karpathy's autoresearch pipeline.
 * Fixes vs original:
 *   - Randomizes A/B assignment per call to cancel position bias
 *   - Uses 8000-char cap (not 2000) to give judge meaningful content
 *   - Un-swaps scores back to baseline/candidate orientation after judging
 *
 * LLM calls go through train.ts (buildJudgeMessages + callCopilot) so the
 * judge prompt and model selection are centralized in one place.
 */
import { RubricDimension, TaskRecord, TaskScore } from '../types'
import { buildJudgeMessages, callCopilot } from './train'

export class Evaluate {
  async comparePair(
    task: TaskRecord,
    baselineOutput: string,
    candidateOutput: string,
    rubric: RubricDimension[]
  ): Promise<TaskScore> {
    // Randomize assignment to reduce position bias (LLMs favor first or second systematically)
    const swap = Math.random() < 0.5
    const outputA = swap ? candidateOutput : baselineOutput
    const outputB = swap ? baselineOutput : candidateOutput

    const rubricText = rubric
      .map(d => `- **${d.name}** (0-${d.max_score}): ${d.description}`)
      .join('\n')

    const messages = buildJudgeMessages(task.user_query, outputA, outputB, rubricText)
    const raw = await callCopilot(messages)
    if (!raw) return neutralScore(task.task_id)

    try {
      const parsed = JSON.parse(raw.trim().replace(/```json|```/g, ''))

      // Un-swap: map A/B scores back to baseline/candidate
      const baselineScore: number = swap ? parsed.score_b : parsed.score_a
      const candidateScore: number = swap ? parsed.score_a : parsed.score_b

      const dimBreakdown: Record<string, { baseline: number; candidate: number }> = {}
      for (const [dim, scores] of Object.entries(parsed.dimension_breakdown ?? {})) {
        const s = scores as { a: number; b: number }
        dimBreakdown[dim] = {
          baseline: swap ? s.b : s.a,
          candidate: swap ? s.a : s.b,
        }
      }

      return {
        task_id: task.task_id,
        baseline_score: baselineScore,
        candidate_score: candidateScore,
        delta: candidateScore - baselineScore,
        reasoning: parsed.reasoning,
        dimension_breakdown: dimBreakdown,
      }
    } catch {
      return neutralScore(task.task_id)
    }
  }
}

function neutralScore(taskId: string): TaskScore {
  return {
    task_id: taskId,
    baseline_score: 50,
    candidate_score: 50,
    delta: 0,
    reasoning: 'Judge unavailable — neutral score assigned',
    dimension_breakdown: {},
  }
}
