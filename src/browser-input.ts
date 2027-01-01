// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu.

type ToolResult = { isError?: boolean; content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown> };
type ListPages = (signal?: AbortSignal) => Promise<any>;
type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;
type Point = readonly [number, number];
// Registers the cleanup that must still reach the page after the call fails or is cancelled (a held mouse button).
type OnInterrupt = (cleanup: ((send: Send) => Promise<void>) | null) => void;
class DragInterrupted extends Error {
  // released() is read after withCdp has run the release cleanup.
  constructor(cause: unknown, readonly releasedAt: { x: number; y: number }, readonly released: () => boolean) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const done = () => { clearTimeout(timer); reject(signal.reason ?? new Error('cancelled')); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', done); resolve(); }, ms);
  signal.addEventListener('abort', done, { once: true });
});

export const COORDINATE_INPUT_TOOLS = [
  {
    name: 'browser_click_at',
    description: 'Send one left click at a CSS-pixel viewport coordinate. Requires loopback CDP; ambiguous targets and unsupported frame transforms fail closed.',
    inputSchema: { type: 'object', properties: {
      pageId: { type: 'integer', minimum: 0, description: 'Page ID from browser_list_pages.' },
      x: { type: 'number', minimum: 0 }, y: { type: 'number', minimum: 0 }
    }, required: ['pageId','x','y'], additionalProperties: false }
  },
  {
    name: 'browser_pointer',
    description: 'Send one left mouse move/down/up event at a CSS-pixel viewport coordinate. Requires loopback CDP; no automatic repetition.',
    inputSchema: { type: 'object', properties: {
      pageId: { type: 'integer', minimum: 0 }, x: { type: 'number', minimum: 0 }, y: { type: 'number', minimum: 0 },
      action: { type: 'string', enum: ['move','down','up'] }
    }, required: ['pageId','x','y','action'], additionalProperties: false }
  },
  {
    name: 'browser_drag_at',
    description: 'Drag with the left mouse button from one CSS-pixel viewport coordinate to another in a straight line: press at the start, then a fixed number of evenly spaced moves at a fixed pace, then release at the end. Both points must be in the viewport and in the same frame. If the drag is interrupted after the press, the button is still released at the last point reached. Requires loopback CDP; deterministic, no randomness.',
    inputSchema: { type: 'object', properties: {
      pageId: { type: 'integer', minimum: 0, description: 'Page ID from browser_list_pages.' },
      fromX: { type: 'number', minimum: 0 }, fromY: { type: 'number', minimum: 0 },
      toX: { type: 'number', minimum: 0 }, toY: { type: 'number', minimum: 0 },
      steps: { type: 'integer', minimum: 1, maximum: 40, description: 'Moves between press and release (8 when omitted).' }
    }, required: ['pageId','fromX','fromY','toX','toY'], additionalProperties: false }
  }
] as const;
const DRAG_STEPS = 8, DRAG_PACE_MS = 16;

const fail = (text: string): ToolResult => ({ isError: true, content: [{ type: 'text', text }], structuredContent: { pbt: 'coordinate_input_failed' } });
const number = (v: unknown, name: string) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a finite number`);
  return v;
};
function loopback(raw: string, protocol: string): URL {
  const u = new URL(raw);
  if (u.protocol !== protocol || !['127.0.0.1','localhost','[::1]'].includes(u.hostname) || u.username || u.password || u.search || u.hash)
    throw new Error('coordinate input requires a loopback CDP endpoint without credentials, query or fragment');
  return u;
}
export function cdpBaseFromArgs(args: string[], explicit = process.env.PBT_BROWSER_CDP_URL): string | null {
  const names = ['--browser-url', '--browserUrl', '-u'];
  const urls = args.flatMap((a, i) => names.includes(a.split('=')[0]) ? [a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[i + 1] ?? ''] : []);
  if (!urls.length && !explicit) return null;
  if (args.some(a => /^(?:--(?:autoConnect|auto-connect|wsEndpoint|ws-endpoint)|-w)(?:=|$)/.test(a)))
    throw new Error('coordinate input cannot combine browser connection modes');
  // A separate endpoint could refer to a different browser with the same page URL.
  if (urls.length !== 1) throw new Error('coordinate input requires exactly one upstream --browser-url');
  const u = loopback(urls[0], 'http:');
  if (u.pathname !== '/' || (explicit && loopback(explicit, 'http:').href !== u.href))
    throw new Error('coordinate CDP endpoint must match the upstream --browser-url origin');
  return u.origin;
}
function pageUrlFromList(result: any, pageId: number): string {
  // Titles are WEB_CONTENT and may contain forged page-list lines. Never parse them as IDs.
  const pages = result?.structuredContent?.pages;
  if (result?.isError || !Array.isArray(pages)) throw new Error('structured browser_list_pages unavailable');
  const matches = pages.filter((p: any) => p?.id === pageId);
  if (matches.length !== 1 || typeof matches[0].url !== 'string') throw new Error(`browser page ${pageId} is missing or ambiguous`);
  const url = new URL(matches[0].url);
  if (!['http:','https:'].includes(url.protocol)) throw new Error('coordinate input requires an HTTP(S) page');
  return matches[0].url;
}
async function cdpTargets(base: string, signal: AbortSignal): Promise<any[]> {
  const res = await fetch(`${base}/json/list`, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]) });
  if (!res.ok) throw new Error(`CDP target list failed: HTTP ${res.status}`);
  const targets = await res.json();
  if (!Array.isArray(targets)) throw new Error('CDP target list is invalid');
  return targets;
}
function oneTarget(base: string, targets: any[], type: string, pick: (t: any) => boolean): any {
  const matches = targets.filter(t => t?.type === type && pick(t));
  if (matches.length !== 1) throw new Error(`CDP ${type} target is missing or ambiguous (matches=${matches.length})`);
  const t = matches[0];
  if (typeof t.id !== 'string' || typeof t.webSocketDebuggerUrl !== 'string') throw new Error('CDP target identity unavailable');
  const ws = loopback(t.webSocketDebuggerUrl, 'ws:');
  if (ws.host !== new URL(base).host || ws.pathname !== `/devtools/page/${t.id}`) throw new Error('CDP websocket does not match the endpoint and target');
  return t;
}
async function withCdp<T>(wsUrl: string, signal: AbortSignal, run: (send: Send, onInterrupt: OnInterrupt) => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  if (typeof WebSocket !== 'function') throw new Error('global WebSocket is unavailable; Node 22+ is required for coordinate input');
  const ws = new WebSocket(wsUrl); let next = 1;
  const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  const rejectPending = () => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('CDP connection closed')); } pending.clear(); };
  let cleanup = null as ((send: Send) => Promise<void>) | null;
  // With a cleanup registered the socket stays open after cancellation until the cleanup has run.
  const abort = () => { rejectPending(); if (!cleanup) ws.close(); };
  signal.addEventListener('abort', abort, { once: true });
  const command = (checkSignal: boolean): Send => (method, params = {}) => new Promise((resolve, reject) => {
    if (checkSignal) signal.throwIfAborted();
    if (ws.readyState !== WebSocket.OPEN) throw new Error('CDP connection closed');
    const id = next++, timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP command timeout: ${method}`)); }, 3000);
    pending.set(id, { resolve, reject, timer });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { clearTimeout(timer); pending.delete(id); reject(e); }
  });
  ws.addEventListener('close', rejectPending);
  ws.addEventListener('error', rejectPending);
  ws.addEventListener('message', ev => {
    try {
      const msg = JSON.parse(String(ev.data)), p = pending.get(msg.id);
      if (!p) return; pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`)); else p.resolve(msg.result);
    } catch {}
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const done = (err?: Error) => { clearTimeout(timer); ws.removeEventListener('open', open); ws.removeEventListener('error', error); ws.removeEventListener('close', error); signal.removeEventListener('abort', error); err ? reject(err) : resolve(); };
      const open = () => done(), error = () => done(new Error('CDP websocket connection failed or cancelled'));
      const timer = setTimeout(() => done(new Error('CDP websocket connect timeout')), 3000);
      ws.addEventListener('open', open, { once: true }); ws.addEventListener('error', error, { once: true }); ws.addEventListener('close', error, { once: true }); signal.addEventListener('abort', error, { once: true });
    });
    return await run(command(true), fn => { cleanup = fn; });
  } finally {
    signal.removeEventListener('abort', abort);
    const pendingCleanup = cleanup; cleanup = null;
    if (pendingCleanup) { rejectPending(); await pendingCleanup(command(false)).catch(() => {}); }
    ws.close(); rejectPending();
  }
}
async function checkedPoint(send: Send, x: number, y: number, iframe: boolean) {
  const m = await send('Page.getLayoutMetrics'), v = m?.cssVisualViewport;
  // Chrome reports the top visual viewport on OOPIF sessions; its layout viewport is frame-local.
  const bounds = iframe ? m?.cssLayoutViewport : v;
  const w = number(bounds?.clientWidth, 'viewport width'), h = number(bounds?.clientHeight, 'viewport height');
  if (w <= 0 || h <= 0 || x < 0 || y < 0 || x >= w || y >= h) throw new Error('coordinate outside viewport');
  if (v.scale !== 1 || v.offsetX !== 0 || v.offsetY !== 0) throw new Error('zoomed or offset visual viewport is unsupported');
  // DOM.getNodeForLocation takes document coordinates: the viewport point plus this document's scroll offset.
  const l = m?.cssLayoutViewport;
  return { width: w, height: h, scrollX: number(l?.pageX, 'scroll x'), scrollY: number(l?.pageY, 'scroll y') };
}
async function targetState(send: Send, target: any, x: number, y: number) {
  const info = (await send('Target.getTargetInfo')).targetInfo;
  const root = (await send('Page.getFrameTree')).frameTree?.frame;
  // The frame tree reports the URL without its fragment; the fragment comes separately.
  if (info?.targetId !== target.id || info?.type !== target.type || info?.url !== target.url || root?.id !== target.id || `${root?.url}${root?.urlFragment ?? ''}` !== target.url)
    throw new Error('CDP target changed or detached');
  const viewport = await checkedPoint(send, x, y, target.type === 'iframe');
  const hit = await send('DOM.getNodeForLocation', { x: Math.floor(x + viewport.scrollX), y: Math.floor(y + viewport.scrollY), includeUserAgentShadowDOM: true });
  if (hit.frameId !== root.id || typeof hit.backendNodeId !== 'number') throw new Error('unsupported or detached frame hit');
  const node = (await send('DOM.describeNode', { backendNodeId: hit.backendNodeId })).node;
  if (!node) throw new Error('CDP hit node unavailable');
  let frame = null;
  if (['IFRAME','FRAME'].includes(node.nodeName)) {
    if (typeof node.frameId !== 'string') throw new Error('frame identity unavailable');
    const owner = await send('DOM.getFrameOwner', { frameId: node.frameId });
    if (owner.backendNodeId !== hit.backendNodeId) throw new Error('frame owner mismatch');
    const q = (await send('DOM.getBoxModel', { backendNodeId: owner.backendNodeId })).model?.content;
    if (!Array.isArray(q) || q.length !== 8 || !q.every(Number.isFinite) || q[1] !== q[3] || q[2] !== q[4] || q[5] !== q[7] || q[0] !== q[6] || q[2] <= q[0] || q[5] <= q[1])
      throw new Error('unsupported frame transform');
    frame = { id: node.frameId, x: q[0], y: q[1], width: q[2] - q[0], height: q[5] - q[1] };
    if (x < frame.x || y < frame.y || x >= frame.x + frame.width || y >= frame.y + frame.height) throw new Error('coordinate is outside frame content');
  }
  return { info, loaderId: root.loaderId, viewport, hit, frame };
}

export class CoordinateBrowserInput {
  constructor(private readonly base: string | null, private readonly listPages: ListPages) {}

  async call(name: string, args: Record<string, unknown>, cancellation?: AbortSignal): Promise<ToolResult> {
    if (!this.base) return fail('Coordinate input is unavailable: configure the upstream loopback --browser-url.');
    if (typeof WebSocket !== 'function') return fail('Coordinate input is unavailable: this Node.js has no global WebSocket (Node 22 or newer is required).');
    try {
      const descriptor = COORDINATE_INPUT_TOOLS.find(t => t.name === name);
      if (!descriptor) throw new Error('unknown coordinate tool');
      if (Object.keys(args).some(k => !(k in descriptor.inputSchema.properties))) throw new Error('unknown coordinate input argument');
      const pageId = number(args.pageId, 'pageId');
      if (!Number.isSafeInteger(pageId) || pageId < 0) throw new Error('pageId must be a non-negative integer');
      const drag = name === 'browser_drag_at';
      const points: Point[] = drag ? [[number(args.fromX, 'fromX'), number(args.fromY, 'fromY')], [number(args.toX, 'toX'), number(args.toY, 'toY')]]
        : [[number(args.x, 'x'), number(args.y, 'y')]];
      if (points.some(([px, py]) => px < 0 || py < 0)) throw new Error('coordinate outside viewport');
      if (name === 'browser_pointer' && !['move','down','up'].includes(args.action as string)) throw new Error('action must be move, down, or up');
      const steps = args.steps === undefined ? DRAG_STEPS : number(args.steps, 'steps');
      if (drag && (!Number.isSafeInteger(steps) || steps < 1 || steps > 40)) throw new Error('steps must be an integer from 1 to 40');
      const [x, y] = points[0];
      const base = loopback(this.base, 'http:').origin;
      const signal = AbortSignal.any([...(cancellation ? [cancellation] : []), AbortSignal.timeout(15000)]);
      signal.throwIfAborted();
      const pageUrl = pageUrlFromList(await this.listPages(signal), pageId);
      const page = oneTarget(base, await cdpTargets(base, signal), 'page', t => t.url === pageUrl);
      const route = async (target: any, local: Point[], validateParent: () => Promise<void>, parent?: { id: string; context?: string; frame: { width: number; height: number } }, depth = 0): Promise<ToolResult> => {
        if (depth > 8) throw new Error('frame nesting exceeds supported depth');
        return withCdp(target.webSocketDebuggerUrl, signal, async (send, onInterrupt) => {
          const resolve = async () => { const all = []; for (const [px, py] of local) all.push(await targetState(send, target, px, py)); return all; };
          const states = await resolve(), state = states[0];
          // A drag stays in one frame: every point hits the same frame owner (or none) in this document.
          if (states.some(s => s.frame?.id !== state.frame?.id)) throw new Error('drag endpoints are in different frames');
          if (parent && (state.info.browserContextId !== parent.context || state.info.parentFrameId !== parent.id ||
              state.viewport.width !== parent.frame.width || state.viewport.height !== parent.frame.height))
            throw new Error('frame parent, context or scale mismatch');
          const validate = async () => {
            await validateParent();
            if (JSON.stringify(await resolve()) !== JSON.stringify(states)) throw new Error('input target or geometry changed before dispatch');
          };
          if (state.frame) {
            const child = oneTarget(base, await cdpTargets(base, signal), 'iframe', t => t.id === state.frame!.id);
            return route(child, local.map(([px, py]) => [px - state.frame!.x, py - state.frame!.y] as const), validate,
              { id: target.id, context: state.info.browserContextId, frame: state.frame }, depth + 1);
          }
          await validate();
          const [localX, localY] = local[0];
          const mouse = (type: string, [mx, my]: Point, buttons: number, viaSend = send) => viaSend('Input.dispatchMouseEvent', { type, x: mx, y: my,
            button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' });
          if (drag) {
            const [from, to] = local;
            let last: Point = from;
            await mouse('mouseMoved', from, 0);
            await validate(); // the hover can change the page: check both endpoints again right before the press
            // From the press on, a failure or cancellation still releases the button where the pointer last was.
            let released = false;
            onInterrupt(async raw => { await mouse('mouseReleased', last, 0, raw); released = true; });
            try {
              await mouse('mousePressed', from, 1);
              for (let i = 1; i <= steps; i++) {
                await pause(DRAG_PACE_MS, signal);
                const point: Point = [from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps];
                await mouse('mouseMoved', point, 1);
                last = point;
              }
              await mouse('mouseReleased', to, 0);
              onInterrupt(null);
            } catch (e) {
              throw new DragInterrupted(e, { x: points[0][0] + last[0] - from[0], y: points[0][1] + last[1] - from[1] }, () => released);
            }
            return { content: [{ type: 'text', text: `Drag dispatched on page ${pageId} from (${x}, ${y}) to (${points[1][0]}, ${points[1][1]}) in ${steps} steps.` }],
              structuredContent: { pageId, fromX: x, fromY: y, toX: points[1][0], toY: points[1][1], steps, localFrom: { x: from[0], y: from[1] }, localTo: { x: to[0], y: to[1] }, action: 'drag', frameDepth: depth } };
          }
          const action = args.action;
          const types = name === 'browser_click_at' ? ['mousePressed','mouseReleased'] : [action === 'move' ? 'mouseMoved' : action === 'down' ? 'mousePressed' : 'mouseReleased'];
          for (const type of types) await mouse(type, local[0], type === 'mousePressed' ? 1 : 0);
          return { content: [{ type: 'text', text: `Pointer input dispatched on page ${pageId} at (${x}, ${y}).` }], structuredContent: { pageId, x, y, localX, localY, action: action ?? 'click', frameDepth: depth } };
        });
      };
      return await route(page, points, async () => {
        signal.throwIfAborted();
        if (pageUrlFromList(await this.listPages(signal), pageId) !== pageUrl) throw new Error('browser page changed before dispatch');
        const current = oneTarget(base, await cdpTargets(base, signal), 'page', t => t.url === pageUrl);
        if (current.id !== page.id) throw new Error('browser target changed before dispatch');
      });
    } catch (e) {
      if (e instanceof DragInterrupted) {
        const released = e.released(), at = e.releasedAt;
        return { ...fail(`Coordinate input failed: drag interrupted after the press (${e.message}); mouse button ${released ? 'released' : 'not confirmed released'} at (${at.x}, ${at.y}).`),
          structuredContent: { pbt: 'coordinate_input_failed', interrupted: true, released, releasedAt: at } };
      }
      return fail(`Coordinate input failed closed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
