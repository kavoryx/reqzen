// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import { arrayOf, record } from '../bridge.ts';

export function resultError(value: unknown): string | null {
  const result = record(value);
  const problems = arrayOf<unknown>(result.problems).filter((problem): problem is string => typeof problem === 'string');
  if (problems.length) return problems.join(' ');
  if (typeof result.problem === 'string' && result.problem) return result.problem;
  if (result.ok === false) return 'The action could not be completed.';
  return null;
}

export function requestResultFailed(value: unknown): boolean {
  const result = record(value);
  return resultError(value) !== null || (typeof result.status === 'number' && result.status >= 400);
}
