import type { Agent } from './agent.js';
import type { Workflow } from './config.js';
import { Store } from './store.js';
import { resolveWorkflowEnvironment } from './environment.js';

export class Runner {
  private busy = false;
  private active?: { id: string; controller: AbortController };
  constructor(
    private store: Store,
    private agent: Agent,
  ) {}
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const job = this.store.claim();
      if (!job) return;
      const workflow: Workflow = JSON.parse(job.workflow_json);
      const controller = new AbortController();
      this.active = { id: job.id, controller };
      const budget = Math.min(
        workflow.stepTimeoutSeconds * 1000,
        workflow.maxRunSeconds * 1000 - job.active_ms,
      );
      const timer = setTimeout(
        () => controller.abort(new Error('Execution time limit reached')),
        budget,
      );
      let redact = (text: string) => text;
      try {
        const resolved = await resolveWorkflowEnvironment(workflow);
        redact = resolved.redact;
        if (controller.signal.aborted) throw controller.signal.reason;
        const result = await this.agent.run({
          workflow: {
            ...workflow,
            instructions: redact(workflow.instructions),
          },
          environment: resolved.env,
          prompt: redact(job.pending_prompt),
          images: this.store.imageInputs(job.id, job.step_count),
          threadId: job.thread_id,
          step: job.step_count,
          signal: controller.signal,
          onThread: (id) => this.store.saveThread(job.id, redact(id)),
        });
        if (controller.signal.aborted) throw controller.signal.reason;
        this.store.complete(job.id, {
          ...result,
          summary: redact(result.summary),
          next_prompt:
            result.next_prompt === null ? null : redact(result.next_prompt),
          question: result.question === null ? null : redact(result.question),
        });
      } catch (e) {
        const reason = controller.signal.aborted ? controller.signal.reason : e;
        this.store.fail(
          job.id,
          redact(reason instanceof Error ? reason.message : String(reason)),
        );
      } finally {
        clearTimeout(timer);
        this.active = undefined;
      }
    } finally {
      this.busy = false;
    }
  }
  cancel(id: string): boolean {
    const cancelled = this.store.cancel(id);
    if (cancelled && this.active?.id === id)
      this.active.controller.abort(new Error('Cancelled by user'));
    return cancelled;
  }
  async shutdown(): Promise<void> {
    this.active?.controller.abort(new Error('Server shutting down'));
    // Allow SDK cleanup to finish before the database closes.
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
