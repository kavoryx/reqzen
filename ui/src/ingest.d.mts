export type InputKind = 'project-folder' | 'repo-url' | 'openapi' | 'graphql-sdl' | 'postman' | 'insomnia' | 'bruno' | 'har' | 'curl' | 'text';
export interface InputAlternative { kind: InputKind; confidence: number }
export interface InputClassification {
  kind: InputKind;
  confidence: number;
  preview: { title: string; lines: string[] };
  alternatives: InputAlternative[];
  ambiguous: boolean;
  warnings: string[];
  reasons: string[];
}
export const KINDS: readonly InputKind[];
export const LIMITS: Readonly<{ maxBytes: number; sniffChars: number; maxDepth: number; previewLines: number; previewChars: number }>;
export function classifyInput(input?: string | { text?: string; name?: string; size?: number }): InputClassification;
