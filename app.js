'use strict';
const $=id=>document.getElementById(id);
document.querySelectorAll('i[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const {time,clamp}=Cue, defaults={speed:200,size:24,trans:40,color:'#ffffff'};
const example={id:'intro',title:'我的第一段口播',body:'大家好，欢迎来到我的频道。\n今天想和大家分享一个\n让口播更自然的小技巧。\n\n试着把镜头想象成\n一位正在听你说话的朋友。\n先微笑，再开口。\n\n说完一句，留一点空白，\n给自己呼吸的时间，\n也给对方思考的时间。\n\n下一次面对镜头时，\n不妨试试看。'};
const store=cueStorage(example);
let shelf={files:[example]},prefs={},style,doc,book,position=0,playing=false,mode='auto';
let toastTimer,animation,clockStart,screenLock,editorClean=null,overrideClose=null;
let movieCache=null,pace=0,recognizer=null,spokenCursor=0,speechStart=0,speechFrom=0,heardAt=0,voiceFrame,voiceT=0;
let monitor=null,monShape=null;
const stage=$('stage'),reader=$('reading'),timeline=$('timeline'),sheet=$('sheet'),content=$('content');
const storageWarn='浏览器没有保存成功，请复制文稿备份。';
function message(text,ttl=2700){
 clearTimeout(toastTimer);const el=$('toast');
 (sheet.open?sheet:document.body).append(el);
 el.textContent=text;el.hidden=false;toastTimer=setTimeout(()=>el.hidden=true,ttl);
}
function persist(changes){
 try{store.settings(changes)}catch{message('浏览器没有保存设置，刷新后可能恢复原值。',5200)}
}
async function reloadLibrary(){
 try{shelf=await store.load()}catch{message('无法读取文稿库，请检查浏览器的网站数据权限。',5200)}
}
async function changeLibrary(update){
 try{
   const {latest,result}=await store.change(update);
   shelf=latest;
   return result;
 }catch{message(storageWarn,5200)}
}
function dropMovie(){if(movieCache){URL.revokeObjectURL(movieCache.url);movieCache=null}}
async function keepAwake(){
 if(screenLock||document.hidden||!navigator.wakeLock)return;
 try{screenLock=await navigator.wakeLock.request('screen');screenLock.addEventListener('release',()=>screenLock=null)}catch{}
}
function unlock(){screenLock?.release().catch(()=>{});screenLock=null}
function paintSlider(el){
 const f=clamp((el.valueAsNumber-Number(el.min))/(el.max-el.min),0,1);
 el.style.setProperty('--at',f*100+'%');
}
function shape(el){
 const fs=Math.min(56,style.size*el.clientWidth/368,el.clientHeight*.218),spacing=el.clientWidth<=480?1.64:1.83;
 el.style.setProperty('--fs',fs+'px');el.style.setProperty('--line',fs*spacing+'px');
 return {fs,gap:fs*spacing,body:el.querySelector('.words'),radius:Math.min(30,Math.ceil(el.clientHeight/Math.max(10,fs*spacing))+1)}
}
let mainShape;
function resize(){
 if(!book)return;
 mainShape=shape(reader);
 if(monitor)monShape=shape(monitor);
 draw();
}
function ink(layout,cursor){
 if(!layout)return;
 const {body,gap,radius}=layout,base=Math.floor(cursor);
 body.style.color=style.color;
 const first=Math.max(0,base-radius),last=Math.min(base+radius+1,book.rows.length);
 let slot=0;
 for(let i=first;i<last;i++,slot++){
   let el=body.children[slot];
   if(!el){el=document.createElement('div');body.append(el)}
   const row=book.rows[i],delta=i-cursor;
   if(el.textContent!==row.txt)el.textContent=row.txt;
   if(el.cueScale!==row.scale){
     el.cueScale=row.scale;
     el.style.fontSize=row.scale===1?'':'calc(var(--fs) * '+row.scale+')';
   }
   el.style.transform='translate3d(0,calc(-50% + '+(delta*gap).toFixed(2)+'px),0)';
   el.style.opacity=Cue.opacity(delta).toFixed(3);
 }
 while(body.children.length>slot)body.lastElementChild.remove();
}
let lastPointer=-9;
function draw(skipStatic=false){
 const focus=Cue.easing(book,position);
 if(!skipStatic||focus!==lastPointer){
   ink(mainShape,focus);
   if(monitor)ink(monShape,focus);
   lastPointer=focus;
 }
 timeline.value=position;paintSlider(timeline);
 const value=time(position>=book.duration?Math.ceil(book.duration):position);
 if($('elapsed').textContent!==value)$('elapsed').textContent=value;
 timeline.setAttribute('aria-valuetext',value);
}
function rebuild(preserve=false,wrap=true){
 const frac=preserve?position/book.duration:0;
 const rows=wrap||!book?Cue.wrap(doc.body,style.size):book.rows.map(r=>r.txt);
 book=Cue.make(rows,style.speed,style.size);
 $('docTitle').textContent=doc.title;
 $('info').textContent=Cue.count(doc.body)+' 字  ·  预计 '+time(Math.ceil(book.duration));
 $('total').textContent=time(Math.ceil(book.duration));
 timeline.max=book.duration;
 position=frac*book.duration;resize();
 if(playing)clockStart=performance.now()-position*1000;
 dropMovie();
}
function updatePlay(){
 $('play').innerHTML=icon(playing?'Pause':'Play');$('play').setAttribute('aria-label',playing?'暂停':'播放');
 if($('camPlay')){$('camPlay').innerHTML=icon(playing?'Pause':'Play');$('camPlay').setAttribute('aria-label',playing?'暂停提词':'继续提词')}
}
function stopVoice(){
 cancelAnimationFrame(voiceFrame);
 if(recognizer){const old=recognizer;recognizer=null;old.onend=old.onerror=old.onresult=null;try{old.abort()}catch{}}
 $('listening').hidden=true;
}
function pause(){
 playing=false;
 cancelAnimationFrame(animation);stopVoice();updatePlay();
 if(!monitor)unlock();
}
function seek(t){
 position=clamp(t,0,book.duration);
 if(playing){
   if(mode==='voice')pause();
   else clockStart=performance.now()-position*1000;
 }
 if(position>=book.duration&&playing)pause();
 draw();
}
function tick(){
 if(!playing||mode!=='auto')return;
 position=clamp((performance.now()-clockStart)/1000,0,book.duration);
 draw(true);
 if(position>=book.duration)pause();else animation=requestAnimationFrame(tick);
}
function play(){
 if(playing){pause();return}
 if(position>=book.duration-.03)seek(0);
 playing=true;updatePlay();keepAwake();
 if(mode==='voice'){listen();return}
 clockStart=performance.now()-position*1000;
 tick();
}
$('play').onclick=play;
$('rewind').onclick=()=>seek(0);
$('prev').onclick=()=>seek(position-5);
$('next').onclick=()=>seek(position+5);
timeline.oninput=()=>seek(timeline.valueAsNumber);
function expand(){
 const big=stage.classList.toggle('expanded');const b=$('expand');
 b.innerHTML=icon(big?'Minimize':'Maximize');
 b.title=big?'退出全屏':'全屏提词';b.setAttribute('aria-label',b.title);
 $('shell').querySelector('nav').inert=big;document.querySelector('.settings').inert=big;
 resize();
}
$('expand').onclick=expand;
document.addEventListener('keydown',e=>{
 if(!book||sheet.open||e.target.matches('input, textarea, [contenteditable]'))return;
 if(e.key==='Escape'&&stage.classList.contains('expanded'))expand();
 if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();play()}
 if(e.key==='ArrowLeft')seek(position-5);
 if(e.key==='ArrowRight')seek(position+5);
});
let drag=null;
reader.onpointerdown=e=>{
 if(!e.isPrimary)return;
 reader.setPointerCapture(e.pointerId);
 drag={y:e.clientY,row:Cue.at(book,position).idx,was:playing,moved:false};
};
reader.onpointermove=e=>{
 if(!drag||!e.isPrimary)return;
 let dy=drag.y-e.clientY;
 if(!drag.moved&&Math.abs(dy)<7)return;
 if(!drag.moved){pause();drag.moved=true}
 seek(book.rows[clamp(drag.row+Math.round(dy/mainShape.gap),0,book.rows.length-1)].start);
};
reader.onpointerup=e=>{
 if(!drag||!e.isPrimary)return;
 if(!drag.moved||drag.was)play();drag=null;
};
reader.onpointercancel=()=>{drag=null};
reader.onwheel=e=>{
 if(!stage.classList.contains('expanded'))return;
 e.preventDefault();seek(position+e.deltaY*.015);
};
const swatches=[['#ffffff','白色'],['#ffda45','黄色'],['#54e2af','薄荷绿'],['#58b5ff','天蓝色'],['#ff86ae','粉色']];
function syncStyles(){
 for(const name of ['speed','size','trans']){
   const v=style[name];$(name).value=v;paintSlider($(name));
   const unit={speed:'字/分',size:'pt',trans:'%'}[name];
   $(name+'Out').innerHTML=v+(unit==='%'?'%':' <small>'+unit+'</small>');
   $(name).setAttribute('aria-valuetext',v+unit);
 }
 stage.style.setProperty('--trans',style.trans/100);
 let custom=true;
 for(const button of document.querySelectorAll('button.chip')){
   const active=button.dataset.value===style.color;
   button.setAttribute('aria-pressed',active);
   button.innerHTML=active?icon('Check'):'';
   if(active)custom=false;
 }
 $('customColor').parentElement.classList.toggle('chosen',custom);
 if(custom){$('customColor').value=style.color}
}
function chooseColor(c){
 style.color=c;syncStyles();draw();dropMovie();persist({style:{color:c}});
}
for(const [color,label] of swatches){
 const button=document.createElement('button');
 button.className='chip';button.dataset.value=color;button.setAttribute('aria-label',label);button.title=label;
 button.style.setProperty('--chip',color);button.onclick=()=>chooseColor(color);
 $('palette').insertBefore(button,$('customColor').parentElement);
}
$('customColor').oninput=e=>chooseColor(e.target.value);
for(const name of ['speed','size','trans']){
 $(name).oninput=()=>{
   style[name]=$(name).valueAsNumber;syncStyles();
   if(name!=='trans')rebuild(true,name==='size');else dropMovie();
 };
 $(name).onchange=()=>persist({style:{[name]:style[name]}});
}
$('reset').onclick=()=>{
 pause();style={...defaults};pace=0;setMode('auto');syncStyles();rebuild(true);persist({style});message('已恢复默认提词设置');
};
function setMode(next){
 if(mode!==next)pause();
 mode=next;
 $('auto').setAttribute('aria-pressed',mode==='auto');
 $('voice').setAttribute('aria-pressed',mode==='voice');
 $('speedBox').hidden=mode==='voice';$('speechBox').hidden=mode!=='voice';
 $('usePace').hidden=!pace;
 $('usePace').textContent='使用实测语速 '+pace+' 字/分';
}
$('auto').onclick=()=>setMode('auto');
$('voice').onclick=()=>setMode('voice');
$('usePace').onclick=()=>{
 style.speed=pace;setMode('auto');syncStyles();rebuild(true,false);persist({style:{speed:pace}});
 message('已采用练习语速');
};
function speechFail(messageText){
 pause();setMode('auto');message(messageText+'，已切回匀速滚动',4800);
}
function listen(){
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Speech){speechFail('当前浏览器不支持语音识别，请尝试 Safari');return}
 const here=Cue.at(book,position);
 spokenCursor=here.ofs+Math.floor((here.limit-here.ofs)*(position-here.start)/(here.end-here.start));
 if(!book.spoken.length){speechFail('文稿中没有可识别的文字');return}
 speechStart=0;speechFrom=spokenCursor;voiceT=position;heardAt=0;
 $('listening').hidden=false;
 $('listening').lastElementChild.textContent='请开始朗读';
 let retries=0;
 function start(){
   if(!playing||mode!=='voice')return;
   let rec;
   try{rec=recognizer=new Speech()}catch{speechFail('当前浏览器无法启动语音识别');return}
   rec.lang='zh-CN';rec.continuous=true;rec.interimResults=true;rec.maxAlternatives=1;
   let lastResult='';
   rec.onresult=e=>{
     if(recognizer!==rec)return;
     retries=0;
     let heard='';
     for(let j=e.results.length-1;j>=0&&heard.length<60;j--)heard=e.results[j][0].transcript+heard;
     const normalized=Cue.norm(heard);
     if(normalized.length<=2&&normalized===lastResult)return;
     lastResult=normalized;
     const p=Cue.follow(book.spoken,heard,spokenCursor);
     const now=performance.now();
     if(p>spokenCursor){
       if(!speechStart){speechStart=now;speechFrom=p}
       if(now-speechStart>4200&&p-speechFrom>12){
         pace=clamp(Math.round((p-speechFrom)*12000/(now-speechStart))*5,60,420);
         $('usePace').hidden=false;
         $('usePace').textContent='使用实测语速 '+pace+' 字/分';
       }
       spokenCursor=p;heardAt=now;
       $('listening').lastElementChild.textContent='正在跟读';
       voiceT=Cue.whenSpoken(book,p);
       cancelAnimationFrame(voiceFrame);
       function follow(){
         if(mode!=='voice'||!playing)return;
         position+=(voiceT-position)*.24;
         if(Math.abs(voiceT-position)<.01)position=voiceT;
         draw(true);
         if(position>=book.duration){pause();return}
         if(position!==voiceT)voiceFrame=requestAnimationFrame(follow);
       }
       follow();
     }else if(now-heardAt>2400)$('listening').lastElementChild.textContent='请读高亮行';
   };
   rec.onerror=e=>{
     if(recognizer!==rec||e.error==='no-speech')return;
     const why={'not-allowed':'请在 Safari 中允许麦克风和语音识别','service-not-allowed':'语音识别服务不可用','audio-capture':'麦克风不可用','network':'语音识别网络连接失败'};
     speechFail(why[e.error]||'语音识别中断');
   };
   rec.onend=()=>{
     if(recognizer!==rec)return;
     if(++retries>2){speechFail('没有检测到语音');return}
     setTimeout(()=>{if(recognizer===rec)start()},300);
   };
   try{rec.start()}catch{speechFail('无法启动语音识别')}
 }
 start();
}
function dispose(){
 const fn=editorClean;editorClean=null;overrideClose=null;
 if(fn)fn();
 if($('toast').parentElement===sheet)document.body.append($('toast'));
 sheet.className='';
}
function hide(){
 dispose();sheet.close();content.replaceChildren();
}
function modal(title,markup,onClose){
 pause();dispose();$('toast').hidden=true;
 $('sheetTitle').textContent=title;content.innerHTML=markup;
 editorClean=onClose;
 if(!sheet.open)sheet.showModal();
 content.scrollTop=0;
}
function closeModal(){if(overrideClose)overrideClose();else hide()}
$('close').onclick=closeModal;
sheet.oncancel=e=>{e.preventDefault();closeModal()};
sheet.addEventListener('click',e=>{
 if(e.target!==sheet)return;
 const b=sheet.getBoundingClientRect();
 if(e.clientX<b.x||e.clientX>b.right||e.clientY<b.y||e.clientY>b.bottom)closeModal();
});
function switchDoc(file){
 pause();doc=file;pace=0;setMode('auto');rebuild();
}
window.addEventListener('storage',async e=>{
 if(!book||(e.key!==store.key&&e.key!==null))return;
 await reloadLibrary();
 if($('libraryList')){renderLibrary();return}
 // Do not replace the text under an open editor, recording or running prompt.
 if(sheet.open||playing)return;
 const current=shelf.files.find(f=>f.id===doc.id);
 if(!current||current.revision!==doc.revision)switchDoc(current||shelf.files[0]);
});
async function edit(file=null){
 await reloadLibrary();
 const session=store.editor(shelf,file);
 const original={title:file?.title||'',body:file?.body||''};
 const draft=session.draft||original;
 let estimateTimer,saving=false;
 modal(file?'编辑文稿':'新建文稿',
 '<input id="docName" aria-label="标题" maxlength="80" placeholder="文稿标题（可选）">'+
 '<div class="tools"><button id="paste" class="link">'+icon('ClipboardPaste')+'粘贴文稿</button><button class="link danger" id="clear">清空正文</button></div>'+
 '<textarea lang="zh-CN" spellcheck="false" placeholder="写下或粘贴台词，换行可以控制断句。" aria-label="正文" id="paper"></textarea>'+
 '<p class="small" id="draftInfo"></p><p id="draftError" role="alert" hidden></p><div class="row rowbtn"><button class="soft" id="discard">取消</button><button id="commit" class="primary">保存并使用</button></div>',()=>clearTimeout(estimateTimer));
 const title=$('docName'),paper=$('paper');title.value=draft.title;paper.value=draft.body;
 overrideClose=()=>{if(!saving)hide()};
 function check(){
   const n=Cue.count(paper.value);
   clearTimeout(estimateTimer);
   const show=text=>$('draftInfo').textContent=n+' 字  ·  '+text+'  ·  仅存本机';
   const estimate=()=>{
     const rows=Cue.wrap(paper.value.trim(),style.size);
     show('预计 '+time(Math.ceil(Cue.make(rows,style.speed,style.size).duration)));
   };
   if(!n)show('支持多篇文稿');
   else if(n<500)estimate();
   else{show('正在估算…');estimateTimer=setTimeout(estimate,180)}
   $('commit').disabled=!n;
 }
 function autosave(){
   const name=title.value,body=paper.value;
   changeLibrary(latest=>session.autosave(latest,name,body));
   check();$('draftError').hidden=true;
 }
 check();title.oninput=paper.oninput=autosave;
 $('paste').onclick=async()=>{
   try{
     const text=await navigator.clipboard.readText();
     if(!paper.isConnected||saving)return;
     if(!text)throw Error('empty');
     paper.setRangeText(text,paper.selectionStart,paper.selectionEnd,'end');autosave();
   }catch{paper.focus();message('请在正文里长按并选择“粘贴”')}
 };
 $('clear').onclick=()=>{
   if(!paper.value)return;
   paper.value='';autosave();paper.focus();
 };
 $('discard').onclick=()=>{if(!saving){changeLibrary(session.discard);hide()}};
 $('commit').onclick=async()=>{
   if(saving)return;
   const body=paper.value.trim();if(!body)return;
   if(!Cue.wrap(body,style.size).length){$('draftError').hidden=false;$('draftError').textContent='请先输入一段台词';return}
   const name=title.value.trim()||Array.from(body.split('\n')[0]).slice(0,18).join('')||'新文稿';
   saving=true;content.inert=true;
   const result=await changeLibrary(latest=>session.save(latest,name,body));
   saving=false;content.inert=false;
   if(!result||!paper.isConnected)return;
   hide();switchDoc(result.saved);
   if(result.conflict)message('原稿已在其他页面更改或删除，本次修改已另存为副本。',5200);
 };
 if(draft!==original)message('已恢复未保存的草稿');
 if(!file)paper.focus();
}
function removeFile(file){
 modal('删除文稿','<p id="question"></p><div class="row rowbtn"><button class="soft" id="keep">取消</button><button id="erase" class="primary danger-bg">删除</button></div>');
 $('question').textContent='确定删除《'+file.title+'》吗？删除后无法恢复。';
 $('keep').onclick=library;
 $('erase').onclick=async e=>{
   const button=e.currentTarget;
   button.disabled=true;
   const removed=await changeLibrary(latest=>store.remove(latest,file));
   button.disabled=false;
   if(removed===undefined||!button.isConnected)return;
   if(doc.id===file.id)switchDoc(shelf.files.find(f=>f.id===file.id)||shelf.files[0]);
   await library();
   if(!removed)message('文稿已在其他页面更改，请重新确认。');
 };
}
async function library(){
 await reloadLibrary();
 modal('文稿库','<div id="libraryList" class="filelist"></div><button class="primary" id="addDoc">'+icon('Plus')+'新建文稿</button><p style="margin-top:13px" class="small">文稿保存在当前浏览器或主屏幕应用中。清除网站数据会移除文稿，请保留重要原稿。</p>');
 overrideClose=hide;
 $('addDoc').onclick=()=>edit();
 renderLibrary();
}
function renderLibrary(){
 const list=$('libraryList'),scroll=list.scrollTop;
 list.replaceChildren();
 for(const file of shelf.files){
   const row=document.createElement('div');row.className='file'+(doc.id===file.id?' active':'');
   row.innerHTML='<button class="select">'+icon(file.id===doc.id?'Check':'FileText')+'<span class="name"><b></b><span class="details"></span></span></button><button class="remove" aria-label="编辑">'+icon('SquarePen')+'</button><button class="remove" aria-label="删除">'+icon('Trash2')+'</button>';
   row.querySelector('b').textContent=file.title;
   row.querySelector('.details').textContent=Cue.count(file.body)+' 字'+(store.draftsFor(shelf,file.id).length?' · 有草稿':'');
   const [select,editButton,remove]=row.querySelectorAll('button');
   select.onclick=()=>{
     if(file.id!==doc.id||file.revision!==doc.revision)switchDoc(file);
     hide();
     changeLibrary(latest=>{if(latest.files.some(f=>f.id===file.id))latest.active=file.id});
   };
   editButton.onclick=()=>edit(file);remove.onclick=()=>removeFile(file);
   list.append(row);
 }
 list.scrollTop=scroll;
}
$('edit').onclick=()=>edit(doc);$('create').onclick=()=>edit();$('files').onclick=library;
function guide(){
 modal('使用指南','<div id="guide">'+
 '<h3>添加到 iPhone 主屏幕</h3><p>在 Safari 打开这个页面，点分享按钮，选择“添加到主屏幕”。如果有“作为网页 App 打开”，请保持开启。建议添加后再录入文稿，Safari 和主屏幕应用可能分别保存数据。</p>'+
 '<h3>一句一行</h3><p>每句话从新的一行开始。稍长的句子会自动缩小字号，特别长的句子优先在逗号等停顿处分行。你可以在编辑时手动换行，或调小文字让每行容纳更多字。</p>'+
 '<h3>调整拍摄画质</h3><p>在“提词拍摄”中，录像前点红色录制键上方的“画质”，选择分辨率和帧率，再点“应用设置”。前后镜头各自记住你的选择。底部显示浏览器报告的采集值，录像期间设置锁定。回看时可查看成片分辨率。能读取 MP4 帧时间时，还会显示成片的平均帧率。</p>'+
 '<h3>九宫格</h3><p>点红键左侧的网格图标开关九宫格。黄色表示开启，辅助线不会录进视频。</p>'+
 '<h3>配合苹果相机拍摄</h3><p>点“悬浮提词”，选“实时悬浮”，再点“开启实时悬浮”。小窗打开后直接滚动。先把相机留在“照片”模式，长按快门拍视频，向右滑动可锁定录像。请先短录一段，确认蓝色进度线一直在动。</p>'+
 '<h3>切到相机时小窗停住</h3><p>实时悬浮使用无声文字画面，视频悬浮使用本地生成的无声视频。iOS 仍可能暂停其中一种或两种。网页不能强制 iOS 持续播放。</p>'+
 '<h3>用台词卡分段拍</h3><p>选“台词卡”，在提词器里点“上一张”或“下一张”选好一段，再点“悬浮这张卡”。卡片保持暂停，只要小窗还显示，就可以看着台词录制。小窗的快进和快退键取决于 iOS，也可回到这里翻页。</p>'+
 '<h3>提词拍摄</h3><p>允许相机和麦克风权限后，按红键同时录像和提词。右下角按钮只控制台词。再按红键结束，回看后保存视频。</p>'+
 '<button class="soft" id="helpCamera">'+icon('Video')+'打开提词拍摄</button>'+
 '<h3>为什么小窗不能完全透明？</h3><p>系统画中画只显示不透明的视频，位置和大小也受 iOS 限制。透明度调节控制预览和提词拍摄的背景，画中画中只改变底色深浅。</p>'+
 '<h3>拍出来会有台词吗？</h3><p>系统相机录像只拍镜头画面。提词拍摄只录制摄像头画面和麦克风声音。请勿用屏幕录制，录屏可能包含界面。正式拍摄前先试录几秒并回看。</p>'+
 '<h3>语音跟读</h3><p>在前台选择语音跟读，再点播放，允许浏览器识别普通话。浏览器的语音服务可能联网处理声音。跟读一段后，可以采用测出的语速。切换到画中画或拍摄时会释放麦克风，使用匀速提词。</p>'+
 '<h3>文稿与隐私</h3><p>本应用将文稿保存在当前浏览器或主屏幕应用中。提词视频在设备上生成。请自行保存录制结果，关闭回看页后会释放临时视频。</p></div>');
 $('helpCamera').onclick=startCamera;
}
$('help').onclick=guide;
function recordingMode(){
 const voice=mode==='voice';pause();
 if(voice&&pace){style.speed=pace;syncStyles();rebuild(true,false);persist({style:{speed:pace}})}
 setMode('auto');
 if(position>book.duration-.25)seek(0);
 return voice;
}
function saveLink(a,url,name){a.href=url;a.download=name}
function mediaShare(button,blob,filename){
 let file;
 try{
   file=new File([blob],filename,{type:blob.type.split(';')[0]});
   if(!navigator.canShare?.({files:[file]}))throw Error('share unavailable');
 }catch{button.hidden=true;return}
 button.onclick=async()=>{
   try{await navigator.share({files:[file]})}catch(e){if(e.name!=='AbortError')message('请用下方的下载按钮保存视频')}
 };
}
function nativePip(video){
 try{return !!video.webkitSupportsPresentationMode?.('picture-in-picture')}catch{return false}
}
// Ask for a mixable session only while showing a silent prompt. Safari and
// the OS retain control of whether media can run alongside Camera.
function requestMixing(){
 try{
   const audio=navigator.audioSession;
   if(audio){
     const previous=audio.type;
     audio.type='ambient';
     return ()=>{try{if(audio.type==='ambient')audio.type=previous}catch{}};
   }
 }catch{}
 return ()=>{};
}
async function prepareMovie(kind='live',softwareOnly=false,anchor){
 const voice=recordingMode(),job=new AbortController();
 const live=kind==='live',cards=kind==='cards';
 const clock=Movie.timeline(book,anchor??position),deck=cards?Movie.deck(book,style):null;
 let page=cards?deck.selected(clock.start):0;
 let video,checkTimer,readyTimer,suppress=true,entered=false,opening=false;
 let attempt=0,stream=null,track=null,paint=null,pump=null,lastTick=0,elapsed=0,playingLive=false;
 let releaseMix=null,transitionAt=-Infinity,retried=false,manualPause=false,stalled=false;
 let pausedAt=-Infinity,cardPreview=null,selectedCard=false;
 const session=navigator.mediaSession;
 const done=()=>job.signal.aborted;
 const isEnd=()=>live?elapsed>=clock.duration:video.ended;
 const handlers={play:resume,pause:pauseMedia};
 if(cards){
   handlers.seekforward=()=>selectPage(page+1);
   handlers.seekbackward=()=>selectPage(page-1);
   handlers.nexttrack=handlers.seekforward;
   handlers.previoustrack=handlers.seekbackward;
 }
 function bindControls(active){
   if(!session)return;
   for(const [action,fn] of Object.entries(handlers)){
     try{session.setActionHandler(action,active?fn:null)}catch{}
   }
   if(!active)try{session.playbackState='none'}catch{}
 }
 function clearLive(){
   if(pump!==null)clearInterval(pump);
   pump=null;playingLive=false;
   if(stream)stream.getTracks().forEach(t=>t.stop());
   stream=track=paint=null;
 }
 const abort=()=>{
   job.abort();clearTimeout(checkTimer);clearTimeout(readyTimer);unlock();
   document.removeEventListener('visibilitychange',onVisibility);
   try{navigator.audioSession?.removeEventListener('statechange',audioChanged)}catch{}
   if(entered)bindControls(false);
   if(document.pictureInPictureElement===video)document.exitPictureInPicture().catch(()=>{});
   try{if(video.webkitPresentationMode==='picture-in-picture')video.webkitSetPresentationMode('inline')}catch{}
   video.pause();clearLive();video.srcObject=null;video.removeAttribute('src');video.load();
   releaseMix?.();
 };
 const modes=[['live','实时悬浮'],['cards','台词卡'],['file','视频悬浮']];
 modal('悬浮提词','<div id="pipModes" class="segment" role="group" aria-label="悬浮方式">'+
 modes.map(([k,label])=>'<button type="button" data-mode="'+k+'" aria-pressed="'+(k===kind)+'">'+label+'</button>').join('')+'</div>'+
 '<div id="preparing"><p>'+(cards?'正在本机排版台词卡…':'正在本机准备无声提词视频…')+'</p><progress id="encodeBar" value="0" max="1"></progress><p id="prepInfo">准备文稿…</p></div>'+
 '<div id="movieSpace" hidden><video id="movie" playsinline webkit-playsinline muted preload="auto" '+(cards?'class="deck"':live?'':'controls')+'></video>'+
 '<div class="cardNav" '+(cards?'':'hidden')+'><button id="cardPrev" class="link">上一张</button><span id="cardPage"></span><button id="cardNext" class="link">下一张</button></div>'+
 '<p id="pipTip" role="status"></p><p class="small" id="pipNote"></p><p id="pipHint" hidden role="status"></p>'+
 '<button id="launch" class="primary" disabled>'+icon('Pip')+(cards?'悬浮这张卡':live?'开启实时悬浮':'悬浮并自动播放')+'</button>'+
 '<button id="restartPip" class="soft" hidden>'+icon('RotateCcw')+'从头播放</button>'+
 '<button id="tryCam" class="soft" hidden>'+icon('Video')+'改用提词拍摄</button>'+
 (live?'':'<div class="row"><a id="saveMovie" class="link button">下载提词视频</a></div>')+'</div>',abort);
 video=$('movie');
 const launch=$('launch'),restart=$('restartPip'),tip=$('pipTip'),hint=$('pipHint');
 const interruption='iOS 暂停了播放。切到“台词卡”，可以把一整段台词固定在小窗里。';
 const playingTip=live?'小窗已打开。切到苹果相机，观察蓝线是否继续移动。':'小窗已打开。蓝线显示当前行的进度。';
 const cardTip='先选一张卡，再打开小窗。卡片停在这一页，切到系统相机后不用点播放。';
 const scriptPosition=()=>cards?deck.pages[page][0].start:clock.scriptTime(live?elapsed:video.currentTime||0);
 const chooseMode=next=>{
   if(next!==kind)prepareMovie(next,false,scriptPosition());
 };
 for(const button of $('pipModes').children)button.onclick=()=>chooseMode(button.dataset.mode);
 $('tryCam').onclick=()=>{seek(scriptPosition());startCamera()};
 tip.textContent=cards?cardTip:live?'直接把文字画面送进小窗，不占用摄像头或麦克风。请先在相机里试录几秒。':'用无声视频自动提词。切到相机后若停住，可以换“实时悬浮”或“台词卡”。';
 $('pipNote').textContent=cards?'若小窗提供快进、快退键，可以尝试翻页。也可以回这里选下一张。':(voice?'已切为匀速。':'')+style.speed+' 字/分 · '+(clock.start>0?'从 '+time(clock.start)+' 这一行开始':'从首行开始')+(live?' · 实验功能，iOS 可能暂停后台刷新':'');
 function warn(text){
   if(done())return;
   hint.textContent=text;hint.hidden=false;opening=false;
 }
 function fail(why){
   if(done())return;
   clearTimeout(readyTimer);clearTimeout(checkTimer);unlock();
   $('preparing').hidden=false;$('movieSpace').hidden=true;
   $('preparing').innerHTML='<p id="failure"></p><button class="primary" id="retryMovie"></button><button class="soft" id="fallbackMovie"></button>';
   $('failure').textContent=why;
   $('retryMovie').textContent=live?'切换到台词卡':'用兼容模式重试';
   $('retryMovie').onclick=()=>{if(live)chooseMode('cards');else{dropMovie();prepareMovie(kind,true,clock.start)}};
   $('fallbackMovie').textContent=live?'使用视频悬浮':'使用实时悬浮';
   $('fallbackMovie').onclick=()=>chooseMode(live?'file':'live');
   if(live)clearLive();
 }
 function showPage(i){
   page=Cue.clamp(i,0,deck.pages.length-1);
   if(!entered){
     cardPreview??=Movie.cardPainter(576,book,style);
     cardPreview.draw(deck.pageTime(page));
     video.poster=cardPreview.canvas.toDataURL('image/jpeg',.93);
   }
   $('cardPage').textContent='第 '+(page+1)+' / '+deck.pages.length+' 张';
   $('cardPrev').disabled=page===0;$('cardNext').disabled=page===deck.pages.length-1;
   seek(deck.pages[page][0].start);
 }
 function selectPage(i){
   if(done()||!cards||suppress)return;
   pauseMedia();showPage(i);selectedCard=true;
   if(Math.abs(video.currentTime-deck.pageTime(page))>.04)video.currentTime=deck.pageTime(page);
 }
 $('cardPrev').onclick=()=>selectPage(page-1);
 $('cardNext').onclick=()=>selectPage(page+1);
 function drawLive(){
   if(!paint)return;
   paint.draw(elapsed);
   try{track?.requestFrame?.()}catch{}
 }
 function renderLive(){
   if(done()||!paint)return;
   const now=performance.now(),dt=Math.max(0,(now-lastTick)/1000);lastTick=now;
   if(playingLive&&entered&&!video.paused){
     // Never skip a paragraph if Safari suspended script execution.
     if(dt>2.5){
       stalled=true;
       if(!document.hidden)warn('检测到后台刷新中断。可以改用台词卡，固定这一段文字。');
     }else elapsed=Math.min(clock.duration,elapsed+dt);
     if(!document.hidden)seek(clock.scriptTime(elapsed));
     if(elapsed>=clock.duration){drawLive();pauseMedia();updateTransport();return}
   }
   if(playingLive||suppress)drawLive();
 }
 function rewindVideo(){
   if(live){elapsed=0;lastTick=performance.now();drawLive()}
   else if(video.readyState>=1)video.currentTime=0;
   seek(clock.start);
 }
 function pauseMedia(){
   if(done())return;
   manualPause=true;playingLive=false;video.pause();
   updateTransport();
 }
 function updateTransport(){
   if(done()||!entered)return;
   const stopped=video.paused||isEnd();
   if(session)try{session.playbackState=stopped?'paused':'playing'}catch{}
   if(cards){
     launch.innerHTML=stopped?icon('Play')+'自动翻页':icon('Pause')+'固定当前卡片';
     tip.textContent=stopped?'已固定当前卡片，可直接打开苹果相机录像。':'正在自动翻页，每张显示 15 秒。点“固定当前卡片”可停在本页。';
     return;
   }
   launch.innerHTML=isEnd()?icon('Play')+'重新播放':stopped?icon('Play')+'继续播放':icon('Pause')+'暂停小窗';
   if(isEnd())tip.textContent='提词结束，点“重新播放”可立即重播。';
   else if(stopped)tip.textContent='小窗已暂停。可以继续播放，或切换到台词卡。';
   else {tip.textContent=playingTip;hint.hidden=true}
 }
 function startSelectedCard(){
   if(!cards||!entered||!selectedCard)return;
   // A frozen card uses the middle frame. Give it a full interval on autoplay.
   selectedCard=false;video.currentTime=deck.pageStart(page);
 }
 function resume(){
   if(done())return;
   if(isEnd())rewindVideo();
   startSelectedCard();
   manualPause=false;
   const id=++attempt;
   const blocked=()=>{
     if(id!==attempt||done()||!entered||!video.paused)return;
     updateTransport();warn(cards?cardTip:interruption);
   };
   try{video.play()?.catch(blocked)}catch{blocked()}
   if(live&&entered&&!video.paused){playingLive=true;lastTick=performance.now()}
 }
 function recoverOnSwitch(){
   if(done()||!entered||cards||isEnd()||manualPause||!video.paused||retried||!document.hidden)return;
   if(performance.now()-transitionAt>1800)return;
   retried=true;resume();
 }
 function audioChanged(){
   if(done()||!entered||cards||manualPause||!video.paused)return;
   if(navigator.audioSession?.state==='active')recoverOnSwitch();
 }
 function onVisibility(){
   if(done()||!entered||cards)return;
   if(document.hidden){
     transitionAt=performance.now();retried=false;
     // WebKit can dispatch the interruption before the visibility event.
     if(transitionAt-pausedAt<350)recoverOnSwitch();
   }else{
     transitionAt=-Infinity;
     if(live){
       seek(clock.scriptTime(elapsed));
       if(stalled)warn('后台刷新曾中断。若相机中台词停住，可以切换到台词卡。');
     }
     if(video.paused&&!manualPause&&!isEnd())warn(interruption);
   }
 }
 function onEnter(){
   if(done()||entered)return;
   const launched=opening;
   entered=true;opening=false;clearTimeout(checkTimer);
   restart.hidden=cards;hint.hidden=true;
   bindControls(true);
   if(cards){selectPage(page);return}
   if(launched&&video.paused&&!video.ended)resume();
   if(live){lastTick=performance.now();playingLive=!video.paused}
   updateTransport();
 }
 function onReturn(){
   if(done()||!entered)return;
   entered=false;opening=false;attempt++;
   bindControls(false);
   if(!cards)seek(clock.scriptTime(live?elapsed:video.currentTime));
   playingLive=false;video.pause();
   releaseMix?.();releaseMix=null;
   restart.hidden=true;
   launch.innerHTML=icon('Pip')+(cards?'悬浮这张卡':'再次悬浮播放');
   tip.textContent=cards?cardTip:'小窗已关闭。可以继续悬浮播放，或切换上方的悬浮方式。';
 }
 function sync(){
   if(video.webkitPresentationMode==='picture-in-picture'||document.pictureInPictureElement===video)onEnter();
   else onReturn();
 }
 function rejected(){
   if(done()||entered)return;
   clearTimeout(checkTimer);video.pause();
   releaseMix?.();releaseMix=null;
   warn(live?'这个浏览器未能打开实时小窗。请用 Safari 打开，或换用“台词卡”。':'请用 Safari 打开，或用视频播放器自带的画中画按钮重试。');
   if(!live)video.controls=true;
 }
 document.addEventListener('visibilitychange',onVisibility);
 try{navigator.audioSession?.addEventListener('statechange',audioChanged)}catch{}
 video.addEventListener('enterpictureinpicture',onEnter);
 video.addEventListener('leavepictureinpicture',onReturn);
 video.addEventListener('webkitpresentationmodechanged',sync);
 video.onplay=video.onplaying=()=>{
   if(done()||!entered)return;
   if(!video.paused)startSelectedCard();
   manualPause=false;pausedAt=-Infinity;
   if(live&&!playingLive){playingLive=true;lastTick=performance.now()}
   updateTransport();
 };
 video.onpause=()=>{
   if(done()||!entered)return;
   if(live)playingLive=false;
   updateTransport();
   // A single best-effort recovery at app switch. Do not loop or undo a user pause.
   pausedAt=performance.now();
   recoverOnSwitch();
 };
 video.ontimeupdate=()=>{
   if(suppress||done()||live)return;
   if(cards){const i=deck.pageAt(video.currentTime);if(i!==page)showPage(i)}
   else seek(clock.scriptTime(video.currentTime));
 };
 video.onended=()=>{
   if(done())return;
   if(live){warn('实时画面已中断，请切换到台词卡。');return}
   if(!cards)seek(book.duration);updateTransport();
 };
 video.onerror=()=>fail(live?'Safari 没有接收实时画面。':'浏览器无法播放这段视频。可以尝试兼容模式。');
 function ready(){
   if(done()||!suppress||video.readyState<1)return;
   clearTimeout(readyTimer);suppress=false;launch.disabled=false;
   if(cards)selectPage(page);
   const possible=nativePip(video)||typeof video.requestPictureInPicture==='function'&&document.pictureInPictureEnabled!==false;
   if(!possible)warn(live?'此浏览器可能不支持实时画中画。可以试一下台词卡。':'此浏览器未开放网页画中画，请用 Safari 打开。');
 }
 video.onloadedmetadata=video.oncanplay=ready;
 restart.onclick=()=>{if(entered){rewindVideo();resume();updateTransport()}};
 launch.onclick=()=>{
   if(opening)return;
   if(entered){
     if(video.paused||isEnd())resume();else pauseMedia();
     return;
   }
   opening=true;hint.hidden=true;retried=false;transitionAt=-Infinity;
   video.muted=true;video.playsInline=true;
   releaseMix??=requestMixing();
   resume();
   // Request PiP during the same tap as play, before any await.
   try{
     if(nativePip(video))video.webkitSetPresentationMode('picture-in-picture');
     else if(video.requestPictureInPicture)video.requestPictureInPicture().then(onEnter).catch(rejected);
     else if(video.webkitSetPresentationMode)video.webkitSetPresentationMode('picture-in-picture');
     else return rejected();
   }catch{return rejected()}
   if(!entered)checkTimer=setTimeout(()=>{if(!entered&&!done()){sync();if(!entered)rejected()}},2500);
 };
 if(live){
   $('preparing').hidden=true;$('movieSpace').hidden=false;
   try{
     paint=Movie.painter(768,book,{...style},clock.start);
     paint.draw(0);
     if(!paint.canvas.captureStream)throw Error('no captureStream');
     stream=paint.canvas.captureStream(12);
     track=stream.getVideoTracks()[0];
     if(!track)throw Error('no video');
     track.onended=()=>{if(!done())warn('实时画面已停止，试试切换到台词卡。')};
     video.srcObject=stream;video.muted=true;video.playsInline=true;
     lastTick=performance.now();pump=setInterval(renderLive,100);
     drawLive();
     // Prime only the first frame. Text starts on entry to PiP.
     video.play()?.catch(()=>{});
     readyTimer=setTimeout(()=>{if(!done()&&suppress)fail('没有收到实时画面，请换用台词卡或视频悬浮。')},4200);
   }catch{fail('此浏览器不支持实时文字画面。请用 Safari 打开，或选择台词卡。')}
   return;
 }
 keepAwake();
 try{
   const start=cards?0:clock.start;
   if(movieCache&&(movieCache.start!==start||movieCache.kind!==kind))dropMovie();
   if(!movieCache){
     const blob=await Movie.encode(book,{...style},(f,compat)=>{
       if(done())return;
       $('encodeBar').value=f;
       if(compat)softwareOnly=true;
       $('prepInfo').textContent=(softwareOnly?'兼容模式 · ':'')+Math.round(f*100)+'%';
     },job.signal,softwareOnly,start,cards);
     if(done())return;
     movieCache={blob,url:URL.createObjectURL(blob),start,kind};
   }
   $('preparing').hidden=true;$('movieSpace').hidden=false;
   video.src=movieCache.url;video.load();
   readyTimer=setTimeout(()=>{if(!done()&&suppress){video.controls=true;warn('请轻点播放，画面加载后再打开小窗。')}},4000);
   saveLink($('saveMovie'),movieCache.url,doc.title+(cards?'-台词卡.mp4':'-提词.mp4'));
   $('saveMovie').textContent=cards?'下载台词卡视频':'下载提词视频';
   unlock();
 }catch(err){fail(err instanceof RangeError?err.message:'设备无法生成视频，请关闭其他页面后重试。')}
}
$('startPip').onclick=()=>prepareMovie();
function cameraFailure(reason){
 modal('提词拍摄','<p id="reason"></p><button class="primary" id="retryCam">重新打开相机</button><button class="soft" id="backPip">改用画中画</button>');
 $('reason').textContent=reason;
 $('retryCam').onclick=startCamera;$('backPip').onclick=()=>prepareMovie();
}
function review(blob,warning){
 const url=URL.createObjectURL(blob),mp4=blob.type.includes('mp4');
 const fileName=doc.title+'-口播.'+(mp4?'mp4':'webm');
 modal('回看录像','<video id="clip" controls playsinline preload="metadata"></video>'+
 '<p class="small" id="clipFormat" hidden></p>'+
 '<p id="clipWarning" role="alert" hidden></p>'+
 '<p class="small">请先保存录像，离开此页后临时视频会被清除。</p>'+
 '<button id="saveClip" class="primary">'+icon('Share')+'分享或存储视频</button>'+
 '<a class="button soft" id="downloadClip">'+icon('Download')+'下载录像</a><button class="soft" id="recordAgain">重新拍摄</button>',()=>URL.revokeObjectURL(url));
 const clip=$('clip'),format=$('clipFormat');
 if(warning){$('clipWarning').textContent=warning;$('clipWarning').hidden=false}
 let average=null;
 function showFormat(){
   if(!clip.isConnected)return;
   const values=[];
   if(clip.videoWidth&&clip.videoHeight)values.push(clip.videoWidth+' × '+clip.videoHeight);
   if(average)values.push('平均 '+average+' fps');
   format.hidden=!values.length;
   format.textContent='成片  ·  '+values.join('  ·  ');
 }
 clip.onloadedmetadata=clip.onresize=showFormat;
 clip.src=url;
 recordedFps(blob,()=>clip.isConnected).then(rate=>{average=rate;showFormat()});
 saveLink($('downloadClip'),url,fileName);mediaShare($('saveClip'),blob,fileName);
 overrideClose=()=>{if(confirm('请确认录像已保存。关闭后会移除临时视频，确定关闭吗？'))hide()};
 $('recordAgain').onclick=()=>{if(confirm('重新拍摄会移除本次录像，确定继续吗？')){seek(0);startCamera()}};
}
function moveOverlay(box){
 let gesture=null;
 box.onpointerdown=e=>{
   if(!e.isPrimary)return;
   const rect=box.getBoundingClientRect(),area=box.parentElement.getBoundingClientRect();
   const x=rect.left-area.left,y=rect.top-area.top;
   gesture={scale:e.target.id==='scaleFloat',startX:e.clientX,startY:e.clientY,rect,x,y};
   box.setPointerCapture(e.pointerId);
 };
 box.onpointermove=e=>{
   if(!gesture||!e.isPrimary)return;
   const {rect,scale,startX,startY,x,y}=gesture,dx=e.clientX-startX,dy=e.clientY-startY;
   const {clientWidth:w,clientHeight:h}=box.parentElement;
   const set=(key,value)=>box.style.setProperty(key,value+'px');
   if(scale){
     set('--w',clamp(rect.width+dx,Math.min(188,w-x),w-x));
     set('--h',clamp(rect.height+dy,Math.min(94,h-y),h-y));
   }else{
     set('--x',clamp(x+dx,0,w-rect.width));
     set('--y',clamp(y+dy,0,h-rect.height));
   }
 };
 box.onpointerup=box.onpointercancel=()=>gesture=null;
}
async function startCamera(){
 const voice=recordingMode();
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
   cameraFailure('此浏览器无法录像，请用 Safari 打开或使用画中画。');return;
 }
 let active=true,stream,rec,side='user',timer,observer,started=false,parts=[],startAt=0;
 let trackEvents,mutedSource='',interruption='',gapWarning='';
 function endStream(){
   trackEvents?.abort();mutedSource='';
   stream?.getTracks().forEach(track=>track.stop());stream=null;
 }
 function cleanup(){
   active=false;clearInterval(timer);clearInterval(statsTimer);clearTimeout(noticeTimer);observer?.disconnect();
   if(rec?.state==='recording')rec.stop();
   endStream();monitor=null;monShape=null;pause();unlock();
 }
 modal('提词拍摄','<video id="feed" autoplay playsinline muted></video>'+
 '<div id="cameraGrid" hidden aria-hidden="true"></div>'+
 '<div id="floatArea"><div id="floatText"><div class="reading"><div class="reading-line"></div><div class="words"></div></div><div class="grip">'+icon('GripHorizontal')+'</div><div id="scaleFloat" aria-label="拖动调整大小"></div></div></div>'+
 '<div class="view-bottom"><p id="recordInfo" role="status">请允许相机和麦克风权限</p>'+
 '<div class="camera-tools"><button aria-label="退出拍摄" id="exitCam">'+icon('X')+'</button>'+CameraQuality.toggle+'<button id="toggleCam" aria-label="切换镜头">'+icon('SwitchCamera')+'</button></div>'+
 '<div class="camera-transport"><div><button id="camStart" aria-label="回到开头">'+icon('SkipBack')+'</button>'+
 '<button id="gridToggle" aria-label="九宫格" title="九宫格" aria-controls="cameraGrid"><svg aria-hidden="true" class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M9 2.5v19m6-19v19M2.5 9h19m-19 6h19"/></svg></button></div>'+
 '<button id="record" aria-label="开始录像" disabled></button><button id="camPlay" aria-label="播放台词">'+icon('Play')+'</button></div></div>'+
 CameraQuality.panel,cleanup);
 sheet.className='film';
 const feed=$('feed'),box=$('floatText'),record=$('record'),flip=$('toggleCam'),notice=$('recordInfo');
 const quality=CameraQuality,toggle=$('qualityToggle'),layer=$('qualityLayer'),apply=$('applyQuality'),cancel=$('qualityCancel');
 const opts=Array.from(layer.querySelectorAll('[data-setting]'));
 const prefFor=lens=>quality.choice(prefs.cameraQuality?.[lens]);
 let pref=prefFor(side),draft={...pref},caps={},busy=true,noticeTimer,statsTimer;
 const videoTrack=()=>stream?.getVideoTracks?.()[0];
 const grid=$('cameraGrid'),gridToggle=$('gridToggle');
 function layoutGrid(){
   if(!active)return;
   const enabled=prefs.cameraGrid!==false;
   gridToggle.setAttribute('aria-pressed',String(enabled));
   const {videoWidth:w,videoHeight:h,clientWidth,clientHeight}=feed;
   grid.hidden=!(enabled&&w&&h&&clientWidth&&clientHeight);
   if(grid.hidden)return;
   // Match object-fit: contain and leave the letterbox bars clear.
   const scale=Math.min(clientWidth/w,clientHeight/h);
   grid.style.width=w*scale+'px';
   grid.style.height=h*scale+'px';
 }
 gridToggle.onclick=()=>{prefs.cameraGrid=prefs.cameraGrid===false;layoutGrid();persist({cameraGrid:prefs.cameraGrid})};
 layoutGrid();
 function hint(text,timeout=0){
   clearTimeout(noticeTimer);
   notice.textContent=text;notice.hidden=false;
   if(timeout)noticeTimer=setTimeout(()=>{if(active)notice.hidden=true},timeout);
 }
 function lostSource(){
   if(videoTrack()?.readyState!=='live')return '摄像头';
   if(stream?.getAudioTracks()[0]?.readyState!=='live')return '麦克风';
   return '';
 }
 function checkTracks(){
   if(!active||!stream)return false;
   const lost=lostSource();
   if(lost){
     if(!started)cameraFailure(lost+'已断开，请重新连接设备后再开始录像。');
     else{
       interruption||=lost+'在 '+time((performance.now()-startAt)/1000)+' 中断，录像已停止。请检查并保存已录部分。';
       finish();
     }
     return false;
   }
   const muted=videoTrack().muted?'摄像头':stream.getAudioTracks()[0].muted?'麦克风':'';
   if(!started)record.disabled=busy||!!muted;
   if(muted){
     if(started)gapWarning||=muted+'在 '+time((performance.now()-startAt)/1000)+' 曾暂停，请检查录像是否完整。';
     if(muted!==mutedSource||notice.hidden)hint(muted+'暂时中断，请等待恢复。');
   }else if(mutedSource)hint(mutedSource+'已恢复。',2200);
   mutedSource=muted;
   return !muted;
 }
 function refresh(){
   if(!active||!stream)return;
   const r=quality.actual(videoTrack(),feed);
   const name=r.facing==='environment'?'后置':r.facing==='user'?'前置':'摄像头';
   const setIfChanged=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value};
   setIfChanged('captureSide',name+'采集');
   setIfChanged('captureActual',r.label);
   setIfChanged('captureReadout',r.brief);
   toggle.setAttribute('aria-label',name+'采集 '+r.label+(started?'，录像中不能调整':'，调整画质'));
   toggle.classList.toggle('adjusted',quality.mismatch(pref,r));
   return r;
 }
 function setBusy(value){
   busy=value;
   flip.disabled=toggle.disabled=busy||started;
   record.disabled=busy||!!mutedSource;
   apply.disabled=busy;
   apply.textContent=busy?'正在应用…':'应用设置';
   cancel.disabled=busy;
   for(const btn of opts)btn.disabled=busy||!quality.allowed(caps,btn.dataset.setting,Number(btn.dataset.value));
 }
 function renderOptions(){
   for(const btn of opts)btn.setAttribute('aria-pressed',draft[btn.dataset.setting]===Number(btn.dataset.value));
   const available=quality.allowed(caps,'size',draft.size)&&quality.allowed(caps,'fps',draft.fps);
   apply.disabled=busy||!available;
   $('qualityNote').textContent=!available?'当前镜头不支持这组设置，请改选可用档位。':
     '灰色档位不可用。Safari 可能调整所选组合，以上方采集值为准。';
 }
 function panel(open){
   layer.hidden=!open;
   toggle.setAttribute('aria-expanded',String(open));
   for(const el of content.querySelectorAll('.view-bottom,#floatArea'))el.inert=open;
   if(open){
     notice.hidden=true;
     draft={...pref};caps=quality.capabilities(videoTrack());
     setBusy(false);refresh();renderOptions();cancel.focus();
   }else if(!started)toggle.focus();
 }
 toggle.onclick=()=>{if(!busy&&!started&&stream)panel(true)};
 cancel.onclick=()=>{if(!busy)panel(false)};
 layer.onclick=e=>{if(e.target===layer&&!busy)panel(false)};
 for(const btn of opts)btn.onclick=()=>{
   if(busy||started)return;
   draft[btn.dataset.setting]=Number(btn.dataset.value);
   renderOptions();
 };
 function captureMessage(r){
   if(quality.mismatch(pref,r))return '所选 '+quality.describe(pref)+' 未完全生效。实际采集 '+r.label;
   if((pref.size&&!r.short)||(pref.fps&&!r.fps))return '浏览器未返回全部参数。'+r.label;
   return '实际采集 '+r.label;
 }
 apply.onclick=async()=>{
   if(!active||started||busy||!stream)return;
   const next={...draft},track=videoTrack();
   setBusy(true);$('qualityNote').textContent='正在读取摄像头实际采集参数…';
   let reopened=false;
   try{
     if(track?.applyConstraints){
       try{await quality.configure(track,next,()=>active&&videoTrack()===track)}
       catch(e){
         if(!['NotSupportedError','TypeError'].includes(e.name))throw e;
         reopened=true;
       }
     }else reopened=true;
     if(!active)return;
     if(reopened){
       if(!await openCamera(next,true))return;
     }else{
       if(track!==videoTrack())return;
       if(feed.paused)await feed.play();
     }
     if(!active)return;
     pref=next;prefs.cameraQuality??={};prefs.cameraQuality[side]={...pref};persist({cameraQuality:{[side]:pref}});
     caps=quality.capabilities(videoTrack());
     setBusy(false);panel(false);
     const r=refresh();hint(captureMessage(r),quality.mismatch(pref,r)?5800:3000);
   }catch{
     if(!active)return;
     setBusy(false);refresh();renderOptions();
     $('qualityNote').textContent='当前镜头无法应用这组参数。可以降低分辨率或帧率后重试。';
   }
 };
 feed.addEventListener('resize',layoutGrid);
 feed.onresize=()=>{if(active&&!busy)refresh()};
 statsTimer=setInterval(()=>{if(!busy&&checkTracks())refresh()},1000);

 monitor=box.querySelector('.reading');
 box.style.backgroundColor='rgba(3,8,20,'+(1-style.trans/100)+')';
 observer=new ResizeObserver(()=>{resize();layoutGrid()});observer.observe(box);observer.observe(feed);resize();moveOverlay(box);
 overrideClose=()=>{
   if(!layer.hidden&&!busy){panel(false);return}
   if(rec?.state==='recording'){finish();return}
   if(!started)hide();
 };
 $('exitCam').onclick=overrideClose;$('camStart').onclick=()=>seek(0);
 $('camPlay').onclick=play;
 function finish(){
   if(rec?.state!=='recording')return;
   pause();clearInterval(timer);record.disabled=true;hint('正在保存本次录像…');rec.stop();
 }
 async function openCamera(request=prefFor(side),reopening=false,target=side){
   const previousId=quality.actual(videoTrack(),feed).deviceId;
   const switching=target!==side;
   grid.hidden=true;
   endStream();setBusy(true);clearTimeout(noticeTimer);
   if(!reopening){
     $('captureReadout').textContent='读取中';
     if(feed.srcObject)hint('切换镜头中…');
   }
   try{
     let src;
     const facingMode={ideal:target};
     try{
       src=await navigator.mediaDevices.getUserMedia({video:{facingMode,...quality.constraints(request)},audio:true});
     }catch(e){
       if(e.name!=='OverconstrainedError'||!active)throw e;
       src=await navigator.mediaDevices.getUserMedia({video:{facingMode},audio:true});
     }
     if(!active){src.getTracks().forEach(t=>t.stop());return false}
     stream=src;
     trackEvents=new AbortController();
     for(const track of stream.getTracks()){
       for(const event of ['ended','mute','unmute'])track.addEventListener(event,checkTracks,{signal:trackEvents.signal});
     }
     if(lostSource()){checkTracks();return false}
     feed.srcObject=stream;feed.muted=true;
     await feed.play();if(!active)return false;
     layoutGrid();
     const {facing,deviceId}=quality.actual(videoTrack(),feed);
     const known=facing==='user'||facing==='environment';
     const sameDevice=switching&&previousId&&previousId===deviceId;
     const failed=known?facing!==target:sameDevice;
     if(known)side=facing;
     else if(switching&&previousId&&deviceId&&!sameDevice)side=target;
     feed.style.transform=side==='user'?'scaleX(-1)':'none';
     pref=failed?prefFor(side):request;
     if(failed&&switching&&videoTrack().applyConstraints){
       // The browser may have applied the other lens's settings to the original device.
       try{await quality.configure(videoTrack(),pref,()=>active)}catch{}
       if(!active)return false;
     }
     caps=quality.capabilities(videoTrack());
     const r=refresh();
     if(!reopening){
       setBusy(false);keepAwake();
       if(failed)hint('目标镜头不可用，已保留可用镜头。',3500);
       else if(switching&&!known)hint('浏览器未报告镜头朝向，请确认画面。',3500);
       else if(quality.mismatch(pref,r))hint(captureMessage(r),5400);
       else hint((voice?'已切为匀速。':'')+'按红键同时录像和提词',3200);
     }
     checkTracks();
     return active;
   }catch(e){
     if(!active)return false;
     cameraFailure(e.name==='NotAllowedError'?'请在 Safari 网站设置中允许相机和麦克风，或使用系统相机配合画中画。':'没有可用的摄像头或麦克风，请关闭其他占用设备的应用再试。');
     return false;
   }
 }
 flip.onclick=()=>{
   if(started||busy)return;
   const target=side==='user'?'environment':'user';
   openCamera(prefFor(target),false,target);
 };
 record.onclick=()=>{
   if(started){finish();return}
   if(busy||!layer.hidden||!checkTracks())return;
   try{
     const mimeType=['video/mp4','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported?.(t));
     rec=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
     rec.ondataavailable=e=>{if(e.data?.size)parts.push(e.data)};
     rec.onerror=()=>{
       if(!active)return;
       interruption||='录制中断，请检查并保存已录部分。';
       finish();
     };
     rec.onstop=()=>{
       if(!active)return;
       if(lostSource())checkTracks();
       const blob=new Blob(parts,{type:parts[0]?.type||rec.mimeType||'video/mp4'});
       if(!blob.size)cameraFailure('这次未录到视频，请重试或改用系统相机。');
       else review(blob,interruption||gapWarning);
     };
     // Only the original camera and microphone stream are recorded. No compositing.
     rec.start(1000);
     started=true;startAt=performance.now();record.classList.add('shooting');record.setAttribute('aria-label','停止录像');
     $('recClock').hidden=false;$('recClock').classList.add('red');
     flip.disabled=toggle.disabled=true;toggle.classList.add('locked');
     notice.hidden=true;clearTimeout(noticeTimer);refresh();
     timer=setInterval(()=>{
       // A stopped track can change readyState without dispatching an ended event.
       if(lostSource()){checkTracks();return}
       $('recClock').textContent=time((performance.now()-startAt)/1000);
     },250);
     if(!playing)play();
   }catch{cameraFailure('此设备不支持当前录像格式，请改用系统相机和画中画。')}
 };
 await openCamera();
}
$('camera').onclick=startCamera;
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){
   if(playing)pause();
   if($('record')?.classList.contains('shooting'))$('record').click();
 }else if(monitor)keepAwake();
});
window.addEventListener('resize',()=>{
 if(monitor)for(const key of ['--w','--h','--x','--y'])$('floatText').style.removeProperty(key);
 resize();
});
async function init(){
 $('shell').inert=true;
 await reloadLibrary();
 try{prefs=store.preferences(shelf)}catch{}
 style={...defaults,...prefs.style};
 doc=shelf.files.find(f=>f.id===shelf.active)||shelf.files[0];
 syncStyles();rebuild();new ResizeObserver(resize).observe(reader);
 $('shell').inert=false;
 if(document.fonts)document.fonts.ready.then(()=>{if(!sheet.open&&!playing)rebuild(true)});
}
init();
if('serviceWorker' in navigator&&location.protocol==='https:'){
 navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
