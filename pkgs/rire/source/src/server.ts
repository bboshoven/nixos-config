import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Config } from './config.js';
import type { Store, Job } from './store.js';
import type { Runner } from './runner.js';

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const auth = (supplied: string | undefined, expected: string): boolean => {
  if (!expected) return false;
  const a = Buffer.from(supplied ?? ''), b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
};
function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data));
}
async function body(req: IncomingMessage): Promise<any> {
  let length = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 65536) throw new HttpError(413, 'Request exceeds 64 KiB');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}
function object(value: any): void { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object'); }
function message(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 20000) throw new HttpError(400, 'message must contain 1–20000 characters');
  return value.trim();
}
function key(req: IncomingMessage, namespace: string): string | undefined {
  const value = req.headers['idempotency-key'];
  if (value === undefined) return;
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(value)) throw new HttpError(400, 'Invalid Idempotency-Key');
  return `${namespace}:${value}`;
}
function present(job: Job) {
  const { workflow_json, input_json, ...rest } = job;
  return { ...rest, input: JSON.parse(input_json), limits: JSON.parse(workflow_json) && {
    maxSteps: JSON.parse(workflow_json).maxSteps, maxRunSeconds: JSON.parse(workflow_json).maxRunSeconds } };
}
export function createApp(options: { store: Store; runner: Runner; config: Config; token: string; authMode?: 'token' | 'proxy'; mode: 'demo' | 'codex'; publicDir: string }) {
  const { store, runner, config, token, mode } = options;
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (req.method === 'GET' && ['/', '/app.js', '/style.css'].includes(path)) {
        const filename = path === '/' ? 'index.html' : path.slice(1);
        const content = await readFile(resolve(options.publicDir, filename));
        res.writeHead(200, { 'Content-Type': filename.endsWith('.html') ? 'text/html; charset=utf-8' : filename.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' });
        res.end(content); return;
      }
      if (req.method === 'GET' && path === '/healthz') { json(res, 200, { ok: true }); return; }
      if (req.method === 'GET' && path === '/v1/auth') { json(res, 200, { mode: options.authMode ?? 'token' }); return; }
      const hook = /^\/v1\/webhooks\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (hook && req.method === 'POST') {
        const trigger = config.webhooks.find(w => w.id === hook[1]);
        if (!trigger || !auth(req.headers.authorization, process.env[trigger.secretEnv] ?? '')) throw new HttpError(401, 'Invalid webhook credentials');
        const input = await body(req);
        const job = store.enqueue(config.workflows.find(w => w.id === trigger.workflow)!, `webhook:${trigger.id}`, input, key(req, `webhook:${trigger.id}`));
        json(res, 202, { job: present(job) }); return;
      }
      if (options.authMode === 'proxy') {
        // A non-simple header prevents other websites from issuing browser requests.
        // No CORS permissions are granted. Pangolin must protect every app route.
        if (req.headers['x-rire-request'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site') {
          throw new HttpError(403, 'Use the same-origin rire interface or X-Rire-Request: 1');
        }
      } else if (!auth(req.headers.authorization, token)) throw new HttpError(401, 'Provide a valid Bearer token');
      if (req.method === 'GET' && path === '/v1/config') {
        json(res, 200, { mode, workflows: config.workflows.map(({ id, name, instructions, sandbox, maxSteps, maxRunSeconds }) => ({ id, name, instructions, sandbox, maxSteps, maxRunSeconds })),
          schedules: store.scheduleInfo(), webhooks: config.webhooks.map(({ id, workflow }) => ({ id, workflow })) }); return;
      }
      if (req.method === 'GET' && path === '/v1/jobs') { json(res, 200, { jobs: store.list().map(present) }); return; }
      if (req.method === 'POST' && ['/v1/jobs', '/v1/chat'].includes(path)) {
        const data = await body(req); object(data);
        const w = config.workflows.find(w => w.id === data.workflow);
        if (!w) throw new HttpError(400, 'Unknown workflow');
        const chat = path === '/v1/chat';
        const input = chat ? { message: message(data.message) } : data.input ?? {};
        const job = store.enqueue(w, chat ? 'chat' : 'api', input, key(req, chat ? 'chat' : 'api'));
        json(res, 202, { job: present(job) }); return;
      }
      const route = /^\/v1\/jobs\/([a-f0-9-]+)(?:\/(cancel|reply|resume))?$/.exec(path);
      if (route) {
        const id = route[1]!, action = route[2], job = store.get(id);
        if (!job) throw new HttpError(404, 'Run not found');
        if (req.method === 'GET' && !action) {
          json(res, 200, { job: present(job), steps: store.steps(id).map(({ decision_json, ...s }) => ({ ...s, decision: decision_json ? JSON.parse(decision_json) : null })) }); return;
        }
        if (req.method === 'POST' && action === 'cancel') {
          if (!runner.cancel(id)) throw new HttpError(409, 'Run cannot be cancelled in its current state');
          json(res, 200, { job: present(store.get(id)!) }); return;
        }
        if (req.method === 'POST' && ['reply', 'resume'].includes(action ?? '')) {
          const data = await body(req); object(data);
          if (action === 'reply' && job.status !== 'waiting') throw new HttpError(409, 'Run is not waiting for input');
          try { store.resume(id, message(data.message)); } catch (e) {
            if (e instanceof HttpError) throw e;
            throw new HttpError(409, e instanceof Error ? e.message : 'Cannot resume');
          }
          json(res, 202, { job: present(store.get(id)!) }); return;
        }
      }
      throw new HttpError(404, 'Endpoint not found');
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof Error && e.message.startsWith('Idempotency key') ? 409 : 500;
      if (status === 500) console.error('Request failed:', e instanceof Error ? e.message : 'Unknown error');
      if (!res.headersSent) json(res, status, { error: status === 500 ? 'Internal server error' : (e as Error).message });
      else res.end();
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  return server;
}
