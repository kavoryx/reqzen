// Model capability probe (step S32). Finds out, with tiny fixed requests, whether a model can chat, create embeddings, or neither.
// A saved model such as nomic-embed-text creates embeddings but cannot chat; putting it in the chat slot makes every AI feature fail
// with a confusing error, so the app probes before it trusts a model for chat.
//
//   probe({ chat, embed, wants }) -> { kind, chat, embeddings, latencyMs: { chat, embeddings }, reasons: { chat, embeddings }, dimensions }
//
//   chat(system, user)   resolves with the model's text, or rejects
//   embed(texts)         resolves with an array of vectors, or rejects
//   wants                'chat' | 'embedding' | 'both' (default 'both'): which capabilities to test
//
// kind: 'chat-json'      the model answered a chat request
//       'embedding-only' chat failed but embeddings work
//       'embedding'      only embeddings were asked about and they work
//       'unreachable'    the server could not be reached or timed out
//       'unusable'       the server answered but neither capability works (wrong model name, no access)
//
// The requests contain only the fixed texts below. Nothing from the user's catalog, requests or settings is sent.

const CHAT_SYSTEM = 'You are a connection test. Answer with JSON only.';
const CHAT_USER = 'Return exactly {"ok": true}.';
const EMBED_TEXT = 'connection test';

/** Names that usually mean "embedding model". A hint for the pickers only; the probe decides. */
function looksLikeEmbeddingModel(name) {
  return /embed|(^|[-_:/])(bge|gte|e5|minilm|mxbai|arctic-embed|nomic|jina-embeddings)([-_:/.]|$)/i.test(String(name || ''));
}

const messageOf = (error) => (error instanceof Error && error.message ? error.message : 'The request failed.');
const hasStatus = (error) => error && Number.isInteger(error.status);
const saysCannotChat = (error) => /does not support (chat|generate|completion)|not a chat model|embedding model|only supports embedding/i.test(`${error && error.detail ? error.detail : ''} ${messageOf(error)}`);

async function timed(fn) {
  const started = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - started };
}

async function probe({ chat, embed, wants = 'both' }) {
  const out = { kind: 'unreachable', chat: false, embeddings: false, latencyMs: { chat: null, embeddings: null }, reasons: { chat: '', embeddings: '' }, dimensions: 0 };
  const wantChat = wants === 'chat' || wants === 'both';
  const wantEmbed = wants === 'embedding' || wants === 'both';
  let chatError = null;
  let chatTried = false;
  let embedError = null;

  if (wantChat) {
    chatTried = true;
    try {
      const { value, ms } = await timed(() => chat(CHAT_SYSTEM, CHAT_USER));
      if (typeof value === 'string' && value.trim() !== '') { out.chat = true; out.latencyMs.chat = ms; } else { out.reasons.chat = 'The model returned an empty answer.'; }
    } catch (error) {
      chatError = error;
      out.reasons.chat = messageOf(error);
    }
  }

  // A chat failure with no HTTP status means the server was not reached: asking again for embeddings would only repeat that.
  const unreachableChat = chatError && !hasStatus(chatError) && !saysCannotChat(chatError);
  if (wantEmbed && !(wants === 'both' && unreachableChat)) {
    try {
      const { value, ms } = await timed(() => embed([EMBED_TEXT]));
      const vector = Array.isArray(value) ? value[0] : null;
      if (Array.isArray(vector) && vector.length > 0 && vector.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        out.embeddings = true; out.latencyMs.embeddings = ms; out.dimensions = vector.length;
      } else {
        out.reasons.embeddings = 'The model returned no embedding.';
      }
    } catch (error) {
      embedError = error;
      out.reasons.embeddings = messageOf(error);
    }
  }

  if (out.chat) out.kind = 'chat-json';
  else if (out.embeddings && chatTried) out.kind = 'embedding-only';
  else if (out.embeddings) out.kind = 'embedding';
  else {
    // Nothing worked. If the server answered at all (an HTTP status came back) the model name or access is wrong; otherwise it was not reached.
    const answered = [chatError, embedError].some((e) => e && (hasStatus(e) || saysCannotChat(e)));
    out.kind = answered ? 'unusable' : 'unreachable';
  }
  return out;
}

/** The message shown when a model that cannot chat was chosen for chat. */
function chatSlotMessage(model, result) {
  if (result && result.kind === 'embedding-only') {
    return `"${model}" only creates embeddings and cannot chat. Choose it as the Embedding model, and pick a chat model here.`;
  }
  if (result && result.kind === 'unreachable') return `The AI server could not be reached, so "${model}" could not be checked. ${result.reasons.chat}`.trim();
  if (result && result.kind === 'unusable') return `"${model}" did not answer a chat request. ${result.reasons.chat}`.trim();
  return '';
}

module.exports = { probe, looksLikeEmbeddingModel, chatSlotMessage, CHAT_SYSTEM, CHAT_USER, EMBED_TEXT };
