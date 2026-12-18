import { readFileSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { CronExpressionParser } from 'cron-parser';

export interface Workflow {
  id: string; name: string; instructions: string; workingDirectory: string;
  sandbox: 'read-only' | 'workspace-write'; model?: string;
  maxSteps: number; stepTimeoutSeconds: number; maxRunSeconds: number;
}
export interface Schedule { id: string; workflow: string; cron: string; timezone: string; input: unknown }
export interface Webhook { id: string; workflow: string; secretEnv: string }
export interface Config { workflows: Workflow[]; schedules: Schedule[]; webhooks: Webhook[] }
export function nextOccurrence(schedule: Schedule, after: number): number {
  return CronExpressionParser.parse(schedule.cron, { currentDate: new Date(after), tz: schedule.timezone }).next().getTime();
}
export function loadConfig(path: string): Config {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(raw.workflows) || !raw.workflows.length) throw new Error('Configure at least one workflow');
  const ids = new Set<string>();
  function id(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value) || ids.has(value)) throw new Error('IDs must be unique letters, numbers, underscores or hyphens');
    ids.add(value); return value;
  }
  function positive(value: unknown, fallback: number, max: number): number {
    const n = value ?? fallback;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > max) throw new Error(`Expected an integer between 1 and ${max}`);
    return n as number;
  }
  const workflows: Workflow[] = raw.workflows.map((w: any) => {
    const workflowId = id(w.id);
    if (typeof w.instructions !== 'string' || !w.instructions.trim() || typeof w.workingDirectory !== 'string') throw new Error(`Invalid workflow ${workflowId}`);
    const sandbox = w.sandbox ?? 'read-only';
    if (!['read-only', 'workspace-write'].includes(sandbox)) throw new Error('Unsupported sandbox');
    return { id: workflowId, name: String(w.name ?? workflowId), instructions: w.instructions,
      workingDirectory: realpathSync(resolve(dirname(path), w.workingDirectory)), sandbox, model: w.model,
      maxSteps: positive(w.maxSteps, 8, 100), stepTimeoutSeconds: positive(w.stepTimeoutSeconds, 300, 3600), maxRunSeconds: positive(w.maxRunSeconds, 1800, 86400) };
  });
  const workflowIds = new Set(workflows.map(w => w.id));
  function reference(value: unknown): string {
    if (typeof value !== 'string' || !workflowIds.has(value)) throw new Error(`Unknown workflow: ${value}`);
    return value;
  }
  ids.clear();
  const schedules: Schedule[] = (raw.schedules ?? []).map((s: any) => {
    const item = { id: id(s.id), workflow: reference(s.workflow), cron: s.cron, timezone: s.timezone ?? 'UTC', input: s.input ?? {} };
    if (typeof item.cron !== 'string') throw new Error('A schedule requires cron');
    new Intl.DateTimeFormat('en', { timeZone: item.timezone }); nextOccurrence(item, Date.now()); return item;
  });
  ids.clear();
  const webhooks: Webhook[] = (raw.webhooks ?? []).map((w: any) => {
    if (typeof w.secretEnv !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(w.secretEnv) || !process.env[w.secretEnv]) throw new Error(`Missing webhook secret environment variable: ${w.secretEnv}`);
    return { id: id(w.id), workflow: reference(w.workflow), secretEnv: w.secretEnv };
  });
  return { workflows, schedules, webhooks };
}
