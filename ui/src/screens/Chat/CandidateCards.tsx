import type { ChoiceGoal } from './types.ts';

// One labelled list per goal. Score is text as well as a bar, so it never depends on colour. Arrow keys move between options.
export function CandidateCards({ goals, error, busy, onChoose, onChange }: { goals: ChoiceGoal[]; error: string; busy: boolean; onChoose: (goalId: string, operationId: string) => void; onChange: (goalId: string) => void }) {
  return (
    <div className="chat-card" role="group" aria-labelledby="chat-choice-title">
      <h3 id="chat-choice-title" tabIndex={-1} data-chat-focus>Choose an API</h3>
      {error && <p className="chat-error" role="alert">{error}</p>}
      {goals.map((goal) => (
        <fieldset key={goal.id} className="chat-goal" disabled={busy}>
          <legend>{goal.text}</legend>
          {goal.chosen ? (
            <p className="chat-chosen">Chosen: <code>{goal.chosen}</code> <button type="button" className="link-button" onClick={() => onChange(goal.id)}>Change</button></p>
          ) : (
            <ul className="chat-candidates" role="radiogroup" aria-label={`APIs for: ${goal.text}`}>
              {goal.candidates.map((c, index) => (
                <li key={c.operationId} className="chat-candidate">
                  <label>
                    <input
                      type="radio"
                      name={`choice-${goal.id}`}
                      value={c.operationId}
                      defaultChecked={false}
                      onKeyDown={(event) => {
                        const items = Array.from(event.currentTarget.closest('ul')?.querySelectorAll<HTMLInputElement>('input[type=radio]') || []);
                        const at = items.indexOf(event.currentTarget);
                        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); items[(at + 1) % items.length]?.focus(); }
                        if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
                      }}
                    />
                    <span className="chat-candidate-body">
                      <span className="chat-candidate-head">
                        <span className={`method method-${c.method.toLowerCase()}`}>{c.method || 'API'}</span>
                        <code>{c.path || c.operationId}</code>
                        {index === 0 && <span className="chat-best">Best match</span>}
                      </span>
                      <span className="chat-candidate-summary">{c.label}{c.service ? ` · ${c.service}` : ''}</span>
                      <span className="chat-score" aria-label={`Match score ${c.scorePct} percent`}>
                        <span className="chat-bar" aria-hidden="true"><span style={{ width: `${Math.max(2, Math.min(100, c.scorePct))}%` }} /></span>
                        <span>{c.scorePct}% match</span>
                      </span>
                      {c.why.length > 0 && <ul className="chat-chips" aria-label="Why this matches">{c.why.map((w) => <li key={w}>{w}</li>)}</ul>}
                      {c.warnings.length > 0 && <ul className="chat-chips chat-warnings" aria-label="Warnings">{c.warnings.map((w) => <li key={w}>Warning: {w}</li>)}</ul>}
                    </span>
                  </label>
                  <button type="button" className="button button-secondary" onClick={() => onChoose(goal.id, c.operationId)} aria-label={`Choose ${c.method} ${c.path || c.operationId} for ${goal.text}`}>Choose</button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      ))}
    </div>
  );
}
