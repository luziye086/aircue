'use strict';
// Each edit reads and writes the latest library in one cross-tab transaction.
function cueStorage(example){
 const key='aircue-library-changed',legacyKey='aircue-v1',settingsKey='aircue-settings-v1';
 const uid=()=>crypto.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
 const read=name=>JSON.parse(localStorage.getItem(name));
 let connection;
 function connect(){
   if(!connection)connection=new Promise((resolve,reject)=>{
     const open=indexedDB.open('aircue-library',1);
     open.onupgradeneeded=()=>open.result.createObjectStore('state');
     open.onerror=()=>reject(open.error);
     open.onsuccess=()=>{
       const db=open.result;
       db.onversionchange=db.onclose=()=>{db.close();connection=null};
       resolve(db);
     };
   }).catch(error=>{connection=null;throw error});
   return connection;
 }
 function legacy(raw){
   const value=JSON.parse(raw);
   if(!value)return {files:[{...example}],active:example.id};
   if(!Array.isArray(value.files)||!value.files.length)throw Error('Invalid library');
   return value;
 }
 async function transaction(update){
   const db=await connect();
   return new Promise((resolve,reject)=>{
     const tx=db.transaction('state',update?'readwrite':'readonly');
     const state=tx.objectStore('state'),request=state.get('library');
     let latest,result,imported;
     request.onsuccess=()=>{
       try{
         latest=request.result;
         if(!latest){
           imported=localStorage.getItem(legacyKey);
           latest=legacy(imported);
         }
         if(update){
           result=update(latest);
           state.put(latest,'library');
         }
       }catch(error){tx.abort();reject(error)}
     };
     tx.onabort=()=>reject(tx.error);
     tx.oncomplete=()=>{
       if(update){
         // Never drop the old data before the transaction commits, or if an old tab changed it.
         try{
           if(imported&&localStorage.getItem(legacyKey)===imported)localStorage.removeItem(legacyKey);
           localStorage.setItem(key,uid());
         }catch{}
       }
       resolve({latest,result});
     };
   });
 }
 const load=async()=> (await transaction()).latest;
 function preferences(library){
   const saved=read(settingsKey)||{};
   return {
     style:{...library.style,...saved.style},
     cameraGrid:saved.cameraGrid??library.cameraGrid,
     cameraQuality:{...library.cameraQuality,...saved.cameraQuality}
   };
 }
 function settings(changes){
   const previous=read(settingsKey)||{};
   for(const [name,value] of Object.entries(changes)){
     previous[name]=typeof value==='object'?{...previous[name],...value}:value;
   }
   localStorage.setItem(settingsKey,JSON.stringify(previous));
 }
 function draftsFor(db,id){
   return Object.entries(db.drafts||{}).filter(([slot,d])=>(d.fileId||slot)===id);
 }
 function editor(db,file){
   const id=file?.id||'new';
   const [slot,draft]=draftsFor(db,id).sort((a,b)=>(b[1].updated||0)-(a[1].updated||0))[0]||[id];
   const base=draft?.base??file?.revision??0;
   let current=slot,expected=draft?.revision;
   const mine=library=>library.drafts?.[current]?.revision===expected;
   function discard(library){
     if(library.drafts&&mine(library))delete library.drafts[current];
   }
   function autosave(library,title,body){
     // Two editors can start from one recovered draft. Only replace our own revision.
     library.drafts??={};
     if(!mine(library))current=uid();
     const fileId=library.files.some(f=>f.id===id)?id:'new';
     expected=uid();
     library.drafts[current]={fileId,base,title,body,updated:Date.now(),revision:expected};
   }
   function save(library,title,body){
     const latest=library.files.find(f=>f.id===id);
     const conflict=!!file&&(!latest||(latest.revision??0)!==base);
     const saved={id:file&&!conflict?id:uid(),revision:uid(),title:conflict?title+'（副本）':title,body};
     library.files=[saved,...library.files.filter(f=>f.id!==saved.id)];
     library.active=saved.id;
     discard(library);
     return {saved,conflict};
   }
   return {draft,autosave,discard,save};
 }
 function remove(library,file){
   const latest=library.files.find(f=>f.id===file.id);
   if(!latest||latest.revision!==file.revision)return false;
   library.files=library.files.filter(f=>f.id!==file.id);
   if(!library.files.length)library.files=[{...example}];
   for(const [slot] of draftsFor(library,file.id))delete library.drafts[slot];
   if(library.active===file.id)library.active=library.files[0].id;
   return true;
 }
 return {key,load,preferences,settings,change:transaction,editor,remove,draftsFor};
}
