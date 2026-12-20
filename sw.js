const name='aircue-static-v9';
const files=['./','./app.css?v=9','./engine.js?v=9','./storage.js?v=9','./movie.js?v=9','./icons.js','./quality.js?v=9','./app.js?v=9','./vendor/mux.js','./vendor/hme.js','./silk.webp','./manifest.webmanifest','./mark.svg','./icon-180.png','./icon-192.png','./icon-512.png'];
const urls=files.map(src=>new URL(src,self.location).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(name);
 // Keep the previous worker active until the new app shell is complete.
 await Promise.all(urls.map(async url=>{
   const response=await fetch(url,{credentials:'same-origin',redirect:'error',cache:'reload'});
   if(!response.ok)throw Error('Missing AirCue asset: '+url);
   if(url===urls[0]){
     const html=await response.clone().text();
     if(!html.includes(files.find(file=>file.startsWith('./app.js?'))))throw Error('Unexpected AirCue version');
   }else if(response.headers.get('content-type')?.includes('text/html'))throw Error('Expected asset: '+url);
   await cache.put(url,response);
 }));
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('aircue-static-')&&key!==name)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 let key=request.url;
 if(request.mode==='navigate'){
   const url=new URL(key);
   url.search='';url.hash='';
   if(url.href===urls[0]||url.href===new URL('index.html',urls[0]).href)key=urls[0];
 }
 if(!urls.includes(key))return;
 event.respondWith(fetch(request).catch(async()=>await (await caches.open(name)).match(key)||Response.error()));
});
