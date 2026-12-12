// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import type { OverflowPreviewState } from '../types/ui.ts';
import { useEffect, useRef, useState } from 'react';

export function FullTextPreview() {
  const [preview, setPreview] = useState<OverflowPreviewState>(null);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    const clearHideTimer = () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
    };
    const valueFor = (element: HTMLElement) => {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value;
      if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.textContent || '';
      return element.textContent || element.getAttribute('title') || '';
    };
    const show = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.closest('.full-text-preview')) return;
      if (target instanceof HTMLInputElement && target.type === 'password') return;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
        || target.isContentEditable) return;
      const element = target.matches('code, small, strong, span, p, label')
        ? target
        : target.closest<HTMLElement>('code, small, strong, span, p, label');
      if (!element) return;
      const style = window.getComputedStyle(element);
      const hasValueOverflow = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
        : style.overflowX === 'hidden' || style.overflowY === 'hidden'
          ? element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
          : false;
      if (!hasValueOverflow) return;
      const text = valueFor(element).trim();
      if (!text) return;
      clearHideTimer();
      const rect = element.getBoundingClientRect();
      const width = Math.min(520, Math.max(240, Math.round(rect.width)), window.innerWidth - 24);
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left));
      const top = rect.bottom + 8 + 220 <= window.innerHeight ? rect.bottom + 8 : Math.max(12, rect.top - 228);
      setPreview({ text, left, top, width });
    };
    const hide = () => {
      clearHideTimer();
      hideTimer.current = window.setTimeout(() => setPreview(null), 120);
    };
    document.addEventListener('mouseover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('mouseout', hide);
    document.addEventListener('focusout', hide);
    return () => {
      clearHideTimer();
      document.removeEventListener('mouseover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('mouseout', hide);
      document.removeEventListener('focusout', hide);
    };
  }, []);

  if (!preview) return null;
  return (
    <div
      className="full-text-preview"
      role="tooltip"
      style={{ left: preview.left, top: preview.top, width: preview.width }}
      onMouseEnter={() => {
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
          hideTimer.current = null;
        }
      }}
      onMouseLeave={() => setPreview(null)}
    >
      {preview.text}
    </div>
  );
}
