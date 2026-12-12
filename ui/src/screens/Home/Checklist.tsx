// Getting-started checklist card (step S42). Presentational: the state and the events live in App.
import { CHECKLIST_TASKS } from './checklist.ts';
import { Icon } from '../../components/Icon/index.tsx';
import type { ChecklistState } from './checklist.ts';
import { checklistTasks, homeStrings } from './strings.ts';

export function Checklist({ state, onDismiss }: { state: ChecklistState; onDismiss: () => void }) {
  const total = CHECKLIST_TASKS.length;
  const done = state.done.length;
  return (
    <section className="checklist" aria-labelledby="checklist-title">
      <header>
        <h2 id="checklist-title">{homeStrings.checklistTitle} <span className="checklist-count">{homeStrings.checklistProgress(done, total)}</span></h2>
        <button type="button" className="link-button" onClick={onDismiss}>{homeStrings.checklistDismiss}</button>
      </header>
      <progress className="checklist-bar" max={total} value={done} aria-label={homeStrings.checklistProgress(done, total)} />
      <ul className="checklist-tasks">
        {CHECKLIST_TASKS.map((name) => {
          const isDone = state.done.includes(name);
          return (
            <li key={name} className={isDone ? 'done' : ''}>
              <span className="checklist-mark" aria-hidden="true"><Icon name={isDone ? 'check-circle' : 'circle'} /></span>
              <span><strong>{checklistTasks[name].title}</strong><small>{isDone ? ' · done' : ` · ${checklistTasks[name].hint}`}</small></span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
