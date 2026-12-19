import { useBeforeLeave } from '@solidjs/router';
import { Button } from '@kobalte/core/button';
import { createSignal, Show } from 'solid-js';
import { Dialog } from '@kobalte/core/dialog';
import { TextField } from '@kobalte/core/text-field';
import SelectField from './SelectField';
import type { Api } from './api';
import { errorMessage, type ConfigKind, type Configuration } from './types';

const names = {
  workflows: 'workflow',
  schedules: 'schedule',
  webhooks: 'webhook',
};

function Field(props: {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  min?: number;
  max?: number;
  placeholder?: string;
  readOnly?: boolean;
}) {
  return (
    <TextField
      class="field"
      name={props.name}
      defaultValue={props.value ?? ''}
      required={props.required !== false}
      readOnly={props.readOnly ?? false}
    >
      <TextField.Label class="field-label">{props.label}</TextField.Label>
      <Show
        when={props.type === 'textarea'}
        fallback={
          <TextField.Input
            class="field-input"
            type={props.type ?? 'text'}
            min={props.min}
            max={props.max}
            placeholder={props.placeholder}
            pattern={props.name === 'id' ? '[a-zA-Z0-9_-]{1,64}' : undefined}
            maxlength={props.name === 'id' ? 64 : undefined}
          />
        }
      >
        <TextField.TextArea
          class="field-input min-h-24"
          placeholder={props.placeholder}
        />
      </Show>
    </TextField>
  );
}

export default function ConfigDialog(props: {
  kind: ConfigKind;
  config: Configuration;
  item?: Configuration[ConfigKind][number];
  api: Api;
  onClose: () => void;
  onCreated: (kind: ConfigKind, id: string) => Promise<void>;
}) {
  const editing = () => !!props.item;
  const workflow = () =>
    props.item && 'instructions' in props.item ? props.item : undefined;
  const schedule = () =>
    props.item && 'cron' in props.item ? props.item : undefined;
  const trigger = () =>
    props.item && 'workflow' in props.item ? props.item : undefined;
  const returnFocus = document.activeElement;
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  const [credentials, setCredentials] = createSignal<{
    id: string;
    secret: string;
  }>();
  let completed = false;
  useBeforeLeave((event) => {
    const loggingOut =
      typeof event.to === 'string' && event.to.startsWith('/login');
    if (saving() && !completed && !loggingOut) event.preventDefault();
  });
  const close = () => {
    if (!saving()) props.onClose();
  };
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (saving() || credentials()) return;
    const formData = new FormData(event.currentTarget as HTMLFormElement);
    setSaving(true);
    setError('');
    try {
      const data: Record<string, unknown> = Object.fromEntries(formData);
      if (props.kind === 'workflows') {
        for (const key of ['maxSteps', 'stepTimeoutSeconds', 'maxRunSeconds'])
          data[key] = Number(data[key]);
        data.networkAccess = data.networkAccess === 'true';
        if (!String(data.model).trim()) delete data.model;
        for (const key of ['variables', 'secrets']) {
          try {
            data[key] = JSON.parse(String(data[key] || '{}'));
          } catch {
            throw new Error(
              `${key === 'variables' ? 'Variables' : 'Secret references'} must be valid JSON.`,
            );
          }
        }
      }
      if (props.kind === 'schedules') {
        try {
          data.input = JSON.parse(String(data.input));
        } catch {
          throw new Error('Trigger input must be valid JSON.');
        }
      }
      const result = await props.api<{ item: { id: string }; secret?: string }>(
        '/v1/config/' +
          props.kind +
          (editing() ? '/' + encodeURIComponent(props.item!.id) : ''),
        {
          method: editing() ? 'PUT' : 'POST',
          body: JSON.stringify(data),
        },
      );
      // Preserve one-time credentials even if refreshing configuration fails.
      if (props.kind === 'webhooks' && !editing())
        setCredentials({ id: result.item.id, secret: result.secret! });
      await props.onCreated(props.kind, result.item.id);
      if (props.kind !== 'webhooks' || editing()) {
        completed = true;
        props.onClose();
      }
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="dialog-overlay" />
        <div class="dialog-positioner">
          <Dialog.Content
            class="dialog-content"
            onEscapeKeyDown={(event) => {
              if (saving()) event.preventDefault();
            }}
            onPointerDownOutside={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (returnFocus instanceof HTMLElement && returnFocus.isConnected)
                returnFocus.focus();
            }}
          >
            <form onSubmit={submit}>
              <div class="flex items-center justify-between gap-3">
                <Dialog.Title class="text-xl font-semibold">
                  {editing() ? 'Edit' : 'Add'} {names[props.kind]}
                </Dialog.Title>
                <Button
                  type="button"
                  class="quiet"
                  aria-label="Close"
                  disabled={saving()}
                  onClick={close}
                >
                  ✕
                </Button>
              </div>
              <Show when={!credentials()}>
                <fieldset disabled={saving()}>
                  <Field
                    name="id"
                    label="ID"
                    value={props.item?.id}
                    readOnly={editing()}
                    placeholder={
                      props.kind === 'workflows'
                        ? 'workspace-review'
                        : props.kind === 'schedules'
                          ? 'daily-review'
                          : 'ci-failure'
                    }
                  />
                  <Show
                    when={props.kind === 'workflows'}
                    fallback={
                      <>
                        <SelectField
                          name="workflow"
                          label="Workflow"
                          defaultValue={trigger()?.workflow}
                          required
                          options={props.config.workflows.map((workflow) => ({
                            value: workflow.id,
                            label: workflow.name,
                          }))}
                        />
                        <Show
                          when={props.kind === 'schedules'}
                          fallback={
                            <p class="my-3 text-sm text-muted">
                              {editing()
                                ? 'The webhook URL and bearer secret stay the same.'
                                : 'A bearer secret will be generated when you create this webhook.'}
                            </p>
                          }
                        >
                          <Field
                            name="cron"
                            label="Cron expression"
                            value={schedule()?.cron}
                            placeholder="0 9 * * 1-5"
                          />
                          <Field
                            name="timezone"
                            label="Timezone"
                            value={
                              schedule()?.timezone ??
                              (Intl.DateTimeFormat().resolvedOptions()
                                .timeZone ||
                                'UTC')
                            }
                          />
                          <Field
                            name="input"
                            label="Trigger input (JSON)"
                            type="textarea"
                            value={JSON.stringify(
                              schedule()?.input ?? {},
                              null,
                              2,
                            )}
                          />
                        </Show>
                      </>
                    }
                  >
                    <Field name="name" label="Name" value={workflow()?.name} />
                    <Field
                      name="instructions"
                      label="Instructions"
                      value={workflow()?.instructions}
                      type="textarea"
                    />
                    <Field
                      name="workingDirectory"
                      label="Workspace directory"
                      value={workflow()?.workingDirectory}
                      placeholder="/srv/workspaces/my-project"
                    />
                    <SelectField
                      name="sandbox"
                      label="Workspace permissions"
                      defaultValue={workflow()?.sandbox}
                      options={[
                        { value: 'read-only', label: 'Read only' },
                        {
                          value: 'workspace-write',
                          label: 'Allow workspace writes',
                        },
                      ]}
                    />
                    <SelectField
                      name="networkAccess"
                      label="Network access"
                      defaultValue={String(workflow()?.networkAccess ?? false)}
                      options={[
                        { value: 'false', label: 'Blocked (default)' },
                        { value: 'true', label: 'Allow network access' },
                      ]}
                    />
                    <p class="text-sm text-muted">
                      Requires Allow workspace writes. Connections follow the
                      server’s firewall rules. Changes apply to new runs;
                      existing runs keep their saved permissions.
                    </p>
                    <Field
                      name="model"
                      label="Model (optional)"
                      value={workflow()?.model}
                      required={false}
                      placeholder="Use the runner default"
                    />
                    <Field
                      name="variables"
                      label="Variables (JSON, non-sensitive values)"
                      type="textarea"
                      placeholder={'{"PROJECT_NAME":"rire"}'}
                      value={JSON.stringify(
                        workflow()?.variables ?? {},
                        null,
                        2,
                      )}
                    />
                    <Field
                      name="secrets"
                      label="Secret references (JSON)"
                      type="textarea"
                      value={JSON.stringify(workflow()?.secrets ?? {}, null, 2)}
                      placeholder={
                        '{"GITHUB_TOKEN":{"env":"RIRE_GITHUB_TOKEN"}}'
                      }
                    />
                    <p class="text-sm text-muted">
                      Names must be uppercase, such as PROJECT_NAME or
                      SERVICE_TOKEN, and appear in only one field. Leave both
                      fields as {'{}'} if unused. Use environment names or
                      absolute file paths, never secret values. Secrets are
                      loaded when each step runs.
                    </p>
                    <Field
                      name="maxSteps"
                      label="Maximum steps"
                      type="number"
                      value={String(workflow()?.maxSteps ?? 8)}
                      min={1}
                      max={100}
                    />
                    <Field
                      name="stepTimeoutSeconds"
                      label="Step timeout (seconds)"
                      type="number"
                      value={String(workflow()?.stepTimeoutSeconds ?? 300)}
                      min={1}
                      max={3600}
                    />
                    <Field
                      name="maxRunSeconds"
                      label="Maximum active runtime (seconds)"
                      type="number"
                      value={String(workflow()?.maxRunSeconds ?? 1800)}
                      min={1}
                      max={86400}
                    />
                  </Show>
                </fieldset>
              </Show>
              <p class="my-3 text-sm text-red-800" role="alert">
                {error()}
              </p>
              <Show when={credentials()}>
                {(value) => (
                  <div class="my-4 rounded-lg bg-wash p-3">
                    <p class="text-sm leading-relaxed">
                      Webhook created. Copy this bearer secret now; it is only
                      shown once.
                    </p>
                    <label class="field">
                      <span class="field-label">Webhook URL</span>
                      <input
                        class="field-input font-mono"
                        readonly
                        value={`${location.origin}/v1/webhooks/${value().id}`}
                      />
                    </label>
                    <label class="field">
                      <span class="field-label">Bearer secret</span>
                      <input
                        class="field-input font-mono"
                        readonly
                        autocomplete="off"
                        spellcheck={false}
                        value={value().secret}
                      />
                    </label>
                  </div>
                )}
              </Show>
              <div class="mt-4 flex gap-2">
                <Show when={!credentials()}>
                  <Button
                    class="primary"
                    type="submit"
                    disabled={
                      saving() ||
                      (props.kind !== 'workflows' &&
                        !props.config.workflows.length)
                    }
                  >
                    {saving()
                      ? editing()
                        ? 'Saving…'
                        : 'Creating…'
                      : editing()
                        ? 'Save changes'
                        : `Create ${names[props.kind]}`}
                  </Button>
                </Show>
                <Button
                  class="quiet"
                  type="button"
                  disabled={saving()}
                  onClick={close}
                >
                  {credentials() ? 'Done' : 'Cancel'}
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  );
}
