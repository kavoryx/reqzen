// Intent router (step S33, doc 07 section 4). Decides what a user message is asking for; never acts on it.
//
// Rules come first and are cheap and predictable. A model may be passed in to settle the unclear ones, but its answer is only accepted
// if it is one of INTENTS; anything else falls back to the rules. The router returns an intent, never an event, and never approval:
// approving a plan happens only through the Approve button, so words like "yes", "go ahead" or "approve" are answered with a hint.

const INTENTS = Object.freeze(['find', 'plan', 'run', 'explain', 'settings', 'clarify', 'reject', 'continue', 'help']);
const APPROVAL_WORDS = /^(?:y|yes|yep|yeah|ok|okay|sure|go|go ahead|do it|proceed|approve|approved|confirm|confirmed|run it|looks good|lgtm|send it)[\s.!]*$/i;
const MAX_INPUT = 4000;

const RULES = [
  ['help', /^(?:help|\?|what can you do|how do(?:es)? (?:this|you) work|commands)\b/i],
  ['settings', /\b(?:change|set|switch|configure|open)\b.{0,30}\b(?:settings?|model|environment|token|preferences?|theme)\b/i],
  ['reject', /^(?:no|nope|cancel|stop|abort|never ?mind|forget it|start over|discard)\b/i],
  ['explain', /^(?:what|why|how|which|explain|describe|tell me about|show me how)\b.{0,200}\b(?:does|do|is|are|mean|means|work|works|returns?|requires?|needs?)\b|^explain\b/i],
  ['plan', /\b(?:then|and then|after that|followed by|first\b.*\bthen|step by step|workflow|sequence|chain)\b/i],
  ['run', /\b(?:run|call|send|execute|invoke|trigger|post|create|update|delete|remove|cancel|submit|place)\b/i],
  ['find', /\b(?:find|search|look ?up|look for|list|show|which api|is there an? (?:api|endpoint)|where is|get)\b/i],
];

/** Classifies by rules alone. */
function routeByRules(message, { state = 'idle' } = {}) {
  const text = clean(message);
  if (text === '') return { intent: 'clarify', source: 'rules', reason: 'empty' };
  if (APPROVAL_WORDS.test(text)) {
    return state === 'awaiting-approval'
      ? { intent: 'continue', source: 'rules', reason: 'approval-words', hint: 'Use the Approve button to run this plan. Typing does not approve it.' }
      : { intent: 'continue', source: 'rules', reason: 'approval-words' };
  }
  if (state !== 'idle' && state !== 'done' && state !== 'cancelled' && state !== 'failed' && text.length <= 80 && !/\b(?:find|run|call|send|create|delete)\b/i.test(text)) {
    // A short reply in the middle of a conversation is an answer to the agent's question.
    if (state === 'clarifying' || state === 'awaiting-inputs' || state === 'awaiting-choice') return { intent: 'continue', source: 'rules', reason: 'answer' };
  }
  for (const [intent, pattern] of RULES) if (pattern.test(text)) return { intent, source: 'rules', reason: `matched-${intent}` };
  return { intent: text.split(/\s+/).length <= 2 ? 'clarify' : 'find', source: 'rules', reason: 'default' };
}

/**
 * route(message, {state, chat}) -> { intent, source, reason, hint? }.
 * `chat` is an optional async function (system, user) -> parsed JSON; it is asked only when the rules were not decisive.
 */
async function route(message, { state = 'idle', chat = null } = {}) {
  const byRules = routeByRules(message, { state });
  if (!chat || byRules.reason !== 'default') return byRules;
  try {
    const answer = await chat('Classify the message. Reply as JSON {"intent": one of ' + INTENTS.join(', ') + '}. Never approve or run anything.', clean(message));
    const intent = answer && typeof answer === 'object' ? answer.intent : undefined;
    if (typeof intent === 'string' && INTENTS.includes(intent)) {
      // The model cannot talk its way into continuing an approval.
      if (intent === 'continue' && state === 'awaiting-approval') return byRules;
      return { intent, source: 'model', reason: 'model' };
    }
  } catch { /* fall back to the rules */ }
  return { ...byRules, reason: 'default-after-model' };
}

function clean(message) {
  return String(message === undefined || message === null ? '' : message).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, MAX_INPUT);
}

module.exports = { INTENTS, route, routeByRules };
