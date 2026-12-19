import { Button } from '@kobalte/core/button';
import { createEffect, createSignal, For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { inputText, type Detail, type RunImage, errorMessage } from './types';
import { useApp } from './App';

function Message(props: {
  role: string;
  children: JSX.Element;
  kind?: 'user' | 'next' | 'error' | 'question' | 'system';
}) {
  return (
    <div
      class={[
        'message',
        {
          'ml-[5%] rounded-xl bg-slate-100 px-5 py-4 sm:ml-[12%]':
            props.kind === 'user',
          'rounded-r-lg border-l-2 border-[#9dc7b6] bg-[#f4f9f6] px-4 py-2':
            props.kind === 'next',
          'rounded-lg bg-orange-50 p-4 text-orange-800': props.kind === 'error',
          'rounded-lg border border-[#d1e6df] bg-wash p-4':
            props.kind === 'question',
          'text-sm text-muted': props.kind === 'system',
        },
      ]}
    >
      <div class="message-meta">{props.role}</div>
      <div class="whitespace-pre-wrap break-words">{props.children}</div>
    </div>
  );
}

export default function Conversation(props: { detail: Detail | undefined }) {
  const { api } = useApp();
  const [images, setImages] = createSignal<RunImage[]>([]);
  const [imageError, setImageError] = createSignal('');
  let revision = 0;
  // Fetch image bytes only when attachments change, rather than on every poll.
  createEffect(
    () =>
      props.detail
        ? `${props.detail.job.id}:${props.detail.images.length}`
        : '',
    () => {
      const current = ++revision;
      setImages([]);
      setImageError('');
      const detail = props.detail;
      if (!detail?.images.length) return;
      void api<{ images: RunImage[] }>(`/v1/jobs/${detail.job.id}/images`).then(
        (result) => {
          if (current === revision) setImages(result.images);
        },
        (error) => {
          if (current === revision) setImageError(errorMessage(error));
        },
      );
    },
  );
  const previews = (step: number) => (
    <div class="mt-3 flex flex-wrap gap-3">
      <For each={images().filter((image) => image.step === step)}>
        {(image) => (
          <figure class="max-w-64">
            <img
              src={image.dataUrl}
              alt={image.name}
              loading="lazy"
              class="max-h-64 rounded-lg border border-line object-contain"
            />
            <figcaption
              class="mt-1 truncate text-xs text-muted"
              title={image.name}
            >
              {image.name}
            </figcaption>
          </figure>
        )}
      </For>
    </div>
  );
  let container!: HTMLDivElement;
  let previousId: string | undefined;
  createEffect(
    () => props.detail,
    (detail) => {
      if (!detail || !container) return;
      const nearBottom =
        container.scrollHeight - container.scrollTop - container.clientHeight <
        120;
      const first = previousId !== detail.job.id;
      previousId = detail.job.id;
      if (nearBottom || first)
        queueMicrotask(() => {
          container.scrollTop = container.scrollHeight;
        });
    },
  );
  return (
    <div
      ref={container}
      class="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-9"
      aria-live="polite"
    >
      <div class="mx-auto max-w-[760px]">
        <Show
          when={props.detail}
          fallback={<p class="text-sm text-muted">Loading conversation…</p>}
        >
          {(detail) => (
            <>
              <Message
                role={`${detail().job.source.toUpperCase()} · ${new Date(detail().job.created_at).toLocaleString()}`}
                kind="user"
              >
                {inputText(detail().job)}
                {previews(1)}
              </Message>
              <Show when={imageError()}>
                <p class="text-sm text-orange-800">
                  Could not load images: {imageError()}
                </p>
              </Show>
              <For each={detail().steps}>
                {(step) => (
                  <>
                    <Show when={step.number > 1}>
                      <Message
                        role={`PROMPT · STEP ${step.number}`}
                        kind="next"
                      >
                        {step.prompt}
                        {previews(step.number)}
                      </Message>
                    </Show>
                    <Show when={step.decision}>
                      <Message role={`CODEX · STEP ${step.number}`}>
                        {step.decision?.summary}
                      </Message>
                    </Show>
                    <Show when={step.error}>
                      <Message role={`STEP ${step.number}`} kind="error">
                        {step.error}
                      </Message>
                    </Show>
                  </>
                )}
              </For>
              <Show
                when={
                  detail().job.step_count > 0 &&
                  detail().images.some(
                    (image) => image.step > detail().job.step_count,
                  )
                }
              >
                <Message role="ATTACHED FOR NEXT STEP" kind="user">
                  {previews(detail().job.step_count + 1)}
                </Message>
              </Show>
              <Show when={detail().job.status === 'running'}>
                <Message
                  role={`CODEX · STEP ${detail().job.step_count}`}
                  kind="system"
                >
                  Working on this step…
                </Message>
              </Show>
              <Show when={detail().job.status === 'queued'}>
                <Message role="RUNNER" kind="system">
                  Queued. The next step will start shortly.
                </Message>
              </Show>
              <Show when={detail().job.status === 'waiting'}>
                <Message role="CODEX NEEDS YOUR INPUT" kind="question">
                  {detail().job.question}
                </Message>
              </Show>
              <Show
                when={
                  detail().steps.at(-1)?.decision?.next_prompt &&
                  !['running', 'queued'].includes(detail().job.status)
                }
              >
                <Message role="PROPOSED NEXT PROMPT" kind="next">
                  {detail().steps.at(-1)?.decision?.next_prompt}
                </Message>
              </Show>
              <Show
                when={
                  detail().job.error &&
                  detail().job.error !== detail().steps.at(-1)?.error
                }
              >
                <Message role="RUNNER" kind="error">
                  {detail().job.error}
                </Message>
              </Show>
              <Show when={detail().job.status === 'completed'}>
                <Message role="RUN COMPLETE" kind="system">
                  {detail().job.step_count} steps ·{' '}
                  {Math.max(1, Math.round(detail().job.active_ms / 1000))}s
                  active runtime
                </Message>
              </Show>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

export function NewConversation(props: { onPrompt: (prompt: string) => void }) {
  return (
    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-7 sm:px-9">
      <div class="mx-auto max-w-[760px]">
        {' '}
        <section class="mx-auto mt-[5vh] max-w-[600px] text-center sm:mt-[9vh]">
          <div class="mb-5 text-5xl text-accent">✳</div>
          <p class="eyebrow">FROM REQUEST TO RESULT</p>
          <h1 class="my-5 text-[clamp(34px,4vw,47px)] leading-tight font-medium tracking-[-1.8px]">
            What should Codex
            <br />
            work on?
          </h1>
          <p class="leading-7 text-muted">
            Start with a request. Codex will work through it,
            <br class="hidden sm:block" /> choosing the next prompt as it goes.
          </p>
          <div class="mt-8 grid gap-3 text-left sm:grid-cols-2">
            <For
              each={[
                {
                  title: 'Explore this workspace',
                  hint: 'Understand the files and structure',
                  prompt:
                    'Inspect the workspace and explain how it is organized.',
                },
                {
                  title: 'Find the next improvement',
                  hint: 'Review and prioritize useful work',
                  prompt:
                    'Review the workspace and suggest the most useful next improvement.',
                },
              ]}
            >
              {(item) => (
                <Button
                  class="rounded-xl border border-line p-4 text-left text-sm font-semibold hover:bg-wash"
                  onClick={() => props.onPrompt(item.prompt)}
                >
                  {item.title}
                  <span class="mt-2 block text-xs font-normal text-muted">
                    {item.hint}
                  </span>
                </Button>
              )}
            </For>
          </div>
        </section>
      </div>
    </div>
  );
}
