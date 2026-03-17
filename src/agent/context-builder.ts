import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'
import * as cp from 'child_process'
import { ContextBuilt, ContextSection, RelevanceMethod, SectionType, StrategyConfig, WorkspaceSnapshot } from '../types'

export class ContextBuilder {
  constructor(private readonly workspaceRoot: string) {}

  /** Daily use: scan current workspace then build. */
  async build(query: string, strategy: StrategyConfig): Promise<ContextBuilt> {
    const snapshot = await this.scanWorkspace()
    return this.buildFromSnapshot(query, strategy, snapshot)
  }

  /**
   * Used by Replay to reconstruct context from a stored snapshot.
   * Separating scan from build means replay doesn't bleed current workspace state.
   */
  async buildFromSnapshot(
    query: string,
    strategy: StrategyConfig,
    snapshot: WorkspaceSnapshot,
    startMs = Date.now()
  ): Promise<ContextBuilt> {
    const sections = this.assembleSections(query, strategy, snapshot)
    const trimmed = this.trimToBudget(sections, strategy.context.token_budget)
    return {
      files_included: trimmed.filter(s => s.source_path).map(s => s.source_path!),
      sections: trimmed,
      total_tokens: trimmed.reduce((sum, s) => sum + s.tokens, 0),
      build_time_ms: Date.now() - startMs,
    }
  }

  async scanWorkspace(): Promise<WorkspaceSnapshot> {
    return {
      root_path: this.workspaceRoot,
      file_tree: this.getFileTree(this.workspaceRoot, 3),
      git_branch: this.gitCommand('rev-parse --abbrev-ref HEAD'),
      git_recent_commits: this.gitCommand('log --oneline -10').split('\n').filter(Boolean),
      open_files: vscode.window.visibleTextEditors.map(e => e.document.uri.fsPath),
    }
  }

  private assembleSections(
    query: string,
    strategy: StrategyConfig,
    snapshot: WorkspaceSnapshot
  ): ContextSection[] {
    const ctx = strategy.context
    const sections: ContextSection[] = []

    for (const sectionType of ctx.section_order) {
      switch (sectionType) {
        case 'file_tree': {
          const content = `Branch: ${snapshot.git_branch}\n\n${snapshot.file_tree}`
          sections.push({ type: 'file_tree', label: 'Workspace', content, tokens: estimateTokens(content) })
          break
        }
        case 'git_log': {
          if (!ctx.include_git_log) break
          const content = `Recent commits:\n${snapshot.git_recent_commits.join('\n')}`
          sections.push({ type: 'git_log', label: 'Git History', content, tokens: estimateTokens(content) })
          break
        }
        case 'open_files': {
          if (!ctx.include_open_files) break
          for (const filePath of snapshot.open_files.slice(0, 3)) {
            try {
              const raw = fs.readFileSync(filePath, 'utf-8').slice(0, ctx.per_file_token_cap * 4)
              sections.push({
                type: 'open_files',
                label: path.relative(this.workspaceRoot, filePath),
                content: raw,
                tokens: estimateTokens(raw),
                source_path: filePath,
              })
            } catch {}
          }
          break
        }
        case 'relevant_files': {
          const files = this.findRelevantFiles(query, snapshot, ctx.file_relevance_method)
          for (const { filePath, content } of files.slice(0, ctx.max_relevant_files)) {
            const capped = content.slice(0, ctx.per_file_token_cap * 4)
            sections.push({
              type: 'relevant_files',
              label: path.relative(this.workspaceRoot, filePath),
              content: capped,
              tokens: estimateTokens(capped),
              source_path: filePath,
            })
          }
          break
        }
      }
    }
    return sections
  }

  private findRelevantFiles(
    query: string,
    snapshot: WorkspaceSnapshot,
    method: RelevanceMethod
  ): { filePath: string; content: string }[] {
    const extensions = ['.ts', '.tsx', '.js', '.jsx', '.py', '.md', '.json']
    const candidates: { filePath: string; content: string; score: number; mtime: number }[] = []
    const keywords = query.toLowerCase().split(/\s+/).filter(w => w.length > 3)

    const walk = (dir: string, depth: number) => {
      if (depth > 4) return
      try {
        for (const entry of fs.readdirSync(dir)) {
          if (entry.startsWith('.') || entry === 'node_modules') continue
          const full = path.join(dir, entry)
          const stat = fs.statSync(full)
          if (stat.isDirectory()) { walk(full, depth + 1); continue }
          if (!extensions.some(e => entry.endsWith(e))) continue
          try {
            const content = fs.readFileSync(full, 'utf-8')
            const lower = content.toLowerCase()
            const score = keywords.reduce((s, k) => s + (lower.includes(k) ? 1 : 0), 0)
            candidates.push({ filePath: full, content, score, mtime: stat.mtimeMs })
          } catch {}
        }
      } catch {}
    }
    walk(snapshot.root_path, 0)

    if (method === 'keyword') return candidates.filter(f => f.score > 0).sort((a, b) => b.score - a.score)
    if (method === 'recency') return candidates.sort((a, b) => b.mtime - a.mtime)
    // 'modified': recency-weighted keyword results
    return candidates.filter(f => f.score > 0).sort((a, b) => b.mtime - a.mtime)
  }

  private trimToBudget(sections: ContextSection[], budget: number): ContextSection[] {
    const result: ContextSection[] = []
    let used = 0
    for (const s of sections) {
      if (used + s.tokens <= budget) {
        result.push(s)
        used += s.tokens
      } else {
        const remaining = budget - used
        if (remaining > 200) {
          const truncated = s.content.slice(0, remaining * 4)
          result.push({ ...s, content: truncated + '\n[truncated]', tokens: remaining })
        }
        break
      }
    }
    return result
  }

  private getFileTree(dir: string, maxDepth: number, depth = 0): string {
    if (depth > maxDepth) return ''
    const lines: string[] = []
    const indent = '  '.repeat(depth)
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (entry.startsWith('.') || entry === 'node_modules') continue
        const full = path.join(dir, entry)
        const isDir = fs.statSync(full).isDirectory()
        lines.push(`${indent}${entry}${isDir ? '/' : ''}`)
        if (isDir && depth < maxDepth) lines.push(this.getFileTree(full, maxDepth, depth + 1))
      }
    } catch {}
    return lines.filter(Boolean).join('\n')
  }

  private gitCommand(cmd: string): string {
    try {
      return cp.execSync(`git ${cmd}`, { cwd: this.workspaceRoot, encoding: 'utf-8', timeout: 3000 }).trim()
    } catch { return '' }
  }
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}
