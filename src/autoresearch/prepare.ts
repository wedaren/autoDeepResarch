/**
 * prepare.ts — seed the replay log with initial deep research examples.
 *
 * Mirrors prepare.py in Karpathy's autoresearch pipeline.
 *
 * On first install (or when explicitly triggered via the prepare command),
 * runs a set of representative deep research queries against the current
 * workspace and logs the results as TaskRecords. This gives the improve
 * loop real data to work with immediately — without seeding, it needs ≥3
 * tasks before the first nightly cycle can run.
 *
 * Seed queries cover common deep research scenarios:
 *   - Architecture / module overview
 *   - Dependency risk analysis
 *   - Data flow tracing
 *   - Bug-prone area identification
 *   - Error handling audit
 *
 * Seeds are tagged with strategy_version: "<version>+seed" so they can be
 * distinguished from organic task records if needed.
 */
import * as vscode from 'vscode'
import { ContextBuilder } from '../agent/context-builder'
import { StorageManager } from '../storage/storage-manager'
import { TaskRecord } from '../types'
import { buildResearchMessages, callCopilot } from './train'

// ── Seed query set ─────────────────────────────────────────────────────────

const SEED_QUERIES: string[] = [
  'Analyze the overall architecture of this codebase: what are the main modules, how do they interact, and what are the key data flows between them?',

  'What are the critical external dependencies in this project? Which ones are high-risk due to being single points of failure, unmaintained, or deeply coupled into the core?',

  'Trace the data flow for the primary user action in this system. What gets created, transformed, and stored at each step, and where could that flow break?',

  'Identify the top areas of this codebase most likely to contain latent bugs based on code complexity, missing error handling, or unclear ownership.',

  'How is error handling structured across this codebase? Are there inconsistencies, places where errors are silently swallowed, or missing recovery paths?',
]

// ── Prepare class ──────────────────────────────────────────────────────────

export class Prepare {
  constructor(
    private readonly contextBuilder: ContextBuilder,
    private readonly storage: StorageManager,
  ) {}

  /**
   * Run seed queries and write results to the replay log.
   *
   * @param minTasks Skip if replay log already has this many records (default 3)
   * @param force    Run even if minTasks threshold is already met
   * @returns        Number of task records written
   */
  async run(minTasks = 3, force = false): Promise<number> {
    const existing = this.storage.readRecentTasks(365, 100)
    if (!force && existing.length >= minTasks) {
      console.log(`[AutoResearch] Prepare skipped — replay log already has ${existing.length} tasks`)
      return 0
    }

    const strategy = this.storage.readCurrentStrategy()
    if (!strategy) {
      vscode.window.showErrorMessage('[AutoResearch] No strategy found — run "Init Strategy" first.')
      return 0
    }

    // Scan once; reuse same snapshot for all seeds so context is consistent
    const snapshot = await this.contextBuilder.scanWorkspace()
    let seeded = 0

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: '[AutoResearch] Preparing replay log',
        cancellable: true,
      },
      async (progress, token) => {
        for (let i = 0; i < SEED_QUERIES.length; i++) {
          if (token.isCancellationRequested) break

          const query = SEED_QUERIES[i]
          progress.report({
            increment: 100 / SEED_QUERIES.length,
            message: `Seed ${i + 1}/${SEED_QUERIES.length}`,
          })

          const contextBuilt = await this.contextBuilder.buildFromSnapshot(
            query, strategy, snapshot
          )
          const output = await callCopilot(buildResearchMessages(query, contextBuilt.sections), token)
          if (!output) continue

          // Spread timestamps so readRecentTasks returns them in stable order
          const timestamp = new Date(Date.now() - (SEED_QUERIES.length - i) * 3_600_000).toISOString()

          const record: TaskRecord = {
            task_id: `seed-${i + 1}-${Date.now().toString(36)}`,
            timestamp,
            strategy_version: `${strategy.version}+seed`,
            user_query: query,
            workspace_snapshot: snapshot,
            context_built: contextBuilt,
            output,
            output_tokens: Math.ceil(output.length / 4),
          }

          this.storage.writeTaskRecord(record)
          seeded++
        }
      }
    )

    console.log(`[AutoResearch] Prepare complete — ${seeded} seed tasks written`)
    return seeded
  }
}
