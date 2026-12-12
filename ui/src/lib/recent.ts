// Text for the Home "Continue where you left off" card. A piece that is not available is left out, never shown as a placeholder.
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const units: Array<[number, string]> = [[60, 'minute'], [3600, 'hour'], [86400, 'day'], [604800, 'week'], [2592000, 'month'], [31536000, 'year']];
  let chosen: [number, string] = units[0];
  for (const unit of units) if (seconds >= unit[0]) chosen = unit;
  const value = Math.floor(seconds / chosen[0]);
  return `${value} ${chosen[1]}${value === 1 ? '' : 's'} ago`;
}

function count(value: number | undefined, singular: string): string {
  return typeof value === 'number' && value >= 0 ? `${value} ${singular}${value === 1 ? '' : 's'}` : '';
}

export function describeRecent(input: { operationCount?: number; serviceCount?: number; createdAt?: string; environmentName?: string; now?: number }): { summary: string; activity: string } {
  const summary = [count(input.operationCount, 'API'), count(input.serviceCount, 'service')].filter(Boolean).join(' · ');
  const when = relativeTime(input.createdAt, input.now);
  const activity = [when ? `Added ${when}` : '', input.environmentName || ''].filter(Boolean).join(' · ');
  return { summary, activity };
}
