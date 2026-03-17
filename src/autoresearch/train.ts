/**
 * train.ts — unified VSCode Copilot LLM interface for the autoresearch pipeline.
 *
 * Mirrors the role of the model layer in Karpathy's autoresearch: a single entry
 * point for all LLM calls. Every module (agent, replay, evaluate) calls through
 * here instead of calling vscode.lm directly.
 *
 * Centralizing the interface means:
 *   - Swapping models is a one-file change
 *   - Adding logging / token counting happens in one place
 *   - evaluate.ts, replay.ts, and deep-research-agent.ts stay free of boilerplate
 */
import * as vscode from 'vscode'
import { ContextSection } from '../types'

// ── Core call primitive ────────────────────────────────────────────────────

/**
 * Select the best available Copilot model.
 * Returns null if GitHub Copilot is not installed or signed in.
 */
async function selectModel(): Promise<vscode.LanguageModelChat | null> {
  const models = await vscode.lm.selectChatModels({ vendor: 'copilot' })
  return models[0] ?? null
}

/**
 * Send messages to Copilot and return the full streamed response as a string.
 * Returns null if no model is available or the request is cancelled.
 */
export async function callCopilot(
  messages: vscode.LanguageModelChatMessage[],
  token?: vscode.CancellationToken
): Promise<string | null> {
  const model = await selectModel()
  if (!model) return null

  const cts = new vscode.CancellationTokenSource()
  const cancelToken = token ?? cts.token

  try {
    const response = await model.sendRequest(messages, {}, cancelToken)
    const chunks: string[] = []
    for await (const chunk of response.text) chunks.push(chunk)
    return chunks.join('')
  } catch {
    return null
  } finally {
    if (!token) cts.dispose()
  }
}

// ── Prompt builders ────────────────────────────────────────────────────────

/**
 * Build the researcher prompt from assembled context sections and a query.
 * Used by DeepResearchAgent (daily use) and Replay (nightly replay).
 * Keeping the prompt here means both paths always produce comparable outputs.
 */
export function buildResearchMessages(
  query: string,
  sections: ContextSection[]
): vscode.LanguageModelChatMessage[] {
  const contextText = sections
    .map(s => `### ${s.label}\n${s.content}`)
    .join('\n\n---\n\n')

  const prompt = [
    'You are a deep research assistant.',
    'Use the provided workspace context to give thorough, actionable research on the user\'s query.',
    'Format your response in clear Markdown with named sections.',
    '',
    '## Workspace Context',
    '',
    contextText,
    '',
    '## Research Query',
    '',
    query,
  ].join('\n')

  return [vscode.LanguageModelChatMessage.User(prompt)]
}

/**
 * Build the judge prompt for A/B evaluation.
 * Used by Evaluate to score a baseline/candidate output pair.
 * The prompt is constructed here so the judge framing is consistent
 * regardless of which caller requests the evaluation.
 */
export function buildJudgeMessages(
  query: string,
  outputA: string,
  outputB: string,
  rubricText: string
): vscode.LanguageModelChatMessage[] {
  const cap = 8000
  const prompt = [
    'You are evaluating two AI research outputs for the same task.',
    'Respond ONLY with valid JSON — no explanation, no markdown fences.',
    '',
    `Task query: "${query}"`,
    '',
    'Rubric:',
    rubricText,
    '',
    'Output A:',
    outputA.slice(0, cap),
    '',
    'Output B:',
    outputB.slice(0, cap),
    '',
    'Return JSON in exactly this shape:',
    '{',
    '  "score_a": <number 0-100>,',
    '  "score_b": <number 0-100>,',
    '  "reasoning": "<2-3 sentence explanation of the key difference>",',
    '  "dimension_breakdown": {',
    '    "<dimension_name>": { "a": <score>, "b": <score> }',
    '  }',
    '}',
  ].join('\n')

  return [vscode.LanguageModelChatMessage.User(prompt)]
}
