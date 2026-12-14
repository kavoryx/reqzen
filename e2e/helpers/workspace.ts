import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(__dirname, '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rest = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'rest.js')) as { start(): Promise<{ url: string; port: number; requests: unknown[]; close(): Promise<void> }> };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const localScan = require(path.join(repoRoot, 'lib', 'localScan.js')) as { buildFromFolders(sources: unknown[], opts: unknown): { text: string } };

export const SAMPLE_PROJECT = path.join(repoRoot, 'test', 'fixtures', 'scan-sample');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const stream = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'stream.js')) as { start(): Promise<{ url: string; port: number; requests: Array<{ kind: string; path: string; query: string; headers: Record<string, string> }>; received: Array<{ path: string; text?: string; pong?: string; binary?: boolean }>; close(): Promise<void> }> };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const grpcFixture = require(path.join(repoRoot, 'test', 'fixtures', 'servers', 'grpc.js')) as {
  start(options?: { reflection?: unknown }): Promise<{ url: string; port: number; requests: Array<{ path: string; headers: Record<string, string>; messages: unknown[] }>; close(): Promise<void> }>;
  reflectionService(options: { schema: unknown }): unknown;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { buildSchema } = require(path.join(repoRoot, 'lib', 'grpc', 'proto.js')) as { buildSchema(files: Record<string, string>): unknown };

export interface Workspace {
  rest: Awaited<ReturnType<typeof rest.start>>;
  /** Present only when the workspace was made with `{ streams: true }`: a WebSocket and event-stream fixture, with two environments pointing at it. */
  stream?: Awaited<ReturnType<typeof stream.start>>;
  /** Present only with `{ grpc: true }`: a gRPC server with reflection on, and environments "Shop service" and "Shop protected" pointing at it. */
  grpc?: Awaited<ReturnType<typeof grpcFixture.start>>;
  /** A snapshot file made by scanning the sample project, with one environment ("Fixture") pointing at the REST fixture. */
  snapshotFile: string;
  stop(): Promise<void>;
}

export async function makeWorkspace({ streams = false, grpc = false }: { streams?: boolean; grpc?: boolean } = {}): Promise<Workspace> {
  const server = await rest.start();
  const streamServer = streams ? await stream.start() : undefined;
  const grpcServer = grpc
    ? await grpcFixture.start({ reflection: grpcFixture.reflectionService({ schema: buildSchema({ 'shop.proto': fs.readFileSync(path.join(repoRoot, 'test', 'fixtures', 'grpc', 'shop.proto'), 'utf8') }) }) })
    : undefined;
  const built = localScan.buildFromFolders([{ folder: SAMPLE_PROJECT, service: 'sample', label: 'sample' }], {});
  const snapshot = JSON.parse(built.text);
  snapshot.environments = [{ environmentId: 'env-fixture', name: 'Fixture', production: false, enabled: true, baseUrl: server.url }];
  if (streamServer) {
    snapshot.environments.push({ environmentId: 'env-streams', name: 'Streams', production: false, enabled: true, baseUrl: streamServer.url });
    // A protected environment: typing its name is required before a message (a write) is sent.
    snapshot.environments.push({ environmentId: 'env-protected', name: 'Protected', production: true, enabled: true, baseUrl: streamServer.url });
  }
  if (grpcServer) {
    snapshot.environments.push({ environmentId: 'env-grpc', name: 'Shop service', production: false, enabled: true, baseUrl: grpcServer.url });
    snapshot.environments.push({ environmentId: 'env-grpc-protected', name: 'Shop protected', production: true, enabled: true, baseUrl: grpcServer.url });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-e2e-snap-'));
  const snapshotFile = path.join(dir, 'fixture-snapshot.json');
  fs.writeFileSync(snapshotFile, JSON.stringify(snapshot));
  return { rest: server, stream: streamServer, grpc: grpcServer, snapshotFile, async stop() { await server.close(); if (streamServer) await streamServer.close(); if (grpcServer) await grpcServer.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
