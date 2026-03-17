import * as vscode from 'vscode'
import { ContextBuilder } from './agent/context-builder'
import { DeepResearchAgent } from './agent/deep-research-agent'
import { Generate } from './autoresearch/generate'
import { Evaluate } from './autoresearch/evaluate'
import { Replay } from './autoresearch/replay'
import { Improve } from './autoresearch/improve'
import { Prepare } from './autoresearch/prepare'
import { StorageManager } from './storage/storage-manager'
import { ReviewPanel } from './webview/review-panel'
import { EvalRecord, StrategyConfig } from './types'

export function activate(context: vscode.ExtensionContext): void {
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  if (!workspaceRoot) return

  // ── Dependency wiring ────────────────────────────────────

  const storage        = new StorageManager(workspaceRoot)
  const contextBuilder = new ContextBuilder(workspaceRoot)
  const agent          = new DeepResearchAgent(contextBuilder, storage)

  // autoresearch pipeline: prepare → generate → replay → evaluate (orchestrated by improve)
  const prepare  = new Prepare(contextBuilder, storage)
  const generate = new Generate()
  const evaluate = new Evaluate()
  const replay   = new Replay(contextBuilder, evaluate)
  const improve  = new Improve(storage, generate, replay, onSignificantResult)

  ensureDefaultStrategy(storage)
  improve.start()

  // ── Commands ─────────────────────────────────────────────

  context.subscriptions.push(

    vscode.commands.registerCommand('contextEvolution.research', async () => {
      const query = await vscode.window.showInputBox({
        prompt: 'Research query',
        placeHolder: 'What do you want to research in this workspace?',
      })
      if (query) await agent.research(query)
    }),

    vscode.commands.registerCommand('contextEvolution.prepare', async () => {
      const count = await prepare.run(3, /* force */ true)
      if (count > 0) {
        vscode.window.showInformationMessage(
          `[AutoResearch] Replay log seeded with ${count} task records.`
        )
      } else {
        vscode.window.showInformationMessage(
          '[AutoResearch] Replay log already has enough tasks — skipped. Use force option to override.'
        )
      }
    }),

    vscode.commands.registerCommand('contextEvolution.runEvolution', async () => {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '[AutoResearch] Running improve cycle...' },
        async () => improve.runNow()
      )
    }),

    vscode.commands.registerCommand('contextEvolution.openReview', async () => {
      const pending = storage.readAllEvalRecords()
        .filter(r => !r.human_review && r.summary.significant)
        .sort((a, b) => b.summary.mean_delta - a.summary.mean_delta)

      if (!pending.length) {
        vscode.window.showInformationMessage('No pending strategy reviews.')
        return
      }
      openReviewPanel(context, pending[0], storage)
    }),

    vscode.commands.registerCommand('contextEvolution.viewStrategy', () => {
      const baseline = storage.readCurrentStrategy()
      if (!baseline) {
        vscode.window.showErrorMessage('No strategy found.')
        return
      }
      vscode.workspace.openTextDocument({
        content: JSON.stringify(baseline, null, 2),
        language: 'json',
      }).then(doc => vscode.window.showTextDocument(doc))
    }),

    { dispose: () => improve.stop() }
  )

  console.log('[ContextEvolution] Extension activated')

  function onSignificantResult(record: EvalRecord): void {
    const msg = `[AutoResearch] +${record.summary.mean_delta} avg improvement found (${record.candidate_version})`
    vscode.window.showInformationMessage(msg, 'Review Now', 'Later').then(choice => {
      if (choice === 'Review Now') openReviewPanel(context, record, storage)
    })
  }
}

function openReviewPanel(
  context: vscode.ExtensionContext,
  record: EvalRecord,
  storage: StorageManager
): void {
  const baseline = storage.readCurrentStrategy()
  if (!baseline) return

  const candidate = storage.readCandidate(record.candidate_version)
  if (!candidate) {
    vscode.window.showErrorMessage(`Candidate file not found: ${record.candidate_version}`)
    return
  }

  ReviewPanel.show(context, record, baseline, candidate, storage)
}

function ensureDefaultStrategy(storage: StorageManager): void {
  if (storage.readCurrentStrategy()) return

  const defaultStrategy: StrategyConfig = {
    version: '1.0.0',
    created_at: new Date().toISOString(),
    parent_version: null,
    context: {
      section_order: ['file_tree', 'relevant_files', 'open_files', 'git_log'],
      include_git_log: true,
      include_open_files: true,
      max_relevant_files: 5,
      file_relevance_method: 'keyword',
      token_budget: 32000,
      per_file_token_cap: 3000,
    },
    rubric: {
      dimensions: [
        { name: '深度',    description: '是否覆盖核心机制，不只是表面描述', max_score: 25 },
        { name: '广度',    description: '是否探索了不同角度和反例',          max_score: 25 },
        { name: '一致性',  description: '各部分论点是否自洽',               max_score: 25 },
        { name: '可操作性', description: '产出是否能直接指导下一步行动',      max_score: 25 },
      ],
    },
  }
  storage.writeCurrentStrategy(defaultStrategy)
  console.log('[ContextEvolution] Default strategy created')
}

export function deactivate(): void {}
