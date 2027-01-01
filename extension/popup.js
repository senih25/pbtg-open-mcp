const ui = {
  badge: document.querySelector('#badge'),
  securityState: document.querySelector('#securityState'),
  securityDot: document.querySelector('#securityDot'),
  coreState: document.querySelector('#coreState'),
  browserState: document.querySelector('#browserState'),
  guard: document.querySelector('#guard'),
  version: document.querySelector('#version'),
  uptime: document.querySelector('#uptime'),
  memory: document.querySelector('#memory'),
  sessionCount: document.querySelector('#sessionCount'),
  sessionList: document.querySelector('#sessionList'),
  maxProcesses: document.querySelector('#maxProcesses'),
  maxSessionProcesses: document.querySelector('#maxSessionProcesses'),
  minFreeMb: document.querySelector('#minFreeMb'),
  maxSessions: document.querySelector('#maxSessions'),
  message: document.querySelector('#message'),
  refresh: document.querySelector('#refresh'),
  workspace: document.querySelector('#workspace'),
  start: document.querySelector('#start'),
};

function call(action) {
  return chrome.runtime.sendMessage({ action });
}

function setBusy(busy) {
  ui.refresh.disabled = busy;
  ui.start.disabled = busy;
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.round(seconds);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (days) return `${days}g ${hours}s`;
  if (hours) return `${hours}s ${mins}dk`;
  return `${mins}dk`;
}

function addChip(parent, label, value) {
  const chip = document.createElement('span');
  chip.className = 'chip';
  chip.textContent = `${label}: ${value}`;
  parent.appendChild(chip);
}

function renderSessions(sessions) {
  ui.sessionList.replaceChildren();
  ui.sessionCount.textContent = String(sessions.length);

  if (!sessions.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Aktif oturum yok.';
    ui.sessionList.appendChild(empty);
    return;
  }

  for (const session of sessions) {
    const card = document.createElement('div');
    card.className = 'session-card';

    const top = document.createElement('div');
    top.className = 'session-top';

    const client = document.createElement('span');
    client.className = 'session-client';
    const name = typeof session?.client?.name === 'string' ? session.client.name : 'Bilinmeyen istemci';
    const version = typeof session?.client?.version === 'string' ? session.client.version : '';
    client.textContent = version ? `${name} · ${version}` : name;

    const idle = document.createElement('span');
    idle.className = 'session-idle';
    idle.textContent = Number.isFinite(session?.idle_s) ? `${Math.round(session.idle_s)} sn boşta` : 'aktif';

    top.append(client, idle);

    const meta = document.createElement('div');
    meta.className = 'session-meta';
    addChip(meta, 'Sayfa', Array.isArray(session?.pages) ? session.pages.length : 0);
    addChip(meta, 'Süreç', Array.isArray(session?.processes) ? session.processes.length : 0);
    addChip(meta, 'Arama', Array.isArray(session?.searches) ? session.searches.length : 0);
    addChip(meta, 'Trace', session?.trace ? 'aktif' : 'yok');

    card.append(top, meta);
    ui.sessionList.appendChild(card);
  }
}

function renderStatus(response) {
  const running = Boolean(response?.ok && response.running);
  const status = running && response.status && typeof response.status === 'object' ? response.status : {};
  const guardActive = typeof status.guard === 'string' && status.guard !== 'none';
  const browserReady = status.ready === true;
  const healthy = running && guardActive && browserReady;

  ui.badge.textContent = running ? 'Çalışıyor' : 'Kapalı';
  ui.badge.className = `badge ${running ? 'ok' : 'off'}`;
  ui.securityState.textContent = healthy ? 'Koruma aktif' : running ? 'Kısmi hazır' : 'Çekirdek kapalı';
  ui.securityDot.className = `status-dot ${healthy ? 'ok' : running ? 'neutral' : 'off'}`;

  ui.coreState.textContent = running ? 'Hazır' : 'Kapalı';
  ui.browserState.textContent = running ? (browserReady ? 'Hazır' : 'Bekliyor') : '—';
  ui.guard.textContent = running ? (status.guard ?? '—') : '—';
  ui.version.textContent = running ? (status.version ?? '—') : '—';
  ui.uptime.textContent = running ? formatUptime(status.uptime_s) : '—';
  ui.memory.textContent = running && Number.isFinite(status.rss_mb) ? `${Math.round(status.rss_mb)} MB` : '—';

  const sessions = running && Array.isArray(status.sessions) ? status.sessions : [];
  renderSessions(sessions);

  const limits = running && status.limits && typeof status.limits === 'object' ? status.limits : {};
  ui.maxProcesses.textContent = Number.isFinite(limits.maxProcesses) ? String(limits.maxProcesses) : '—';
  ui.maxSessionProcesses.textContent = Number.isFinite(limits.maxSessionProcesses) ? String(limits.maxSessionProcesses) : '—';
  ui.minFreeMb.textContent = Number.isFinite(limits.minFreeMb) ? `${limits.minFreeMb} MB` : '—';
  ui.maxSessions.textContent = Number.isFinite(limits.maxSessions) ? String(limits.maxSessions) : '—';

  ui.start.hidden = running;
  ui.message.textContent = response?.error ?? (healthy
    ? 'PBT-G çekirdeği, guard ve Chrome bağlantısı hazır.'
    : running
      ? 'Çekirdek erişilebilir; bazı alt bileşenler henüz hazır olmayabilir.'
      : 'PBT-G çekirdeği kapalı. İsterseniz buradan başlatabilirsiniz.');
}

async function refresh() {
  setBusy(true);
  try {
    renderStatus(await call('status'));
  } catch (error) {
    renderStatus({ ok: false, running: false, error: error.message });
  } finally {
    setBusy(false);
  }
}

ui.refresh.addEventListener('click', refresh);
ui.workspace.addEventListener('click', async () => {
  const response = await call('open_workspace');
  if (!response?.ok) ui.message.textContent = response?.error || 'Workspace açılamadı.';
  else window.close();
});
ui.start.addEventListener('click', async () => {
  setBusy(true);
  ui.message.textContent = 'PBT-G çekirdeği başlatılıyor…';
  try {
    const response = await call('start');
    if (!response?.ok) throw new Error(response?.error || 'Başlatma başarısız');
    await refresh();
    return;
  } catch (error) {
    ui.message.textContent = error.message;
  } finally {
    setBusy(false);
  }
});

refresh();
