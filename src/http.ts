#!/usr/bin/env node
/**
 * Remote entry point: serves the same MCP server over Streamable HTTP so it can
 * be added as a custom connector in claude.ai (web, mobile and desktop) without
 * a local process.
 *
 * Stateless mode: every POST gets its own Server + transport, so the process
 * can scale horizontally and restart freely. All tools are read-only lookups.
 *
 * Auth (personal use): a shared secret in MCP_AUTH_TOKEN, accepted either as
 *   - the last path segment:      POST /mcp/<token>   (use this URL in claude.ai)
 *   - or a bearer header:         Authorization: Bearer <token>
 * claude.ai custom connectors don't let you set arbitrary headers, hence the
 * secret-path option. Treat the full URL like a password.
 */
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

export interface HttpOptions {
  port: number;
  host: string;
  token: string | undefined;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Returns true when the request carries the configured token (or no token is configured). */
export function isAuthorized(
  req: IncomingMessage,
  pathname: string,
  token: string | undefined,
): boolean {
  if (!token) return true;
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ') && safeEqual(header.slice(7).trim(), token)) return true;
  const segment = pathname.replace(/^\/mcp\/?/, '');
  return segment.length > 0 && safeEqual(decodeURIComponent(segment), token);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function rpcError(res: ServerResponse, status: number, message: string): void {
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

export function createHttpApp(opts: Pick<HttpOptions, 'token'>) {
  return createHttpServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;

    if (pathname === '/healthz' || pathname === '/') {
      return sendJson(res, 200, { status: 'ok', name: SERVER_NAME, version: SERVER_VERSION });
    }

    if (pathname !== '/mcp' && !pathname.startsWith('/mcp/')) {
      return sendJson(res, 404, { error: 'not found' });
    }

    if (!isAuthorized(req, pathname, opts.token)) {
      return rpcError(res, 401, 'Unauthorized');
    }

    // Stateless server: no SSE stream to resume, no session to delete.
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      return rpcError(res, 405, 'Method not allowed');
    }

    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error('Error handling MCP request:', error);
      if (!res.headersSent) rpcError(res, 500, 'Internal server error');
    }
  });
}

export function readOptions(env: NodeJS.ProcessEnv = process.env): HttpOptions {
  const token = env.MCP_AUTH_TOKEN?.trim() || undefined;
  if (!token && env.ALLOW_NO_AUTH !== '1') {
    throw new Error(
      'MCP_AUTH_TOKEN is not set. Set it to a long random secret (e.g. `openssl rand -hex 32`), ' +
        'or set ALLOW_NO_AUTH=1 to run without authentication (local testing only).',
    );
  }
  return {
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    token,
  };
}

async function main(): Promise<void> {
  const opts = readOptions();
  const app = createHttpApp(opts);
  app.listen(opts.port, opts.host, () => {
    console.error(
      `${SERVER_NAME} ${SERVER_VERSION} listening on http://${opts.host}:${opts.port}/mcp` +
        (opts.token ? ' (token required)' : ' (NO AUTH)'),
    );
  });
  const shutdown = () => app.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// Run only when executed directly (not when imported by tests).
const entry = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : '';
if (import.meta.url === entry) {
  main().catch((error) => {
    console.error('Fatal error starting Licinexus MCP HTTP server:', error);
    process.exit(1);
  });
}
