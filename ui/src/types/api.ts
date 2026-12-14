// Types moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { Environment } from '../types/workspace.ts';

export interface ApiParameter {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: { type?: string; enum?: unknown[] };
}

export interface GraphqlArgument {
  name: string;
  type: string;
  typeRef?: string;
  list?: boolean;
  required: boolean;
  default?: string | null;
  description?: string;
  typeKind?: string;
  inputType?: string;
  enumValues?: string[];
}

export interface GraphqlInfo {
  field: string;
  returnType: string;
  returnTypeShape?: { list: boolean; nonNull: boolean };
  arguments: GraphqlArgument[];
  permissions: string[];
  dynamicPermission: boolean;
  nestedFieldPermissions: { path: string; permissions: string[]; dynamicPermission: boolean }[];
  paged?: { pageArg: string; sizeArg: string; contentField: string } | null;
  visibility?: string;
  source?: { file: string; line: number } | null;
  endpointSource?: string;
  lints?: { id: string; severity: string; message: string }[];
}

export interface Operation {
  operationId: string;
  revisionId?: string;
  serviceId?: string;
  serviceName: string;
  contractVersion?: string;
  httpMethod: string;
  pathTemplate: string;
  summary?: string;
  description?: string;
  schemaComplete?: boolean;
  deprecated?: boolean;
  hidden?: boolean;
  internal?: boolean;
  /** True when a rescan no longer finds this API but it has your edits, so it is kept (step S67). */
  orphaned?: boolean;
  visibility?: 'PUBLIC' | 'INTERNAL' | 'HIDDEN';
  lifecycleStatus?: 'ACTIVE' | 'DEPRECATED';
  protocol?: 'rest' | 'graphql';
  operationType?: 'query' | 'mutation' | 'subscription';
  graphql?: GraphqlInfo;
  definition?: Record<string, unknown>;
  parameters?: ApiParameter[];
  customFields?: Record<string, string>;
  documentationSource?: 'spec' | 'local' | 'openai' | 'claude' | 'template';
}

export interface CustomFieldDefinition {
  key: string;
  label: string;
  visible: boolean;
}

export interface ApiFieldDefinition {
  kind: 'operation' | 'custom';
  key: string;
  label: string;
  visible: boolean;
}

export interface GraphqlSchemaField {
  name: string;
  type: string;
  typeRef: string;
  list: boolean;
  nonNull: boolean;
  default?: string;
  description?: string;
  deprecated?: boolean;
  args?: { name: string; type: string; typeRef: string; list: boolean; nonNull: boolean; default?: string }[];
}

export interface GraphqlSchemaType {
  kind: 'object' | 'interface' | 'union' | 'enum' | 'input' | 'scalar' | 'directive';
  description?: string;
  fields?: GraphqlSchemaField[];
  values?: string[];
  members?: string[];
}

/** The types behind a service's GraphQL operations, kept in the snapshot so the builder can show input fields and result fields. */
export interface GraphqlSchema {
  types: Record<string, GraphqlSchemaType>;
  rootTypes?: { query: string; mutation: string; subscription: string };
  truncated?: boolean;
}

export interface Service {
  serviceId: string;
  name: string;
  graphqlSchema?: GraphqlSchema;
}

export interface Snapshot {
  format?: string;
  services: Service[];
  operations: Operation[];
  environments: Environment[];
  serviceOverrides?: Array<Record<string, unknown>>;
  customFieldDefinitions: CustomFieldDefinition[];
  apiFieldDefinitions: ApiFieldDefinition[];
}
