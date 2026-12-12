// Whole-window drop target for the Home screen (step S40). It only shows while files are dragged over the window and it never
// uploads or runs what is dropped; the file goes to the ask bar as text to inspect. A keyboard user has the "Choose a file…" button.
import { useEffect, useRef, useState } from 'react';
import { askStrings } from './strings.ts';
import { folderInput, readDropped } from './readDropped.ts';
import type { AskInput } from './readDropped.ts';

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types || []).includes('Files');

export async function inputsFromDrop(data: DataTransfer): Promise<AskInput | null> {
  const first = data.items && data.items.length ? data.items[0] : null;
  const entry = first && typeof first.webkitGetAsEntry === 'function' ? first.webkitGetAsEntry() : null;
  if (entry && entry.isDirectory) return folderInput(entry.name);
  const file = data.files && data.files[0];
  return file ? readDropped(file) : null;
}

export function DropOverlay({ onInput, disabled = false }: { onInput: (input: AskInput) => void; disabled?: boolean }) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    if (disabled) return undefined;
    const enter = (event: DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); depth.current += 1; setActive(true); };
    const over = (event: DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; };
    const leave = (event: DragEvent) => { if (!hasFiles(event)) return; depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setActive(false); };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault(); depth.current = 0; setActive(false);
      if (event.dataTransfer) void inputsFromDrop(event.dataTransfer).then((input) => { if (input) onInput(input); });
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, [disabled, onInput]);
  if (!active) return null;
  return (
    <div className="drop-overlay" aria-hidden="true">
      <div className="drop-box"><strong>{askStrings.dropTitle}</strong><span>{askStrings.dropBody}</span></div>
    </div>
  );
}
