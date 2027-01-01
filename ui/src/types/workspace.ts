// Types moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { Operation } from '../types/api.ts';

export interface Environment {
  id?: string;
  environmentId?: string;
  name: string;
  baseUrl: string;
  production?: boolean;
  enabled?: boolean;
  yours?: boolean;
  overridden?: boolean;
}

export interface Variable {
  id: string;
  name: string;
  value: string;
  byEnvironment: Record<string, string>;
}

export interface LibraryItem {
  operationId: string;
  serviceName: string;
  contractVersion: string;
  httpMethod: string;
  pathTemplate: string;
  summary: string;
  contextPath: string;
  defaultBody: string;
  // A GraphQL API is told apart by its type and field: every GraphQL operation of a service shares one address.
  protocol?: 'graphql';
  operationType?: 'query' | 'mutation' | 'subscription';
  graphqlField?: string;
  // The shared API id (lib/apiId.js): one value per API, used by Recent, Favorites and collections.
  apiId?: string;
}

export interface Library {
  favourites: LibraryItem[];
  collections: Array<{ id: string; name: string; items: LibraryItem[] }>;
  hiddenApis: LibraryItem[];
}

export interface WorkspaceSnapshot {
  id: string;
  name: string;
  createdAt?: string;
  operationCount: number;
  serviceCount: number;
}

export interface OAuthSettings {
  flow: 'code' | 'device' | 'client_credentials';
  authorizeUrl: string;
  tokenUrl: string;
  deviceUrl: string;
  clientId: string;
  clientAuth: 'body' | 'basic';
  scopes: string[];
  hasClientSecret?: boolean;
}

export interface TokenType {
  id: string;
  name: string;
  mode: 'request' | 'api' | 'oauth';
  /** Present when mode is 'oauth'. The client secret is never sent to the window; `hasClientSecret` says whether one is saved. */
  oauth?: OAuthSettings;
  url?: string;
  method?: string;
  operation?: LibraryItem;
  tokenField?: string;
  auth?: 'none' | 'bearer' | 'basic';
  headers?: string;
  contentType?: 'json' | 'form';
  body?: string;
  basic?: string;
  /** Environments this token type is valid for. Empty or missing means all of them. */
  environmentIds?: string[];
}

export interface Project {
  name: string;
  path: string;
  absolute?: string;
  manifest?: string;
  languages?: string[];
  frameworks?: string[];
  operations?: number;
  /** What the project is made of: REST endpoints and/or GraphQL, each with its operation count. */
  stacks?: Array<{ id: 'rest' | 'graphql'; label: string; operations: number }>;
}

export type MergeRow = {
  index: number;
  key: string;
  category: 'new' | 'existing' | 'changed' | 'collision';
  identity: { method: string; path: string; serviceName: string; version: string };
  operation: Operation;
  destinationOperation: Operation | null;
};
