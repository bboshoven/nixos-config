import type { Decision } from '../../src/agent';
import type { Job, Step } from '../../src/store';
import type { Workflow, Schedule } from '../../src/config';

export interface Configuration {
  mode: 'demo' | 'codex';
  workflows: Pick<
    Workflow,
    'id' | 'name' | 'instructions' | 'sandbox' | 'maxSteps' | 'maxRunSeconds'
  >[];
  schedules: (Schedule & { nextDue: number })[];
  webhooks: { id: string; workflow: string }[];
}
export type ConfigKind = 'workflows' | 'schedules' | 'webhooks';
export type Run = Omit<Job, 'workflow_json' | 'input_json'> & {
  input: unknown;
  limits: { maxSteps: number; maxRunSeconds: number };
};
export interface RunImage {
  step: number;
  position: number;
  name: string;
  dataUrl?: string;
}
export interface Detail {
  images: RunImage[];
  job: Run;
  steps: (Omit<Step, 'decision_json'> & { decision: Decision | null })[];
}
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong';
export function runLabel(run: Run) {
  const input = run.input;
  return input &&
    typeof input === 'object' &&
    'message' in input &&
    typeof input.message === 'string' &&
    input.message.trim()
    ? input.message
    : `${run.workflow_id} · ${run.source}`;
}
export function inputText(run: Run) {
  const input = run.input;
  return input &&
    typeof input === 'object' &&
    'message' in input &&
    typeof input.message === 'string'
    ? input.message
    : JSON.stringify(input, null, 2);
}
