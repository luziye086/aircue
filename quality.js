'use strict';
// A choice is a request. Only track settings (or decoded dimensions) drive the readout.
const CameraQuality=(()=>{
 const sizes=new Map([[0,'自动'],[720,'720p'],[1080,'1080p'],[2160,'4K']]);
 const rates=[0,24,25,30,50,60];
 const valid=n=>Number.isFinite(n)&&n>0;
 const choice=value=>({
   size:sizes.has(value?.size)?value.size:0,
   fps:rates.includes(value?.fps)?value.fps:0
 });
 function settings(track){
   try{return track?.getSettings?.()||{}}catch{return {}}
 }
 function capabilities(track){
   try{return track?.getCapabilities?.()||{}}catch{return {}}
 }
 function actual(track,feed){
   const s=settings(track);
   const fromTrack=valid(s.width)&&valid(s.height);
   const width=fromTrack?s.width:feed?.videoWidth,height=fromTrack?s.height:feed?.videoHeight;
   const fps=valid(s.frameRate)?s.frameRate:null;
   const res=valid(width)&&valid(height)?width+' × '+height:null;
   const long=Math.max(width,height),short=Math.min(width,height);
   const recognized=res&&sizes.has(short)&&long===Math.round(short*16/9)?sizes.get(short):'';
   const fpsText=fps?Number(fps.toFixed(2))+' fps':'';
   return {
     width,height,fps,short,long,
     brief:[recognized||res?.replaceAll(' ','')||'—',fpsText||'— fps'].join(' · '),
     label:[res||'分辨率未报告',fpsText||'帧率未报告'].join(' · '),
     facing:s.facingMode,deviceId:s.deviceId
   };
 }
 function mismatch(pref,r){
   const res=pref.size&&r.short&&(r.short!==pref.size||r.long!==Math.round(pref.size*16/9));
   const fps=pref.fps&&r.fps&&Math.abs(r.fps-pref.fps)>.005*pref.fps;
   return Boolean(res||fps);
 }
 function allowed(caps,key,n){
   if(!n)return true;
   const fits=(x,range,tol=0)=>!(valid(range?.max)&&x-tol>range.max||valid(range?.min)&&x+tol<range.min);
   if(key==='fps')return fits(n,caps.frameRate,n*.005);
   const long=Math.round(n*16/9);
   return fits(long,caps.width)&&fits(n,caps.height)||fits(n,caps.width)&&fits(long,caps.height);
 }
 function constraints(pref,strict=false,portrait=false){
   const h=pref.size||1080,w=Math.round(h*16/9);
   const dim=value=>strict&&pref.size?{exact:value}:{ideal:value};
   const c={width:dim(portrait?h:w),height:dim(portrait?w:h)};
   if(pref.fps){
     // 23.976, 29.97 and 59.94 are normal camera rates.
     c.frameRate=strict?{min:pref.fps*.995,ideal:pref.fps,max:pref.fps*1.005}:{ideal:pref.fps};
   }
   return c;
 }
 async function configure(track,pref,stillOpen){
   const s=settings(track);
   const portrait=s.height>s.width;
   const attempts=[];
   if(pref.size||pref.fps)attempts.push(constraints(pref,true,portrait));
   // Some devices report portrait settings while accepting only sensor orientation.
   if(pref.size)attempts.push(constraints(pref,true,!portrait));
   attempts.push(constraints(pref,false,portrait));
   for(const target of attempts){
     if(!stillOpen())return;
     try{await track.applyConstraints(target);return}
     catch(e){
       if(target===attempts.at(-1)||!['OverconstrainedError','ConstraintNotSatisfiedError','TypeError'].includes(e.name))throw e;
     }
   }
 }
 const describe=p=>sizes.get(p.size)+' · '+(p.fps?p.fps+' fps':'自动帧率');
 function options(key,values){
   return values.map(([value,label])=>'<button type="button" data-setting="'+key+'" data-value="'+value+'" aria-pressed="false">'+label+'</button>').join('');
 }
 const toggle='<div id="cameraStatus"><span id="recClock" hidden>00:00</span>'+
   '<button id="qualityToggle" aria-expanded="false" aria-controls="qualityPanel" disabled><span id="qualityName">画质</span><span id="captureReadout">读取中</span>'+icon('ChevronRight')+'</button></div>';
 const panel='<div id="qualityLayer" hidden><section id="qualityPanel" aria-labelledby="qualityTitle">'+
   '<div class="row"><h2 id="qualityTitle">拍摄画质</h2><button id="qualityCancel" aria-label="关闭画质设置">'+icon('X')+'</button></div>'+
   '<div class="capture-current"><span id="captureSide">摄像头</span><strong id="captureActual" aria-live="polite"></strong></div>'+
   '<h3 id="sizePref">目标分辨率</h3><div class="qualityChoices" role="group" aria-labelledby="sizePref">'+options('size',[...sizes])+'</div>'+
   '<h3 id="ratePref">目标帧率 <span>fps</span></h3><div class="qualityChoices" role="group" aria-labelledby="ratePref">'+options('fps',rates.map(v=>[v,v||'自动']))+'</div>'+
   '<p id="qualityNote" role="status"></p><button class="primary" id="applyQuality">应用设置</button></section></div>';
 return {choice,actual,capabilities,allowed,constraints,configure,mismatch,describe,toggle,panel};
})();

// Calculate the average from video sample durations, never from the requested fps.
// Only read MP4 timing boxes. Skip the media payload, including all audio/video data.
async function recordedFps(blob,keepReading=()=>true){
 if(!blob?.type?.includes('mp4')||!blob.size)return null;
 const view=(b,start,n)=>new DataView(b.buffer,b.byteOffset+start,n);
 const read=async(i,n)=>new DataView(await blob.slice(i,i+n).arrayBuffer());
 function header(b,i,limit){
   const type=String.fromCharCode(...new Uint8Array(b.buffer,b.byteOffset+i+4,4));
   let bytes=b.getUint32(i),head=8;
   if(bytes===1){bytes=Number(b.getBigUint64(i+8));head=16}
   else if(bytes===0)bytes=limit-i;
   if(bytes<head||bytes>limit-i)throw Error('Invalid MP4 box');
   return {type,bytes,head};
 }
 function boxes(b,type){
   const rows=[];
   for(let i=0;i+8<=b.byteLength;){
     const h=header(b,i,b.byteLength);
     if(h.type===type)rows.push(view(b,i+h.head,h.bytes-h.head));
     i+=h.bytes;
   }
   return rows;
 }
 const child=(b,type)=>boxes(b,type)[0];
 const idOrScale=h=>h.getUint32(h.getUint8(0)===1?20:12);
 let videoId=null,scale=0,total=0,frames=0,defaultTicks=0;
 function movie(moov){
   for(const trak of boxes(moov,'trak')){
     const mdia=child(trak,'mdia');
     if(child(mdia,'hdlr').getUint32(8)!==0x76696465)continue;
     videoId=idOrScale(child(trak,'tkhd'));
     scale=idOrScale(child(mdia,'mdhd'));
     const stts=child(child(child(mdia,'minf'),'stbl'),'stts');
     if(stts){
       for(let i=0;i<stts.getUint32(4);i++){
         const n=stts.getUint32(8+i*8);
         total+=n*stts.getUint32(12+i*8);frames+=n;
       }
     }
     const mvex=child(moov,'mvex');
     if(mvex)for(const trex of boxes(mvex,'trex')){
       if(trex.getUint32(4)===videoId)defaultTicks=trex.getUint32(12);
     }
     break;
   }
 }
 function fragment(moof){
   for(const traf of boxes(moof,'traf')){
     const tfhd=child(traf,'tfhd');
     if(tfhd.getUint32(4)!==videoId)continue;
     const f=tfhd.getUint32(0);
     const ticks=f&8?tfhd.getUint32(8+(f&1?8:0)+(f&2?4:0)):defaultTicks;
     for(const run of boxes(traf,'trun')){
       const flags=run.getUint32(0),n=run.getUint32(4);
       if(flags&256){
         let ix=8+(flags&1?4:0)+(flags&4?4:0);
         const step=4+(flags&512?4:0)+(flags&1024?4:0)+(flags&2048?4:0);
         for(let j=0;j<n;j++,ix+=step)total+=run.getUint32(ix);
       }else{
         if(!ticks&&n)throw Error('Missing video duration');
         total+=ticks*n;
       }
       frames+=n;
     }
   }
 }
 try{
   for(let i=0;i+8<=blob.size;){
     if(!keepReading())return null;
     const {type,bytes,head}=header(await read(i,16),0,blob.size-i);
     if(type==='moov'||type==='moof'){
       if(bytes>16*1024*1024)return null;
       const body=await read(i+head,bytes-head);
       if(type==='moov')movie(body);else fragment(body);
     }
     i+=bytes;
   }
   const rate=frames*scale/total;
   return rate>0&&rate<=480?Number(rate.toFixed(2)):null;
 }catch{return null}
}
