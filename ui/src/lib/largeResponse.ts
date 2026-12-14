/** What the response panel shows for a response too large to hold whole: its first and last part. */
export interface LargeResponse {
  id: string;
  totalBytes: number;
  previewBytes: number;
  tail: string;
}

export function readLargeResponse(result: unknown): LargeResponse | null {
  const large = (result as { large?: Partial<LargeResponse> } | null | undefined)?.large;
  if (!large || typeof large.id !== 'string' || typeof large.totalBytes !== 'number' || typeof large.tail !== 'string') return null;
  return { id: large.id, totalBytes: large.totalBytes, previewBytes: typeof large.previewBytes === 'number' ? large.previewBytes : 0, tail: large.tail };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The first part, a clear gap marker, then the last part. */
export function largePreviewText(head: string, large: LargeResponse): string {
  const shown = new TextEncoder().encode(head).length + new TextEncoder().encode(large.tail).length;
  const hidden = Math.max(0, large.totalBytes - shown);
  return `${head}\n\n… ${formatBytes(hidden)} not shown. Use Save to file to get the whole response. …\n\n${large.tail}`;
}

export function largeNotice(large: LargeResponse): string {
  return `Large response (${formatBytes(large.totalBytes)}). Showing the first and last ${formatBytes(large.previewBytes)}.`;
}
