// Capture rules and the dynamic-value preview (step S58). Rules, captured values and the preview all come from the main process;
// a secret captured value is never sent to this window, only its name and dots.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { Field } from '../../components/Field.tsx';
import { describeRule, emptyRuleDraft, ruleInput, type CaptureRule, type RuleDraft } from '../../lib/captureRules.ts';

interface CapturedValue { name: string; scope: string; secret: boolean; value: string }
interface PreviewItem { token: string; value: string; secret: boolean }
interface LastCaptures { names?: string[]; errors?: Array<{ name: string; error: string }> }

export function CapturePanel({ operationId, environmentId, previewInput, lastCaptures }: {
  operationId: string;
  environmentId: string;
  previewInput: () => { url: string; headers: Record<string, string>; body: unknown };
  lastCaptures?: LastCaptures | null;
}) {
  const [rules, setRules] = useState<CaptureRule[]>([]);
  const [values, setValues] = useState<CapturedValue[]>([]);
  const [draft, setDraft] = useState<RuleDraft>(emptyRuleDraft());
  const [problems, setProblems] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ items: PreviewItem[]; problems: string[] } | null>(null);

  const reload = useCallback(async () => {
    try {
      setRules(arrayOf<CaptureRule>(record(await api.listCaptureRules()).rules));
      setValues(arrayOf<CapturedValue>(record(await api.listCapturedValues({ environmentId })).values));
    } catch (error) {
      setProblems([errorMessage(error)]);
    }
  }, [environmentId]);
  useEffect(() => { void reload(); }, [reload, lastCaptures]);

  const mine = rules.filter((rule) => rule.operationId === operationId);
  const set = (patch: Partial<RuleDraft>) => setDraft((current) => ({ ...current, ...patch }));

  async function save() {
    const result = record(await api.saveCaptureRule(ruleInput(draft, operationId)));
    if (result.ok === true) { setDraft(emptyRuleDraft()); setProblems([]); await reload(); }
    else setProblems(arrayOf<string>(result.problems));
  }
  async function remove(id: string) { await api.deleteCaptureRule(id); await reload(); }
  async function forget() { await api.clearCapturedValues(); await reload(); }
  async function showPreview() {
    const input = previewInput();
    const result = record(await api.previewRunValues({ ...input, environmentId }));
    setPreview({ items: arrayOf<PreviewItem>(result.items), problems: arrayOf<string>(result.problems) });
  }

  return (
    <details className="capture-panel">
      <summary>Captures and dynamic values{mine.length > 0 ? ` · ${mine.length}` : ''}</summary>
      <div className="capture-body">
        <p className="capture-hint">
          Type <code>{'{{$uuid}}'}</code>, <code>{'{{$timestamp}}'}</code>, <code>{'{{$isoDate}}'}</code>, <code>{'{{$randomInt(1,10)}}'}</code>,
          {' '}<code>{'{{$randomString(8)}}'}</code> or <code>{'{{$env.NAME}}'}</code> in the address, headers or body. A captured value is used as <code>{'{{$capture.NAME}}'}</code>.
        </p>
        {lastCaptures && ((lastCaptures.names || []).length > 0 || (lastCaptures.errors || []).length > 0) && (
          <div className="capture-last" role="status">
            {(lastCaptures.names || []).length > 0 && <p>Captured from the last response: {(lastCaptures.names || []).join(', ')}.</p>}
            {(lastCaptures.errors || []).map((item) => <p key={item.name} className="capture-error">{item.name}: {item.error}</p>)}
          </div>
        )}
        <h4>Rules for this request</h4>
        {mine.length === 0 ? <p className="capture-hint">No capture rules yet.</p> : (
          <ul className="capture-list" aria-label="Capture rules for this request">
            {mine.map((rule) => (
              <li key={rule.id}>
                <span><strong>{rule.name}</strong> — {describeRule(rule)}</span>
                <Button type="button" variant="quiet" onClick={() => { void remove(rule.id); }} aria-label={`Delete capture ${rule.name}`}>Delete</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="capture-form" role="group" aria-label="Add a capture rule">
          <Field label="Name"><input value={draft.name} onChange={(event) => set({ name: event.target.value })} placeholder="orderId" spellCheck={false} /></Field>
          <Field label="Take it from">
            <select value={draft.source} onChange={(event) => set({ source: event.target.value as RuleDraft['source'] })}>
              <option value="body">Response body</option><option value="header">Response header</option><option value="status">Status code</option>
            </select>
          </Field>
          {draft.source === 'body' && <Field label="Path in the JSON body" hint="For example data.items[0].id"><input value={draft.path} onChange={(event) => set({ path: event.target.value })} spellCheck={false} /></Field>}
          {draft.source === 'header' && <Field label="Header name"><input value={draft.header} onChange={(event) => set({ header: event.target.value })} placeholder="Location" spellCheck={false} /></Field>}
          {draft.source !== 'status' && <Field label="Pattern (optional)" hint="The first group in brackets is used."><input value={draft.regex} onChange={(event) => set({ regex: event.target.value })} spellCheck={false} /></Field>}
          <Field label="Keep it for">
            <select aria-label="Capture scope" value={draft.scope} onChange={(event) => set({ scope: event.target.value as RuleDraft['scope'] })}>
              <option value="run">This session</option><option value="environment">This environment</option><option value="collection">This collection</option>
            </select>
          </Field>
          <label className="capture-secret"><input type="checkbox" checked={draft.secret} onChange={(event) => set({ secret: event.target.checked })} /> This is a secret (kept encrypted and shown as dots)</label>
          {problems.length > 0 && <div className="problem-list" role="alert">{problems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
          <Button type="button" onClick={() => { void save(); }}>Save capture rule</Button>
        </div>
        <h4>Captured in this environment</h4>
        {values.length === 0 ? <p className="capture-hint">Nothing captured yet. Send a request that has a capture rule.</p> : (
          <ul className="capture-list" aria-label="Captured values">
            {values.map((item) => <li key={item.name}><span><code>{`{{$capture.${item.name}}}`}</code> = <span className="capture-value">{item.value}</span></span></li>)}
          </ul>
        )}
        {values.length > 0 && <Button type="button" variant="quiet" onClick={() => { void forget(); }}>Forget captured values</Button>}
        <h4>Preview</h4>
        <Button type="button" onClick={() => { void showPreview(); }}>Show resolved values</Button>
        {preview && (
          <div className="capture-preview" role="status">
            {preview.problems.map((problem) => <p key={problem} className="capture-error">{problem}</p>)}
            {preview.problems.length === 0 && preview.items.length === 0 && <p className="capture-hint">This request has no dynamic or captured values.</p>}
            {preview.items.length > 0 && <ul className="capture-list" aria-label="Resolved values">{preview.items.map((item, index) => <li key={`${item.token}-${index}`}><code>{item.token}</code> → <span className="capture-value">{item.value}</span></li>)}</ul>}
            <p className="capture-hint">Random values are drawn again each time you send, unless a seed is set.</p>
          </div>
        )}
      </div>
    </details>
  );
}
