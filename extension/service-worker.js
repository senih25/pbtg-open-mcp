const HOST = 'com.bayankulu.pbt_g';
const ALLOWED_ACTIONS = new Set(['ping', 'status', 'start', 'mcp_connect', 'tools_list', 'tool_call', 'approval_response', 'model_status', 'chat']);

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

function sendNative(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(HOST, message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) return reject(new Error(err.message || 'Native messaging failed'));
      if (response?.type === 'reply') return resolve(response.payload);
      resolve(response);
    });
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;

  if (message?.action === 'open_workspace') {
    chrome.windows.getCurrent()
      .then((win) => chrome.sidePanel.open({ windowId: win.id }))
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  const action = typeof message?.action === 'string' ? message.action : '';
  if (!ALLOWED_ACTIONS.has(action)) {
    sendResponse({ ok: false, error: 'Unsupported action' });
    return false;
  }

  const nativeMessage = { action };
  if (action === 'model_status' && typeof message.model === 'string') nativeMessage.model = message.model;
  if (action === 'chat') {
    if (typeof message.model === 'string') nativeMessage.model = message.model;
    if (Array.isArray(message.messages)) nativeMessage.messages = message.messages;
  }
  if (action === 'tool_call') {
    if (typeof message.name === 'string') nativeMessage.name = message.name;
    if (message.arguments && typeof message.arguments === 'object' && !Array.isArray(message.arguments)) nativeMessage.arguments = message.arguments;
  }
  if (action === 'approval_response') {
    if (typeof message.approvalId === 'string') nativeMessage.approvalId = message.approvalId;
    nativeMessage.approved = message.approved === true;
  }

  sendNative(nativeMessage)
    .then((response) => sendResponse(response ?? { ok: false, error: 'Empty native response' }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});


let bridgePort = null;
let bridgeReconnectTimer = null;
let bridgeStarting = false;

async function handleTabBridgeRequest(message) {
  const args = message.args && typeof message.args === 'object' ? message.args : {};
  try {
    let result;
    switch (message.operation) {
      case 'list': {
        const tabs = await chrome.tabs.query({});
        result = { ok: true, tabs: tabs.map((tab) => ({
          id: tab.id, title: String(tab.title ?? '').slice(0, 500),
          url: String(tab.url ?? '').slice(0, 4000), active: Boolean(tab.active),
          windowId: tab.windowId, index: tab.index, status: tab.status ?? 'unknown'
        })) };
        break;
      }
      case 'create': {
        const tab = await chrome.tabs.create({ url: String(args.url), active: args.active !== false });
        result = { ok: true, tab: { id: tab.id, title: tab.title ?? '', url: tab.url ?? '', active: Boolean(tab.active), windowId: tab.windowId } };
        break;
      }
      case 'activate': {
        const tab = await chrome.tabs.update(Number(args.tabId), { active: true });
        result = { ok: true, tab: { id: tab.id, title: tab.title ?? '', url: tab.url ?? '', active: Boolean(tab.active), windowId: tab.windowId } };
        break;
      }
      case 'navigate': {
        const tab = await chrome.tabs.update(Number(args.tabId), { url: String(args.url), active: false });
        result = { ok: true, tab: { id: tab.id, title: tab.title ?? '', url: tab.url ?? '', active: Boolean(tab.active), windowId: tab.windowId } };
        break;
      }
      case 'close':
        await chrome.tabs.remove(Number(args.tabId));
        result = { ok: true, closed: Number(args.tabId) };
        break;
      default:
        result = { ok: false, error: 'Unsupported tab operation' };
    }
    bridgePort?.postMessage({ action: 'bridge_response', requestId: message.requestId, result });
  } catch (error) {
    bridgePort?.postMessage({ action: 'bridge_response', requestId: message.requestId, result: { ok: false, error: String(error?.message ?? error) } });
  }
}

function connectTabBridge() {
  if (bridgeStarting || bridgePort) return;
  bridgeStarting = true;
  try {
    const port = chrome.runtime.connectNative(HOST);
    bridgePort = port;
    port.onMessage.addListener((message) => {
      if (message?.id === 'bridge-start' && message?.type === 'reply' && message?.payload?.ok !== true) { try { port.disconnect(); } catch {} return; }
      if (message?.type === 'extension_request') {
        void handleTabBridgeRequest(message);
      }
    });
    port.onDisconnect.addListener(() => {
      bridgePort = null;
      bridgeStarting = false;
      if (bridgeReconnectTimer) clearTimeout(bridgeReconnectTimer);
      bridgeReconnectTimer = setTimeout(connectTabBridge, 3000);
    });
    port.postMessage({ id: 'bridge-start', action: 'bridge_start' });
    bridgeStarting = false;
  } catch {
    bridgePort = null;
    bridgeStarting = false;
    if (bridgeReconnectTimer) clearTimeout(bridgeReconnectTimer);
    bridgeReconnectTimer = setTimeout(connectTabBridge, 5000);
  }
}

connectTabBridge();
