import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { loadConfig } from './config.js';
import { Store } from './store.js';
import { Runner } from './runner.js';
import { CodexAgent, DemoAgent } from './agent.js';
import { createApp } from './server.js';

const authMode = process.env.AUTH_MODE ?? 'token';
if (!['token', 'proxy'].includes(authMode))
  throw new Error('AUTH_MODE must be token or proxy');
const token = process.env.API_TOKEN ?? '';
if (
  authMode === 'token' &&
  (!token || token.length < 24 || token.startsWith('replace-'))
)
  throw new Error(
    'Set API_TOKEN to a random token of at least 24 characters in .env',
  );
const mode = process.env.RUNNER_MODE ?? 'demo';
if (!['demo', 'codex'].includes(mode))
  throw new Error('RUNNER_MODE must be demo or codex');
const configPath = resolve(process.env.CONFIG_PATH ?? 'config.json');
const config = loadConfig(configPath);
const dbPath = resolve(process.env.DATABASE_PATH ?? 'data/runner.db');
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const store = new Store(dbPath);
store.recover();
const runner = new Runner(
  store,
  mode === 'demo' ? new DemoAgent() : new CodexAgent(process.env.CODEX_PATH),
);
const server = createApp({
  store,
  runner,
  config,
  configPath,
  token,
  authMode: authMode as 'token' | 'proxy',
  mode: mode as 'demo' | 'codex',
  publicDir: resolve('dist/web'),
});
const port = Number(process.env.PORT ?? 8787),
  host = process.env.HOST ?? '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Invalid PORT');
const timer = setInterval(() => {
  try {
    store.fireSchedules(config.workflows);
  } catch (e) {
    console.error('Schedule tick failed', e);
  }
  void runner.tick().catch((e) => console.error('Worker tick failed', e));
}, 250);
server.listen(port, host, () =>
  console.log(`Codex Trigger Runner: http://${host}:${port} (${mode} mode)`),
);
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  server.close();
  server.closeIdleConnections();
  await runner.shutdown();
  store.close();
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
