import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createHttpApp, readOptions } from '../src/http.js';

const TOKEN = 'test-secret-token';
const app = createHttpApp({ token: TOKEN });
let base = '';

const init = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'test', version: '0' },
  },
};
const headers = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

async function rpc(path: string, body: unknown, extra: Record<string, string> = {}) {
  return fetch(base + path, {
    method: 'POST',
    headers: { ...headers, ...extra },
    body: JSON.stringify(body),
  });
}

type RpcResult = { result: { serverInfo: { name: string }; tools: unknown[] } };

async function readResult(res: Response): Promise<RpcResult> {
  const text = await res.text();
  const data = text.split('\n').find((l) => l.startsWith('data: '));
  return JSON.parse(data ? data.slice(6) : text);
}

beforeAll(async () => {
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => app.close(() => r())));

describe('http transport', () => {
  it('serves a health check without auth', async () => {
    const res = await fetch(base + '/healthz');
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe('ok');
  });

  it('rejects requests without the token', async () => {
    expect((await rpc('/mcp', init)).status).toBe(401);
    expect((await rpc('/mcp/wrong', init)).status).toBe(401);
  });

  it('accepts the token as a path segment', async () => {
    const res = await rpc(`/mcp/${TOKEN}`, init);
    expect(res.status).toBe(200);
    expect((await readResult(res)).result.serverInfo.name).toBe('licinexus-mcp');
  });

  it('accepts the token as a bearer header and lists tools', async () => {
    const res = await rpc(
      '/mcp',
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { authorization: `Bearer ${TOKEN}` },
    );
    expect(res.status).toBe(200);
    expect((await readResult(res)).result.tools).toHaveLength(18);
  });

  it('returns 405 for GET in stateless mode', async () => {
    const res = await fetch(`${base}/mcp/${TOKEN}`);
    expect(res.status).toBe(405);
  });
});

describe('readOptions', () => {
  it('refuses to start without a token', () => {
    expect(() => readOptions({})).toThrow(/MCP_AUTH_TOKEN/);
  });

  it('allows no auth only when explicitly opted in', () => {
    expect(readOptions({ ALLOW_NO_AUTH: '1' }).token).toBeUndefined();
    expect(readOptions({ MCP_AUTH_TOKEN: 'x', PORT: '9000' })).toMatchObject({
      token: 'x',
      port: 9000,
    });
  });
});
