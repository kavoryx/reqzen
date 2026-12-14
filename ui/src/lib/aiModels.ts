// Chat and embedding model helpers for the AI settings (step S32). The probe in the main process decides what a model can do;
// this name check only keeps obvious embedding models out of the chat picker. Keep it in step with lib/ai/probe.js.
export function looksLikeEmbeddingModel(name: string): boolean {
  return /embed|(^|[-_:/])(bge|gte|e5|minilm|mxbai|arctic-embed|nomic|jina-embeddings)([-_:/.]|$)/i.test(String(name || ''));
}

export interface ModelProbeResult {
  kind: 'chat-json' | 'embedding-only' | 'embedding' | 'unreachable' | 'unusable';
  chat: boolean;
  embeddings: boolean;
  latencyMs: { chat: number | null; embeddings: number | null };
  reasons: { chat: string; embeddings: string };
  dimensions: number;
}

/** One line for the result of a probe, for the screen. `tone` says how to show it. */
export function describeProbe(model: string, result: ModelProbeResult, slot: 'chat' | 'embedding'): { tone: 'ok' | 'error'; text: string } {
  if (slot === 'chat') {
    if (result.kind === 'chat-json') return { tone: 'ok', text: `"${model}" answered a chat request${result.latencyMs.chat !== null ? ` in ${result.latencyMs.chat} ms` : ''}.` };
    if (result.kind === 'embedding-only') return { tone: 'error', text: `"${model}" only creates embeddings and cannot chat. Choose it as the Embedding model, and pick a chat model here.` };
    if (result.kind === 'unreachable') return { tone: 'error', text: `The AI server could not be reached, so "${model}" could not be checked.` };
    return { tone: 'error', text: `"${model}" did not answer a chat request.${result.reasons.chat ? ` ${result.reasons.chat}` : ''}` };
  }
  if (result.embeddings) return { tone: 'ok', text: `"${model}" created an embedding${result.latencyMs.embeddings !== null ? ` in ${result.latencyMs.embeddings} ms` : ''}.` };
  return { tone: 'error', text: `"${model}" did not create an embedding.${result.reasons.embeddings ? ` ${result.reasons.embeddings}` : ''}` };
}

/** The AI status line: the model, and whether catalog search can use embeddings. `health` is aiHealth from the saved settings. */
export function connectedText(model: string, health: { mode?: unknown } | null | undefined): string {
  const search = health && health.mode === 'hybrid' ? 'semantic search' : health && health.mode === 'lexical-only' ? 'keyword search only' : '';
  return `Connected · ${model || 'model ready'}${search ? ` · ${search}` : ''}`;
}
