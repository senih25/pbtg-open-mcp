const HOST = 'com.bayankulu.pbt_g';

const ui = {
  health: document.querySelector('#health'),
  tabs: [...document.querySelectorAll('.tab')],
  panels: [...document.querySelectorAll('.tab-panel')],
  modelBanner: document.querySelector('#modelBanner'),
  modelState: document.querySelector('#modelState'),
  modelSelect: document.querySelector('#modelSelect'),
  chatLog: document.querySelector('#chatLog'),
  chatForm: document.querySelector('#chatForm'),
  chatInput: document.querySelector('#chatInput'),
  sendChat: document.querySelector('#sendChat'),
  agentState: document.querySelector('#agentState'),
  toolCount: document.querySelector('#toolCount'),
  toolSearch: document.querySelector('#toolSearch'),
  refreshTools: document.querySelector('#refreshTools'),
  toolList: document.querySelector('#toolList'),
  toolDetail: document.querySelector('#toolDetail'),
  statusGrid: document.querySelector('#statusGrid'),
  refreshStatus: document.querySelector('#refreshStatus'),
  approvalDialog: document.querySelector('#approvalDialog'),
  approvalMessage: document.querySelector('#approvalMessage'),
  allowApproval: document.querySelector('#allowApproval'),
  denyApproval: document.querySelector('#denyApproval'),
};

const state = {
  port: null,
  seq: 1,
  pending: new Map(),
  chunks: new Map(),
  tools: [],
  selectedTool: null,
  messages: [],
  approval: null,
};

function setHealth(online, text) {
  ui.health.className = `health ${online ? 'online' : 'offline'}`;
  ui.health.querySelector('b').textContent = text;
}
function rejectPending(message) {
  for (const { reject } of state.pending.values()) reject(new Error(message));
  state.pending.clear();
  state.chunks.clear();
}

function handleNativeMessage(message) {
  if (message?.type === 'approval') {
    state.approval = message;
    ui.approvalMessage.textContent = message.message || 'Bu işlem kullanıcı onayı gerektiriyor.';
    if (!ui.approvalDialog.open) ui.approvalDialog.showModal();
    return;
  }

  if (message?.type === 'fatal') {
    rejectPending(message.error || 'Native host fatal error');
    setHealth(false, 'Hata');
    return;
  }

  const id = String(message?.id ?? '');
  const pending = state.pending.get(id);
  if (!pending) return;

  if (message.type === 'reply') {
    state.pending.delete(id);
    pending.resolve(message.payload);
    return;
  }

  if (message.type === 'reply_chunk') {
    let item = state.chunks.get(id);
    if (!item) {
      item = { total: Number(message.total), parts: [] };
      state.chunks.set(id, item);
    }
    item.parts[Number(message.index)] = String(message.data ?? '');
    if (item.parts.filter((x) => typeof x === 'string').length === item.total) {
      state.chunks.delete(id);
      state.pending.delete(id);
      try { pending.resolve(JSON.parse(item.parts.join(''))); }
      catch { pending.reject(new Error('Native chunk response is invalid')); }
    }
  }
}

function connectNative() {
  if (state.port) return;
  const port = chrome.runtime.connectNative(HOST);
  state.port = port;
  port.onMessage.addListener(handleNativeMessage);
  port.onDisconnect.addListener(() => {
    const error = chrome.runtime.lastError?.message || 'Native host bağlantısı kapandı';
    state.port = null;
    rejectPending(error);
    setHealth(false, 'Bağlantı yok');
  });
}
function rpc(action, payload = {}) {
  connectNative();
  return new Promise((resolve, reject) => {
    const id = String(state.seq++);
    state.pending.set(id, { resolve, reject });
    try {
      state.port.postMessage({ id, action, ...payload });
    } catch (error) {
      state.pending.delete(id);
      reject(error);
    }
  });
}

function addMessage(role, text, extraClass = '') {
  const article = document.createElement('article');
  article.className = `msg ${role} ${extraClass}`.trim();
  const label = document.createElement('div');
  label.className = 'role';
  label.textContent = role === 'user' ? 'Siz' : role === 'tool' ? 'Araç' : 'PBT-G';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  article.append(label, bubble);
  ui.chatLog.appendChild(article);
  ui.chatLog.scrollTop = ui.chatLog.scrollHeight;
}

function fmtSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const gb = bytes / (1024 ** 3);
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / (1024 ** 2))} MB`;
}

async function refreshModels() {
  const requested = localStorage.getItem('pbtg-model') || '';
  const result = await rpc('model_status', { model: requested });
  ui.modelSelect.replaceChildren();

  if (!result?.ok || !result.available) {
    ui.modelBanner.className = 'banner model-banner warn';
    ui.modelState.textContent = result?.error || 'Yerel tool-capable model bulunamadı';
    ui.modelSelect.disabled = true;
    return;
  }

  for (const model of result.models) {
    const option = document.createElement('option');
    option.value = model.name;
    option.textContent = `${model.name}${model.size ? ' · ' + fmtSize(model.size) : ''}`;
    option.selected = model.name === result.selected;
    ui.modelSelect.appendChild(option);
  }
  ui.modelSelect.disabled = false;
  ui.modelBanner.className = 'banner model-banner ok';
  ui.modelState.textContent = 'Yerel · araç kullanımı aktif';
  localStorage.setItem('pbtg-model', result.selected);
}
function toolSummary(tool) {
  const text = String(tool?.description ?? '').replace(/\s+/g, ' ').trim();
  return text || 'Açıklama yok';
}

function renderToolList() {
  const query = ui.toolSearch.value.trim().toLowerCase();
  ui.toolList.replaceChildren();
  const filtered = state.tools.filter((tool) =>
    !query || tool.name.toLowerCase().includes(query) || toolSummary(tool).toLowerCase().includes(query)
  );

  for (const tool of filtered) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `tool-item${state.selectedTool?.name === tool.name ? ' active' : ''}`;
    const name = document.createElement('strong');
    name.textContent = tool.name;
    const desc = document.createElement('span');
    desc.textContent = toolSummary(tool);
    button.append(name, desc);
    button.addEventListener('click', () => {
      state.selectedTool = tool;
      renderToolList();
      renderToolDetail(tool);
    });
    ui.toolList.appendChild(button);
  }
}

function renderToolDetail(tool) {
  ui.toolDetail.className = 'tool-detail';
  ui.toolDetail.replaceChildren();

  const title = document.createElement('h2');
  title.textContent = tool.name;
  const desc = document.createElement('p');
  desc.textContent = toolSummary(tool);
  const label = document.createElement('label');
  label.textContent = 'Arguments (JSON)';
  const input = document.createElement('textarea');
  input.value = '{}';
  input.spellcheck = false;
  const run = document.createElement('button');
  run.type = 'button';
  run.textContent = 'PBT-G ile Çalıştır';
  const result = document.createElement('pre');
  result.className = 'tool-result';
  result.textContent = 'Henüz çalıştırılmadı.';

  run.addEventListener('click', async () => {
    let args;
    try { args = JSON.parse(input.value || '{}'); }
    catch { result.textContent = 'Geçersiz JSON.'; return; }
    run.disabled = true;
    result.textContent = 'Çalıştırılıyor…';
    try {
      const response = await rpc('tool_call', { name: tool.name, arguments: args });
      result.textContent = JSON.stringify(response, null, 2);
    } catch (error) {
      result.textContent = error.message;
    } finally {
      run.disabled = false;
    }
  });

  ui.toolDetail.append(title, desc, label, input, run, result);
}
async function refreshTools() {
  ui.refreshTools.disabled = true;
  try {
    await rpc('mcp_connect');
    const result = await rpc('tools_list');
    if (!result?.ok) throw new Error(result?.error || 'Araç listesi alınamadı');
    state.tools = Array.isArray(result.tools) ? result.tools : [];
    ui.toolCount.textContent = String(state.tools.length);
    renderToolList();
  } finally {
    ui.refreshTools.disabled = false;
  }
}

function addStatusCard(label, value) {
  const card = document.createElement('div');
  card.className = 'status-card';
  const span = document.createElement('span');
  span.textContent = label;
  const strong = document.createElement('strong');
  strong.textContent = value ?? '—';
  card.append(span, strong);
  ui.statusGrid.appendChild(card);
}

async function refreshStatus() {
  const response = await rpc('status');
  ui.statusGrid.replaceChildren();
  const status = response?.status ?? {};
  addStatusCard('Çekirdek', response?.running ? 'Hazır' : 'Kapalı');
  addStatusCard('Chrome', status.ready ? 'Hazır' : 'Bekliyor');
  addStatusCard('Guard', status.guard || '—');
  addStatusCard('Sürüm', status.version || '—');
  addStatusCard('Bellek', Number.isFinite(status.rss_mb) ? `${status.rss_mb} MB` : '—');
  addStatusCard('Oturum', Array.isArray(status.sessions) ? String(status.sessions.length) : '0');
}
async function sendChat(text) {
  addMessage('user', text);
  state.messages.push({ role: 'user', content: text });
  ui.sendChat.disabled = true;
  ui.chatInput.disabled = true;
  ui.agentState.textContent = 'Yerel model düşünüyor…';

  try {
    const response = await rpc('chat', {
      model: ui.modelSelect.value,
      messages: state.messages.slice(-18),
    });

    if (Array.isArray(response?.steps)) {
      for (const step of response.steps) {
        const prefix = step.isError ? 'Hata' : 'Çalıştı';
        addMessage('tool', `${prefix}: ${step.tool}${step.summary ? '\n' + step.summary : ''}`, step.isError ? 'error' : '');
      }
    }

    const answer = response?.answer || response?.error || 'Yanıt üretilemedi.';
    addMessage('assistant', answer, response?.ok === false ? 'error' : '');
    state.messages.push({ role: 'assistant', content: answer });
  } catch (error) {
    addMessage('assistant', error.message, 'error');
  } finally {
    ui.sendChat.disabled = false;
    ui.chatInput.disabled = false;
    ui.agentState.textContent = 'Hazır';
    ui.chatInput.focus();
  }
}

async function respondApproval(approved) {
  const approval = state.approval;
  state.approval = null;
  if (!approval) return;
  if (ui.approvalDialog.open) ui.approvalDialog.close();
  try {
    await rpc('approval_response', { approvalId: approval.approvalId, approved });
  } catch (error) {
    addMessage('assistant', `Onay yanıtı iletilemedi: ${error.message}`, 'error');
  }
}
ui.tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    ui.tabs.forEach((item) => item.classList.toggle('active', item === tab));
    const target = tab.dataset.tab + 'Tab';
    ui.panels.forEach((panel) => panel.classList.toggle('active', panel.id === target));
  });
});

ui.chatForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = ui.chatInput.value.trim();
  if (!text || ui.sendChat.disabled) return;
  ui.chatInput.value = '';
  void sendChat(text);
});

ui.chatInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    ui.chatForm.requestSubmit();
  }
});

ui.modelSelect.addEventListener('change', () => {
  localStorage.setItem('pbtg-model', ui.modelSelect.value);
});
ui.toolSearch.addEventListener('input', renderToolList);
ui.refreshTools.addEventListener('click', () => void refreshTools());
ui.refreshStatus.addEventListener('click', () => void refreshStatus());
ui.allowApproval.addEventListener('click', (event) => { event.preventDefault(); void respondApproval(true); });
ui.denyApproval.addEventListener('click', (event) => { event.preventDefault(); void respondApproval(false); });
ui.approvalDialog.addEventListener('cancel', (event) => { event.preventDefault(); void respondApproval(false); });

(async () => {
  try {
    connectNative();
    const ping = await rpc('ping');
    if (!ping?.ok) throw new Error(ping?.error || 'Native host yanıt vermedi');
    setHealth(true, 'PBT-G bağlı');
    await rpc('mcp_connect');
    await Promise.all([refreshModels(), refreshTools(), refreshStatus()]);
  } catch (error) {
    setHealth(false, 'Bağlantı yok');
    ui.modelBanner.className = 'banner model-banner warn';
    ui.modelState.textContent = error.message;
  }
})();
