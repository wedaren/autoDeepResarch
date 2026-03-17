import * as fs from 'fs'
import * as path from 'path'
import { EvalRecord, StrategyConfig, TaskRecord } from '../types'

export class StorageManager {
  private readonly root: string

  constructor(workspaceRoot: string) {
    this.root = path.join(workspaceRoot, '.context-evolution')
    this.ensureDirs()
  }

  private ensureDirs(): void {
    for (const d of ['strategy/candidates', 'strategy/history', 'replay-log', 'scores', 'checkpoints']) {
      fs.mkdirSync(path.join(this.root, d), { recursive: true })
    }
  }

  // ── Strategy ──────────────────────────────────────────────

  readCurrentStrategy(): StrategyConfig | null {
    return this.readJson(path.join(this.root, 'strategy', 'current.json'))
  }

  writeCurrentStrategy(strategy: StrategyConfig): void {
    this.writeJson(path.join(this.root, 'strategy', 'current.json'), strategy)
  }

  writeCandidate(strategy: StrategyConfig): void {
    this.writeJson(path.join(this.root, 'strategy', 'candidates', `${strategy.version}.json`), strategy)
  }

  readCandidate(version: string): StrategyConfig | null {
    return this.readJson(path.join(this.root, 'strategy', 'candidates', `${version}.json`))
  }

  archiveStrategy(strategy: StrategyConfig): void {
    this.writeJson(path.join(this.root, 'strategy', 'history', `${strategy.version}.json`), strategy)
  }

  // ── Replay Log ────────────────────────────────────────────

  writeTaskRecord(record: TaskRecord): void {
    const date = record.timestamp.slice(0, 10)
    const dir = path.join(this.root, 'replay-log', date)
    fs.mkdirSync(dir, { recursive: true })
    this.writeJson(path.join(dir, `${record.task_id}.json`), record)
  }

  readRecentTasks(days: number, max: number): TaskRecord[] {
    const logDir = path.join(this.root, 'replay-log')
    if (!fs.existsSync(logDir)) return []

    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - days)

    const records: TaskRecord[] = []
    const dateDirs = fs.readdirSync(logDir)
      .filter(d => new Date(d) >= cutoff)
      .sort().reverse()

    for (const dateDir of dateDirs) {
      if (records.length >= max) break
      const dir = path.join(logDir, dateDir)
      for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
        if (records.length >= max) break
        const record: TaskRecord | null = this.readJson(path.join(dir, f))
        if (record) records.push(record)
      }
    }
    return records
  }

  // ── Eval Records ──────────────────────────────────────────

  writeEvalRecord(record: EvalRecord): void {
    this.writeJson(path.join(this.root, 'scores', `${record.candidate_version}.json`), record)
  }

  readEvalRecord(candidateVersion: string): EvalRecord | null {
    return this.readJson(path.join(this.root, 'scores', `${candidateVersion}.json`))
  }

  readAllEvalRecords(): EvalRecord[] {
    const dir = path.join(this.root, 'scores')
    if (!fs.existsSync(dir)) return []
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .flatMap(f => {
        const r: EvalRecord | null = this.readJson(path.join(dir, f))
        return r ? [r] : []
      })
  }

  updateHumanReview(candidateVersion: string, review: EvalRecord['human_review']): void {
    const record = this.readEvalRecord(candidateVersion)
    if (!record) return
    record.human_review = review
    this.writeEvalRecord(record)
  }

  // ── Helpers ───────────────────────────────────────────────

  private readJson<T>(filePath: string): T | null {
    if (!fs.existsSync(filePath)) return null
    try { return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T } catch { return null }
  }

  private writeJson(filePath: string, data: unknown): void {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8')
  }
}
