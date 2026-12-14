// Reads a dropped or chosen file for the ask bar. The file is untrusted: it is read only as text, never run, and only when small.
import { LIMITS } from '../../ingest.mjs';

export interface AskInput { text: string; name: string; size: number; note?: 'binary' | 'too-large' | 'folder' }
export const emptyInput: AskInput = { text: '', name: '', size: 0 };

export async function readDropped(file: Pick<File, 'name' | 'size' | 'slice'>): Promise<AskInput> {
  const name = String(file.name || '').slice(0, 260);
  const size = Number.isFinite(file.size) ? file.size : 0;
  if (size > LIMITS.maxBytes) return { text: '', name, size, note: 'too-large' };
  const text = await file.slice(0, LIMITS.maxBytes).text();
  if (text.slice(0, 1024).includes('\u0000')) return { text: '', name, size, note: 'binary' };
  return { text, name, size };
}

export const folderInput = (name: string): AskInput => ({ text: '', name: String(name || '').slice(0, 260), size: 0, note: 'folder' });
