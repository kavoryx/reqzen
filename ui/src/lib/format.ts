// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function prettyXml(value: string): string | null {
  const documentNode = new DOMParser().parseFromString(value, 'application/xml');
  if (documentNode.querySelector('parsererror')) return null;
  const serialized = new XMLSerializer().serializeToString(documentNode);
  const compact = serialized.replace(/>\s+</g, '><').trim();
  const tokens = compact.replace(/(>)(<)(\/*)/g, '$1\n$2$3').split('\n');
  let depth = 0;
  return tokens.map((token) => {
    if (/^<\//.test(token)) depth = Math.max(0, depth - 1);
    const line = `${'  '.repeat(depth)}${token}`;
    if (/^<[^!?/][^>]*[^/]?>$/.test(token) && !/^<[^>]+>.*<\/[^>]+>$/.test(token)) depth += 1;
    return line;
  }).join('\n');
}

export function jsonProperties(value: unknown): { items: Array<{ path: string; value: unknown; segments: string[] }>; limited: boolean } {
  const items: Array<{ path: string; value: unknown; segments: string[] }> = [];
  const pending: Array<{ value: unknown; segments: string[] }> = [{ value, segments: [] }];
  let visited = 0;
  let limited = false;
  while (pending.length && items.length < 500 && visited < 10000) {
    const current = pending.pop()!;
    visited += 1;
    if (current.value !== null && typeof current.value === 'object') {
      const entries = Object.entries(current.value);
      const allowed = Math.min(entries.length, Math.max(0, 10000 - visited - pending.length));
      if (allowed < entries.length) limited = true;
      for (let index = allowed - 1; index >= 0; index -= 1) {
        const [key, child] = entries[index];
        pending.push({ value: child, segments: [...current.segments, key] });
      }
    } else if (current.segments.length) {
      items.push({ path: current.segments.join('.'), value: current.value, segments: current.segments });
    }
  }
  return { items, limited: limited || pending.length > 0 };
}

export function setJsonProperty(body: string, path: string, value: unknown): string | null {
  try {
    const document = JSON.parse(body);
    const keys = path.split('.').filter(Boolean);
    if (keys.length === 0 || keys.some((key) => ['__proto__', 'prototype', 'constructor'].includes(key))) return null;
    let cursor = document;
    for (const key of keys.slice(0, -1)) {
      if (!cursor || typeof cursor !== 'object') return null;
      if (Array.isArray(cursor) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= cursor.length)) return null;
      if (!Object.hasOwn(cursor, key)) cursor[key] = {};
      cursor = cursor[key];
    }
    const last = keys[keys.length - 1];
    if (!cursor || typeof cursor !== 'object') return null;
    if (Array.isArray(cursor) && (!/^(0|[1-9]\d*)$/.test(last) || Number(last) >= cursor.length)) return null;
    cursor[last] = value;
    return JSON.stringify(document, null, 2);
  } catch {
    return null;
  }
}

export function xmlProperties(value: string): Array<{ path: string; value: string }> {
  const parsed = new DOMParser().parseFromString(value, 'application/xml');
  if (parsed.querySelector('parsererror')) return [];
  const items: Array<{ path: string; value: string }> = [];
  const visit = (element: Element, path: string) => {
    if (items.length >= 500) return;
    const children = Array.from(element.children);
    if (children.length === 0) {
      items.push({ path, value: element.textContent || '' });
      return;
    }
    children.forEach((child, index) => visit(child, `${path}.${child.tagName}[${index + 1}]`));
  };
  if (parsed.documentElement) visit(parsed.documentElement, parsed.documentElement.tagName);
  return items;
}
