import http from 'node:http';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const html = `<!doctype html><meta charset="utf-8"><title>PBT coordinate fixture</title>
<style>body{margin:0}button{position:fixed;left:20px;top:20px;width:120px;height:60px}#drag{position:fixed;left:220px;top:20px;width:80px;height:80px;background:#ccc}</style>
<button id="click">Click target</button><div id="drag">Drag target</div><pre id="state">READY</pre>
<script>
let down=false; const state=document.querySelector('#state');
document.querySelector('#click').addEventListener('click',e=>{state.textContent=e.isTrusted?'CLICK_TRUSTED':'CLICK_UNTRUSTED';document.title=state.textContent;});
document.addEventListener('mousedown',e=>{if(e.target.id==='drag'){down=true;state.textContent='DRAG_START';}});
document.addEventListener('mousemove',e=>{if(down&&e.buttons===1&&e.clientX>300&&e.clientY>100){state.textContent='DRAG_MOVED';}});
document.addEventListener('mouseup',e=>{if(down){down=false;state.textContent=e.clientX>300&&e.clientY>100?'DRAG_TRUSTED':'DRAG_RELEASED';document.title=state.textContent;}});
</script>`;
const server=http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});res.end(html);});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const url=`http://127.0.0.1:${server.address().port}/`;
const token=readFileSync(join(homedir(),'.pbt-guard','core-token'),'utf8').trim();
const client=new Client({name:'pbt-normal-profile-coordinate-smoke',version:'1.0.0'});
const transport=new StreamableHTTPClientTransport(new URL('http://127.0.0.1:47800/mcp'),{requestInit:{headers:{authorization:`Bearer ${token}`}}});
let pageId;
const call=async(name,args={})=>client.callTool({name,arguments:args});
const fail=(msg)=>{throw new Error(msg)};
try{
 await client.connect(transport);
 const names=(await client.listTools()).tools.map(t=>t.name); for(const name of ['browser_click_at','browser_pointer','browser_drag_at'])if(!names.includes(name))fail(`tool missing: ${name}`);
 const opened=await call('browser_new_page',{url,background:true});
 if(opened.isError)fail(opened.content?.[0]?.text||'browser_new_page failed');
 pageId=opened.structuredContent?.pageId;if(!Number.isInteger(pageId))fail('normal-profile page ID missing');
 await new Promise(r=>setTimeout(r,700));
 const initial=await call('browser_take_snapshot',{pageId}); if(initial.isError)fail('DOM access is not enabled for the test origin; enable it in the PBT-G extension UI: '+(initial.content?.[0]?.text||'')); if(!String(initial.structuredContent?.content||'').includes('Click target'))fail('test page is not ready: '+JSON.stringify(initial.structuredContent));
 const selected=await call('browser_select_page',{pageId,bringToFront:true}); if(selected.isError)fail('select page: '+JSON.stringify(selected));
 const click=await call('browser_click_at',{pageId,x:80,y:50});
 if(click.isError)fail('browser_click_at: '+(click.content?.[0]?.text||JSON.stringify(click.structuredContent)));
 const snap1=await call('browser_take_snapshot',{pageId}); if(snap1.isError)fail('snapshot after click: '+(snap1.content?.[0]?.text||''));
 const title1=snap1.structuredContent?.title||'';
 if(title1!=='CLICK_TRUSTED')fail('click was not confirmed trusted by page: '+title1);
 const down=await call('browser_pointer',{pageId,x:80,y:50,action:'down'});
 if(down.isError)fail('browser_pointer down: '+(down.content?.[0]?.text||''));
 const up=await call('browser_pointer',{pageId,x:80,y:50,action:'up'});
 if(up.isError)fail('browser_pointer up: '+(up.content?.[0]?.text||''));
 const drag=await call('browser_drag_at',{pageId,fromX:250,fromY:50,toX:350,toY:150,steps:5});
 if(drag.isError)fail('browser_drag_at: '+(drag.content?.[0]?.text||''));
 const snap2=await call('browser_take_snapshot',{pageId});
 const title2=snap2.structuredContent?.title||'';
 if(title2!=='DRAG_TRUSTED')fail('drag not confirmed by page: '+title2);
 console.log(JSON.stringify({ok:true,browserMode:'normal-profile-extension',pageId,click:title1,pointer:{down:true,up:true},drag:title2}));
} catch(e){console.error(JSON.stringify({ok:false,error:String(e?.message??e),nextStep:'Reload PBT-G extension from chrome://extensions, enable DOM access, and grant the local test origin in the extension UI.'}));process.exitCode=1;}
finally{
 if(Number.isInteger(pageId)){try{await call('browser_close_page',{pageId});}catch{}}
 await client.close().catch(()=>{});await new Promise(resolve=>server.close(resolve));
}
