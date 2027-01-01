import { existsSync as __hasGuardExists } from 'node:fs'; const HAS_GUARD = __hasGuardExists(new URL('../guard/index.mjs', import.meta.url));
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

import { CoordinateBrowserInput, cdpBaseFromArgs } from '../dist/browser-input.js';
import { Router } from '../dist/sessions.js';
import { TERMINAL_TOOLS } from '../dist/terminal-tools.js';
const TERMINAL = TERMINAL_TOOLS.map(x => x.name); // published terminal tools, whatever the terminal child lists

// Protocol fixture: rejected routes must send no input.
function coordinateFixture(t, options = {}) {
 const base='http://127.0.0.1:9222', url=options.url??'https://page.example/', childUrl='https://frame.example/';
 const targets=[{id:'page',type:'page',url,webSocketDebuggerUrl:'ws://127.0.0.1:9222/devtools/page/page'},
  ...(options.frame ? [{id:'child',type:'iframe',url:childUrl,webSocketDebuggerUrl:'ws://127.0.0.1:9222/devtools/page/child'}] : [])];
 const sent=[], sockets=[], requests=[]; let lists=0;
 t.mock.method(globalThis,'fetch',async (url, init) => { requests.push({url,init}); return {ok:true,json:async()=>options.targets?.(targets) ?? targets}; });
 class Socket extends EventTarget {
  static OPEN=1;
  readyState=0;
  constructor(url) { super(); this.id=url.split('/').at(-1); sockets.push(this); queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));}); }
  close() { if(this.readyState===3)return; this.readyState=3;this.dispatchEvent(new Event('close')); }
  send(raw) {
   const {id,method,params}=JSON.parse(raw); const child=this.id==='child'; sent.push({target:this.id,method,params});
   if(options.disconnect===method || options.disconnectWhen?.({target:this.id,method,params,sent})) { this.close(); return; }
   const results={
    'Target.getTargetInfo':{targetInfo:{targetId:this.id,type:child?'iframe':'page',url:child?childUrl:url,browserContextId:'context',...(child?{parentFrameId:'page'}:{})}},
    'Page.getFrameTree':{frameTree:{frame:{id:this.id,url:(child?childUrl:url).split('#')[0],...((child?childUrl:url).includes('#')?{urlFragment:'#'+(child?childUrl:url).split('#')[1]}:{}),loaderId:'loader'}}},
    'Page.getLayoutMetrics':{cssVisualViewport:{clientWidth:800,clientHeight:600,scale:1,offsetX:0,offsetY:0},cssLayoutViewport:{clientWidth:child?300:800,clientHeight:child?200:600,pageX:0,pageY:child?0:(options.scrollY??0)}},
    'DOM.getNodeForLocation':{backendNodeId:child?2:1,frameId:this.id},
    'DOM.describeNode':{node:{nodeName:options.frame&&!child?'IFRAME':'BUTTON',...(options.frame&&!child?{frameId:'child'}:{})}},
    'DOM.getFrameOwner':{backendNodeId:1},
    'DOM.getBoxModel':{model:{content:[104,84,404,84,404,284,104,284]}},
    'Input.dispatchMouseEvent':{}
   };
   let result=structuredClone(results[method]); assert.notEqual(result,undefined,method);
   result=options.reply?.({target:this.id,method,params,result,sent}) ?? result;
   queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id,result})})));
  }
 }
 const originalSocket=globalThis.WebSocket;globalThis.WebSocket=Socket;t.after(()=>{globalThis.WebSocket=originalSocket;});
 const list=async()=>{lists++;return options.pages?.(lists) ?? {structuredContent:{pages:[{id:1,url}]}};};
 return {input:new CoordinateBrowserInput(base,list),sent,sockets,requests,dispatch:()=>sent.filter(x=>x.method==='Input.dispatchMouseEvent')};
}
const clickArgs={pageId:1,x:150,y:140};
test('coordinate config binds to the same loopback upstream',()=>{
 assert.equal(cdpBaseFromArgs([],''),null);
 assert.equal(cdpBaseFromArgs(['--browser-url=http://127.0.0.1:9222'],''),'http://127.0.0.1:9222');
 assert.equal(cdpBaseFromArgs(['--browser-url','http://[::1]:9222'],''),'http://[::1]:9222');
 assert.equal(cdpBaseFromArgs(['--browserUrl=http://127.0.0.1:9222'],''),'http://127.0.0.1:9222');
 for(const extra of ['--auto-connect','--wsEndpoint=ws://127.0.0.1:9223','-u=http://127.0.0.1:9223'])
  assert.throws(()=>cdpBaseFromArgs(['--browser-url=http://127.0.0.1:9222',extra],''));
 for(const url of ['https://127.0.0.1:9222','http://remote.example:9222','http://u:p@localhost:9222','http://localhost:9222/path','http://localhost:9222/?q=1'])
  assert.throws(()=>cdpBaseFromArgs(['--browser-url='+url],''));
 assert.throws(()=>cdpBaseFromArgs([],'http://127.0.0.1:9222'));
 assert.throws(()=>cdpBaseFromArgs(['--browser-url=http://127.0.0.1:9222'],'http://127.0.0.1:9223'));
 assert.throws(()=>cdpBaseFromArgs(['--browser-url=http://127.0.0.1:9222','--browser-url=http://127.0.0.1:9223'],''));
});
test('one click has one press/release; pointer actions each send one event',async t=>{
 const f=coordinateFixture(t);
 assert.ok(!(await f.input.call('browser_click_at',clickArgs)).isError);
 assert.deepEqual(f.dispatch().map(e=>e.params.type),['mousePressed','mouseReleased']);
 for(const [action,type,buttons] of [['move','mouseMoved',0],['down','mousePressed',1],['up','mouseReleased',0]]) {
  const before=f.dispatch().length;
  assert.ok(!(await f.input.call('browser_pointer',{...clickArgs,action})).isError);
  assert.equal(f.dispatch().length,before+1); assert.equal(f.dispatch().at(-1).params.type,type);assert.equal(f.dispatch().at(-1).params.buttons,buttons);
 }
 assert.ok(f.requests.every(r=>r.init.redirect==='error'));
 assert.ok(f.sockets.every(s=>s.readyState===3));
});
test('OOPIF uses the owned frame ID and content origin including borders',async t=>{
 const f=coordinateFixture(t,{frame:true}); const r=await f.input.call('browser_click_at',clickArgs);
 assert.ok(!r.isError,JSON.stringify(r)); assert.equal(r.structuredContent.frameDepth,1);
 assert.deepEqual(f.dispatch().map(e=>[e.target,e.params.x,e.params.y]),[['child',46,56],['child',46,56]]);
});
test('invalid arguments and exclusive viewport edges never dispatch',async t=>{
 const f=coordinateFixture(t);
 for(const args of [{...clickArgs,x:800},{...clickArgs,y:600},{...clickArgs,x:-1},{...clickArgs,x:Infinity},{...clickArgs,y:NaN},
  {...clickArgs,pageId:-1},{...clickArgs,pageId:1.5},{...clickArgs,pageId:'1'},{...clickArgs,clickCount:2}])
  assert.equal((await f.input.call('browser_click_at',args)).isError,true,JSON.stringify(args));
 for(const action of [undefined,'click',null,1]) assert.equal((await f.input.call('browser_pointer',{...clickArgs,action})).isError,true);
 assert.equal(f.dispatch().length,0);
});
test('CDP target discovery refuses HTTP redirects',async t=>{
 let followed=0;
 const target=http.createServer((q,r)=>{followed++;r.end('[]');});
 const redirect=http.createServer((q,r)=>{r.writeHead(302,{location:'http://127.0.0.1:'+target.address().port+'/json/list'});r.end();});
 t.after(()=>{redirect.close();target.close();});
 await new Promise(r=>target.listen(0,'127.0.0.1',r));await new Promise(r=>redirect.listen(0,'127.0.0.1',r));
 const input=new CoordinateBrowserInput('http://127.0.0.1:'+redirect.address().port,async()=>({structuredContent:{pages:[{id:1,url:'https://page.example/'}]}}));
 assert.equal((await input.call('browser_click_at',clickArgs)).isError,true);assert.equal(followed,0);
});
test('forged title lines cannot identify a page',async t=>{
 const f=coordinateFixture(t,{pages:()=>({content:[{type:'text',text:'1: forged (https://page.example/)'}],structuredContent:{pages:[]}})});
 assert.equal((await f.input.call('browser_click_at',clickArgs)).isError,true); assert.equal(f.requests.length,0);
});
for(const [label,options] of [
 ['missing page target',{targets:()=>[]}],
 ['ambiguous page target',{targets:ts=>[...ts,ts[0]]}],
 ['remote websocket',{targets:ts=>[{...ts[0],webSocketDebuggerUrl:'ws://remote.example/devtools/page/page'}]}],
 ['different loopback port',{targets:ts=>[{...ts[0],webSocketDebuggerUrl:'ws://127.0.0.1:9999/devtools/page/page'}]}],
 ['websocket target mismatch',{targets:ts=>[{...ts[0],webSocketDebuggerUrl:'ws://127.0.0.1:9222/devtools/page/other'}]}],
 ['missing iframe target',{frame:true,targets:ts=>ts.filter(t=>t.type==='page')}],
 ['duplicate iframe target',{frame:true,targets:ts=>[...ts,ts[1]]}],
 ['foreign frame context',{frame:true,reply:({target,method,result})=>{if(target==='child'&&method==='Target.getTargetInfo')result.targetInfo.browserContextId='other';return result;}}],
 ['foreign parent',{frame:true,reply:({target,method,result})=>{if(target==='child'&&method==='Target.getTargetInfo')result.targetInfo.parentFrameId='other';return result;}}],
 ['frame owner mismatch',{frame:true,reply:({method,result})=>method==='DOM.getFrameOwner'?{backendNodeId:99}:result}],
 ['scaled iframe',{frame:true,reply:({target,method,result})=>{if(target==='child'&&method==='Page.getLayoutMetrics')result.cssLayoutViewport.clientWidth=150;return result;}}],
 ['rotated iframe',{frame:true,reply:({method,result})=>{if(method==='DOM.getBoxModel')result.model.content[3]=90;return result;}}],
 ['changed geometry',{frame:true,reply:({method,result,sent})=>{if(method==='DOM.getBoxModel'&&sent.filter(e=>e.method===method).length>1)result.model.content=result.model.content.map((v,i)=>i%2?v:v+5);return result;}}],
 ['navigation during resolution',{reply:({method,result,sent})=>{if(method==='Page.getFrameTree'&&sent.filter(e=>e.method===method).length>1)result.frameTree.frame.loaderId='new';return result;}}],
 ['disconnected target',{disconnect:'Page.getFrameTree'}],
 ['duplicate structured page',{pages:()=>({structuredContent:{pages:[{id:1,url:'https://page.example/'},{id:1,url:'https://page.example/'}]}})}],
 ['page changes before dispatch',{pages:n=>({structuredContent:{pages:[{id:1,url:n===1?'https://page.example/':'https://other.example/'}]}})}]
]) test('coordinate input fails closed: '+label,async t=>{
 const f=coordinateFixture(t,options); const r=await f.input.call('browser_click_at',clickArgs);
 assert.equal(r.isError,true,JSON.stringify(r)); assert.equal(f.dispatch().length,0);
 assert.ok(f.sockets.every(s=>s.readyState===3));
});
test('coordinate cancellation and session isolation prevent dispatch',async t=>{
 const f=coordinateFixture(t);const abort=new AbortController();abort.abort();
 assert.equal((await f.input.call('browser_click_at',clickArgs,abort.signal)).isError,true);assert.equal(f.requests.length,0);
 const router=new Router({maxProcesses:4,maxSessionProcesses:2,minFreeMb:0},{running:async()=>new Set(),terminate:async()=>{},stopSearch:async()=>{}});
 router.open('a');router.open('b');await router.call('a','browser_new_page',{},async()=>({content:[{type:'text',text:'1: owned [selected]'}]}));
 for(const name of ['browser_click_at','browser_pointer','browser_drag_at']) {
  const r=await router.call('b',name,{...clickArgs,action:'move'},()=>f.input.call(name,{...clickArgs,action:'move'}));
  assert.equal(r.structuredContent.pbt,'isolation');
 }
 router.close('a');assert.equal((await router.call('a','browser_click_at',clickArgs,()=>f.input.call('browser_click_at',clickArgs))).structuredContent.pbt,'session_closed');
 assert.equal(f.dispatch().length,0);
});
const dragArgs={pageId:1,fromX:100,fromY:100,toX:180,toY:140};
const drags=f=>f.dispatch().map(e=>[e.params.type,e.params.x,e.params.y,e.params.button,e.params.buttons]);
test('browser_drag_at: move, press, fixed straight-line steps, release; the same call repeats exactly',async t=>{
 const f=coordinateFixture(t); const r=await f.input.call('browser_drag_at',{...dragArgs,steps:4});
 assert.ok(!r.isError,JSON.stringify(r));
 assert.deepEqual(drags(f),[['mouseMoved',100,100,'none',0],['mousePressed',100,100,'left',1],['mouseMoved',120,110,'left',1],['mouseMoved',140,120,'left',1],
  ['mouseMoved',160,130,'left',1],['mouseMoved',180,140,'left',1],['mouseReleased',180,140,'left',0]]);
 assert.deepEqual(r.structuredContent,{pageId:1,fromX:100,fromY:100,toX:180,toY:140,steps:4,localFrom:{x:100,y:100},localTo:{x:180,y:140},action:'drag',frameDepth:0});
 const g=coordinateFixture(t); assert.ok(!(await g.input.call('browser_drag_at',dragArgs)).isError);
 const h=coordinateFixture(t); assert.ok(!(await h.input.call('browser_drag_at',dragArgs)).isError);
 assert.equal(drags(g).filter(([type,,,,b])=>type==='mouseMoved'&&b===1).length,8); // 8 steps when omitted
 assert.deepEqual(drags(g),drags(h)); // deterministic: no randomness in path or count
 assert.ok([f,g,h].every(x=>x.sockets.every(s=>s.readyState===3)));
});
test('browser_drag_at: invalid arguments and points outside the viewport never dispatch',async t=>{
 const f=coordinateFixture(t);
 for(const args of [{...dragArgs,steps:0},{...dragArgs,steps:41},{...dragArgs,steps:1.5},{...dragArgs,steps:'3'},{...dragArgs,steps:null},
  {...dragArgs,toX:800},{...dragArgs,toY:600},{...dragArgs,fromY:-1},{...dragArgs,toX:NaN},{pageId:1,fromX:1,fromY:1,toX:2},{...dragArgs,x:1},{...dragArgs,pageId:'1'}])
  assert.equal((await f.input.call('browser_drag_at',args)).isError,true,JSON.stringify(args));
 assert.equal(f.dispatch().length,0);
});
test('browser_drag_at: OOPIF endpoints use frame-local coordinates in the child frame',async t=>{
 const f=coordinateFixture(t,{frame:true}); const r=await f.input.call('browser_drag_at',{pageId:1,fromX:150,fromY:140,toX:250,toY:200,steps:2});
 assert.ok(!r.isError,JSON.stringify(r)); assert.equal(r.structuredContent.frameDepth,1);
 assert.deepEqual(f.dispatch().map(e=>[e.target,e.params.type,e.params.x,e.params.y]),[['child','mouseMoved',46,56],['child','mousePressed',46,56],
  ['child','mouseMoved',96,86],['child','mouseMoved',146,116],['child','mouseReleased',146,116]]);
});
test('browser_drag_at fails closed: endpoints in different frames, or geometry changing before the press',async t=>{
 const outside={frame:true,reply:({target,method,params,result})=>{
  if(target==='page'&&method==='DOM.getNodeForLocation'&&params.x<104) return {backendNodeId:3,frameId:'page'};
  if(target==='page'&&method==='DOM.describeNode'&&params.backendNodeId===3) return {node:{nodeName:'DIV'}};
  return result;}};
 const f=coordinateFixture(t,outside); const r=await f.input.call('browser_drag_at',{pageId:1,fromX:50,fromY:50,toX:150,toY:140});
 assert.equal(r.isError,true); assert.match(r.content[0].text,/different frames/); assert.equal(f.dispatch().length,0);
 const g=coordinateFixture(t,{reply:({method,result,sent})=>{if(method==='Page.getFrameTree'&&sent.filter(e=>e.method===method).length>2)result.frameTree.frame.loaderId='new';return result;}});
 assert.equal((await g.input.call('browser_drag_at',dragArgs)).isError,true); assert.equal(g.dispatch().length,0);
});
test('browser_drag_at: a page change caused by the hover move stops the drag before the press',async t=>{
 const f=coordinateFixture(t,{reply:({method,result,sent})=>{
  if(method==='DOM.getNodeForLocation'&&sent.some(e=>e.method==='Input.dispatchMouseEvent'))result.backendNodeId=7;return result;}});
 const r=await f.input.call('browser_drag_at',dragArgs);
 assert.equal(r.isError,true); assert.match(r.content[0].text,/changed before dispatch/); assert.equal(r.structuredContent.interrupted,undefined);
 assert.deepEqual(f.dispatch().map(e=>e.params.type),['mouseMoved']);
});
test('browser_drag_at: cancelled after the press, the button is still released where the pointer was',async t=>{
 const abort=new AbortController();
 const f=coordinateFixture(t,{reply:({method,params,result})=>{if(method==='Input.dispatchMouseEvent'&&params.type==='mousePressed')abort.abort();return result;}});
 const r=await f.input.call('browser_drag_at',dragArgs,abort.signal);
 assert.equal(r.isError,true);
 assert.deepEqual(r.structuredContent,{pbt:'coordinate_input_failed',interrupted:true,released:true,releasedAt:{x:100,y:100}});
 assert.match(r.content[0].text,/drag interrupted after the press .*mouse button released at \(100, 100\)/);
 assert.deepEqual(drags(f).at(-1),['mouseReleased',100,100,'left',0]);
 assert.equal(drags(f).filter(([type])=>type==='mousePressed').length,1);
 assert.ok(f.sockets.every(s=>s.readyState===3));
});
test('coordinate input hit-tests in document coordinates on a scrolled page and accepts URL fragments',async t=>{
 const f=coordinateFixture(t,{scrollY:900});
 assert.ok(!(await f.input.call('browser_click_at',clickArgs)).isError);
 assert.ok(f.sent.filter(e=>e.method==='DOM.getNodeForLocation').every(e=>e.params.x===150&&e.params.y===1040)); // viewport point + scroll
 assert.deepEqual(f.dispatch().map(e=>[e.params.x,e.params.y]),[[150,140],[150,140]]); // input stays in viewport coordinates
 const url='https://page.example/analysis#1';
 const g=coordinateFixture(t,{url,pages:()=>({structuredContent:{pages:[{id:1,url}]}})});
 assert.ok(!(await g.input.call('browser_drag_at',dragArgs)).isError);
 const h=coordinateFixture(t,{url,pages:()=>({structuredContent:{pages:[{id:1,url}]}}),reply:({method,result})=>{if(method==='Page.getFrameTree')result.frameTree.frame.urlFragment='#2';return result;}});
 assert.equal((await h.input.call('browser_click_at',clickArgs)).isError,true); assert.equal(h.dispatch().length,0); // a different fragment is a changed target
});
test('browser_drag_at: a connection lost mid-drag is reported as not confirmed released',async t=>{
 const f=coordinateFixture(t,{disconnectWhen:({method,params,sent})=>method==='Input.dispatchMouseEvent'&&params.type==='mouseMoved'&&params.buttons===1&&
  sent.filter(e=>e.params?.buttons===1&&e.params?.type==='mouseMoved').length===3});
 const r=await f.input.call('browser_drag_at',{...dragArgs,steps:4});
 assert.equal(r.isError,true);
 assert.deepEqual(r.structuredContent,{pbt:'coordinate_input_failed',interrupted:true,released:false,releasedAt:{x:140,y:120}});
 assert.match(r.content[0].text,/not confirmed released at \(140, 120\)/);
});
const fixture=path.join(root,'test/fixtures/fake-child.mjs');
const logs=fs.mkdtempSync(path.join(os.tmpdir(),'pbt-logs-'));
const fakes={PBT_LOG_DIR:logs,PBT_BROWSER_COMMAND:'node',PBT_BROWSER_ARGS:JSON.stringify([fixture]),PBT_CHROME_ARGS:'["--browser-url=http://127.0.0.1:9222"]',PBT_TERMINAL_COMMAND:'node',PBT_TERMINAL_ARGS:JSON.stringify([fixture])};
async function connect(t,extra){ const client=new Client({name:'test',version:'1'},{capabilities:{}}); t.after(()=>client.close()); await client.connect(new StdioClientTransport({command:'node',args:[path.join(root,'dist/index.js')],env:{...process.env,...fakes,...extra}})); return client; }
// Coordinate input needs the global WebSocket (Node 22+); on Node 20 it is not offered (see the test below).
const coordinateOffered = typeof WebSocket === 'function';
test('unified server prefixes and forwards both child tool surfaces',async t=>{
 const client=await connect(t,{PBT_GUARD_MODULE:'none'});
 const tools=await client.listTools(); assert.deepEqual(tools.tools.map(x=>x.name).sort(),[...(coordinateOffered?['browser_click_at','browser_drag_at','browser_pointer']:[]),'browser_echo','browser_get_config',...TERMINAL].sort());
 const a=await client.callTool({name:'browser_echo',arguments:{value:'browser-ok'}}); assert.match(a.content?.[0]?.text??'',/browser-ok/);
 const b=await client.callTool({name:'terminal_get_config',arguments:{}}); assert.equal(b.structuredContent?.config?.product,'personal-browser-terminal-mcp');
 const c=await client.callTool({name:'browser_click_at',arguments:{pageId:1,x:10,y:10}}); assert.equal(c.isError,true); assert.match(c.content?.[0]?.text??'',/Coordinate input failed closed|Coordinate input is unavailable/);
 assert.equal(client.getInstructions(),undefined);
});
test('without a global WebSocket (Node 20) coordinate tools are not offered, a direct call fails closed, and the reason is logged',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pbt-nows-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const client=new Client({name:'test',version:'1'},{capabilities:{}}); t.after(()=>client.close());
 // Node 22+ can switch the global off; Node 20 has none to begin with.
 await client.connect(new StdioClientTransport({command:process.execPath,args:[...(coordinateOffered?['--no-experimental-websocket']:[]),path.join(root,'dist/index.js')],env:{...process.env,...fakes,PBT_LOG_DIR:dir,PBT_GUARD_MODULE:'none'}}));
 assert.deepEqual((await client.listTools()).tools.map(x=>x.name).sort(),['browser_echo','browser_get_config',...TERMINAL].sort());
 const r=await client.callTool({name:'browser_click_at',arguments:{pageId:1,x:10,y:10}}); assert.equal(r.isError,true); assert.match(r.content[0].text,/no global WebSocket \(Node 22 or newer is required\)/);
 const log=fs.readdirSync(dir).filter(f=>f.endsWith('.jsonl')).map(f=>fs.readFileSync(path.join(dir,f),'utf8')).join('');
 assert.match(log,/"event":"coordinate_input_unavailable","reason":"websocket_unavailable"/);
});
test('PBT_GUARD_MODULE intercepts tool calls',async t=>{
 const client=await connect(t,{PBT_GUARD_MODULE:path.join(root,'test/fixtures/fake-guard.mjs')});
 const blocked=await client.callTool({name:'terminal_echo',arguments:{value:'deny'}}); assert.equal(blocked.isError,true); assert.match(blocked.content[0].text,/guard blocked terminal_echo/);
 const ok=await client.callTool({name:'browser_echo',arguments:{value:'fine'}}); assert.match(ok.content[0].text,/fine/); assert.equal(ok.content[1].text,'guarded');
 const coordinate=await client.callTool({name:'browser_pointer',arguments:{pageId:1,x:5,y:5,action:'move'}}); assert.equal(coordinate.isError,true); assert.equal(coordinate.content.at(-1)?.text,'guarded');
});
test('a configured PBT-G whose guard/ is missing refuses to start (no silent unguarded fallback)',async t=>{
 const copy=path.join(root,'test',`.tmp-noguard-${process.pid}`); fs.mkdirSync(path.join(copy,'dist'),{recursive:true}); t.after(()=>fs.rmSync(copy,{recursive:true,force:true}));
 for(const f of fs.readdirSync(path.join(root,'dist'))) fs.copyFileSync(path.join(root,'dist',f),path.join(copy,'dist',f)); fs.copyFileSync(path.join(root,'package.json'),path.join(copy,'package.json'));
 const policy=path.join(copy,'policy.json'); fs.writeFileSync(policy,'{}');
 const r=spawnSync(process.execPath,[path.join(copy,'dist/index.js')],{env:{...process.env,...fakes,PBT_GUARD_POLICY:policy},input:'',encoding:'utf8',timeout:30000});
 assert.notEqual(r.status,0); assert.match(r.stderr,/guard\/index\.mjs is missing: refusing to start unguarded/);
 const explicit=spawnSync(process.execPath,[path.join(copy,'dist/index.js')],{env:{...process.env,...fakes,PBT_GUARD_POLICY:policy,PBT_GUARD_MODULE:'none'},input:'',encoding:'utf8',timeout:30000});
 assert.doesNotMatch(explicit.stderr,/refusing to start/);
});
test('bundled PBT-G loads by default: policy, audit trail and one workspace for both layers', { skip: !HAS_GUARD },async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pbt-core-')); const ws=path.join(dir,'ws'); const audit=path.join(dir,'audit.jsonl'); const policy=path.join(dir,'policy.json');
 fs.writeFileSync(policy,JSON.stringify({workspaceRoots:[ws],auditLog:audit,tools:{browser_echo:'allow'}}));
 const client=await connect(t,{PBT_GUARD_POLICY:policy});
 assert.match(client.getInstructions()??'',/PBT-G\/\d+\.\d+\.\d+/);
 const blocked=await client.callTool({name:'terminal_echo',arguments:{value:'x'}}); assert.equal(blocked.isError,true); assert.match(blocked.content[0].text,/^PBT-G blocked terminal_echo: unknown tool/);
 const ok=await client.callTool({name:'browser_echo',arguments:{value:'y'}}); const argv=JSON.parse(ok.content[0].text).argv; // canonical: links and 8.3 short names resolved
 assert.deepEqual(argv.slice(argv.indexOf('--workspace'),argv.indexOf('--workspace')+2),['--workspace',path.join(fs.realpathSync.native(dir),'ws')]);
 let lines=[]; for(let i=0;i<50&&lines.length<2;i++){ await new Promise(r=>setTimeout(r,40)); lines=fs.existsSync(audit)?fs.readFileSync(audit,'utf8').trim().split('\n'):[]; }
 const entries=lines.map(l=>JSON.parse(l)); assert.deepEqual(entries.map(e=>[e.tool,e.outcome,e.client]),[['terminal_echo','blocked','test/1'],['browser_echo','ok','test/1']]);
});
