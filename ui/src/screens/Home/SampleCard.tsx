// The Home strip that offers the sample workspace (step S41). It only calls the callbacks it is given.
import { sampleStrings } from './strings.ts';

export function SampleCard({ present, busy, onStart, onRemove }: { present: boolean; busy: boolean; onStart: () => void; onRemove: () => void }) {
  return (
    <section className="sample-strip" aria-labelledby="sample-strip-title">
      <div className="sample-strip-text">
        <h2 id="sample-strip-title">{sampleStrings.stripTitle}</h2>
        <p>{sampleStrings.stripBody}</p>
      </div>
      <div className="sample-strip-actions">
        <button type="button" className="button button-primary" disabled={busy} onClick={onStart}>{present ? sampleStrings.continue : sampleStrings.open}</button>
        {present && <button type="button" className="button button-secondary" disabled={busy} onClick={onRemove}>{sampleStrings.remove}</button>}
      </div>
    </section>
  );
}
