/* The preview, the MP4 and the on-camera overlay share one timeline. */
const Cue = (() => {
 const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
 const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const count=s=>Array.from(s.replace(/\s/gu,'')).length;
 const time=t=>{
   const sec=Math.floor(Math.max(0,t)+0.00001);
   return [Math.floor(sec/60),sec%60].map(v=>String(v).padStart(2,'0')).join(':');
 };
 const fontFamily='-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue","Microsoft YaHei","Noto Sans CJK SC",Arial,sans-serif';
 // All renderers share a 368-unit design width with space for the two markers.
 const lineWidth=316;
 let ruler,wordBreaker;
 function measureAt(size){
   if(!ruler)ruler=document.createElement('canvas').getContext('2d');
   ruler.font='600 '+size+'px '+fontFamily;
   return text=>ruler.measureText(text).width;
 }
 function* sentences(text){
   // Keep the closing quote with its sentence. A dot inside 27.2 isn't a stop.
   const stop=/(?:[。！？!?…]+|\.{2,}|\.(?![A-Za-z0-9]))[。！？!?….”’」』】）》"'）)]*/gu;
   for(const para of text.split(/\r\n?|\n/)){
     const clean=para.trim().replace(/[ \t]+/g,' ');
     let from=0;
     for(const match of clean.matchAll(stop)){
       const end=match.index+match[0].length;
       yield clean.slice(from,end).trim();
       from=end;
     }
     if(from<clean.length)yield clean.slice(from).trim();
   }
 }
 function wrap(text,size) {
   const measure=measureAt(size),rows=[],cache=new Map();
   const width=word=>{
     if(!cache.has(word))cache.set(word,measure(word));
     return cache.get(word);
   };
   // A small adjustment keeps near-fitting sentences intact without tiny type.
   const limit=lineWidth*size/Math.max(16,size*.80);
   const pause=/[，、；：,;:—]$/u;
   const closing=/^[，。！？、,.?!：；:;”’」』】）》…)\]%％]/u;
   const opening=/[（【《“‘「『(\[]$/u;
   for(const sentence of sentences(text)){
     if(!sentence)continue;
     if(measure(sentence)<=limit){rows.push(sentence);continue}
     if(typeof Intl.Segmenter==='function')wordBreaker??=new Intl.Segmenter('zh',{granularity:'word'});
     const words=wordBreaker?Array.from(wordBreaker.segment(sentence),s=>s.segment):
       sentence.match(/[a-zA-Z0-9]+(?:[.'_-][a-zA-Z0-9]+)*|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*|./gu);
     const parts=words.flatMap(w=>width(w)>limit?Array.from(w):[w]);
     // Find balanced lines over this sentence only. Prefer natural pauses, and
     // keep punctuation and short trailing words attached to their neighbours.
     const n=parts.length,cost=new Array(n+1).fill(Infinity),next=[];
     cost[n]=0;
     for(let i=n-1;i>=0;i--){
       if(parts[i]===' '){cost[i]=cost[i+1];next[i]=i+1;continue}
       let used=0;
       for(let j=i;j<n;j++){
         used+=width(parts[j]);
         if(used>limit+.01&&j>i)break;
         if(parts[j]===' ')continue;
         const k=j+1+(parts[j+1]===' '?1:0);
         const fill=used/lineWidth;
         let penalty=1+2*(1-fill)**2+6*Math.max(0,fill-1)**2;
         if(k<n){
           if(opening.test(parts[j])||closing.test(parts[k]))penalty+=30;
           else if(!pause.test(parts[j]))penalty+=1.25;
         }
         if(fill<.28)penalty+=2;
         if(cost[k]+penalty<cost[i]){cost[i]=cost[k]+penalty;next[i]=k}
       }
     }
     for(let i=0;i<n;i=next[i])rows.push(parts.slice(i,next[i]).join('').trim());
   }
   return rows;
 }
 function make(rawLines,speed,size){
   const measure=size?measureAt(size):null;
   let elapsed=0,spoken='';
   const rows=rawLines.map((txt,idx)=>{
     const words=norm(txt);
     const units=txt.match(/[a-zA-Z]+(?:['’][a-zA-Z]+)*|[\p{L}\p{N}]|[^\s]/gu)||[];
     const beats=units.reduce((n,w)=>n+(/^[a-zA-Z]/.test(w)?1.5:/[\p{L}\p{N}]/u.test(w)?1:.62),0);
     const len=Math.max(.78,60*beats/speed);
     const scale=measure?Math.min(1,lineWidth/(measure(txt)||1)):1;
     const row={txt,scale,start:elapsed,end:elapsed+len,ofs:spoken.length,limit:spoken.length+words.length,idx};
     spoken+=words; elapsed+=len; return row;
   });
   return {rows,spoken,duration:elapsed};
 }
 function at(book,t){
   let l=0,r=book.rows.length-1;
   while(l<r){const m=(l+r)>>1;if(book.rows[m].end<=t)l=m+1;else r=m}
   return book.rows[l];
 }
 function easing(book,t){
   const row=at(book,t);
   if(row.idx===book.rows.length-1)return row.idx;
   const slide=Math.min(.45,(row.end-row.start)*.42);
   let mix=clamp(1-(row.end-t)/slide,0,1);
   return row.idx+mix*mix*(3-2*mix);
 }
 const opacity=distance=>1/(1+Math.abs(distance)*.66);
 function whenSpoken(book,position){
   if(position>=book.spoken.length)return book.duration;
   const row=book.rows.find(r=>position<r.limit)||book.rows[book.rows.length-1];
   return row.start+(row.end-row.start)*Math.max(0,position-row.ofs)/(row.limit-row.ofs||1);
 }
 // Estimate the end of the latest phrase, with bounded edit distance for misheard syllables.
 function follow(text,transcript,cursor){
   const heard=norm(transcript).slice(-17);
   if(!heard||!text)return cursor;
   const begin=Math.max(0,cursor-26);
   const source=text.slice(begin,cursor+80);
   const n=heard.length;
   if(n<=2){
     // An interim two-character result may extend the character just matched.
     if(n===2&&cursor>0&&text.startsWith(heard,cursor-1))return cursor+1;
     const pos=text.indexOf(heard,cursor);
     return pos>=cursor&&pos<=cursor+(n===1?0:1)?pos+n:cursor;
   }
   let prev=new Array(source.length+1).fill(0);
   for(let i=1;i<=n;i++){
     let curr=[i];
     for(let j=1;j<=source.length;j++){
       curr[j]=Math.min(prev[j]+1,curr[j-1]+1,prev[j-1]+Number(heard[i-1]!==source[j-1]));
     }
     prev=curr;
   }
   let best=Infinity,target=cursor;
   for(let j=1;j<prev.length;j++){
     const end=begin+j,dist=Math.abs(end-cursor);
     if(prev[j]>Math.floor(n*.32)||dist>Math.max(7,n*3+2))continue;
     const score=prev[j]+dist*.028+(end<cursor?.2:0);
     if(score<best){best=score;target=end}
   }
   return Math.max(cursor,target);
 }
 return {clamp,count,time,norm,wrap,make,at,easing,opacity,follow,whenSpoken,fontFamily};
})();
if(typeof module!=='undefined')module.exports=Cue;
