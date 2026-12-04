export interface RequestVariable {
  id: string;
  name: string;
  value: string;
  byEnvironment: Record<string, string>;
}
export interface ResponseMapping {
  id: string;
  workspaceId: string;
  operationId: string;
  variableId: string;
  environmentId: string;
  segments: string[];
  lastError: string;
}
export function resolveVariables(
  text: string,
  variables: RequestVariable[],
  environmentId: string,
  mappings?: ResponseMapping[],
  workspaceId?: string,
  jsonBody?: boolean,
  token?: string,
): string;
