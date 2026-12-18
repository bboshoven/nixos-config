const $ = id => document.getElementById(id);
let authMode = 'token';
let token = sessionStorage.getItem('relay-token') || '', config, selected = null, jobs = [], detailStamp = '', listStamp = '', refreshing = false, sending = false;
const welcome = $('conversation').innerHTML;
async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { ...(authMode === 'token' && token ? { Authorization: `Bearer ${token}` } : {}), 'X-Rire-Request': '1', 'Content-Type': 'application/json', ...options.headers } });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) { sessionStorage.removeItem('relay-token'); token = ''; $('login').hidden = false; $('shell').hidden = true; }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}
function notice(text = '') { $('notice').textContent = text; $('notice').hidden = !text; }
function element(tag, text, className) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; }
function bubble(role, text, className = '') { const el = element('div', undefined, `message ${className}`); el.append(element('div', role, 'meta'), element('p', text)); $('conversation').append(el); }
function workflowInfo() {
  const w = config.workflows.find(w => w.id === $('workflow').value);
  $('workflow-info').textContent = w ? `${w.sandbox} · Up to ${w.maxSteps} steps · ${Math.round(w.maxRunSeconds / 60)} min active runtime` : '';
}
function newRun() {
  selected = null; detailStamp = ''; $('conversation').innerHTML = welcome; $('title').textContent = 'New conversation';
  $('status').textContent = 'Ready'; $('status').className = 'badge'; $('cancel').hidden = true; $('workflow').disabled = false;
  $('message').disabled = false; $('message').value = ''; $('send').disabled = false; $('send').textContent = 'Start run';
  $('message').placeholder = 'Describe what you’d like to accomplish…'; $('composer-hint').textContent = 'Next prompts run automatically. You can stop a run at any time.';
  notice(); renderList(); workflowInfo();
}
function renderList() {
  const stamp = JSON.stringify([jobs, selected]);
  if (stamp === listStamp) return;
  listStamp = stamp;
  $('runs').replaceChildren(); $('run-count').textContent = jobs.length;
  for (const job of jobs) {
    const button = element('button', undefined, `run${job.id === selected ? ' active' : ''}`);
    const label = job.input?.message || `${job.workflow_id} · ${job.source}`;
    button.append(element('strong', label));
    const small = element('small'); small.append(element('span', job.status), element('span', new Date(job.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))); button.append(small);
    button.onclick = () => { selected = job.id; detailStamp = ''; notice(); void refresh().catch(e => notice(e.message)); };
    $('runs').append(button);
  }
}
function renderDetail({ job, steps }) {
  const stamp = JSON.stringify([job, steps]); if (stamp === detailStamp) return; detailStamp = stamp;
  const nearBottom = $('conversation').scrollHeight - $('conversation').scrollTop - $('conversation').clientHeight < 120;
  const firstRender = $('conversation').dataset.job !== job.id;
  $('conversation').dataset.job = job.id; $('conversation').replaceChildren();
  $('title').textContent = config.workflows.find(w => w.id === job.workflow_id)?.name || job.workflow_id;
  $('status').textContent = job.status; $('status').className = `badge ${job.status}`;
  $('workflow').value = job.workflow_id; $('workflow').disabled = true; workflowInfo();
  bubble(`${job.source.toUpperCase()} · ${new Date(job.created_at).toLocaleString()}`, job.input?.message || JSON.stringify(job.input, null, 2), 'user');
  for (const step of steps) {
    if (step.number > 1) bubble(`PROMPT · STEP ${step.number}`, step.prompt, 'next');
    if (step.decision) bubble(`CODEX · STEP ${step.number}`, step.decision.summary);
    if (step.error) bubble(`STEP ${step.number}`, step.error, 'error');
  }
  const last = steps.at(-1);
  if (job.status === 'running') bubble(`CODEX · STEP ${job.step_count}`, 'Working on this step…', 'system');
  if (job.status === 'queued') bubble('RUNNER', 'Queued. The next step will start shortly.', 'system');
  if (job.status === 'waiting') bubble('CODEX NEEDS YOUR INPUT', job.question, 'question');
  if (last?.decision?.next_prompt && !['running', 'queued'].includes(job.status)) bubble('PROPOSED NEXT PROMPT', last.decision.next_prompt, 'next');
  if (job.error && job.error !== last?.error) bubble('RUNNER', job.error, 'error');
  if (job.status === 'completed') bubble('RUN COMPLETE', `${job.step_count} steps · ${Math.max(1, Math.round(job.active_ms / 1000))}s active runtime`, 'system');
  $('cancel').hidden = !['queued', 'running', 'waiting', 'interrupted'].includes(job.status);
  const canReply = ['waiting', 'failed', 'interrupted'].includes(job.status);
  $('send').disabled = !canReply; $('message').disabled = !canReply;
  $('send').textContent = job.status === 'waiting' ? 'Send reply' : canReply ? 'Resume run' : job.status === 'completed' ? 'Run complete' : ['queued', 'running'].includes(job.status) ? 'Run in progress' : 'Run stopped';
  $('message').placeholder = canReply ? 'Provide context or direction to continue…' : 'Start a new conversation for another request.';
  $('composer-hint').textContent = canReply ? 'Your reply continues this run with its remaining step and time budget.' : 'Each generated prompt runs automatically within this workflow’s limits.';
  if (nearBottom || firstRender) $('conversation').scrollTop = $('conversation').scrollHeight;
}
async function refresh() {
  if (!config || refreshing) return; refreshing = true;
  try { const data = await api('/v1/jobs'); jobs = data.jobs; renderList(); if (selected) { const id = selected; const detail = await api(`/v1/jobs/${id}`); if (selected === id) renderDetail(detail); } }
  finally { refreshing = false; }
}
function renderTriggers() {
  const area = $('trigger-content'); area.replaceChildren();
  area.append(element('div', 'API & browser chat — ready', 'trigger'));
  for (const hook of config.webhooks) area.append(element('div', `Webhook: POST /v1/webhooks/${hook.id} → ${hook.workflow}`, 'trigger'));
  for (const schedule of config.schedules) area.append(element('div', `Schedule: ${schedule.id} · ${schedule.cron} · ${schedule.timezone} · next ${new Date(schedule.nextDue).toLocaleString()}`, 'trigger'));
  if (!config.webhooks.length && !config.schedules.length) area.append(element('div', 'No webhooks or schedules configured yet.', 'trigger'));
}
async function connect() {
  config = await api('/v1/config');
  if (authMode === 'token') sessionStorage.setItem('relay-token', token);
  else sessionStorage.removeItem('relay-token');
  $('disconnect').hidden = authMode === 'proxy';
  $('workflow').replaceChildren(...config.workflows.map(w => { const option = element('option', w.name); option.value = w.id; return option; }));
  $('mode').textContent = config.mode === 'demo' ? 'DEMO MODE · No model calls' : 'CODEX MODE · Live execution';
  $('login').hidden = true; $('shell').hidden = false; $('token').value = ''; renderTriggers(); newRun(); await refresh();
}
$('login-form').onsubmit = async e => { e.preventDefault(); token = $('token').value.trim(); $('login-error').textContent = ''; try { await connect(); } catch (e) { $('login-error').textContent = e.message; } };
$('disconnect').onclick = () => { sessionStorage.removeItem('relay-token'); token = ''; config = null; selected = null; $('shell').hidden = true; $('login').hidden = false; };
$('new-run').onclick = newRun; $('workflow').onchange = workflowInfo;
$('triggers-button').onclick = () => { $('triggers').hidden = !$('triggers').hidden; };
$('conversation').onclick = e => { const button = e.target.closest('[data-prompt]'); if (button) { $('message').value = button.dataset.prompt; $('message').focus(); } };
$('composer').onsubmit = async e => {
  e.preventDefault(); if (sending || !$('message').value.trim()) return; sending = true; $('send').disabled = true;
  try {
    const job = jobs.find(j => j.id === selected);
    const path = selected ? `/v1/jobs/${selected}/${job?.status === 'waiting' ? 'reply' : 'resume'}` : '/v1/chat';
    const data = await api(path, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify({ workflow: $('workflow').value, message: $('message').value.trim() }) });
    selected = data.job.id; detailStamp = ''; $('message').value = ''; notice(); await refresh();
  } catch (e) { notice(e.message); } finally { sending = false; $('send').disabled = selected ? !['waiting', 'failed', 'interrupted'].includes(jobs.find(j => j.id === selected)?.status) : false; }
};
$('message').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !$('send').disabled) { e.preventDefault(); $('composer').requestSubmit(); } };
$('cancel').onclick = async () => { try { await api(`/v1/jobs/${selected}/cancel`, { method: 'POST' }); await refresh(); } catch (e) { notice(e.message); } };
setInterval(() => { void refresh().catch(e => notice(e.message)); }, 1500);
async function initialize() {
  const response = await fetch('/v1/auth');
  if (!response.ok) throw new Error(`Cannot check authentication (${response.status})`);
  authMode = (await response.json()).mode;
  if (authMode === 'proxy' || token) await connect();
}
void initialize().catch(e => { $('login-error').textContent = e.message; });
