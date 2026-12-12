// The document generator lives in lib/graphql/document.mjs so the main process, tests and UI share one implementation.
export { buildDocument, pascalCase } from '../../../../lib/graphql/document.mjs';
export type { BuiltDocument, DocumentArgument, DocumentInput, SelectionField } from '../../../../lib/graphql/document.mjs';
