/* Real, silent H.264 file playback keeps scrolling independent of background page timers. */
const Movie = (()=>{
 const yieldToUI=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 let fallback;
 function software(){
   if(!fallback)fallback=new Promise((resolve,reject)=>{
     const script=document.createElement('script');
     script.async=true;script.src='./vendor/hme.js';
     script.onload=()=>resolve(window.HME);script.onerror=()=>{fallback=null;reject(Error('请联网后重试'))};
     document.head.append(script);
   });
   return fallback;
 }
 function timeline(book,offset=0){
   const start=Cue.at(book,offset).start;
   return {start,duration:book.duration-start,
     scriptTime:t=>Cue.clamp(start+t,start,book.duration)};
 }
 function painter(width,book,style,offset=0){
   const clock=timeline(book,offset);
   const canvas=document.createElement('canvas');
   const h=canvas.height=width*9/16;canvas.width=width;
   const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:width<700});
   const size=style.size*width/368;
   const space=size*1.62, center=h*.414;
   const bg=ctx.createLinearGradient(0,0,width,h);
   const alpha=style.trans/100;
   bg.addColorStop(0,'rgb('+[6+12*alpha,9+25*alpha,17+50*alpha].map(Math.round).join(',')+')');
   bg.addColorStop(1,'rgb('+[5+17*alpha,7+32*alpha,16+67*alpha].map(Math.round).join(',')+')');
   ctx.textAlign='center';ctx.textBaseline='middle';
   function draw(movieTime){
     ctx.globalAlpha=1;ctx.fillStyle=bg;ctx.fillRect(0,0,width,h);
     const t=clock.scriptTime(movieTime);
     const pointer=Cue.easing(book,t),base=Math.floor(pointer);
     const row=book.rows[base];
     ctx.fillStyle='rgba(50,131,247,.16)';ctx.fillRect(0,center-space/2,width,space);
     ctx.fillStyle='#359aff';
     for(const side of [-1,1]){
       const x=side===1?width*.032:width*.968;
       ctx.beginPath();ctx.moveTo(x,center-size*.25);ctx.lineTo(x+side*size*.29,center);
       ctx.lineTo(x,center+size*.25);ctx.closePath();ctx.fill();
     }
     // The line may stay still for several seconds. Keep a visible clock in the video.
     ctx.fillStyle='#459eef';
     ctx.fillRect(0,center+space*.5-h*.009,width*Cue.clamp((t-row.start)/(row.end-row.start),0,1),h*.009);
     ctx.fillStyle=style.color;
     for(let j=Math.max(0,base-5);j<Math.min(base+7,book.rows.length);j++){
       const y=center+space*(j-pointer);
       if(y< -space||y>h+space)continue;
       ctx.globalAlpha=Cue.opacity(j-pointer)*Cue.clamp(Math.min(y,h-y)/(.65*space),0,1);
       const line=book.rows[j];
       ctx.font='600 '+size*line.scale+'px '+Cue.fontFamily;
       ctx.fillText(line.txt,width/2,y,width*.865);
     }
   }
   return {canvas,ctx,draw,clock};
 }
 // One paused frame contains a complete, readable page. A 15 s seek moves
 // one page in players that handle the skip buttons natively.
 const cardSeconds=15;
 function deck(book,style){
   const perPage=Math.max(3,Math.floor(229/(style.size*1.4)));
   const pages=[];
   for(let i=0;i<book.rows.length;i+=perPage)pages.push(book.rows.slice(i,i+perPage));
   const bound=p=>Cue.clamp(p,0,pages.length-1);
   return {
     pages,perPage,duration:pages.length*cardSeconds,
     pageAt:t=>bound(Math.floor(t/cardSeconds)),
     pageStart:p=>bound(p)*cardSeconds,
     pageTime:p=>(bound(p)+.5)*cardSeconds,
     selected:t=>Math.floor(Cue.at(book,t).idx/perPage)
   };
 }
 function cardPainter(width,book,style){
   const clock=deck(book,style);
   const canvas=document.createElement('canvas'),h=width*3/4;
   canvas.width=width;canvas.height=h;
   const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:width<700});
   const scale=width/368,size=style.size*scale;
   ctx.textBaseline='middle';ctx.textAlign='center';
   const bg=ctx.createLinearGradient(0,0,width,h);
   bg.addColorStop(0,'#101e39');bg.addColorStop(1,'#070f21');
   let last=-1;
   function draw(t){
     const p=clock.pageAt(t);
     if(p===last)return;
     last=p;
     ctx.fillStyle=bg;ctx.fillRect(0,0,width,h);
     ctx.fillStyle='rgba(0,0,0,'+(1-style.trans/100)*.48+')';ctx.fillRect(0,0,width,h);
     const lines=clock.pages[p],gap=size*1.4;
     ctx.fillStyle=style.color;
     lines.forEach((line,i)=>{
       ctx.font='600 '+size*line.scale+'px '+Cue.fontFamily;
       ctx.fillText(line.txt,width/2,h*.45+(i-(lines.length-1)/2)*gap,width*.91);
     });
     ctx.fillStyle='#a5c7ff';ctx.font='600 '+scale*15+'px '+Cue.fontFamily;
     ctx.fillText((p+1)+' / '+clock.pages.length,width/2,h*.924);
     ctx.fillStyle='#3397ff';ctx.fillRect(0,h-3*scale,width*(p+1)/clock.pages.length,3*scale);
   }
   return {canvas,ctx,draw,clock};
 }
 // A steady cadence avoids sparse samples on system video players.
 function samples(book,offset=0){
   const {duration}=timeline(book,offset);
   const fps=duration>600?5:8;
   return Array.from({length:Math.ceil(duration*fps-1e-7)},(_,i)=>i/fps);
 }
 async function hardware(book,style,progress,signal,offset,cards){
   const width=768,height=cards?576:432;
   const config={codec:'avc1.42001f',width,height,bitrate:1800000,framerate:24,latencyMode:'realtime',avc:{format:'avc'}};
   if(!window.VideoEncoder||!(await VideoEncoder.isConfigSupported(config)).supported)throw Error('codec');
   const {canvas,draw,clock}=cards?cardPainter(width,book,style):painter(width,book,style,offset);
   const target=new Mp4Muxer.ArrayBufferTarget();
   const muxer=new Mp4Muxer.Muxer({target,video:{codec:'avc',width,height},fastStart:'in-memory'});
   const times=cards?Array.from({length:clock.duration},(_,i)=>i):samples(book,offset);
   const timestamps=times.concat(clock.duration).map(t=>Math.round(t*1e6));
   let error=null,received=0,bytes=0;
   const encoder=new VideoEncoder({
     error:e=>{error=e},output:(chunk,meta)=>{
       if(error)return;
       try{
         const encoded=new Uint8Array(chunk.byteLength);chunk.copyTo(encoded);bytes+=encoded.length;
         if(bytes>100*1024*1024)throw RangeError('文稿太长，请分段生成');
         muxer.addVideoChunkRaw(encoded,chunk.type,timestamps[received],timestamps[received+1]-timestamps[received],meta);
         received++;
       }catch(e){error=e}
     }
   });
   try{
     encoder.configure(config);
     let key=-10,clock=performance.now();
     for(let i=0;i<times.length;i++){
       signal.throwIfAborted();
       if(error)throw error;
       const t=times[i];draw(t);
       const frame=new VideoFrame(canvas,{timestamp:timestamps[i],duration:timestamps[i+1]-timestamps[i]});
       const keyFrame=cards?t%cardSeconds===0:i===0||t-key>=2;
       if(keyFrame)key=t;
       try{encoder.encode(frame,{keyFrame})}finally{frame.close()}
       if(encoder.encodeQueueSize>9||performance.now()-clock>30){
         progress((i+1)/times.length);
         let ticks=0;
         do{await yieldToUI(6);signal.throwIfAborted();if(error)throw error;if(++ticks>800)throw Error('timeout')}while(encoder.encodeQueueSize>6);
         clock=performance.now();
       }
     }
     await encoder.flush();signal.throwIfAborted();
     if(error)throw error;
     if(received!==times.length)throw Error('dropped frames');
     muxer.finalize();
     return new Blob([target.buffer],{type:'video/mp4'});
   }finally{if(encoder.state!=='closed')encoder.close();canvas.width=0}
 }
 async function compatible(book,style,progress,signal,offset,cards){
   const encoder=await (await software()).createH264MP4Encoder();
   const w=576,h=cards?432:324,fps=cards?1:book.duration<180?6:3;
   const {canvas,draw,ctx,clock:timing}=cards?cardPainter(w,book,style):painter(w,book,style,offset);
   try{
     encoder.width=w;encoder.height=h;encoder.speed=10;encoder.quantizationParameter=23;
     encoder.frameRate=fps;encoder.groupOfPictures=cards?cardSeconds:fps*2;encoder.initialize();
     const total=Math.ceil(timing.duration*fps-1e-7);
     let clock=performance.now();
     for(let i=0;i<total;i++){
       signal.throwIfAborted();
       draw(i/fps);
       encoder.addFrameRgba(ctx.getImageData(0,0,w,h).data);
       if(performance.now()-clock>40){progress((i+1)/total);await yieldToUI(6);clock=performance.now()}
     }
     encoder.finalize();
     return new Blob([encoder.FS.readFile(encoder.outputFilename)],{type:'video/mp4'});
   }finally{encoder.delete();canvas.width=0}
 }
 async function encode(book,style,progress,signal,soft=false,offset=0,cards=false){
   if(!soft){
     try{return await hardware(book,style,progress,signal,offset,cards)}
     catch(e){if(signal.aborted||e instanceof RangeError)throw e}
   }
   progress(0,true);return compatible(book,style,progress,signal,offset,cards);
 }
 return {encode,painter,samples,timeline,cardPainter,deck};
})();
if(typeof module!=='undefined')module.exports=Movie;
