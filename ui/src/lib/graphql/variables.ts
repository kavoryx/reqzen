// Argument values for the GraphQL builder (step S27): form state <-> typed variables, with validation.
// The form keeps plain strings for scalars (so half-typed numbers do not vanish); coerce() turns them into typed values.
import type { GraphqlSchema } from '../../types/api.ts';

export interface TypeRef { name: string; list: boolean; itemNonNull: boolean; nonNull: boolean }

export type FormValue = string | FormValue[] | { [field: string]: FormValue };

export interface ArgumentSpec { name: string; typeRef: string; required: boolean; default?: string | null; description?: string }

export interface ValueError { path: string; message: string }

const ISO_8601 = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const INTEGER = /^-?\d+$/;
const JSON_SCALARS = new Set(['Object', 'JSON', 'Map', 'Any']);
const BUILT_IN = new Set(['String', 'ID', 'Int', 'Float', 'Boolean']);

export function parseTypeRef(ref: string): TypeRef {
  const text = String(ref || '').trim();
  const nonNull = text.endsWith('!');
  const body = nonNull ? text.slice(0, -1) : text;
  if (body.startsWith('[')) {
    const inner = body.replace(/^\[+/, '').replace(/\]+$/, '');
    return { name: inner.replace(/!$/, ''), list: true, itemNonNull: inner.endsWith('!'), nonNull };
  }
  return { name: body, list: false, itemNonNull: false, nonNull };
}

/** Whether a custom scalar should be edited as JSON (Object, JSON, Map). */
export const isJsonScalar = (name: string): boolean => JSON_SCALARS.has(name);

/** An empty form value for a type: '' for scalars and enums, [] for lists, an object of empty fields for input types. */
export function emptyValue(schema: GraphqlSchema | null, typeRef: string, depth = 0): FormValue {
  const ref = parseTypeRef(typeRef);
  if (ref.list) return [];
  const def = schema?.types[ref.name];
  if (def?.kind === 'input' && depth < 4) return Object.fromEntries((def.fields || []).map((f) => [f.name, emptyValue(schema, f.typeRef, depth + 1)]));
  return '';
}

/** The default written in the schema (raw text such as `false`, `20`, `"x"`, `ASC`, `[]`) as a form value, or null when there is none. */
export function defaultFormValue(raw: string | null | undefined): FormValue | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text === '' || text === 'null') return null;
  if (/^".*"$/.test(text)) { try { return JSON.parse(text) as string; } catch { return text.slice(1, -1); } }
  if (text.startsWith('[') || text.startsWith('{')) { try { return toFormValue(JSON.parse(text)); } catch { return text; } }
  return text;
}

/** Typed value -> form value (numbers and booleans become text). */
export function toFormValue(value: unknown): FormValue {
  if (Array.isArray(value)) return value.map(toFormValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toFormValue(v)]));
  if (value === null || value === undefined) return '';
  return String(value);
}

const isEmpty = (value: FormValue | undefined): boolean => {
  if (value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.every(isEmpty);
  return Object.values(value).every(isEmpty);
};

// A real calendar date (V8 would roll 2026-02-30 over to March, so the day is checked by hand).
function validDate(text: string): boolean {
  if (!ISO_8601.test(text)) return false;
  const [y, m, d] = text.slice(0, 10).split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return false;
  const time = /[T ](\d{2}):(\d{2})/.exec(text);
  return !time || (Number(time[1]) < 24 && Number(time[2]) < 60);
}

function coerceScalar(name: string, text: string, path: string): { value?: unknown; error?: ValueError } {
  const t = text.trim();
  const fail = (message: string) => ({ error: { path, message } });
  if (name === 'Int' || name === 'Long' || name === 'Short' || name === 'BigInteger') {
    if (!INTEGER.test(t)) return fail('Enter a whole number.');
    const n = Number(t);
    if (name === 'Int' && (n > 2147483647 || n < -2147483648)) return fail('Int values must fit in 32 bits.');
    return { value: n };
  }
  if (name === 'Float' || name === 'BigDecimal') { const n = Number(t); return Number.isFinite(n) && t !== '' ? { value: n } : fail('Enter a number.'); }
  if (name === 'Boolean') return t === 'true' ? { value: true } : t === 'false' ? { value: false } : fail('Choose true or false.');
  if (name === 'DateTime' || name === 'Date' || name === 'Instant' || name === 'LocalDateTime') return validDate(t) ? { value: t } : fail('Use an ISO-8601 date, for example 2026-01-31T10:00:00Z.');
  if (isJsonScalar(name)) { try { return { value: JSON.parse(t) }; } catch { return fail('Enter valid JSON.'); } }
  return { value: text };
}

/** Form value -> typed value. Returns value undefined when the field is unset. Errors are collected, never thrown. */
export function coerce(schema: GraphqlSchema | null, typeRef: string, form: FormValue | undefined, path: string, errors: ValueError[], depth = 0): unknown {
  const ref = parseTypeRef(typeRef);
  if (ref.list) {
    const items = Array.isArray(form) ? form : typeof form === 'string' && form.trim() !== '' ? [form] : [];
    const out: unknown[] = [];
    items.forEach((item, i) => {
      if (isEmpty(item)) return;
      const v = coerce(schema, ref.itemNonNull ? `${ref.name}!` : ref.name, item, `${path}[${i}]`, errors, depth + 1);
      if (v !== undefined) out.push(v);
    });
    return out.length > 0 ? out : undefined;
  }
  const def = schema?.types[ref.name];
  if (def?.kind === 'input' && depth < 6) {
    const obj = form && typeof form === 'object' && !Array.isArray(form) ? form : {};
    const out: Record<string, unknown> = {};
    for (const field of def.fields || []) {
      const fieldRef = parseTypeRef(field.typeRef);
      const v = coerce(schema, field.typeRef, obj[field.name], `${path}.${field.name}`, errors, depth + 1);
      if (v !== undefined) out[field.name] = v;
      else if (fieldRef.nonNull && field.default === undefined && !fieldRef.list) errors.push({ path: `${path}.${field.name}`, message: 'This field is required.' });
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (typeof form !== 'string') return undefined;
  if (form.trim() === '') return undefined;
  if (def?.kind === 'enum') {
    if (!(def.values || []).includes(form.trim())) { errors.push({ path, message: `Choose one of ${(def.values || []).join(', ')}.` }); return undefined; }
    return form.trim();
  }
  const result = coerceScalar(ref.name, form, path);
  if (result.error) { errors.push(result.error); return undefined; }
  return result.value;
}

export interface ArgumentsResult { variables: Record<string, unknown>; errors: ValueError[] }

/** All arguments of an operation: typed variables (set ones only) plus errors for bad values and missing required arguments. */
export function variablesFromForm(schema: GraphqlSchema | null, args: ArgumentSpec[], form: Record<string, FormValue>): ArgumentsResult {
  const variables: Record<string, unknown> = {};
  const errors: ValueError[] = [];
  for (const arg of args) {
    const before = errors.length;
    const value = coerce(schema, arg.typeRef, form[arg.name], arg.name, errors);
    if (value !== undefined) variables[arg.name] = value;
    else if (arg.required && errors.length === before) errors.push({ path: arg.name, message: 'This argument is required.' });
  }
  return { variables, errors };
}

/** Variables JSON -> form state (the other direction of the sync). Unknown keys are reported, not dropped silently. */
export function formFromVariables(schema: GraphqlSchema | null, args: ArgumentSpec[], variables: Record<string, unknown>): { form: Record<string, FormValue>; unknown: string[] } {
  const form: Record<string, FormValue> = {};
  for (const arg of args) form[arg.name] = arg.name in variables ? toFormValue(variables[arg.name]) : emptyValue(schema, arg.typeRef);
  return { form, unknown: Object.keys(variables).filter((k) => !args.some((a) => a.name === k)) };
}

/** The starting form: schema defaults filled in (and labelled by the UI), everything else empty. */
export function initialForm(schema: GraphqlSchema | null, args: ArgumentSpec[]): Record<string, FormValue> {
  const form: Record<string, FormValue> = {};
  for (const arg of args) {
    const preset = defaultFormValue(arg.default);
    form[arg.name] = preset ?? emptyValue(schema, arg.typeRef);
  }
  return form;
}

export const isBuiltInScalar = (name: string): boolean => BUILT_IN.has(name);
