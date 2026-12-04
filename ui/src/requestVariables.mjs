export function resolveVariables(text, variables, environmentId, mappings = [], workspaceId = '', jsonBody = false, token = '') {
  const replace = (value) => value.replace(/\{\{([A-Za-z][A-Za-z0-9_.-]{0,39})\}\}/g, (match, name) => {
    if (name === 'accessToken' || name === 'access_token') return token || match;
    const variable = variables.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (!variable) throw new Error(`Variable "${name}" is not defined.`);
    const mapping = mappings.find((item) => item.variableId === variable.id
      && item.environmentId === environmentId && item.lastError);
    if (mapping?.lastError) throw new Error(`Variable "${name}" is unavailable: ${mapping.lastError}`);
    const resolved = variable.byEnvironment?.[environmentId] || variable.value;
    if (!resolved) throw new Error(`Variable "${name}" has no value for this environment.`);
    return resolved;
  }).replaceAll('<TOKEN>', token || '<TOKEN>');
  if (!jsonBody || (!text.includes('{{') && !text.includes('<TOKEN>'))) return replace(text);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return replace(text);
  }
  const visit = (value) => {
    if (typeof value === 'string') return replace(value);
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return JSON.stringify(visit(parsed), null, 2);
}
