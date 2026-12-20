const name='aircue-static-v8';
const files=['./','./app.css?v=8','./engine.js?v=8','./movie.js?v=8','./icons.js','./quality.js?v=8','./app.js?v=8','./vendor/mux.js','./vendor/hme.js','./silk.webp','./manifest.webmanifest','./mark.svg','./icon-180.png','./icon-192.png','./icon-512.png'];
const urls=files.map(src=>new URL(src,self.location).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(name);
 await Promise.allSettled(urls.map(async url=>{
   const response=await fetch(url,{credentials:'same-origin',redirect:'error',cache:'reload'});
   if(response.ok&&(!response.headers.get('content-type')?.includes('text/html')||url===urls[0]&&(await response.clone().text()).includes('id="startPip"')))await cache.put(url,response);
 }));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('aircue-static-')&&key!==name)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const url=event.request.url;
 if(event.request.method!=='GET'||!urls.includes(url))return;
 event.respondWith(fetch(event.request).catch(async()=>await caches.match(url)||Response.error()));
});
