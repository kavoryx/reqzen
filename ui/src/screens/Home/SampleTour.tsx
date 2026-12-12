// The five-step sample tour (step S41). A slim strip above the status bar, so it never hides the sidebar or the request panel's controls.
// Steps are completed by real events (see tour.ts), so this only shows progress and hints.
import { isComplete, nextStep, TOUR_STEPS } from './tour.ts';
import type { TourState, TourStep } from './tour.ts';
import { sampleStrings, tourSteps } from './strings.ts';

export function SampleTour({ state, onShow, onHide, onReopen, onRemove }: {
  state: TourState; onShow: (step: TourStep) => void; onHide: () => void; onReopen: () => void; onRemove: () => void;
}) {
  if (state.dismissed) {
    return <button type="button" className="button button-secondary sample-tour-tab" onClick={onReopen}>{sampleStrings.show}</button>;
  }
  const current = nextStep(state);
  const finished = isComplete(state);
  return (
    <aside className="sample-tour" aria-label={sampleStrings.tourTitle}>
      <strong className="sample-tour-title">{sampleStrings.tourTitle} <span className="sample-tour-count">{state.done.length} of {TOUR_STEPS.length}</span></strong>
      <ol className="sample-tour-steps">
        {TOUR_STEPS.map((step) => {
          const done = state.done.includes(step);
          return (
            <li key={step} className={`${done ? 'done' : ''} ${step === current ? 'current' : ''}`} aria-current={step === current ? 'step' : undefined}>
              <span className="sample-tour-dot" aria-hidden="true" />
              <span className="sample-tour-sr">{tourSteps[step].title}{done ? ` — ${sampleStrings.doneWord}` : ''}</span>
            </li>
          );
        })}
      </ol>
      <div className="sample-tour-live" role="status" aria-live="polite">
        {finished ? <p>{sampleStrings.tourDone}</p> : current && <p><b>{tourSteps[current].title}.</b> {tourSteps[current].hint}</p>}
      </div>
      <div className="sample-tour-actions">
        {!finished && current && tourSteps[current].action && <button type="button" className="button button-secondary" onClick={() => onShow(current)}>{tourSteps[current].action}</button>}
        <button type="button" className="button button-secondary" onClick={onHide}>{sampleStrings.hide}</button>
        <button type="button" className="link-button" onClick={onRemove}>{sampleStrings.remove}</button>
      </div>
    </aside>
  );
}
