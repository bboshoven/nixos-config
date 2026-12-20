import { Button } from '@kobalte/core/button';
import { createSignal, For, Show } from 'solid-js';
import { useApp } from './App';
import { errorMessage, type ConfigKind } from './types';

export const sectionNames = {
  workflows: 'Workflows',
  schedules: 'Schedules',
  webhooks: 'Webhooks',
};
const itemNames = {
  workflows: 'workflow',
  schedules: 'schedule',
  webhooks: 'webhook',
};
const descriptions = {
  workflows: 'Define the instructions, permissions, and limits for your runs.',
  schedules: 'Run workflows automatically on a recurring schedule.',
  webhooks:
    'Start workflows from external events using a secure HTTP endpoint.',
};

export function ConfigurationLanding() {
  const { config } = useApp();
  return (
    <div class="mx-auto max-w-5xl">
      <h1 class="text-2xl font-semibold tracking-tight">Configuration</h1>
      <p class="mt-2 text-sm text-muted">
        Manage your workflows and the triggers that start them.
      </p>
      <nav
        class="mt-6 grid gap-4 xl:grid-cols-3"
        aria-label="Configuration management"
      >
        <For each={['workflows', 'schedules', 'webhooks'] as const}>
          {(kind) => (
            <Button
              as="a"
              href={'/configure/' + kind}
              class="min-w-0 rounded-xl border border-line bg-white p-5 text-left hover:border-accent hover:bg-wash"
            >
              <div class="flex items-center justify-between gap-3">
                <h2 class="font-semibold">{sectionNames[kind]}</h2>
                <span class="badge">{config()![kind].length}</span>
              </div>
              <p class="mt-3 text-sm leading-6 text-muted">
                {descriptions[kind]}
              </p>
              <span class="mt-4 block text-sm font-medium text-accent">
                Manage {kind} →
              </span>
            </Button>
          )}
        </For>
      </nav>
    </div>
  );
}

export default function ConfigurationOverview(props: { kind: ConfigKind }) {
  const { config, deleteConfiguration } = useApp();
  const [deleting, setDeleting] = createSignal<string>();
  const [error, setError] = createSignal('');
  const workflowName = (id: string) =>
    config()!.workflows.find((w) => w.id === id)?.name ?? id;
  function deleteReason(id: string) {
    if (props.kind !== 'workflows') return '';
    if (
      config()!.schedules.some((item) => item.workflow === id) ||
      config()!.webhooks.some((item) => item.workflow === id)
    )
      return 'Delete the linked schedules and webhooks first.';
    return config()!.workflows.length === 1
      ? 'Add another workflow before deleting the last one.'
      : '';
  }
  async function remove(id: string) {
    if (deleting()) return;
    setDeleting(id);
    setError('');
    try {
      await deleteConfiguration(props.kind, id);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setDeleting(undefined);
    }
  }
  return (
    <div class="mx-auto max-w-5xl wrap-anywhere">
      <div class="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-3">
            <h1 class="text-2xl font-semibold tracking-tight">
              {sectionNames[props.kind]}
            </h1>
            <span class="badge">{config()![props.kind].length}</span>
          </div>
          <p class="mt-2 text-sm text-muted">{descriptions[props.kind]}</p>
        </div>
        <Button
          class="primary"
          as="a"
          href={'/configure/' + props.kind + '/new'}
          disabled={props.kind !== 'workflows' && !config()!.workflows.length}
        >
          ＋ Add {itemNames[props.kind]}
        </Button>
      </div>
      <Show when={error()}>
        <p
          class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          role="alert"
        >
          {error()}
        </p>
      </Show>
      <div class="space-y-4">
        <For
          each={config()![props.kind]}
          fallback={
            <div class="rounded-xl border border-dashed border-line bg-white p-8 text-center">
              <h2 class="font-semibold">No {props.kind} yet</h2>
              <p class="mt-2 text-sm text-muted">
                Add a {itemNames[props.kind]} to get started.
              </p>
            </div>
          }
        >
          {(item) => (
            <article class="rounded-xl border border-line bg-white p-5">
              <div class="flex flex-wrap items-start justify-between gap-4">
                <div class="min-w-0 flex-1">
                  <h2 class="break-words font-semibold">
                    {'name' in item ? item.name : item.id}
                  </h2>
                  <p class="mt-1 break-all font-mono text-xs text-muted">
                    {item.id}
                  </p>
                  <Show when={'instructions' in item ? item : undefined}>
                    {(w) => (
                      <>
                        <p class="mt-3 whitespace-pre-wrap break-words text-sm leading-6">
                          {w().instructions}
                        </p>
                        <p class="mt-3 text-xs text-muted">
                          {w().sandbox} · Network{' '}
                          {w().networkAccess ? 'allowed' : 'blocked'} · Up to{' '}
                          {w().maxSteps} steps ·{' '}
                          {Math.round(w().maxRunSeconds / 60)} min active
                          runtime
                        </p>
                        <Show
                          when={
                            Object.keys(w().variables ?? {}).length ||
                            Object.keys(w().secrets ?? {}).length
                          }
                        >
                          <p class="mt-2 break-words text-xs text-muted">
                            Variables:{' '}
                            {Object.keys(w().variables ?? {}).join(', ') ||
                              'None'}
                            {' · '}Secrets:{' '}
                            {Object.keys(w().secrets ?? {}).join(', ') ||
                              'None'}
                          </p>
                        </Show>
                        <p class="mt-2 text-xs text-muted">
                          {
                            config()!.schedules.filter(
                              (trigger) => trigger.workflow === item.id,
                            ).length
                          }{' '}
                          schedules ·{' '}
                          {
                            config()!.webhooks.filter(
                              (trigger) => trigger.workflow === item.id,
                            ).length
                          }{' '}
                          webhooks
                        </p>
                      </>
                    )}
                  </Show>
                  <Show when={'workflow' in item ? item : undefined}>
                    {(trigger) => (
                      <p class="mt-3 text-sm">
                        Workflow: {workflowName(trigger().workflow)}
                      </p>
                    )}
                  </Show>
                  <Show when={'cron' in item ? item : undefined}>
                    {(schedule) => (
                      <>
                        <p class="mt-2 text-sm">
                          <span class="font-mono">{schedule().cron}</span> ·{' '}
                          {schedule().timezone}
                        </p>
                        <p class="mt-2 text-xs text-muted">
                          Next run:{' '}
                          {new Date(schedule().nextDue).toLocaleString()}
                        </p>
                      </>
                    )}
                  </Show>
                  <Show when={props.kind === 'webhooks'}>
                    <p class="mt-2 break-all font-mono text-xs text-muted">
                      POST /v1/webhooks/{item.id}
                    </p>
                  </Show>
                </div>
                <div class="max-w-52 text-right">
                  <Button
                    class="quiet"
                    as="a"
                    href={
                      '/configure/' +
                      props.kind +
                      '/' +
                      encodeURIComponent(item.id) +
                      '/edit'
                    }
                    aria-label={'Edit ' + itemNames[props.kind] + ' ' + item.id}
                  >
                    Edit
                  </Button>
                  <Button
                    class="quiet text-red-800 hover:bg-red-50"
                    disabled={!!deleting() || !!deleteReason(item.id)}
                    aria-label={
                      'Delete ' + itemNames[props.kind] + ' ' + item.id
                    }
                    onClick={() => void remove(item.id)}
                  >
                    {deleting() === item.id ? 'Deleting…' : 'Delete'}
                  </Button>
                  <Show when={deleteReason(item.id)}>
                    <p class="mt-2 text-xs text-muted">
                      {deleteReason(item.id)}
                    </p>
                  </Show>
                </div>
              </div>
            </article>
          )}
        </For>
      </div>
      <p class="mt-5 text-xs text-muted">
        Changes are saved automatically and take effect immediately.
      </p>
    </div>
  );
}
