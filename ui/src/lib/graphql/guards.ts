// The cost guards live in lib/graphql/guards.mjs so the main process, tests and UI share one implementation.
export { DEFAULT_THRESHOLDS, evaluateGuards, measureDocument, normalizeThresholds } from '../../../../lib/graphql/guards.mjs';
export type { DocumentMeasure, GuardThresholds, GuardWarning } from '../../../../lib/graphql/guards.mjs';
