// Chat model and embedding model settings (step S32). Older settings held one "model"; this splits it.
const { looksLikeEmbeddingModel } = require('./probe');

/**
 * Reads the two model slots from saved AI settings.
 *   { chatModel, embeddingModel, migrated }
 * Settings saved before the split only have `model`. If that model is an embedding model (the nomic-embed-text case, which cannot chat),
 * it moves to the embedding slot and the chat slot is left empty, so the user is asked to choose a chat model.
 */
function normalizeModels(settings) {
  const data = settings && typeof settings === 'object' ? settings : {};
  const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 160) : '');
  const embedding = text(data.embeddingModel);
  if (typeof data.chatModel === 'string') return { chatModel: text(data.chatModel), embeddingModel: embedding, migrated: '' };
  const legacy = text(data.model);
  if (legacy && looksLikeEmbeddingModel(legacy)) return { chatModel: '', embeddingModel: embedding || legacy, migrated: 'embedding-moved' };
  return { chatModel: legacy, embeddingModel: embedding, migrated: '' };
}

module.exports = { normalizeModels };
