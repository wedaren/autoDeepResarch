/**
 * improve.ts — orchestrates the nightly generate → replay → evaluate loop.
 *
 * Mirrors improve.py in Karpathy's autoresearch pipeline.
 * Runs on a configurable schedule (default 02:00) and notifies on significant results.
 */
import * as vscode from 'vscode'
import { Generate } from './generate'
import { Replay } from './replay'
import { StorageManager } from '../storage/storage-manager'
import { EvalRecord } from '../types'

export class Improve {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false

  constructor(
    private readonly storage: StorageManager,
    private readonly generate: Generate,
    private readonly replay: Replay,
    private readonly onSignificantResult: (record: EvalRecord) => void
  ) {}

  start(): void {
    this.scheduleNext()
    console.log('[AutoResearch] Improve loop started')
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  async runNow(): Promise<void> {
    if (this.running) {
      vscode.window.showInformationMessage('[AutoResearch] Evolution cycle already running.')
      return
    }
    await this.runCycle()
  }

  private scheduleNext(): void {
    const config = vscode.workspace.getConfiguration('contextEvolution')
    const targetHour: number = config.get('evolutionHour', 2)

    const now = new Date()
    const next = new Date()
    next.setHours(targetHour, 0, 0, 0)
    if (next <= now) next.setDate(next.getDate() + 1)

    this.timer = setTimeout(async () => {
      await this.runCycle()
      this.scheduleNext()
    }, next.getTime() - now.getTime())

    console.log(`[AutoResearch] Next improve cycle at ${next.toLocaleTimeString()}`)
  }

  private async runCycle(): Promise<void> {
    this.running = true
    console.log('[AutoResearch] Starting improve cycle (generate → replay → evaluate)')

    try {
      const config = vscode.workspace.getConfiguration('contextEvolution')
      const days: number = config.get('replayWindowDays', 7)
      const maxTasks: number = config.get('maxReplayTasks', 20)
      const threshold: number = config.get('significantDeltaThreshold', 15)

      const baseline = this.storage.readCurrentStrategy()
      if (!baseline) {
        console.log('[AutoResearch] No strategy found, skipping cycle')
        return
      }

      const tasks = this.storage.readRecentTasks(days, maxTasks)
      if (tasks.length < 3) {
        console.log(`[AutoResearch] Only ${tasks.length} tasks in replay log (need ≥3), skipping`)
        return
      }

      // generate: produce one candidate via single-variable mutation
      const { candidate, plan } = this.generate.mutate(baseline)
      console.log(`[AutoResearch] Candidate ${candidate.version} — ${plan.type}: ${plan.description}`)
      this.storage.writeCandidate(candidate)

      // replay + evaluate: run candidate on stored task history, score pairs
      const evalRecord = await this.replay.run(tasks, baseline, candidate, threshold)
      this.storage.writeEvalRecord(evalRecord)

      const { mean_delta, win_rate } = evalRecord.summary
      console.log(`[AutoResearch] Done. Δ=${mean_delta > 0 ? '+' : ''}${mean_delta}, win_rate=${(win_rate * 100).toFixed(0)}%`)

      if (evalRecord.summary.significant) {
        this.onSignificantResult(evalRecord)
      }
    } catch (err) {
      console.error('[AutoResearch] Improve cycle error:', err)
    } finally {
      this.running = false
    }
  }
}
