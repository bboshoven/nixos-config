import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  ImageValidationError,
  parseImages,
  type ImageInput,
} from './images.js';
import { parseConfig, type Config } from './config.js';
import type { Store, Job } from './store.js';
import type { Runner } from './runner.js';

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const auth = (supplied: string | undefined, expected: string): boolean => {
  if (!expected) return false;
  const a = Buffer.from(supplied ?? ''),
    b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
};
function json(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
async function body(req: IncomingMessage, allowImages = false): Promise<any> {
  let length = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > (allowImages ? 12 * 1024 * 1024 : 65536))
      throw new HttpError(
        413,
        allowImages ? 'Image request exceeds 12 MiB' : 'Request exceeds 64 KiB',
      );
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (allowImages) {
      const { images: _images, ...text } =
        data && typeof data === 'object' && !Array.isArray(data)
          ? data
          : { input: data };
      if (Buffer.byteLength(JSON.stringify(text)) > 65536)
        throw new HttpError(413, 'Text input exceeds 64 KiB');
    }
    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Invalid JSON');
  }
}
function object(value: any): void {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new HttpError(400, 'Expected a JSON object');
}
function message(value: unknown, images: ImageInput[] = []): string {
  if (
    images.length &&
    (value === undefined || (typeof value === 'string' && !value.trim()))
  )
    return '';
  if (typeof value !== 'string' || !value.trim() || value.length > 20000)
    throw new HttpError(400, 'message must contain 1–20000 characters');
  return value.trim();
}
function key(req: IncomingMessage, namespace: string): string | undefined {
  const value = req.headers['idempotency-key'];
  if (value === undefined) return;
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(value))
    throw new HttpError(400, 'Invalid Idempotency-Key');
  return `${namespace}:${value}`;
}
function present(job: Job) {
  const { workflow_json, input_json, ...rest } = job;
  return {
    ...rest,
    input: JSON.parse(input_json),
    limits: JSON.parse(workflow_json) && {
      maxSteps: JSON.parse(workflow_json).maxSteps,
      maxRunSeconds: JSON.parse(workflow_json).maxRunSeconds,
    },
  };
}
export function createApp(options: {
  store: Store;
  runner: Runner;
  config: Config;
  token: string;
  authMode?: 'token' | 'proxy';
  mode: 'demo' | 'codex';
  publicDir: string;
  configPath?: string;
}) {
  const { store, runner, config, token, mode } = options;
  const additions = store.configAdditions();
  const deletions = store.configDeletions();
  // Saved edits/deletions suppress file definitions with the same ID.
  const merged = Object.fromEntries(
    (['workflows', 'schedules', 'webhooks'] as const).map((kind) => [
      kind,
      [
        ...config[kind].filter(
          (item) =>
            !deletions.some((row) => row.kind === kind && row.id === item.id),
        ),
        ...additions[kind].filter(
          (item) =>
            !config[kind].some((existing) => existing.id === item.id) ||
            deletions.some((row) => row.kind === kind && row.id === item.id),
        ),
      ],
    ]),
  );
  Object.assign(
    config,
    parseConfig(merged, options.configPath ?? resolve('config.json'), true),
  );
  store.syncSchedules(config.schedules);
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      const pageRoute =
        path === '/' ||
        path === '/login' ||
        /^\/runs\/[a-f0-9-]+\/?$/.test(path) ||
        /^\/configure(?:\/(?:workflows|schedules|webhooks)(?:\/new|\/[a-zA-Z0-9_-]+\/edit)?)?\/?$/.test(
          path,
        );
      if (
        req.method === 'GET' &&
        (pageRoute || /^\/assets\/[a-zA-Z0-9._-]+$/.test(path))
      ) {
        const filename = pageRoute ? 'index.html' : path.slice(1);
        let content: Buffer;
        try {
          content = await readFile(resolve(options.publicDir, filename));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            throw new HttpError(404, 'Asset not found');
          throw error;
        }
        const type = filename.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : filename.endsWith('.js')
            ? 'text/javascript; charset=utf-8'
            : filename.endsWith('.css')
              ? 'text/css; charset=utf-8'
              : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type });
        res.end(content);
        return;
      }
      if (req.method === 'GET' && path === '/healthz') {
        json(res, 200, { ok: true });
        return;
      }
      if (req.method === 'GET' && path === '/v1/auth') {
        json(res, 200, { mode: options.authMode ?? 'token' });
        return;
      }
      const hook = /^\/v1\/webhooks\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (hook && req.method === 'POST') {
        const trigger = config.webhooks.find((w) => w.id === hook[1]);
        if (
          !trigger ||
          !auth(
            req.headers.authorization,
            trigger.secret ??
              (trigger.secretEnv ? process.env[trigger.secretEnv] : '') ??
              '',
          )
        )
          throw new HttpError(401, 'Invalid webhook credentials');
        const event = await body(req, true);
        const attachments = parseImages(event?.images);
        const input =
          attachments.length || event?.images !== undefined
            ? (({ images: _images, ...data }) => data)(event)
            : event;
        const job = store.enqueue(
          config.workflows.find((w) => w.id === trigger.workflow)!,
          `webhook:${trigger.id}`,
          input,
          key(req, `webhook:${trigger.id}`),
          undefined,
          attachments,
        );
        json(res, 202, { job: present(job) });
        return;
      }
      if (options.authMode === 'proxy') {
        // A non-simple header prevents other websites from issuing browser requests.
        // No CORS permissions are granted. Pangolin must protect every app route.
        if (
          req.headers['x-rire-request'] !== '1' ||
          req.headers['sec-fetch-site'] === 'cross-site'
        ) {
          throw new HttpError(
            403,
            'Use the same-origin rire interface or X-Rire-Request: 1',
          );
        }
      } else if (!auth(req.headers.authorization, token))
        throw new HttpError(401, 'Provide a valid Bearer token');
      if (req.method === 'GET' && path === '/v1/config') {
        json(res, 200, {
          mode,
          workflows: config.workflows,
          schedules: store.scheduleInfo(),
          webhooks: config.webhooks.map(({ id, workflow }) => ({
            id,
            workflow,
          })),
        });
        return;
      }
      const configRoute = /^\/v1\/config\/(workflows|schedules|webhooks)$/.exec(
        path,
      );
      const deleteRoute =
        /^\/v1\/config\/(workflows|schedules|webhooks)\/([a-zA-Z0-9_-]+)$/.exec(
          path,
        );
      if (req.method === 'PUT' && deleteRoute) {
        const kind = deleteRoute[1] as keyof Config;
        const id = deleteRoute[2]!;
        const existing = config[kind].find((item) => item.id === id);
        if (!existing) throw new HttpError(404, 'Configuration item not found');
        const data = await body(req);
        object(data);
        if (data.id !== undefined && data.id !== id)
          throw new HttpError(400, 'Configuration IDs cannot be changed');
        if (kind === 'webhooks' && ('secret' in data || 'secretEnv' in data))
          throw new HttpError(
            400,
            'Editing a webhook preserves its existing credential',
          );
        const candidate =
          kind === 'webhooks'
            ? { ...existing, workflow: data.workflow }
            : { ...data, id };
        let updated: Config;
        try {
          updated = parseConfig(
            {
              ...config,
              [kind]: config[kind].map((item) =>
                item.id === id ? candidate : item,
              ),
            },
            options.configPath ?? resolve('config.json'),
            true,
          );
        } catch (e) {
          throw new HttpError(
            400,
            e instanceof Error ? e.message : 'Invalid configuration',
          );
        }
        const item = updated[kind].find((item) => item.id === id)!;
        store.transaction(() => {
          store.updateConfig(kind, item);
          if (kind === 'schedules') store.syncSchedules(updated.schedules);
        });
        Object.assign(config, updated);
        json(res, 200, {
          item: kind === 'webhooks' ? { id, workflow: data.workflow } : item,
        });
        return;
      }
      if (req.method === 'DELETE' && deleteRoute) {
        const kind = deleteRoute[1] as keyof Config;
        const id = deleteRoute[2]!;
        if (!config[kind].some((item) => item.id === id))
          throw new HttpError(404, 'Configuration item not found');
        if (kind === 'workflows') {
          if (
            config.schedules.some((item) => item.workflow === id) ||
            config.webhooks.some((item) => item.workflow === id)
          )
            throw new HttpError(
              409,
              'Delete this workflow’s schedules and webhooks first',
            );
          if (config.workflows.length === 1)
            throw new HttpError(
              409,
              'Keep at least one workflow; add another before deleting this one',
            );
        }
        store.deleteConfig(kind, id);
        // Runs keep their own workflow snapshot and remain available after deletion.
        Object.assign(config, {
          [kind]: config[kind].filter((item) => item.id !== id),
        });
        json(res, 200, { deleted: id });
        return;
      }
      if (req.method === 'POST' && configRoute) {
        const kind = configRoute[1] as keyof Config;
        const data = await body(req);
        object(data);
        if (config[kind].some((item) => item.id === data.id))
          throw new HttpError(409, 'This ID is already in use');
        const secret =
          kind === 'webhooks' ? randomBytes(32).toString('hex') : undefined;
        const candidate =
          kind === 'webhooks'
            ? { id: data.id, workflow: data.workflow, secret }
            : data;
        let updated: Config;
        try {
          updated = parseConfig(
            { ...config, [kind]: [...config[kind], candidate] },
            options.configPath ?? resolve('config.json'),
            true,
          );
        } catch (e) {
          throw new HttpError(
            400,
            e instanceof Error ? e.message : 'Invalid configuration',
          );
        }
        const item = updated[kind].at(-1)!;
        store.addConfig(kind, item);
        Object.assign(config, updated);
        json(
          res,
          201,
          kind === 'webhooks'
            ? { item: { id: item.id, workflow: data.workflow }, secret }
            : { item },
        );
        return;
      }
      if (req.method === 'GET' && path === '/v1/jobs') {
        json(res, 200, { jobs: store.list().map(present) });
        return;
      }
      if (req.method === 'POST' && ['/v1/jobs', '/v1/chat'].includes(path)) {
        const data = await body(req, true);
        object(data);
        const attachments = parseImages(data.images);
        const w = config.workflows.find((w) => w.id === data.workflow);
        if (!w) throw new HttpError(400, 'Unknown workflow');
        const chat = path === '/v1/chat';
        const input = chat
          ? { message: message(data.message, attachments) }
          : (data.input ?? {});
        const job = store.enqueue(
          w,
          chat ? 'chat' : 'api',
          input,
          key(req, chat ? 'chat' : 'api'),
          undefined,
          attachments,
        );
        json(res, 202, { job: present(job) });
        return;
      }
      const route =
        /^\/v1\/jobs\/([a-f0-9-]+)(?:\/(cancel|reply|resume|images))?$/.exec(
          path,
        );
      if (route) {
        const id = route[1]!,
          action = route[2],
          job = store.get(id);
        if (!job) throw new HttpError(404, 'Run not found');
        if (req.method === 'GET' && action === 'images') {
          json(res, 200, { images: store.images(id, true) });
          return;
        }
        if (req.method === 'GET' && !action) {
          json(res, 200, {
            job: present(job),
            images: store.images(id),
            steps: store.steps(id).map(({ decision_json, ...s }) => ({
              ...s,
              decision: decision_json ? JSON.parse(decision_json) : null,
            })),
          });
          return;
        }
        if (req.method === 'POST' && action === 'cancel') {
          if (!runner.cancel(id))
            throw new HttpError(
              409,
              'Run cannot be cancelled in its current state',
            );
          json(res, 200, { job: present(store.get(id)!) });
          return;
        }
        if (
          req.method === 'POST' &&
          ['reply', 'resume'].includes(action ?? '')
        ) {
          const data = await body(req, true);
          object(data);
          const attachments = parseImages(data.images);
          if (action === 'reply' && job.status !== 'waiting')
            throw new HttpError(409, 'Run is not waiting for input');
          try {
            store.resume(
              id,
              message(data.message, attachments),
              undefined,
              attachments,
            );
          } catch (e) {
            if (e instanceof HttpError) throw e;
            throw new HttpError(
              409,
              e instanceof Error ? e.message : 'Cannot resume',
            );
          }
          json(res, 202, { job: present(store.get(id)!) });
          return;
        }
      }
      throw new HttpError(404, 'Endpoint not found');
    } catch (e) {
      const status =
        e instanceof ImageValidationError
          ? 400
          : e instanceof HttpError
            ? e.status
            : e instanceof Error && e.message.startsWith('Idempotency key')
              ? 409
              : 500;
      if (status === 500)
        console.error(
          'Request failed:',
          e instanceof Error ? e.message : 'Unknown error',
        );
      if (!res.headersSent)
        json(res, status, {
          error:
            status === 500 ? 'Internal server error' : (e as Error).message,
        });
      else res.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}
