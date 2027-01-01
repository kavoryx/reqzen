// Types moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.

export type RequestBodyMode = 'none' | 'raw' | 'form-urlencoded' | 'multipart' | 'binary' | 'graphql';

export type RequestBodyFormat = 'json' | 'xml' | 'text' | 'javascript' | 'html' | 'custom';

export interface RequestBodyField {
  key: string;
  value: string;
  enabled: boolean;
}

export interface RequestBodyFile {
  id: string;
  name: string;
  size: number;
  contentType: string;
}

export interface RequestBodyDefinition {
  mode: RequestBodyMode;
  mediaType: string;
  format: RequestBodyFormat;
  value: string;
  fields: RequestBodyField[];
  multipartFields: Array<RequestBodyField & { kind: 'text' | 'file'; file?: RequestBodyFile }>;
  file: RequestBodyFile | null;
  query: string;
  variables: string;
}

export interface RequestBodyContract {
  required: boolean;
  mediaTypes: string[];
  recommendedMediaType: string;
  schema: unknown;
  example: unknown;
}

export interface RequestHistoryEntry {
  id: string;
  workspaceId: string;
  operationId: string;
  operation: {
    operationId: string;
    method: string;
    path: string;
    summary: string;
  };
  createdAt: string;
  environmentName: string;
  request?: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
    bodyMetadata?: {
      mode: string;
      size: number;
      boundary?: string;
      file?: { name: string; size: number; contentType: string };
      files?: Array<{ name: string; fileName: string; size: number }>;
    };
    draft?: RequestExecutionDraft | null;
  };
  response?: {
    status: number | null;
    headers: Record<string, string>;
    body: string | null;
    durationMs: number | null;
    sizeBytes: number;
    problems: string[];
  };
  requestMethod?: string;
  requestUrl?: string;
  outcome: 'success' | 'http-error' | 'network-error' | 'validation-error';
  pinned: boolean;
}

export interface RecentApi {
  key: string;
  apiId?: string;
  historyId: string;
  workspaceId: string;
  operationId: string;
  operation: {
    operationId: string;
    serviceId: string;
    serviceName: string;
    contractVersion: string;
    method: string;
    path: string;
    summary: string;
    protocol?: 'graphql';
    operationType?: string;
    graphqlField?: string;
  };
  createdAt: string;
  environmentName: string;
  status: number | null;
  outcome: RequestHistoryEntry['outcome'];
  snapshotName: string;
  available: boolean;
}

export interface RequestExecutionDraft {
  environmentId: string;
  useAccessToken: boolean;
  acceptIncomplete: boolean;
  values: Record<string, string>;
  document: string;
  headers: string;
  body: RequestBodyDefinition;
}
