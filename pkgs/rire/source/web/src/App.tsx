import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onSettled,
  useContext,
} from 'solid-js';
import type { JSX } from '@solidjs/web';
import { useLocation, useMatch, useNavigate } from '@solidjs/router';
import { createApi } from './api';
import {
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  type ImageInput,
} from '../../src/images';
import {
  errorMessage,
  type ConfigKind,
  type Configuration,
  type Detail,
  type Run,
} from './types';

function createAppState() {
  const [authMode, setAuthMode] = createSignal<'token' | 'proxy'>('token');
  const [token, setToken] = createSignal(
    sessionStorage.getItem('relay-token') ?? '',
  );
  const [config, setConfig] = createSignal<Configuration>();
  const [jobs, setJobs] = createSignal<Run[]>([], {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const runMatch = useMatch(() => '/runs/:id');
  const selected = () => runMatch()?.params.id ?? null;
  const navigate = useNavigate();
  const location = useLocation();
  const [bootstrapping, setBootstrapping] = createSignal(true);
  const [detail, setDetail] = createSignal<Detail | undefined>(undefined, {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  const [workflow, setWorkflow] = createSignal('');
  const [message, setMessage] = createSignal('');
  const [images, setImages] = createSignal<ImageInput[]>([]);
  const [attaching, setAttaching] = createSignal(false);
  let attachmentRevision = 0;
  function clearImages() {
    attachmentRevision++;
    setImages([]);
    setAttaching(false);
  }
  async function addImages(files: File[]) {
    if (!files.length || !canSend() || attaching()) return;
    const revision = attachmentRevision;
    setAttaching(true);
    try {
      if (images().length + files.length > MAX_IMAGES)
        throw new Error('Attach up to 4 images per message.');
      const existingBytes = images().reduce(
        (sum, image) => sum + (image.dataUrl.split(',')[1]!.length * 3) / 4,
        0,
      );
      if (
        existingBytes + files.reduce((sum, file) => sum + file.size, 0) >
        MAX_TOTAL_IMAGE_BYTES
      )
        throw new Error('Images must total at most 8 MiB.');
      const additions = await Promise.all(
        files.map(async (file): Promise<ImageInput> => {
          if (!['image/png', 'image/jpeg'].includes(file.type))
            throw new Error('Choose PNG or JPEG images.');
          if (file.size > MAX_IMAGE_BYTES)
            throw new Error('Each image must be at most 5 MiB.');
          if (file.name.length > 200)
            throw new Error('Image names must be at most 200 characters.');
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () =>
              reject(new Error('Cannot read ' + file.name));
            reader.onabort = () => reject(new Error('Image read cancelled'));
            reader.readAsDataURL(file);
          });
          return { name: file.name, dataUrl };
        }),
      );
      if (revision === attachmentRevision) {
        setImages((previous) => [...previous, ...additions]);
        setNotice('');
      }
    } catch (error) {
      if (revision === attachmentRevision) setNotice(errorMessage(error));
    } finally {
      if (revision === attachmentRevision) setAttaching(false);
    }
  }
  function removeImage(index: number) {
    setImages((previous) =>
      previous.filter((_, position) => position !== index),
    );
  }
  const [notice, setNotice] = createSignal('');
  const [loginError, setLoginError] = createSignal('');
  const [connecting, setConnecting] = createSignal(false);
  const [sending, setSending] = createSignal(false);
  let refreshing = false;
  let session = 0;

  function disconnect() {
    session++;
    sessionStorage.removeItem('relay-token');
    setToken('');
    setConfig(undefined);
    setJobs([]);
    setDetail(undefined);
    navigate(
      `/login?next=${encodeURIComponent(location.pathname + location.search)}`,
      { replace: true },
    );
    setMessage('');
    clearImages();
    setNotice('');
  }
  const api = createApi({ token, authMode, onUnauthorized: disconnect });
  const currentJob = createMemo(() =>
    selected() && detail()?.job.id === selected() ? detail()?.job : undefined,
  );
  const currentWorkflow = createMemo(() =>
    config()?.workflows.find(
      (w) => w.id === (currentJob()?.workflow_id ?? workflow()),
    ),
  );
  const canReply = () =>
    !!currentJob() &&
    ['waiting', 'failed', 'interrupted'].includes(currentJob()!.status);
  const canSend = () =>
    !sending() && !attaching() && (selected() ? canReply() : !!workflow());
  const sendLabel = () => {
    if (sending()) return 'Sending…';
    if (!selected()) return 'Start run';
    const status = currentJob()?.status;
    return status === 'waiting'
      ? 'Send reply'
      : canReply()
        ? 'Resume run'
        : status === 'completed'
          ? 'Run complete'
          : ['queued', 'running'].includes(status ?? '')
            ? 'Run in progress'
            : 'Run stopped';
  };
  async function refresh() {
    if (!config() || refreshing) return;
    refreshing = true;
    const activeSession = session;
    try {
      const data = await api<{ jobs: Run[] }>('/v1/jobs');
      if (session !== activeSession) return;
      setJobs(data.jobs);
      const id = selected();
      if (id) {
        const result = await api<Detail>(`/v1/jobs/${id}`);
        if (session === activeSession && selected() === id) setDetail(result);
      }
    } finally {
      refreshing = false;
    }
  }
  createEffect(
    () => [selected(), !!config()] as const,
    ([id, connected]) => {
      setDetail(undefined);
      setMessage('');
      clearImages();
      setNotice('');
      if (!id || !connected) return;
      const activeSession = session;
      void api<Detail>(`/v1/jobs/${encodeURIComponent(id)}`).then(
        (result) => {
          if (selected() === id && session === activeSession) setDetail(result);
        },
        (error) => {
          if (selected() === id && session === activeSession)
            setNotice(errorMessage(error));
        },
      );
    },
  );
  async function connect() {
    if (connecting()) return;
    setConnecting(true);
    setLoginError('');
    try {
      const result = await api<Configuration>('/v1/config');
      if (authMode() === 'token')
        sessionStorage.setItem('relay-token', token());
      else sessionStorage.removeItem('relay-token');
      setConfig(result);
      setWorkflow(result.workflows[0]?.id ?? '');
      // Commit the connection before refresh reads the configuration.
      flush();
      await refresh();
    } catch (error) {
      if (config()) setNotice(errorMessage(error));
      else setLoginError(errorMessage(error));
    } finally {
      setConnecting(false);
    }
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canSend() || (!message().trim() && !images().length)) return;
    setSending(true);
    const id = selected();
    const activeSession = session;
    try {
      const result = await api<{ job: Run }>(
        id
          ? `/v1/jobs/${id}/${currentJob()?.status === 'waiting' ? 'reply' : 'resume'}`
          : '/v1/chat',
        {
          method: 'POST',
          headers: { 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify({
            workflow: workflow(),
            message: message().trim(),
            images: images(),
          }),
        },
      );
      if (session !== activeSession) return;
      setJobs((previous) => [
        result.job,
        ...previous.filter((job) => job.id !== result.job.id),
      ]);
      if (selected() === id) {
        if (!id) navigate(`/runs/${encodeURIComponent(result.job.id)}`);
        setDetail({
          job: result.job,
          images: detail()?.job.id === result.job.id ? detail()!.images : [],
          steps: detail()?.job.id === result.job.id ? detail()!.steps : [],
        });
        setMessage('');
        clearImages();
        setNotice('');
      }
      await refresh();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSending(false);
    }
  }
  async function cancel() {
    const id = selected();
    if (!id) return;
    try {
      await api(`/v1/jobs/${id}/cancel`, { method: 'POST' });
      await refresh();
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }
  async function configCreated(kind: ConfigKind, id: string) {
    const result = await api<Configuration>('/v1/config');
    setConfig(result);
    if (kind === 'workflows' && !selected()) setWorkflow(id);
  }
  async function deleteConfiguration(kind: ConfigKind, id: string) {
    await api(`/v1/config/${kind}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    // Keep the overview and composer in sync without another network request.
    setConfig(
      (previous) =>
        previous && {
          ...previous,
          [kind]: previous[kind].filter((item) => item.id !== id),
        },
    );
    if (kind === 'workflows' && workflow() === id)
      setWorkflow(config()!.workflows.find((item) => item.id !== id)?.id ?? '');
  }
  onSettled(() => {
    void (async () => {
      try {
        const response = await fetch('/v1/auth');
        if (!response.ok)
          throw new Error(`Cannot check authentication (${response.status})`);
        const auth: { mode: 'token' | 'proxy' } = await response.json();
        setAuthMode(auth.mode);
        flush();
        if (auth.mode === 'proxy' || token()) await connect();
      } catch (error) {
        setLoginError(errorMessage(error));
      } finally {
        setBootstrapping(false);
      }
    })();
    const timer = setInterval(() => {
      void refresh().catch((error) => setNotice(errorMessage(error)));
    }, 1500);
    return () => clearInterval(timer);
  });
  return {
    authMode,
    token,
    setToken,
    config,
    jobs,
    selected,
    detail,
    workflow,
    setWorkflow,
    message,
    setMessage,
    images,
    addImages,
    removeImage,
    attaching,
    notice,
    loginError,
    connecting,
    sending,
    bootstrapping,
    disconnect,
    api,
    currentJob,
    currentWorkflow,
    canReply,
    canSend,
    sendLabel,
    refresh,
    connect,
    submit,
    cancel,
    configCreated,
    deleteConfiguration,
  };
}

const AppContext = createContext<ReturnType<typeof createAppState>>();
export const useApp = () => useContext(AppContext);

export default function App(props: { children?: JSX.Element }) {
  const state = createAppState();
  return <AppContext value={state}>{props.children}</AppContext>;
}
