import { useId } from 'react';
import type { ReactNode } from 'react';

// `settingId` marks the field as a Settings control (rendered as data-setting-id, see ui/src/settings/registry.ts).
// A field that holds a row of buttons (theme, accent, density) is a labelled group: wrapped in a <label>, the first button
// would take the whole field's text as its name.
export function Field({ label, children, hint, required = false, settingId, group = false }: { label: string; children: ReactNode; hint?: string; required?: boolean; settingId?: string; group?: boolean }) {
  const id = useId();
  const title = <span id={group ? id : undefined}>{label}{required && <span className="required-asterisk" aria-label="required"> *</span>}</span>;
  if (group) return <div className="field" role="group" aria-labelledby={id} data-setting-id={settingId}>{title}{children}{hint && <small>{hint}</small>}</div>;
  return <label className="field" data-setting-id={settingId}>{title}{children}{hint && <small>{hint}</small>}</label>;
}
