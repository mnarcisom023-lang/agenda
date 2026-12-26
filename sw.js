const C='agenda-v9';const F=['./','index.html','app.js','manifest.webmanifest','icon-192.png','icon-180.png'];
// always ask the server for the current files: GitHub Pages lets the browser reuse old ones for 10 minutes
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F.map(f=>new Request(f,{cache:'reload'})))));self.skipWaiting()});
// after an update, reload the open app so the new version shows straight away
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
 const old=(await caches.keys()).filter(x=>x!==C);await Promise.all(old.map(x=>caches.delete(x)));await self.clients.claim();
 if(!old.length)return;
 for(const w of await self.clients.matchAll({type:'window'})){const u=new URL(w.url);if(u.pathname.includes('/widgets/'))continue;u.searchParams.set('v',C);w.navigate(u.href).catch(()=>{})}
})())});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
 e.respondWith(fetch(u.href,{cache:'no-cache'}).then(r=>{if(r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(u.origin+u.pathname,cp))}return r}).catch(()=>caches.match(u.origin+u.pathname).then(r=>r||caches.match('index.html'))))});
