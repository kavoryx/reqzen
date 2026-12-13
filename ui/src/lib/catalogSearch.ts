// The catalog search, moved out of App.tsx (step S69) so the app and the benchmarks run the same code. Behaviour is unchanged.
import { graphqlSearchText, kindLabel } from './graphqlCatalog.ts';
import { combinedSearchScore, matchesApiSearchIntent, prepareApiSearchCandidate, scoreApiSearch } from '../apiSearch.mjs';
import type { CustomFieldDefinition, Operation } from '../types/api.ts';
import type { SearchOptions } from '../apiSearch.d.mts';

export interface SearchCandidate {
  id: string; method: string; path: string; summary: string; description: string; service: string; version: string; metadata: string;
}

/** One searchable record per operation. Built once per catalog, not per keystroke. */
export function buildSearchCandidates(operations: Operation[], definitions: CustomFieldDefinition[] = []): SearchCandidate[] {
  return operations.map((operation) => {
    let metadata = graphqlSearchText(operation);
    for (const field of definitions) {
      const value = operation.customFields?.[field.key];
      if (value) metadata += `${metadata ? ' ' : ''}${field.label} ${value}`;
    }
    return {
      id: operation.operationId,
      method: kindLabel(operation),
      path: operation.pathTemplate,
      summary: operation.summary || '',
      description: operation.description || '',
      service: operation.serviceName,
      version: operation.contractVersion || '',
      metadata,
    };
  });
}

const haystacks = new WeakMap<Operation, { fields: unknown; text: string }>();

/** The lower-cased text a plain substring search looks in, built once per operation. */
function haystack(operation: Operation): string {
  const hit = haystacks.get(operation);
  if (hit && hit.fields === operation.customFields) return hit.text;
  const text = [
    operation.httpMethod,
    operation.pathTemplate,
    operation.summary,
    operation.description,
    operation.serviceName,
    operation.contractVersion,
    graphqlSearchText(operation),
    ...Object.values(operation.customFields || {}),
  ].join(' ').toLowerCase();
  haystacks.set(operation, { fields: operation.customFields, text });
  return text;
}


/** Operations matching `search`, best first. `aiSearchIds` are the operation ids the AI search ranked, best first. */
export function searchOperations(
  operations: Operation[], candidates: SearchCandidate[], search: string, options: SearchOptions | undefined, aiSearchIds: string[] = [],
): Operation[] {
  const normalized = search.trim();
  const apiTerms = normalized.toLowerCase().split(/\s+/).filter(Boolean);
  const aiRank = new Map(aiSearchIds.map((id, index) => [id, index]));
  return operations.map((operation, index) => ({
    operation,
    index,
    score: normalized ? scoreApiSearch(normalized, candidates[index], options) : 0,
    directMatch: apiTerms.every((term) => haystack(operation).includes(term)),
  })).filter(({ operation, index, score, directMatch }) => {
    const allowedByAi = aiRank.has(operation.operationId)
      && matchesApiSearchIntent(normalized, candidates[index], options);
    return !normalized || directMatch || score > 0 || allowedByAi;
  }).sort((left, right) => {
    const leftRank = aiRank.get(left.operation.operationId);
    const rightRank = aiRank.get(right.operation.operationId);
    const rightScore = combinedSearchScore(right.score + (right.directMatch ? 1 : 0), rightRank);
    const leftScore = combinedSearchScore(left.score + (left.directMatch ? 1 : 0), leftRank);
    return rightScore - leftScore || left.index - right.index;
  }).map(({ operation }) => operation);
}

/**
 * Tokenises the candidates in small slices so the first search after a catalog loads is as fast
 * as the rest, without freezing the window. Returns a function that stops the work.
 */
export function warmSearchCandidates(candidates: SearchCandidate[], slice = 500): () => void {
  let next = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    const end = Math.min(candidates.length, next + slice);
    for (; next < end; next += 1) prepareApiSearchCandidate(candidates[next]);
    if (next < candidates.length) timer = setTimeout(step, 0);
  };
  timer = setTimeout(step, 0);
  return () => { if (timer) clearTimeout(timer); };
}
export { prepareApiSearchCandidate } from '../apiSearch.mjs';
