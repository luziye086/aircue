// With Playwright and Chromium installed, run: node --test tests/regression.cjs
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {readFile}=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

let browser,server,base;
before(async()=>{
 const mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',
   png:'image/png',webp:'image/webp',webmanifest:'application/manifest+json'};
 server=createServer(async(req,res)=>{
   const url=new URL(req.url,'http://localhost');
   const file=url.pathname.slice('/aircue/'.length)||'index.html';
   if(!url.pathname.startsWith('/aircue/')||!/^(vendor\/)?[\w-]+\.\w+$/.test(file))return res.writeHead(404).end();
   try{
     const bytes=await readFile(path.join(__dirname,'..',file));
     res.writeHead(200,{'Content-Type':mime[path.extname(file).slice(1)],'Cache-Control':'no-store'}).end(bytes);
   }catch{res.writeHead(404).end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 base='http://127.0.0.1:'+server.address().port+'/aircue/';
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
   args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
});
after(async()=>{await browser?.close();server?.close()});

async function open(t){
 const ctx=await browser.newContext({viewport:{width:390,height:844}});
 ctx.setDefaultTimeout(12000);
 const errors=[];
 ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 t.after(async()=>{await ctx.close();assert.deepEqual(errors,[])});
 const page=await ctx.newPage();
 await page.goto(base);
 await page.waitForSelector('#reading .words div');
 return page;
}
async function save(p){
 await p.click('#commit');
 await p.waitForSelector('#sheet',{state:'hidden'});
}
const library=p=>p.evaluate(()=>store.load());

test('settings in a second tab cannot overwrite documents or their timing',async t=>{
 const a=await open(t),b=await a.context().newPage();
 await b.goto(base);
 for(const body of ['甲乙丙丁戊己庚辛壬癸'.split('').join('\n'),'This is a test of the timer for a presentation.']){
   await a.click('#create');await a.fill('#paper',body);
   const estimate=(await a.innerText('#draftInfo')).match(/\d+:\d+/)[0];
   await save(a);
   assert.equal(await a.innerText('#total'),estimate);
 }
 const before=await library(a);
 await b.click('[aria-label="黄色"]');
 await a.reload();
 assert.deepEqual(await library(a),before);
 assert.equal(before.files.length,3);
});

test('simultaneous editors retain both drafts and both saved versions',async t=>{
 const a=await open(t),b=await a.context().newPage();
 await b.goto(base);
 await Promise.all([a.click('#edit'),b.click('#edit')]);
 await Promise.all([a.fill('#paper','版本甲。'),b.fill('#paper','版本乙。')]);
 await a.waitForFunction(async()=>Object.keys((await store.load()).drafts||{}).length===2);
 await Promise.all([save(a),save(b)]);
 const db=await library(a);
 assert.deepEqual(db.files.map(f=>f.body).sort(),['版本甲。','版本乙。'].sort());
 assert.equal(Object.keys(db.drafts).length,0);
 assert.match(db.files[0].title,/副本/);
});

test('a stale deletion cannot remove the revision saved in another tab',async t=>{
 const a=await open(t),b=await a.context().newPage();
 await b.goto(base);
 await a.click('#files');await a.click('.file [aria-label="删除"]');
 await b.click('#edit');await b.fill('#paper','保留新的修改。');await save(b);
 await a.click('#erase');await a.waitForSelector('#libraryList');
 assert.equal((await library(a)).files[0].body,'保留新的修改。');
 await a.waitForSelector('#toast');
 assert.match(await a.textContent('#toast'),/重新确认/);
});

test('legacy preferences and drafts survive a settings change',async t=>{
 const p=await open(t);
 await p.evaluate(()=>localStorage.setItem('aircue-v1',JSON.stringify({
   active:'old',files:[{id:'old',title:'旧稿',body:'正文'}],style:{size:31,speed:165},
   drafts:{old:{title:'旧稿',body:'旧草稿'}}
 })));
 await p.reload();await p.click('[aria-label="黄色"]');await p.reload();
 await p.waitForSelector('#reading .words div');
 assert.equal(await p.inputValue('#size'),'31');
 assert.equal(await p.inputValue('#speed'),'165');
 await p.click('#edit');assert.equal(await p.inputValue('#paper'),'旧草稿');
 await save(p);await p.reload();await p.waitForSelector('#reading .words div');
 assert.equal((await library(p)).files[0].body,'旧草稿');
 assert.equal(await p.innerText('#docTitle'),'旧稿');
 assert.equal(await p.inputValue('#size'),'31');
});

test('an aborted migration leaves legacy content intact and the editor open',async t=>{
 const p=await open(t);
 await p.evaluate(()=>{
   localStorage.setItem('aircue-v1',JSON.stringify({active:'old',files:[{id:'old',title:'原文',body:'原稿'}]}));
 });
 await p.reload();
 await p.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw new DOMException('Storage full','QuotaExceededError')}});
 await p.click('#edit');await p.fill('#paper','还没保存');await p.click('#commit');
 await p.waitForSelector('#toast');
 assert.match(await p.textContent('#toast'),/没有保存成功/);
 assert.ok(await p.isVisible('#paper'));
 assert.equal(await p.inputValue('#paper'),'还没保存');
 assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('aircue-v1')).files[0].body),'原稿');
});

test('two-character interim results complete a short sentence',async t=>{
 const p=await open(t);
 await p.evaluate(()=>{window.SpeechRecognition=class{start(){window.mock=this}abort(){}}});
 await p.click('#create');await p.fill('#paper','你好。');await save(p);
 await p.click('#voice');await p.click('#play');
 await p.evaluate(()=>{for(const transcript of ['你','你好'])window.mock.onresult({results:[[{transcript}]]})});
 await p.waitForSelector('#listening',{state:'hidden'});
 assert.equal(await p.innerText('#elapsed'),await p.innerText('#total'));
});

test('video to cards keeps the current paragraph and autoplay grants a full interval',async t=>{
 const p=await open(t);
 await p.click('#startPip');await p.click('[data-mode=file]');
 await p.waitForSelector('#launch:enabled',{timeout:45000});
 await p.evaluate(()=>document.querySelector('#movie').currentTime=22);
 await p.waitForFunction(()=>document.querySelector('#elapsed').textContent==='00:22');
 await p.click('[data-mode=cards]');await p.waitForSelector('#launch:enabled');
 assert.match(await p.textContent('#cardPage'),/第 2 /);
 await p.click('#cardPrev');
 // Use the same entry event in headless browsers without a native floating window.
 await p.evaluate(()=>document.querySelector('#movie').dispatchEvent(new Event('enterpictureinpicture')));
 await p.click('#launch');
 await p.waitForFunction(()=>!movie.paused&&!movie.seeking&&movie.currentTime>0);
 assert.ok(await p.evaluate(()=>movie.currentTime<3));
 await p.evaluate(()=>movie.currentTime=5);
 await p.click('#launch');await p.click('#launch');
 assert.ok(await p.evaluate(()=>movie.currentTime>=5));
});

test('single camera keeps its mirror and cannot record without live audio or video',async t=>{
 const p=await open(t);
 await p.click('#camera');await p.waitForSelector('#record:enabled');
 const mirror=await p.evaluate(()=>feed.style.transform);
 await p.click('#toggleCam');await p.waitForSelector('#record:enabled');
 assert.equal(await p.evaluate(()=>feed.style.transform),mirror);
 assert.doesNotMatch(await p.textContent('#captureSide'),/后置/);
 for(const kind of ['audio','video']){
   await p.evaluate(kind=>{
     feed.srcObject.getTracks().find(track=>track.kind===kind).stop();
     document.querySelector('#record').click();
   },kind);
   assert.match(await p.innerText('#reason'),/已断开/);
   await p.click('#retryCam');await p.waitForSelector('#record:enabled');
 }
});

test('temporary mute blocks start, recovery restores normal recording',async t=>{
 const p=await open(t);
 await p.click('#camera');await p.waitForSelector('#record:enabled');
 const mute=muted=>p.evaluate(muted=>{
   const track=feed.srcObject.getAudioTracks()[0];
   Object.defineProperty(track,'muted',{value:muted,configurable:true});
   track.dispatchEvent(new Event(muted?'mute':'unmute'));
 },muted);
 await mute(true);
 assert.ok(await p.isDisabled('#record'));
 await mute(false);
 await p.click('#record');
 await p.waitForFunction(()=>document.querySelector('#recClock').textContent!=='00:00');
 await p.click('#record');await p.waitForSelector('#clip');
 assert.ok(await p.isHidden('#clipWarning'));
});

test('track interruption stops the recording and leaves the partial clip available',async t=>{
 const p=await open(t);
 await p.click('#camera');await p.click('#record');
 await p.waitForFunction(()=>document.querySelector('#recClock').textContent!=='00:00');
 await p.evaluate(()=>{
   const track=feed.srcObject.getVideoTracks()[0];
   track.stop();track.dispatchEvent(new Event('ended'));
 });
 await p.waitForSelector('#clipWarning');
 assert.match(await p.innerText('#clipWarning'),/摄像头.*中断/);
 assert.match(await p.getAttribute('#downloadClip','href'),/^blob:/);
});

test('offline homepage aliases use the cached shell, never for unrelated URLs',async t=>{
 const p=await open(t);
 await p.evaluate(async()=>{
   await navigator.serviceWorker.register('./sw.js');
   await navigator.serviceWorker.ready;
 });
 await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const ctx=p.context();await ctx.setOffline(true);
 for(const suffix of ['','index.html','?source=share','index.html?from=bookmark']){
   const tab=await ctx.newPage();
   assert.ok((await tab.goto(base+suffix)).fromServiceWorker());
   await tab.waitForSelector('#reading .words div');
   await tab.close();
 }
 assert.equal(await p.evaluate(()=>fetch('./missing.js').then(()=>true,()=>false)),false);
 assert.equal(await p.evaluate(()=>fetch('./app.js?v=unknown').then(()=>true,()=>false)),false);
});
