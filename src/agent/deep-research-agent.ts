import * as vscode from 'vscode'
import { ContextBuilder } from './context-builder'
import { StorageManager } from '../storage/storage-manager'
import { buildResearchMessages, callCopilot } from '../autoresearch/train'
import { TaskRecord } from '../types'

export class DeepResearchAgent {
  constructor(
    private readonly contextBuilder: ContextBuilder,
    private readonly storage: StorageManager,
  ) {}

  async research(query: string): Promise<void> {
    const strategy = this.storage.readCurrentStrategy()
    if (!strategy) {
      vscode.window.showErrorMessage('No strategy found. Run "Init Strategy" first.')
      return
    }

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Deep Research', cancellable: true },
      async (progress, token) => {
        progress.report({ increment: 20, message: 'Scanning workspace...' })

        // Scan once, reuse snapshot for both context-building and task record
        const snapshot = await this.contextBuilder.scanWorkspace()
        const contextBuilt = await this.contextBuilder.buildFromSnapshot(query, strategy, snapshot)

        progress.report({ increment: 40, message: 'Calling model...' })
        const output = await this.callResearcher(query, contextBuilt.sections, token)
        if (!output) return

        const doc = await vscode.workspace.openTextDocument({ content: output, language: 'markdown' })
        await vscode.window.showTextDocument(doc)

        // Silently log — workspace_snapshot stored so replay can reproduce same conditions
        const record: TaskRecord = {
          task_id: generateId(),
          timestamp: new Date().toISOString(),
          strategy_version: strategy.version,
          user_query: query,
          workspace_snapshot: snapshot,
          context_built: contextBuilt,
          output,
          output_tokens: Math.ceil(output.length / 4),
        }
        this.storage.writeTaskRecord(record)
        progress.report({ increment: 100, message: 'Done' })
      }
    )
  }

  private async callResearcher(
    query: string,
    sections: TaskRecord['context_built']['sections'],
    token: vscode.CancellationToken
  ): Promise<string | null> {
    // Prompt built by train.ts so daily use and replay produce comparable outputs.
    const output = await callCopilot(buildResearchMessages(query, sections), token)
    if (!output) vscode.window.showErrorMessage('No Copilot models available.')
    return output
  }
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}
