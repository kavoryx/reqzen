// Constants moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { ApiFieldDefinition } from '../types/api.ts';

export const defaultApiFields: ApiFieldDefinition[] = [
  { kind: 'operation', key: 'httpMethod', label: 'Method', visible: true },
  { kind: 'operation', key: 'pathTemplate', label: 'Path', visible: true },
  { kind: 'operation', key: 'serviceName', label: 'Service', visible: true },
  { kind: 'operation', key: 'summary', label: 'Summary', visible: true },
  { kind: 'operation', key: 'contractVersion', label: 'Version', visible: true },
];
