export interface DocumentMeasure { depth: number; fields: number; aliases: number; operations: number; readable: boolean }
export interface GuardThresholds { depth: number; fields: number; aliases: number }
export interface GuardWarning { id: 'depth' | 'fields' | 'aliases'; message: string; value: number; limit: number }
export const DEFAULT_THRESHOLDS: Readonly<GuardThresholds>;
export function measureDocument(query: string): DocumentMeasure;
export function normalizeThresholds(input?: Partial<Record<keyof GuardThresholds, unknown>> | null): GuardThresholds;
export function evaluateGuards(measure: DocumentMeasure, thresholds?: Partial<Record<keyof GuardThresholds, unknown>> | null): GuardWarning[];
