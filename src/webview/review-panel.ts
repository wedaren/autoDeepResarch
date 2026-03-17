import * as vscode from 'vscode'
import { EvalRecord, StrategyConfig, TaskScore } from '../types'
import { StorageManager } from '../storage/storage-manager'

export class ReviewPanel {
  static currentPanel: ReviewPanel | undefined
  private readonly panel: vscode.WebviewPanel
  private disposables: vscode.Disposable[] = []

  static show(
    context: vscode.ExtensionContext,
    evalRecord: EvalRecord,
    baseline: StrategyConfig,
    candidate: StrategyConfig,
    storage: StorageManager
  ): void {
    if (ReviewPanel.currentPanel) {
      ReviewPanel.currentPanel.panel.reveal()
      ReviewPanel.currentPanel.refresh(evalRecord, baseline, candidate)
      return
    }
    const panel = vscode.window.createWebviewPanel(
      'contextEvolutionReview',
      'AutoResearch — Strategy Review',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    )
    ReviewPanel.currentPanel = new ReviewPanel(panel, evalRecord, baseline, candidate, storage)
  }

  private constructor(
    panel: vscode.WebviewPanel,
    evalRecord: EvalRecord,
    baseline: StrategyConfig,
    candidate: StrategyConfig,
    private readonly storage: StorageManager
  ) {
    this.panel = panel
    this.panel.webview.html = this.buildHtml(evalRecord, baseline, candidate)

    this.panel.webview.onDidReceiveMessage(msg => {
      if (msg.command !== 'decision') return
      storage.updateHumanReview(evalRecord.candidate_version, {
        reviewed_at: new Date().toISOString(),
        decision: msg.decision,
        notes: msg.notes ?? '',
      })
      if (msg.decision === 'merge') {
        storage.archiveStrategy(baseline)
        storage.writeCurrentStrategy(candidate)
        vscode.window.showInformationMessage(`Strategy ${candidate.version} merged as new current.`)
      } else {
        const label = msg.decision === 'discard' ? 'discarded' : 'deferred'
        vscode.window.showInformationMessage(`Strategy ${candidate.version} ${label}.`)
      }
      this.panel.dispose()
    }, null, this.disposables)

    this.panel.onDidDispose(() => {
      ReviewPanel.currentPanel = undefined
      this.disposables.forEach(d => d.dispose())
    })
  }

  refresh(evalRecord: EvalRecord, baseline: StrategyConfig, candidate: StrategyConfig): void {
    this.panel.webview.html = this.buildHtml(evalRecord, baseline, candidate)
  }

  private buildHtml(eval_: EvalRecord, baseline: StrategyConfig, candidate: StrategyConfig): string {
    const topScores = [...eval_.llm_scores]
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 5)

    const scoreRows = topScores.map(s => `
      <tr>
        <td class="mono muted">${s.task_id}</td>
        <td class="center">${s.baseline_score}</td>
        <td class="center ${deltaClass(s.delta)}">${s.candidate_score}</td>
        <td class="center bold ${deltaClass(s.delta)}">${s.delta > 0 ? '+' : ''}${s.delta}</td>
        <td class="muted small">${escapeHtml(s.reasoning)}</td>
      </tr>`).join('')

    const dimNames = baseline.rubric.dimensions.map(d => d.name)
    const dimRows = dimNames.map(name => {
      const vals = eval_.llm_scores.filter(s => s.dimension_breakdown[name]).map(s => s.dimension_breakdown[name])
      const bAvg = avg(vals.map(v => v.baseline))
      const cAvg = avg(vals.map(v => v.candidate))
      const d = cAvg - bAvg
      return `
        <div class="dim-row">
          <span class="dim-name muted">${name}</span>
          <div class="bar-wrap">
            <div class="bar bar-base" style="width:${bAvg}%"></div>
            <div class="bar bar-cand" style="width:${cAvg}%"></div>
          </div>
          <span class="dim-delta ${deltaClass(d)}">${d > 0 ? '+' : ''}${d.toFixed(1)}</span>
        </div>`
    }).join('')

    // Structured config diff — shows exactly what changed
    const configDiff = buildConfigDiff(baseline.context, candidate.context)

    return /* html */`<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  :root {
    --bg: var(--vscode-editor-background);
    --fg: var(--vscode-editor-foreground);
    --border: var(--vscode-panel-border);
    --accent: var(--vscode-focusBorder);
    --ok: #4caf50; --err: #f44336;
    --muted: var(--vscode-descriptionForeground);
    --card: var(--vscode-sideBar-background);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: var(--vscode-font-family); color: var(--fg); background: var(--bg); padding: 20px; font-size: 13px; }
  h1 { font-size: 17px; font-weight: 500; margin-bottom: 3px; }
  .sub { color: var(--muted); font-size: 12px; margin-bottom: 22px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 14px; }
  .card h2 { font-size: 11px; font-weight: 600; letter-spacing: .5px; text-transform: uppercase; color: var(--muted); margin-bottom: 12px; }
  .metric { display: flex; justify-content: space-between; align-items: center; margin-bottom: 7px; }
  .metric-label { color: var(--muted); }
  .metric-value { font-weight: 600; font-size: 15px; }
  .ok { color: var(--ok); } .err { color: var(--err); }
  .muted { color: var(--muted); } .bold { font-weight: 600; } .small { font-size: 11px; } .center { text-align: center; } .mono { font-family: monospace; }
  .dim-row { display: flex; align-items: center; gap: 8px; margin-bottom: 9px; }
  .dim-name { width: 72px; font-size: 12px; flex-shrink: 0; }
  .bar-wrap { flex: 1; height: 12px; background: var(--border); border-radius: 3px; position: relative; overflow: hidden; }
  .bar { position: absolute; top: 0; height: 100%; border-radius: 3px; }
  .bar-base { background: var(--muted); opacity: .35; }
  .bar-cand { background: var(--accent); opacity: .8; }
  .dim-delta { width: 38px; text-align: right; font-size: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; padding: 5px 7px; border-bottom: 1px solid var(--border); color: var(--muted); font-weight: 500; font-size: 11px; }
  td { padding: 7px; border-bottom: 1px solid var(--border); vertical-align: top; }
  .diff-table { width: 100%; border-collapse: collapse; font-family: monospace; font-size: 12px; }
  .diff-table td { padding: 3px 8px; border-bottom: 1px solid var(--border); }
  .diff-field { color: var(--muted); width: 180px; }
  .diff-before { color: var(--err); background: rgba(244,67,54,.07); }
  .diff-after { color: var(--ok); background: rgba(76,175,80,.07); }
  .diff-same { color: var(--muted); }
  .actions { display: flex; gap: 10px; margin-top: 20px; align-items: flex-start; }
  textarea { flex: 1; background: var(--card); border: 1px solid var(--border); color: var(--fg); border-radius: 6px; padding: 8px; font-size: 12px; resize: vertical; min-height: 56px; }
  button { padding: 8px 18px; border-radius: 6px; border: none; cursor: pointer; font-size: 13px; font-weight: 500; }
  button:hover { opacity: .85; }
  .btn-merge { background: var(--ok); color: #fff; }
  .btn-discard { background: var(--err); color: #fff; }
  .btn-defer { background: var(--card); color: var(--fg); border: 1px solid var(--border); }
  .legend { display: flex; gap: 12px; font-size: 11px; color: var(--muted); margin-bottom: 10px; }
  .dot { width: 9px; height: 9px; border-radius: 2px; display: inline-block; margin-right: 4px; vertical-align: middle; }
</style>
</head>
<body>
<h1>Strategy Review</h1>
<p class="sub">
  ${baseline.version} → ${candidate.version} &nbsp;·&nbsp;
  ${eval_.replayed_tasks.length} tasks replayed &nbsp;·&nbsp;
  ${eval_.evaluated_at.slice(0, 10)}
</p>

<div class="grid2">
  <div class="card">
    <h2>Summary</h2>
    <div class="metric">
      <span class="metric-label">Mean score delta</span>
      <span class="metric-value ${eval_.summary.mean_delta >= 0 ? 'ok' : 'err'}">
        ${eval_.summary.mean_delta > 0 ? '+' : ''}${eval_.summary.mean_delta}
      </span>
    </div>
    <div class="metric">
      <span class="metric-label">Win rate</span>
      <span class="metric-value">${(eval_.summary.win_rate * 100).toFixed(0)}%</span>
    </div>
    <div class="metric">
      <span class="metric-label">Tasks evaluated</span>
      <span class="metric-value">${eval_.summary.total_tasks}</span>
    </div>
  </div>

  <div class="card">
    <h2>By dimension</h2>
    <div class="legend">
      <span><span class="dot" style="background:var(--muted);opacity:.5"></span>Baseline</span>
      <span><span class="dot" style="background:var(--accent)"></span>Candidate</span>
    </div>
    ${dimRows}
  </div>
</div>

<div class="card" style="margin-bottom:14px">
  <h2>What changed</h2>
  <table class="diff-table">
    <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
    <tbody>${configDiff}</tbody>
  </table>
</div>

<div class="card" style="margin-bottom:14px">
  <h2>Task scores</h2>
  <table>
    <thead><tr><th>Task</th><th>Before</th><th>After</th><th>Δ</th><th>Reasoning</th></tr></thead>
    <tbody>${scoreRows}</tbody>
  </table>
</div>

<div class="actions">
  <textarea id="notes" placeholder="Notes (optional)..."></textarea>
  <button class="btn-merge" onclick="decide('merge')">✅ Merge</button>
  <button class="btn-defer" onclick="decide('defer')">⏸ Defer</button>
  <button class="btn-discard" onclick="decide('discard')">❌ Discard</button>
</div>

<script>
  const vscode = acquireVsCodeApi()
  function decide(decision) {
    vscode.postMessage({ command: 'decision', decision, notes: document.getElementById('notes').value })
  }
</script>
</body>
</html>`
  }
}

function buildConfigDiff(
  before: StrategyConfig['context'],
  after: StrategyConfig['context']
): string {
  const rows: string[] = []
  const fields = Object.keys(before) as (keyof typeof before)[]
  for (const field of fields) {
    const bVal = JSON.stringify(before[field])
    const aVal = JSON.stringify(after[field])
    if (bVal === aVal) {
      rows.push(`<tr><td class="diff-field">${field}</td><td class="diff-same" colspan="2">${escapeHtml(bVal)}</td></tr>`)
    } else {
      rows.push(`<tr><td class="diff-field">${field}</td><td class="diff-before">- ${escapeHtml(bVal)}</td><td class="diff-after">+ ${escapeHtml(aVal)}</td></tr>`)
    }
  }
  return rows.join('')
}

function deltaClass(d: number): string {
  return d > 0 ? 'ok' : d < 0 ? 'err' : ''
}

function avg(nums: number[]): number {
  if (!nums.length) return 0
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
}

function escapeHtml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
