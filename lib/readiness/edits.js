// Accepted readiness suggestions are kept as a small overlay per operation, never written into the scan. This file applies one to an
// operation (a copy; the input is not changed) so the score and the exports see the improved text. Removing the overlay entry is the undo.
//   edit = { summary?, description?, parameters?: { name: text }, origin: 'ai' | 'template', acceptedAt }
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clip = (s, n) => String(s).trim().slice(0, n);

function withParameterTexts(list, texts) {
  return (Array.isArray(list) ? list : []).map((p) => {
    if (!isObject(p) || typeof p.name !== 'string' || !Object.prototype.hasOwnProperty.call(texts, p.name)) return p;
    if (typeof p.description === 'string' && p.description.trim()) return p; // a description the spec already has is never replaced
    return { ...p, description: texts[p.name] };
  });
}

function applyEdits(op, edit) {
  if (!isObject(op) || !isObject(edit)) return op;
  const definition = isObject(op.definition) ? op.definition : {};
  const detail = isObject(definition.operation) ? definition.operation : {};
  const texts = isObject(edit.parameters) ? edit.parameters : {};
  const summary = typeof edit.summary === 'string' && edit.summary.trim() ? clip(edit.summary, 200) : op.summary;
  const description = typeof edit.description === 'string' && edit.description.trim() ? clip(edit.description, 1200) : op.description;
  return {
    ...op, summary, description,
    definition: {
      ...definition,
      pathParameters: withParameterTexts(definition.pathParameters, texts),
      operation: { ...detail, summary, description, parameters: withParameterTexts(detail.parameters, texts) },
    },
  };
}

/** Checks an edit before it is stored: only known fields, text only, sensible lengths. Returns the clean edit or null. */
function cleanEdit(input, now = new Date()) {
  if (!isObject(input)) return null;
  const out = { origin: input.origin === 'ai' ? 'ai' : 'template', acceptedAt: now.toISOString() };
  if (typeof input.summary === 'string' && input.summary.trim()) out.summary = clip(input.summary, 200);
  if (typeof input.description === 'string' && input.description.trim()) out.description = clip(input.description, 1200);
  if (isObject(input.parameters)) {
    const params = {};
    for (const [name, text] of Object.entries(input.parameters).slice(0, 60)) {
      if (/^[A-Za-z0-9_.\-[\]]{1,100}$/.test(name) && typeof text === 'string' && text.trim()) params[name] = clip(text, 300);
    }
    if (Object.keys(params).length) out.parameters = params;
  }
  return out.summary || out.description || out.parameters ? out : null;
}

module.exports = { applyEdits, cleanEdit };
