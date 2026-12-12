// AI health (step S32): which search signals can be used, and how the weights are shared when one is missing.
// Doc 07: the catalog search score is 0.40 lexical + 0.25 semantic + 0.20 structural + 0.15 rerank. Semantic needs an embedding model and
// rerank needs a chat model. A missing signal's weight is shared among the others in proportion to their weights, so the total stays 1.

const { DEFAULT_WEIGHTS: BASE_WEIGHTS, redistribute } = require('../chat/scoring');

/** @param available which optional signals can be used: { semantic: boolean, rerank: boolean } */
function searchWeights(available = {}) {
  return redistribute(BASE_WEIGHTS, available);
}

/**
 * @param settings  saved AI settings: { provider, chatModel, embeddingModel }
 * @param probes    optional probe results: { chat?: result, embedding?: result }
 * @returns { mode: 'hybrid' | 'lexical-only', chatReady, embeddingsReady, weights, messages[] }
 */
function aiHealth(settings = {}, probes = {}) {
  const provider = settings.provider || 'local';
  const messages = [];
  const hasChatModel = typeof settings.chatModel === 'string' && settings.chatModel.trim() !== '';
  const hasEmbeddingModel = provider !== 'claude' && typeof settings.embeddingModel === 'string' && settings.embeddingModel.trim() !== '';
  const chatProbe = probes.chat || null;
  const embedProbe = probes.embedding || null;
  const chatReady = hasChatModel && !(chatProbe && chatProbe.kind !== 'chat-json');
  const embeddingsReady = hasEmbeddingModel && !(embedProbe && !embedProbe.embeddings);
  if (!hasChatModel) messages.push('No chat model is selected.');
  else if (chatProbe && chatProbe.kind === 'embedding-only') messages.push(`"${settings.chatModel}" only creates embeddings and cannot chat.`);
  else if (chatProbe && chatProbe.kind !== 'chat-json') messages.push(`"${settings.chatModel}" did not answer a chat request.`);
  if (provider === 'claude') messages.push('Claude has no embeddings, so catalog search uses keywords only.');
  else if (!hasEmbeddingModel) messages.push('No embedding model is selected, so catalog search uses keywords only.');
  else if (embedProbe && !embedProbe.embeddings) messages.push(`"${settings.embeddingModel}" did not create an embedding, so catalog search uses keywords only.`);
  return {
    mode: embeddingsReady ? 'hybrid' : 'lexical-only',
    chatReady,
    embeddingsReady,
    weights: searchWeights({ semantic: embeddingsReady, rerank: chatReady }),
    messages,
  };
}

module.exports = { BASE_WEIGHTS, searchWeights, aiHealth };
