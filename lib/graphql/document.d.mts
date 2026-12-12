export interface DocumentArgument { name: string; typeRef: string; value?: unknown; required?: boolean; hasDefault?: boolean }
export interface SelectionField { name: string; children?: SelectionField[]; composite?: boolean }
export interface DocumentInput { operationType: 'query' | 'mutation' | 'subscription'; field: string; args: DocumentArgument[]; selection: SelectionField[]; operationName?: string; includeTypename?: boolean }
export interface BuiltDocument { query: string; variables: Record<string, unknown>; operationName: string; problems: string[] }
export function buildDocument(input: DocumentInput): BuiltDocument;
export function pascalCase(value: string): string;
export interface DocumentContext { schema: { types: Record<string, { kind: string; fields?: { name: string; type: string; nonNull?: boolean; default?: string; args?: { name: string; nonNull?: boolean; default?: string }[] }[] }> }; root: { type: string; field: string; returnType: string; arguments: { name: string; typeRef?: string; required?: boolean }[] } }
export function validateDocument(query: string, context: DocumentContext): string[];
