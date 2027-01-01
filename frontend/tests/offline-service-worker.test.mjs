import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
const source=readFileSync(new URL('../public/sw.js',import.meta.url),'utf8');
function worker(fetcher, entries=new Map(), build="local") {
 const listeners=new Map(), writes=[];
 const cache={match:async key=>entries.get(typeof key==='string'?key:key.url)?.clone(),addAll:async()=>{},put:async(key,response)=>{writes.push(key);entries.set(key,response)}};
 const context={URL,Response,Request,AbortSignal,Promise,fetch:fetcher,caches:{match:cache.match,open:async()=>cache},self:{location:new URL(`https://linewatch.test/sw.js?build=${build}`),addEventListener:(name,fn)=>listeners.set(name,fn)}};
 const methods=runInNewContext(source+';({networkFirstNavigation,networkFirstStatic,cacheOfflineDashboard,cachedLaunchNavigation,APP_SHELL_CACHE,STATIC_CACHE,LAUNCH_SHELL_KEY})',context);
 return {...methods,listeners,entries,writes,cache};
}
test('offline and 503 dashboard navigations use only the public bootstrap',async()=>{
 for(const fetcher of [async()=>{throw Error('offline')},async()=>new Response('',{status:503})]) {
  const w=worker(fetcher,new Map([['/offline',new Response('public shell')],['/offline.html',new Response('offline page')]]));
  assert.equal(await (await w.networkFirstNavigation(new Request('https://linewatch.test/'))).text(),'public shell');
  for(const path of ['/account','/?token=secret','/api/auth/me']) assert.equal(await(await w.networkFirstNavigation(new Request('https://linewatch.test'+path))).text(),'offline page');
  assert.equal(w.writes.length,0);
 }
});
test('successful and not-found pages are not replaced or persisted',async()=>{
 for(const status of [200,404]){ const w=worker(async()=>new Response('online',{status})); assert.equal((await w.networkFirstNavigation(new Request('https://linewatch.test/'))).status,status); assert.equal(w.writes.length,0); }
});
test('API reads remain network only even with an available cached response',async()=>{
 const w=worker(async()=>{throw Error('offline')},new Map([['/api/dashboard',new Response('old API')]]));
 let result; w.listeners.get('fetch')({request:{url:'https://linewatch.test/api/dashboard',method:'GET'},respondWith:p=>{result=p}});
 await assert.rejects(result,/offline/); assert.equal(w.writes.length,0);
});
test('analytics reads are never cached and its page has no offline copy',async()=>{
 for(const path of ['/api/reliability/availability?network=ttc','/api/reliability/summary?network=ttc&from=2026-11-01&to=2026-11-24']){
  const w=worker(async()=>new Response('{}'),new Map([['https://linewatch.test'+path,new Response('old')]]));
  let result; w.listeners.get('fetch')({request:{url:'https://linewatch.test'+path,method:'GET'},respondWith:p=>{result=p}});
  assert.equal(await(await result).text(),'{}'); assert.equal(w.writes.length,0);
 }
 const w=worker(async()=>{throw Error('offline')},new Map([['/offline',new Response('public shell')],['/offline.html',new Response('offline page')]]));
 for(const path of ['/ttc/analytics','/go-up/analytics?range=90d']) assert.equal(await(await w.networkFirstNavigation(new Request('https://linewatch.test'+path))).text(),'offline page');
 assert.equal(w.writes.length,0);
});
test('storage quota failures do not discard successful static responses',async()=>{
 const w=worker(async()=>new Response('asset')); w.cache.put=async()=>{throw Error('quota')};
 assert.equal(await(await w.networkFirstStatic(new Request('https://linewatch.test/assets/icon.svg'))).text(),'asset');
});

test('release builds install into separate cache namespaces', () => {
 const before=worker(async()=>new Response(''),new Map(),'release-a');
 const after=worker(async()=>new Response(''),new Map(),'release-b');
 assert.notEqual(before.APP_SHELL_CACHE,after.APP_SHELL_CACHE);
 assert.equal(before.STATIC_CACHE,after.STATIC_CACHE);
});
test('HTTP failures on static assets can use the installed icon fallback',async()=>{
 const w=worker(async()=>new Response('',{status:503}),new Map([['/assets/linewatch/line-4-legend.svg',new Response('icon')]]));
 assert.equal(await(await w.networkFirstStatic(new Request('https://linewatch.test/assets/linewatch/line-4-legend.svg?v=3'))).text(),'icon');
});

const html=(body,init={})=>new Response(body,{...init,headers:{'content-type':'text/html',...init.headers}});
function launchEvent(path='/'){ const pending=[]; return {event:{request:new Request('https://linewatch.test'+path),waitUntil:p=>pending.push(p)},pending}; }
test('installed-app launches paint the cached start page and refresh it in the background',async()=>{
 let release; const network=new Promise(r=>{release=r});
 const w=worker(()=>network,new Map([['/__linewatch/launch-shell',html('cached start')]]));
 const {event,pending}=launchEvent();
 assert.equal(await(await w.cachedLaunchNavigation(event)).text(),'cached start');
 release(html('fresh start')); await Promise.all(pending);
 assert.deepEqual(w.writes,[w.LAUNCH_SHELL_KEY]);
 assert.equal(await w.entries.get(w.LAUNCH_SHELL_KEY).text(),'fresh start');
});
test('the first launch uses the network and keeps only cacheable start pages',async()=>{
 const w=worker(async()=>html('network start'));
 const {event,pending}=launchEvent();
 assert.equal(await(await w.cachedLaunchNavigation(event)).text(),'network start'); await Promise.all(pending);
 assert.deepEqual(w.writes,[w.LAUNCH_SHELL_KEY]);
 const redirected=html('login'); Object.defineProperty(redirected,'redirected',{value:true});
 for(const response of [html('',{status:500}),new Response('{}',{headers:{'content-type':'application/json'}}),redirected]){
  const rejected=worker(async()=>response,new Map([['/offline',new Response('public shell')]]));
  const launch=launchEvent(); await rejected.cachedLaunchNavigation(launch.event); await Promise.all(launch.pending);
  assert.equal(rejected.writes.length,0);
 }
});
test('offline launches prefer the cached start page over the generic bootstrap',async()=>{
 const w=worker(async()=>{throw Error('offline')},new Map([['/__linewatch/launch-shell',html('cached start')],['/offline',new Response('public shell')]]));
 assert.equal(await(await w.networkFirstNavigation(new Request('https://linewatch.test/'))).text(),'cached start');
 const empty=worker(async()=>{throw Error('offline')},new Map([['/offline',new Response('public shell')]]));
 const {event,pending}=launchEvent();
 assert.equal(await(await empty.cachedLaunchNavigation(event)).text(),'public shell'); await Promise.allSettled(pending);
});
test('notification links open the stored start page while the connection hangs, and refresh that page',async()=>{
 for(const path of ['/?panel=delays','/?impactKind=delay&impactId=a1&targetLine=line-1&panel=delays','/?network=regional&panel=commutes&commute=c1&state=cleared','/?stop=ttc-1']){
  const requests=[]; const w=worker(request=>{requests.push(request);return new Promise(()=>{})},new Map([['/__linewatch/launch-shell',html('cached start')]]));
  let result; w.listeners.get('fetch')({request:{url:'https://linewatch.test'+path,method:'GET',mode:'navigate'},respondWith:p=>{result=p},waitUntil:()=>{}});
  assert.equal(await(await result).text(),'cached start');
  // Only the bare start page may be stored, and not with the navigation's own request.
  assert.deepEqual(requests,['/']);
 }
});
test('a notification link with nothing stored uses the network',async()=>{
 const w=worker(async()=>html('network start'));
 const {event,pending}=launchEvent('/?panel=delays');
 assert.equal(await(await w.cachedLaunchNavigation(event)).text(),'network start'); await Promise.all(pending);
});
test('other links and pages never use or replace the cached start page',async()=>{
 for(const path of ['/?impact=line-1','/?token=secret','/?panel=account&token=secret','/?code=x&state=y','/?panel=delays&email=a%40b.c','/?password=x','/?account_error=denied','/?linewatch-update=1','/?_rsc=1','/account']){
  const w=worker(async()=>html('network '+path),new Map([['/__linewatch/launch-shell',html('cached start')]]));
  const listeners=w.listeners; const original=listeners.get('fetch');
  let result; original({request:{url:'https://linewatch.test'+path,method:'GET',mode:'navigate'},respondWith:p=>{result=p},waitUntil:()=>{}});
  assert.equal(await(await result).text(),'network '+path); assert.equal(w.writes.length,0);
 }
});
test('preference changes refresh the cached start page with current cookies',async()=>{
 const requests=[]; const w=worker(async(url,init)=>{requests.push([url,init]);return html('new prefs')});
 const pending=[]; w.listeners.get('message')({data:{type:'linewatch-refresh-launch-shell'},waitUntil:p=>pending.push(p)});
 await Promise.all(pending);
 assert.equal(requests[0][0],'/'); assert.equal(requests[0][1].credentials,'same-origin');
 assert.deepEqual(w.writes,[w.LAUNCH_SHELL_KEY]);
});
test('launch shell refreshes acknowledge the requesting page after storing the start page',async()=>{
 const w=worker(async()=>html('new build'));
 const acks=[]; const pending=[];
 w.listeners.get('message')({data:{type:'linewatch-refresh-launch-shell'},ports:[{postMessage:message=>acks.push(JSON.stringify([message,w.writes]))}],waitUntil:p=>pending.push(p)});
 await Promise.all(pending);
 assert.deepEqual(acks,[JSON.stringify([{type:'linewatch-refresh-launch-shell-ack'},[w.LAUNCH_SHELL_KEY]])]);
});

function releaseCacheWorker(fetcher, urls) {
 const entries=new Map(urls.map(url=>[url,new Response(url)])), deleted=[];
 const cache={
  match:async(key,options={})=>{ const url=typeof key==='string'?key:key.url; if(entries.has(url)) return entries.get(url).clone(); if(!options.ignoreSearch) return undefined; const path=new URL(url).pathname; for(const [k,v] of entries) if(new URL(k).pathname===path) return v.clone(); },
  put:async(key,response)=>{entries.set(key.url,response)},
  keys:async()=>[...entries.keys()].map(url=>new Request(url)),
  delete:async key=>{deleted.push(key.url); return entries.delete(key.url)},
 };
 const listeners=new Map();
 const context={URL,Response,Request,AbortSignal,Promise,fetch:fetcher,caches:{match:cache.match,open:async()=>cache},self:{location:new URL('https://linewatch.test/sw.js?build=release-b'),addEventListener:(name,fn)=>listeners.set(name,fn)}};
 const methods=runInNewContext(source+';({networkFirstStatic})',context);
 return {...methods,entries,deleted,listeners};
}
const geo=(file,v)=>`https://linewatch.test/assets/linewatch/geographic/${file}${v?`?v=${v}`:''}`;
test('a release of a geographic file replaces only older copies of that file',async()=>{
 const w=releaseCacheWorker(async()=>new Response('new index'),[geo('search-index-ttc.json','release-a'),geo('search-index-ttc.json'),geo('ttc-surface-bus.json','release-a')]);
 assert.equal(await(await w.networkFirstStatic(new Request(geo('search-index-ttc.json','release-b')))).text(),'new index');
 assert.deepEqual([...w.entries.keys()].sort(),[geo('search-index-ttc.json','release-b'),geo('ttc-surface-bus.json','release-a')].sort());
});
test('versioned geographic files are served from cache without a request',async()=>{
 let requests=0; const w=releaseCacheWorker(async()=>{requests++; return new Response('network')},[geo('ttc-surface-bus-stops.json','release-b')]);
 let result; w.listeners.get('fetch')({request:new Request(geo('ttc-surface-bus-stops.json','release-b')),respondWith:p=>{result=p}});
 assert.equal(await(await result).text(),geo('ttc-surface-bus-stops.json','release-b')); assert.equal(requests,0);
});
test('offline, a geographic file falls back to the previous release',async()=>{
 const w=releaseCacheWorker(async()=>{throw Error('offline')},[geo('go-surface-bus.json','release-a')]);
 assert.equal(await(await w.networkFirstStatic(new Request(geo('go-surface-bus.json','release-b')))).text(),geo('go-surface-bus.json','release-a'));
 assert.deepEqual(w.deleted,[]);
});

// Schedule-derived files through the schedule manifest (plan 16).
function scheduleWorker(fetcher, initial=[]) {
 const origin='https://linewatch.test';
 const key=k=>typeof k==='string'?new URL(k,origin).href:k.url;
 const entries=new Map(initial.map(([url,body])=>[key(url),new Response(body,{headers:{'content-type':'application/json'}})])), deleted=[];
 const cache={
  match:async k=>entries.get(key(k))?.clone(),
  put:async(k,response)=>{entries.set(key(k),response)},
  keys:async()=>[...entries.keys()].map(url=>new Request(url)),
  delete:async k=>{deleted.push(key(k)); return entries.delete(key(k))},
 };
 const listeners=new Map();
 const context={URL,Response,Request,AbortSignal,Promise,fetch:fetcher,caches:{match:cache.match,open:async()=>cache},self:{location:new URL(`${origin}/sw.js?build=release-b`),addEventListener:(name,fn)=>listeners.set(name,fn)}};
 runInNewContext(source,context);
 const request=async url=>{ let result; listeners.get('fetch')({request:new Request(origin+url),respondWith:p=>{result=p}}); return result; };
 return {entries,deleted,request};
}
const MANIFEST='/data/schedule/manifest.json';
const hashedFile=(name,hash)=>`/data/schedule/files/${name}.${hash.repeat(16)}.json`;
const json=(body,status=200)=>new Response(body,{status,headers:{'content-type':'application/json'}});
test('the schedule manifest is read from the network and kept for offline use',async()=>{
 const w=scheduleWorker(async()=>json('{"generation":"b"}'),[[MANIFEST,'{"generation":"a"}']]);
 assert.equal(await(await w.request(MANIFEST)).text(),'{"generation":"b"}');
 assert.equal(await w.entries.get('https://linewatch.test'+MANIFEST).text(),'{"generation":"b"}');
});
test('offline, or when the server fails, the last schedule manifest answers',async()=>{
 for(const fetcher of [async()=>{throw Error('offline')},async()=>new Response('',{status:502})]){
  const w=scheduleWorker(fetcher,[[MANIFEST,'{"generation":"a"}']]);
  assert.equal(await(await w.request(MANIFEST)).text(),'{"generation":"a"}');
 }
});
test('a deployment without a schedule manifest answers 404, not an old copy',async()=>{
 const w=scheduleWorker(async()=>new Response('',{status:404}),[[MANIFEST,'{"generation":"a"}']]);
 assert.equal((await w.request(MANIFEST)).status,404);
 const html=scheduleWorker(async()=>new Response('<!doctype html>',{headers:{'content-type':'text/html'}}));
 await w.request(MANIFEST); await html.request(MANIFEST);
 assert.equal(html.entries.size,0,'an HTML answer is never kept as the manifest');
});
test('hashed schedule files are cache-first and keep one copy per file name',async()=>{
 let requests=0;
 const w=scheduleWorker(async()=>{requests++; return json('new')},[[hashedFile('ttc-surface-bus','a'),'old'],[hashedFile('search-index-ttc','a'),'index']]);
 assert.equal(await(await w.request(hashedFile('ttc-surface-bus','a'))).text(),'old');
 assert.equal(requests,0);
 assert.equal(await(await w.request(hashedFile('ttc-surface-bus','b'))).text(),'new');
 assert.deepEqual([...w.entries.keys()].map(url=>new URL(url).pathname).sort(),[hashedFile('search-index-ttc','a'),hashedFile('ttc-surface-bus','b')].sort());
 const missing=scheduleWorker(async()=>new Response('',{status:404}));
 assert.equal((await missing.request(hashedFile('ttc-surface-night','c'))).status,404);
 assert.equal(missing.entries.size,0,'a 404 is never cached');
});
test('schedule reads are never treated as API responses or release assets',async()=>{
 const w=scheduleWorker(async()=>json('{}'));
 await w.request('/api/dashboard');
 await w.request('/data/schedule/status.json');
 assert.equal(w.entries.size,0);
});
