import { readFileSync, realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { CronExpressionParser } from 'cron-parser';
import {
  parseWorkflowEnvironment,
  type SecretReference,
} from './environment.js';

export interface Workflow {
  id: string;
  name: string;
  instructions: string;
  workingDirectory: string;
  sandbox: 'read-only' | 'workspace-write';
  networkAccess?: boolean;
  model?: string;
  maxSteps: number;
  stepTimeoutSeconds: number;
  maxRunSeconds: number;
  variables?: Record<string, string>;
  secrets?: Record<string, SecretReference>;
}
export interface Schedule {
  id: string;
  workflow: string;
  cron: string;
  timezone: string;
  input: unknown;
}
export interface Webhook {
  id: string;
  workflow: string;
  secretEnv?: string;
  secret?: string;
}
export interface Config {
  workflows: Workflow[];
  schedules: Schedule[];
  webhooks: Webhook[];
}
export function nextOccurrence(schedule: Schedule, after: number): number {
  return CronExpressionParser.parse(schedule.cron, {
    currentDate: new Date(after),
    tz: schedule.timezone,
  })
    .next()
    .getTime();
}
export function loadConfig(path: string): Config {
  return parseConfig(JSON.parse(readFileSync(path, 'utf8')), path);
}
export function parseConfig(
  raw: any,
  path: string,
  storedSecrets = false,
): Config {
  if (!raw || typeof raw !== 'object')
    throw new Error('Expected configuration object');
  if (!Array.isArray(raw.schedules ?? []) || !Array.isArray(raw.webhooks ?? []))
    throw new Error('Triggers must be arrays');
  if (!Array.isArray(raw.workflows) || !raw.workflows.length)
    throw new Error('Configure at least one workflow');
  const ids = new Set<string>();
  function id(value: unknown): string {
    if (
      typeof value !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(value) ||
      ids.has(value)
    )
      throw new Error(
        'IDs must be unique letters, numbers, underscores or hyphens',
      );
    ids.add(value);
    return value;
  }
  function positive(value: unknown, fallback: number, max: number): number {
    const n = value ?? fallback;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > max)
      throw new Error(`Expected an integer between 1 and ${max}`);
    return n as number;
  }
  const workflows: Workflow[] = raw.workflows.map((w: any) => {
    if (!w || typeof w !== 'object') throw new Error('Invalid workflow');
    const workflowId = id(w.id);
    if (
      typeof w.instructions !== 'string' ||
      !w.instructions.trim() ||
      typeof w.workingDirectory !== 'string' ||
      !w.workingDirectory.trim()
    )
      throw new Error(`Invalid workflow ${workflowId}`);
    if (
      w.model !== undefined &&
      (typeof w.model !== 'string' || !w.model.trim())
    )
      throw new Error('Model must be a nonempty string');
    const sandbox = w.sandbox ?? 'read-only';
    if (!['read-only', 'workspace-write'].includes(sandbox))
      throw new Error('Unsupported sandbox');
    if (w.networkAccess !== undefined && typeof w.networkAccess !== 'boolean')
      throw new Error('networkAccess must be a boolean');
    if (w.networkAccess === true && sandbox !== 'workspace-write')
      throw new Error('Network access requires Allow workspace writes');
    return {
      id: workflowId,
      name: String(w.name ?? workflowId),
      instructions: w.instructions,
      workingDirectory: realpathSync(
        resolve(dirname(path), w.workingDirectory),
      ),
      sandbox,
      networkAccess: w.networkAccess ?? false,
      model: w.model,
      maxSteps: positive(w.maxSteps, 8, 100),
      stepTimeoutSeconds: positive(w.stepTimeoutSeconds, 300, 3600),
      maxRunSeconds: positive(w.maxRunSeconds, 1800, 86400),
      ...parseWorkflowEnvironment(w),
    };
  });
  const workflowIds = new Set(workflows.map((w) => w.id));
  function reference(value: unknown): string {
    if (typeof value !== 'string' || !workflowIds.has(value))
      throw new Error(`Unknown workflow: ${value}`);
    return value;
  }
  ids.clear();
  const schedules: Schedule[] = (raw.schedules ?? []).map((s: any) => {
    if (!s || typeof s !== 'object') throw new Error('Invalid schedule');
    const item = {
      id: id(s.id),
      workflow: reference(s.workflow),
      cron: s.cron,
      timezone: s.timezone ?? 'UTC',
      input: s.input ?? {},
    };
    if (typeof item.cron !== 'string')
      throw new Error('A schedule requires cron');
    new Intl.DateTimeFormat('en', { timeZone: item.timezone });
    nextOccurrence(item, Date.now());
    return item;
  });
  ids.clear();
  const webhooks: Webhook[] = (raw.webhooks ?? []).map((w: any) => {
    if (!w || typeof w !== 'object') throw new Error('Invalid webhook');
    if (storedSecrets && typeof w.secret === 'string' && w.secret.length >= 24)
      return {
        id: id(w.id),
        workflow: reference(w.workflow),
        secret: w.secret,
      };
    if (
      typeof w.secretEnv !== 'string' ||
      !/^[A-Z_][A-Z0-9_]*$/.test(w.secretEnv) ||
      !process.env[w.secretEnv]
    )
      throw new Error(
        `Missing webhook secret environment variable: ${w.secretEnv}`,
      );
    return {
      id: id(w.id),
      workflow: reference(w.workflow),
      secretEnv: w.secretEnv,
    };
  });
  return { workflows, schedules, webhooks };
}
