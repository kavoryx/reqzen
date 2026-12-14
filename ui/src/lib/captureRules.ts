/** The capture-rule form: what the person types, and what is sent to the main process to check and save. */
export interface CaptureRule {
  id: string;
  name: string;
  source: 'body' | 'header' | 'status';
  path?: string;
  header?: string;
  regex?: string;
  scope: 'run' | 'environment' | 'collection';
  secret: boolean;
  operationId: string;
}

export interface RuleDraft {
  name: string;
  source: CaptureRule['source'];
  path: string;
  header: string;
  regex: string;
  scope: CaptureRule['scope'];
  secret: boolean;
}

export function emptyRuleDraft(): RuleDraft {
  return { name: '', source: 'body', path: '', header: '', regex: '', scope: 'run', secret: false };
}

export function ruleInput(draft: RuleDraft, operationId: string) {
  return {
    name: draft.name.trim(),
    source: draft.source,
    scope: draft.scope,
    secret: draft.secret,
    operationId,
    ...(draft.source === 'body' ? { path: draft.path.trim(), regex: draft.regex } : {}),
    ...(draft.source === 'header' ? { header: draft.header.trim(), regex: draft.regex } : {}),
  };
}

const SCOPE_TEXT: Record<CaptureRule['scope'], string> = { run: 'this session', environment: 'this environment', collection: 'this collection' };

/** One plain sentence for the list of rules. Never includes a value. */
export function describeRule(rule: CaptureRule): string {
  const from = rule.source === 'status' ? 'the status code'
    : rule.source === 'header' ? `the ${rule.header || ''} header`
      : rule.path ? `body path ${rule.path}` : 'the body';
  const pattern = rule.regex ? `, pattern ${rule.regex}` : '';
  return `from ${from}${pattern}; kept for ${SCOPE_TEXT[rule.scope]}${rule.secret ? '; secret' : ''}`;
}
