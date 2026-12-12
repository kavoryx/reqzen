// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { useEffect, useRef } from 'react';
import type { TextareaHTMLAttributes } from 'react';

export function AutoGrowTextarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${Math.min(240, Math.max(58, textarea.scrollHeight))}px`;
  }, [props.value]);
  return <textarea ref={ref} className={`auto-grow-textarea ${className}`.trim()} {...props} />;
}
