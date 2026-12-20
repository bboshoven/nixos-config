import { Button } from '@kobalte/core/button';
import { TextField } from '@kobalte/core/text-field';
import { createEffect, For, Show } from 'solid-js';
import { useLocation, useNavigate, useParams } from '@solidjs/router';
import type { JSX } from '@solidjs/web';
import SelectField from './SelectField';
import Conversation, { NewConversation } from './Conversation';
import ConfigDialog from './ConfigDialog';
import ConfigurationOverview, { sectionNames } from './ConfigurationOverview';
export {
  default as ConfigurationOverview,
  ConfigurationLanding,
} from './ConfigurationOverview';
import { useApp } from './App';
import { runLabel, type ConfigKind } from './types';

export function Login() {
  const { authMode, token, setToken, connect, connecting, loginError, config } =
    useApp();
  const location = useLocation();
  const navigate = useNavigate();
  createEffect(
    () => !!config(),
    (connected) => {
      if (!connected) return;
      const next = new URLSearchParams(location.search).get('next') ?? '/';
      const target = new URL(next, window.location.origin);
      navigate(
        target.origin === window.location.origin && target.pathname !== '/login'
          ? target.pathname + target.search
          : '/',
        { replace: true },
      );
    },
  );
  return (
    <div class="grid min-h-dvh place-items-center bg-[#f4f8f7] p-6">
      <form
        class="w-full max-w-[440px] rounded-[20px] border border-line bg-white p-9 shadow-xl shadow-ink/5"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <div class="brand-mark mb-7">R</div>
        <p class="eyebrow">CODEX WORKFLOW RUNNER</p>
        <h1 class="my-4 text-3xl font-semibold tracking-tight">
          Your work, in motion.
        </h1>
        <p class="text-sm leading-6 text-muted">
          Connect to Relay to start workflows and follow every step.
        </p>
        <Show when={authMode() === 'token'}>
          <TextField
            class="field mt-7"
            value={token()}
            onChange={setToken}
            required
          >
            <TextField.Label class="field-label">API token</TextField.Label>
            <TextField.Input
              class="field-input"
              type="password"
              autocomplete="off"
              placeholder="Enter your runner’s API token"
            />
          </TextField>
        </Show>
        <Button class="primary w-full" type="submit" disabled={connecting()}>
          {connecting() ? 'Connecting…' : 'Connect to runner'}
        </Button>
        <p class="mt-3 text-sm text-red-800" role="alert">
          {loginError()}
        </p>
        <Show when={authMode() === 'token'}>
          <small class="mt-5 block text-xs leading-5 text-muted">
            Your token stays in this tab’s session storage. Disconnect to clear
            it.
          </small>
        </Show>
      </form>
    </div>
  );
}

export function Workspace(props: { children?: JSX.Element }) {
  const {
    config,
    jobs,
    selected,
    currentJob,
    currentWorkflow,
    authMode,
    disconnect,
    cancel,
    notice,
    bootstrapping,
  } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  createEffect(
    () => [bootstrapping(), !!config()] as const,
    ([checking, connected]) => {
      if (!checking && !connected)
        navigate(
          `/login?next=${encodeURIComponent(location.pathname + location.search)}`,
          { replace: true },
        );
    },
  );
  return (
    <Show
      when={config()}
      fallback={
        <p class="p-6 text-muted" role="status">
          Connecting to runner…
        </p>
      }
    >
      {(configuration) => (
        <div class="flex h-dvh flex-col overflow-hidden min-[600px]:grid min-[600px]:grid-cols-[190px_minmax(0,1fr)] lg:grid-cols-[270px_minmax(0,1fr)]">
          <aside class="flex min-h-0 min-w-0 shrink-0 items-center gap-2 overflow-hidden border-b border-line bg-[#f8faf9] p-3 min-[600px]:flex-col min-[600px]:items-stretch min-[600px]:border-r min-[600px]:border-b-0 min-[600px]:p-5">
            <div class="flex shrink-0 items-center gap-3 min-[600px]:mb-7">
              <div class="brand-mark">R</div>
              <div class="hidden min-[600px]:block">
                <strong class="text-xl font-semibold">Relay</strong>
                <small class="mt-1 hidden text-[11px] text-muted lg:block">
                  Codex workflow runner
                </small>
              </div>
            </div>
            <Button
              class="shrink-0 rounded-lg border border-line bg-white px-3 py-2.5 text-left text-xs font-medium hover:bg-wash min-[600px]:mb-7 min-[600px]:text-sm"
              as="a"
              href="/"
            >
              ＋ New conversation
            </Button>
            <div class="eyebrow mb-3 hidden shrink-0 justify-between min-[600px]:flex">
              RECENT RUNS <span>{jobs().length}</span>
            </div>
            <nav
              class="max-h-32 min-h-0 min-w-0 flex-1 overflow-y-auto min-[600px]:max-h-none"
              aria-label="Workflow runs"
            >
              <For each={jobs()}>
                {(job) => (
                  <Button
                    class={[
                      'mb-1 block w-full rounded-lg p-2 text-left hover:bg-wash min-[600px]:p-3',
                      { 'bg-[#e6f0ea]': selected() === job.id },
                    ]}
                    as="a"
                    href={`/runs/${encodeURIComponent(job.id)}`}
                  >
                    <strong class="block max-w-[130px] truncate text-xs font-medium min-[600px]:max-w-none min-[600px]:text-sm">
                      {runLabel(job)}
                    </strong>
                    <small class="mt-1 flex justify-between gap-2 text-[10px] text-muted min-[600px]:text-xs">
                      <span>{job.status}</span>
                      <span class="hidden min-[600px]:inline">
                        {new Date(job.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </small>
                  </Button>
                )}
              </For>
            </nav>
            <div class="mt-auto hidden shrink-0 border-t border-line pt-4 min-[600px]:block">
              <p class="mb-2 text-[10px] font-semibold tracking-wider text-muted">
                {configuration().mode === 'demo'
                  ? 'DEMO MODE · No model calls'
                  : 'CODEX MODE · Live execution'}
              </p>
              <nav aria-label="Manage configuration">
                <Button
                  class="quiet block w-full text-left"
                  as="a"
                  href="/configure"
                >
                  Configuration
                </Button>
              </nav>
              <Show when={authMode() === 'token'}>
                <Button class="quiet w-full text-left" onClick={disconnect}>
                  Disconnect
                </Button>
              </Show>
            </div>
          </aside>
          <main class="flex min-h-0 min-w-0 flex-1 flex-col">
            <header class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4 sm:px-9">
              <div class="min-w-0">
                <span class="eyebrow">WORKSPACE</span>
                <h2 class="mt-1 truncate text-base font-semibold">
                  {selected()
                    ? (currentWorkflow()?.name ??
                      currentJob()?.workflow_id ??
                      'Conversation')
                    : location.pathname.startsWith('/configure')
                      ? (sectionNames[
                          location.pathname.split('/')[2] as ConfigKind
                        ] ?? 'Configuration')
                      : 'New conversation'}
                </h2>
              </div>
              <div class="flex items-center gap-1 sm:gap-3">
                <Button class="quiet" as="a" href="/configure">
                  Configure
                </Button>
                <span class="badge" data-status={currentJob()?.status}>
                  {selected() ? (currentJob()?.status ?? 'Loading') : 'Ready'}
                </span>
                <Show
                  when={
                    currentJob() &&
                    ['queued', 'running', 'waiting', 'interrupted'].includes(
                      currentJob()!.status,
                    )
                  }
                >
                  <Button class="quiet" onClick={() => void cancel()}>
                    Stop run
                  </Button>
                </Show>
                <Show when={authMode() === 'token'}>
                  <Button class="quiet min-[600px]:hidden" onClick={disconnect}>
                    Disconnect
                  </Button>
                </Show>
              </div>
            </header>
            <Show when={notice()}>
              <div
                class="mx-5 mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm"
                role="status"
              >
                {notice()}
              </div>
            </Show>

            {props.children}
          </main>
        </div>
      )}
    </Show>
  );
}

function Composer() {
  const {
    selected,
    currentWorkflow,
    currentJob,
    message,
    setMessage,
    images,
    addImages,
    removeImage,
    attaching,
    canSend,
    canReply,
    workflow,
    setWorkflow,
    sending,
    submit,
    sendLabel,
    config,
  } = useApp();
  let imagePicker!: HTMLInputElement;
  return (
    <div class="mx-auto w-full max-w-[872px] shrink-0 px-5 py-4 sm:px-9">
      <div class="mb-2 text-xs text-muted">
        <Show when={currentWorkflow()}>
          {(w) => (
            <>
              {w().sandbox} · Up to{' '}
              {currentJob()?.limits.maxSteps ?? w().maxSteps} steps ·{' '}
              {Math.round(
                (currentJob()?.limits.maxRunSeconds ?? w().maxRunSeconds) / 60,
              )}{' '}
              min active runtime
            </>
          )}
        </Show>
      </div>
      <form
        class="rounded-2xl border border-[#cddbdc] bg-white p-4 shadow-lg shadow-ink/5"
        onSubmit={submit}
        onDragOver={(event: DragEvent) => {
          if (event.dataTransfer?.types.includes('Files'))
            event.preventDefault();
        }}
        onDrop={(event: DragEvent) => {
          if (!event.dataTransfer?.files.length) return;
          event.preventDefault();
          void addImages(Array.from(event.dataTransfer.files));
        }}
      >
        <input
          ref={imagePicker}
          type="file"
          accept="image/png,image/jpeg"
          multiple
          class="sr-only"
          aria-label="Choose images"
          disabled={!canSend()}
          onChange={(event) => {
            void addImages(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
        />
        <Show when={images().length}>
          <div class="mb-3 flex flex-wrap gap-3">
            <For each={images()}>
              {(image, index) => (
                <div class="relative w-24">
                  <img
                    src={image.dataUrl}
                    alt={image.name}
                    class="h-20 w-24 rounded-lg border border-line object-cover"
                  />
                  <p class="truncate text-xs text-muted" title={image.name}>
                    {image.name}
                  </p>
                  <Button
                    type="button"
                    class="absolute right-0 top-0 rounded bg-white px-2 text-sm"
                    disabled={sending() || attaching()}
                    aria-label={'Remove ' + image.name}
                    onClick={() => removeImage(index())}
                  >
                    ×
                  </Button>
                </div>
              )}
            </For>
          </div>
        </Show>
        <TextField
          id="message"
          value={message()}
          onChange={setMessage}
          required={!images().length}
          disabled={!canSend()}
        >
          <TextField.Label class="sr-only">Message</TextField.Label>
          <TextField.TextArea
            class="min-h-14 w-full border-0 bg-transparent text-[15px] leading-6 placeholder:text-[#7d8f95]"
            rows={2}
            maxlength={20000}
            placeholder={
              selected()
                ? canReply()
                  ? 'Provide context or direction to continue…'
                  : 'Start a new conversation for another request.'
                : 'Describe what you’d like to accomplish…'
            }
            onPaste={(event: ClipboardEvent) => {
              const files = Array.from(event.clipboardData?.files ?? []);
              if (files.length) {
                event.preventDefault();
                void addImages(files);
              }
            }}
            onKeyDown={(
              event: KeyboardEvent & {
                currentTarget: HTMLTextAreaElement;
              },
            ) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.isComposing &&
                canSend()
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </TextField>
        <div class="mt-2 flex items-center justify-between gap-3">
          <SelectField
            name="workflow"
            label="Workflow"
            compact
            disabled={!!selected() || sending()}
            value={currentJob()?.workflow_id ?? workflow()}
            onChange={setWorkflow}
            options={config()!.workflows.map((w) => ({
              value: w.id,
              label: w.name,
            }))}
          />
          <Button
            type="button"
            class="text-sm text-accent"
            disabled={!canSend() || images().length >= 4}
            onClick={() => imagePicker.click()}
          >
            {attaching() ? 'Reading images…' : 'Attach images'}
          </Button>
          <Button class="primary" type="submit" disabled={!canSend()}>
            {sendLabel()}
          </Button>
        </div>
      </form>
      <p class="mt-3 text-center text-xs text-muted">
        {canReply()
          ? 'Your reply continues this run with its remaining step and time budget.'
          : 'Next prompts run automatically. You can stop a run at any time.'}
      </p>
    </div>
  );
}

export function NewRunPage() {
  const { setMessage } = useApp();
  return (
    <>
      <NewConversation
        onPrompt={(prompt) => {
          setMessage(prompt);
          document.getElementById('message-textarea')?.focus();
        }}
      />
      <Composer />
    </>
  );
}
export function RunPage() {
  const { currentJob, detail } = useApp();
  return (
    <>
      <Conversation detail={currentJob() ? detail() : undefined} />
      <Composer />
    </>
  );
}

export function ConfigurePage(props: { children?: JSX.Element }) {
  const location = useLocation();
  const active = (kind: ConfigKind) =>
    location.pathname.startsWith('/configure/' + kind);
  const isLanding = () => location.pathname.replace(/\/$/, '') === '/configure';
  return (
    <section class="min-h-0 flex-1 overflow-auto bg-[#f9fbfa] px-5 py-5 sm:px-9">
      <nav
        class="mb-7 flex flex-wrap gap-2 border-b border-line pb-4"
        aria-label="Configuration sections"
      >
        <Button
          as="a"
          href="/configure"
          class={['quiet', { 'bg-wash font-semibold': isLanding() }]}
          aria-current={isLanding() ? 'page' : undefined}
        >
          Overview
        </Button>
        <For each={['workflows', 'schedules', 'webhooks'] as const}>
          {(kind) => (
            <Button
              as="a"
              href={'/configure/' + kind}
              class={['quiet', { 'bg-wash font-semibold': active(kind) }]}
              aria-current={active(kind) ? 'page' : undefined}
            >
              {sectionNames[kind]}
            </Button>
          )}
        </For>
      </nav>
      {props.children}
    </section>
  );
}

export function CreateConfiguration(props: { kind: ConfigKind }) {
  const { config, api, configCreated } = useApp();
  const navigate = useNavigate();
  return (
    <>
      <ConfigurationOverview kind={props.kind} />
      <ConfigDialog
        kind={props.kind}
        config={config()!}
        api={api}
        onClose={() => navigate('/configure/' + props.kind)}
        onCreated={configCreated}
      />
    </>
  );
}

export function EditConfiguration(props: { kind: ConfigKind }) {
  const { config, api, configCreated } = useApp();
  const params = useParams();
  const navigate = useNavigate();
  const item = () =>
    config()![props.kind].find((item) => item.id === params.id);
  return (
    <>
      <ConfigurationOverview kind={props.kind} />
      <Show
        when={item()}
        fallback={
          <p class="mt-4 text-sm" role="alert">
            This definition could not be found.{' '}
            <a class="quiet" href={'/configure/' + props.kind}>
              Back to {sectionNames[props.kind].toLowerCase()}
            </a>
          </p>
        }
      >
        {(item) => (
          <ConfigDialog
            kind={props.kind}
            config={config()!}
            item={item()}
            api={api}
            onClose={() => navigate('/configure/' + props.kind)}
            onCreated={configCreated}
          />
        )}
      </Show>
    </>
  );
}

export function NotFound() {
  return (
    <div class="p-9">
      <h1 class="text-xl font-semibold">Page not found</h1>
      <a class="quiet mt-4 inline-block" href="/">
        New conversation
      </a>
    </div>
  );
}
