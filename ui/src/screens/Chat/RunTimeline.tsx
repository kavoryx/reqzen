import { FlowSave } from './FlowSave.tsx';
import type { FlowInput, RunStep } from './types.ts';

const LABEL: Record<RunStep['status'], string> = { pending: 'Waiting', running: 'Running', ok: 'Done', failed: 'Failed', skipped: 'Skipped' };

// One row per step, status in words as well as colour. Finished steps can be opened in the Request Builder with their stored
// inputs and response; opening never sends anything.
export function RunTimeline({ steps, stateName, error, result, busy, onOpen, onClose, flow }: { steps: RunStep[]; stateName: string; error: string; result?: { text: string; usedModel: boolean; note?: string } | null; busy: boolean; onOpen: (stepId: string) => void; onClose: () => void; flow?: { can: boolean; inputs: FlowInput[]; error: string; onSave: (name: string, parameterize: Array<{ stepId: string; input: string }>) => void } }) {
  const finished = stateName === 'done' || stateName === 'step-failed';
  return (
    <div className="chat-card" role="group" aria-labelledby="chat-run-title">
      <h3 id="chat-run-title" tabIndex={-1} data-chat-focus>{stateName === 'done' ? 'Finished' : stateName === 'step-failed' ? 'Stopped' : 'Running'}</h3>
      <ol className="chat-timeline" aria-label="Run progress">
        {steps.map((step) => (
          <li key={step.id} className={`chat-run-step chat-run-${step.status}`}>
            <span className="chat-run-label"><strong>{step.id}</strong> <code>{step.operationId}</code></span>
            <span className="chat-run-status">{LABEL[step.status]}{step.httpStatus != null ? ` · HTTP ${step.httpStatus}` : ''}</span>
            {step.stored && <button type="button" className="link-button" disabled={busy} onClick={() => onOpen(step.id)} aria-label={`Open step ${step.id} in the Request Builder`}>Open in Request Builder</button>}
          </li>
        ))}
      </ol>
      {error && <p className="chat-error" role="alert">{error}</p>}
      {result && <p className="chat-summary" role="status">{result.text}{result.note ? ` (${result.note})` : ''}</p>}
      {finished && flow && flow.can && <FlowSave inputs={flow.inputs} busy={busy} error={flow.error} onSave={flow.onSave} />}
      {finished && <div className="chat-actions"><button type="button" className="button button-secondary" onClick={onClose}>{stateName === 'done' ? 'New request' : 'Close'}</button></div>}
    </div>
  );
}
