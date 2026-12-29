"use strict";
// Stores reporting aggregates and an independent month-bucketed transaction reference index only.
const RemittanceStorage=(()=>{
 const DB_NAME="demo-remittance-dashboard",VERSION=2,STORE="months",REFS="transactionReferences";
 const isMonth=v=>/^\d{4}-(0[1-9]|1[0-2])$/.test(v);
 let database,opening;
 function open(){
  if(database)return Promise.resolve(database);if(opening)return opening;
  opening=new Promise((resolve,reject)=>{
   if(!globalThis.indexedDB){reject(new Error("IndexedDB is unavailable in this browser or preview."));return}
   let req;try{req=indexedDB.open(DB_NAME,VERSION)}catch(e){reject(e);return}
   let settled=false;
   req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:"period"});if(!db.objectStoreNames.contains(REFS))db.createObjectStore(REFS,{keyPath:"period"})};
   req.onerror=()=>{settled=true;reject(req.error||new Error("Could not open local database."))};
   req.onblocked=()=>{settled=true;reject(new Error("Database update blocked. Close other dashboard tabs and reload."))};
   req.onsuccess=()=>{if(settled){req.result.close();return}database=req.result;database.onversionchange=()=>{database.close();database=null;opening=null};resolve(database)};
  }).finally(()=>{opening=null});
  return opening;
 }
 function cleanText(v,max=150){return String(v??"").trim().slice(0,max)}
 function number(v,key,optional=false,allowNegative=false){if(v==null&&optional)return null;if(typeof v!=="number"||!Number.isFinite(v)||!allowNegative&&v<0)throw Error("Invalid aggregated "+key);return v}
 function sanitizeRows(period,rows){
  if(!isMonth(period)||!Array.isArray(rows)||!rows.length)throw Error("No valid records for the reporting month.");
  return rows.map(r=>{
   if(typeof r.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!r.date.startsWith(period)||!Number.isFinite(Date.parse(r.date+"T00:00:00Z"))||new Date(r.date+"T00:00:00Z").toISOString().slice(0,10)!==r.date)throw Error("A record falls outside the reporting month.");
   const row={date:r.date,segment:cleanText(r.segment),currency:cleanText(r.currency,20),channel:cleanText(r.channel)||"Unspecified",country:cleanText(r.country),count:number(r.count,"count"),value:number(r.value,"value"),fx:number(r.fx,"FX earnings",true,true),commission:number(r.commission,"commission",true),charges:number(r.charges,"charges",true),sourceRows:number(r.sourceRows??1,"source rows")};
   if(!row.segment||!row.currency||!Number.isSafeInteger(row.count)||!Number.isSafeInteger(row.sourceRows)||row.sourceRows<1)throw Error("Invalid aggregate dimensions or count.");
   if(r.fxMissingRows!==undefined){
    const missing=r.fxMissingRows;
    if(!Number.isSafeInteger(missing)||missing<0||missing>row.count||(row.fx===null)!==(missing===row.count))throw Error("Invalid FX earnings completeness.");
    row.fxMissingRows=missing;
   }
   if(r.fxNegativeRows!==undefined){
    const negative=r.fxNegativeRows;
    if(!Number.isSafeInteger(negative)||negative<0||row.fxMissingRows===undefined||negative>row.count-row.fxMissingRows||row.fx<0)throw Error("Invalid negative FX adjustment totals.");
    row.fxNegativeRows=negative;
   }
   return row;
  });
 }
 function metadata(info,rows){
  const meta={format:info?.format==="bank"?"bank":"aggregate",rowCount:rows.reduce((s,r)=>s+r.sourceRows,0),duplicates:Number.isSafeInteger(info?.duplicates)&&info.duplicates>=0?info.duplicates:0};
  if(meta.format==="bank"&&info?.scopeVersion!=null){
   if(![BANK_SCOPE_VERSION,PRIOR_CONSOLIDATED_SCOPE_VERSION,PRIOR_BANK_SCOPE_VERSION].includes(info.scopeVersion)||rows.some(r=>r.count!==r.sourceRows)||!Number.isSafeInteger(meta.rowCount)||meta.duplicates>meta.rowCount)throw Error("Invalid bank reporting scope or transaction count.");
   const current=info.scopeVersion===BANK_SCOPE_VERSION,consolidated=current||info.scopeVersion===PRIOR_CONSOLIDATED_SCOPE_VERSION;
   const fields=consolidated?["sourceRowCount","excludedStatus","missingFxRows","missingCountryRows",...(current?["negativeFxRows"]:[])]:["sourceRowCount","excludedIncoming","excludedDomestic","excludedBoth"];
   if(fields.some(k=>!Number.isSafeInteger(info[k])||info[k]<0))throw Error("Invalid bank import audit totals.");
   if(consolidated){
    if(meta.duplicates!==0||info.sourceRowCount!==meta.rowCount+info.excludedStatus||info.missingFxRows>meta.rowCount||info.missingCountryRows>meta.rowCount||rows.some(r=>!CHANNELS.includes(r.channel)||r.segment!==classifySegment(r.channel)||r.charges===null||r.commission!==r.charges))throw Error("Invalid transaction report audit totals or mapping.");
    if(rows.some(r=>r.fxMissingRows!==undefined)&&(!rows.every(r=>r.fxMissingRows!==undefined)||rows.reduce((n,r)=>n+r.fxMissingRows,0)!==info.missingFxRows))throw Error("Invalid FX completeness audit totals.");
    if(current&&(rows.some(r=>r.fx<0||r.fxNegativeRows===undefined||r.fxMissingRows===undefined)||rows.reduce((n,r)=>n+r.fxNegativeRows,0)!==info.negativeFxRows||info.negativeFxRows>meta.rowCount-info.missingFxRows))throw Error("Invalid FX adjustment audit totals.");
   }else if(info.sourceRowCount!==meta.rowCount+info.excludedIncoming+info.excludedDomestic+info.excludedBoth)throw Error("Invalid bank import audit totals.");
   meta.scopeVersion=info.scopeVersion;for(const k of fields)meta[k]=info[k];
  }
  return meta;
 }
 async function list(){const db=await open();return new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,"readonly"),req=tx.objectStore(STORE).getAll();
  tx.oncomplete=()=>resolve(req.result.sort((a,b)=>a.period.localeCompare(b.period)));tx.onabort=()=>reject(tx.error||new Error("Local database read failed."));tx.onerror=()=>{};
 })}
 // Reference IDs are opaque digit strings, not numbers (leading zeros retained).
 function validateReferences(references,count,period,seen){
  if(!Array.isArray(references)||references.length!==count)throw Error("Reference count does not match successful transactions for "+period+".");
  for(const ref of references){
   if(typeof ref!=="string"||!/^\d+$/.test(ref))throw Error("Invalid transaction reference in "+period+".");
   if(seen.has(ref))throw Error("Repeated successful transaction reference across "+seen.get(ref)+" and "+period+". Correct the source reports; no data has been saved.");
   seen.set(ref,period);
  }
  return references;
 }
 function indexMap(months,buckets){
  const map=new Map(buckets.map(b=>[b.period,b.references]));
  if(map.size!==buckets.length||buckets.some(b=>!months.some(m=>m.period===b.period)))throw Error("Reference index is inconsistent. Restore an backup or re-import.");
  for(const m of months){
   const refs=map.get(m.period),indexed=m.referenceCount!=null;
   if(indexed?(!Array.isArray(refs)||refs.length!==m.referenceCount||m.referenceCount!==m.meta.rowCount):map.has(m.period))throw Error("Reference index is inconsistent for "+m.period+".");
  }
  return map;
 }
 function snapshotMatches(all,expected){return all.length===expected.length&&all.every(m=>expected.some(e=>e.period===m.period&&e.revision===m.revision))}
 // Read both stores inside the same transaction before any write.
 function readBoth(tx,then,fail){
  const a=tx.objectStore(STORE).getAll(),b=tx.objectStore(REFS).getAll();let n=0;
  const ready=()=>{if(++n===2)try{then(a.result,b.result)}catch(e){fail(e)}};
  a.onsuccess=ready;b.onsuccess=ready;
 }
 function transact(db,mode,work,fallback){
  return new Promise((resolve,reject)=>{
   const tx=db.transaction([STORE,REFS],mode);let reason,result;
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(reason||tx.error||new Error(fallback));tx.onerror=()=>{};
   const fail=e=>{reason=e;tx.abort()};
   readBoth(tx,(all,buckets)=>{result=work(all,buckets,tx.objectStore(STORE),tx.objectStore(REFS))},fail);
  })
 }
 async function saveMonths(batch,expected=[]){
  if(!Array.isArray(batch)||!batch.length)throw Error("No valid reporting months.");
  const periods=new Set(),seen=new Map(),prepared=batch.map(({period,records,references})=>{
   if(periods.has(period))throw Error("Duplicate month in import.");periods.add(period);
   const rows=sanitizeRows(period,records),meta=metadata(records.importInfo,rows);
   return {period,rows,meta,references:validateReferences(references,meta.rowCount,period,seen)};
  });
  const formats=new Set(prepared.map(r=>r.meta.format+"|"+(r.meta.scopeVersion||"legacy")));
  if(formats.size!==1)throw Error("Import mixes incompatible reporting rules.");
  const db=await open();
  return transact(db,"readwrite",(all,buckets,store,index)=>{
   if(!snapshotMatches(all,expected))throw Error("Saved months changed in another tab. Reload and confirm the import again.");
   const map=indexMap(all,buckets),keep=all.filter(m=>!periods.has(m.period)),meta=prepared[0].meta;
   if(keep.some(m=>m.meta.format!==meta.format))throw Error("Do not mix transaction exports and legacy aggregate files in one reporting dataset.");
   if(meta.format==="bank"&&keep.some(m=>m.meta.scopeVersion!==meta.scopeVersion))throw Error("Existing bank imports used a different counting or filtering rule. Back up and clear the old dataset before re-importing all source months.");
   if(keep.some(m=>m.referenceCount==null)&&prepared.some(m=>!all.some(a=>a.period===m.period)))throw Error("Re-import or remove all unindexed saved months before adding new reporting months. Existing data has not changed.");
   // Skip only months being replaced. Every retained indexed month is checked.
   for(const m of keep)if(m.referenceCount!=null)validateReferences(map.get(m.period),m.meta.rowCount,m.period,seen);
   const savedAt=new Date().toISOString(),updates=prepared.map(({references,...record})=>{
    index.put({period:record.period,references});
    const updated={...record,referenceCount:references.length,revision:globalThis.crypto?.randomUUID?.()||String(Date.now())+"-"+Math.random().toString(36).slice(2),savedAt};store.put(updated);return updated;
   });
   return keep.concat(updates).sort((a,b)=>a.period.localeCompare(b.period));
  },"Local database write failed. Existing records were preserved.");
 }
 async function saveMonth(period,records,expectedRevision=null,references){
  const all=await list(),expected=all.map(m=>({period:m.period,revision:m.revision}));
  if((all.find(m=>m.period===period)?.revision??null)!==expectedRevision)throw Error("Reporting month changed. Reload first.");
  return saveMonths([{period,records,references}],expected)
 }
 async function clear(expected){
  const db=await open();
  return transact(db,"readwrite",(all,buckets,store,index)=>{
   if(!snapshotMatches(all,expected))throw Error("Saved data changed in another tab. Reload before clearing.");
   store.clear();index.clear();return [];
  },"Could not clear local database.")
 }
 async function removePeriod(period,expected){
  if(!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(period))throw Error("Select a valid reporting month or year.");
  if(!Array.isArray(expected))throw Error("Missing current reporting snapshot.");
  const matches=m=>period.length===4?m.period.startsWith(period+"-"):m.period===period,targets=expected.filter(matches);
  if(!targets.length)throw Error("No saved reporting months match the selected period.");
  const db=await open();
  return transact(db,"readwrite",(all,buckets,store,index)=>{
   if(!snapshotMatches(all,expected))throw Error("Saved data changed in another tab. Reload and review the selected period before removing it.");
   for(const m of targets){store.delete(m.period);index.delete(m.period)}
   return all.filter(m=>!matches(m)).sort((a,b)=>a.period.localeCompare(b.period))
  },"Removal failed. Existing records were preserved.")
 }
 const BACKUP_SCHEMA="demo-remittance-backup",BACKUP_VERSION=2,MAX_BACKUP_BYTES=100*1024*1024;
 function validateBackup(input){
  if(!input||input.schema!==BACKUP_SCHEMA||![1,BACKUP_VERSION].includes(input.version)||!Array.isArray(input.months)||!input.months.length)throw Error("Not a supported, non-empty dashboard backup (version 1 or 2).");
  if(typeof input.exportedAt!=="string"||!Number.isFinite(Date.parse(input.exportedAt)))throw Error("Backup export date is invalid.");
  const periods=new Set(),formats=new Set(),months=[],seen=new Map();
  for(const item of input.months){
   if(!item||!isMonth(item.period)||periods.has(item.period))throw Error("Invalid or repeated reporting month in backup.");
   if(!item.meta||!["bank","aggregate"].includes(item.meta.format)||!Number.isSafeInteger(item.meta.duplicates)||item.meta.duplicates<0)throw Error("Invalid report metadata for "+item.period+".");
   const rows=sanitizeRows(item.period,item.rows),meta=metadata(item.meta,rows),keys=new Set();
   if(meta.rowCount!==item.meta.rowCount||meta.duplicates>meta.rowCount)throw Error("Invalid source row count for "+item.period+".");
   for(const r of rows){const key=JSON.stringify([r.date,r.segment,r.currency,r.channel,r.country]);if(keys.has(key))throw Error("Duplicate aggregated record in "+item.period+".");keys.add(key)}
   // V1 never included references; null explicitly marks a legacy/unindexed month.
   if(input.version===2&&!Object.prototype.hasOwnProperty.call(item,"references"))throw Error("Missing reference index status for "+item.period+".");
   const references=input.version===1||item.references===null?null:validateReferences(item.references,meta.rowCount,item.period,seen);
   periods.add(item.period);formats.add(meta.format+"|"+(meta.scopeVersion||"legacy"));months.push({period:item.period,meta,rows,references});
  }
  if(formats.size!==1)throw Error("Backup mixes incompatible report formats.");
  return {schema:BACKUP_SCHEMA,version:BACKUP_VERSION,exportedAt:input.exportedAt,months:months.sort((a,b)=>a.period.localeCompare(b.period))};
 }
 function makeBackup(months){return validateBackup({schema:BACKUP_SCHEMA,version:BACKUP_VERSION,exportedAt:new Date().toISOString(),months})}
 async function exportBackup(){
  const db=await open();
  return transact(db,"readonly",(all,buckets)=>{
   const map=indexMap(all,buckets);
   return makeBackup(all.map(m=>({...m,references:map.get(m.period)??null})));
  },"Could not read the complete backup.")
 }
 async function restoreBackup(input,expected){
  const backup=validateBackup(input),db=await open(),now=new Date().toISOString();
  return transact(db,"readwrite",(all,buckets,store,index)=>{
   if(!snapshotMatches(all,expected))throw Error("Saved reports changed in another tab. Reopen the restore dialog and review again.");
   store.clear();index.clear();
   return backup.months.map(({references,...m})=>{
    if(references!==null)index.put({period:m.period,references});
    const record={...m,referenceCount:references===null?null:references.length,savedAt:now,revision:globalThis.crypto?.randomUUID?.()||String(Date.now())+"-"+Math.random().toString(36).slice(2)};store.put(record);return record;
   });
  },"Restore failed. Existing records were preserved.")
 }
 async function durability(){try{if(navigator.storage?.persisted&&await navigator.storage.persisted())return "persistent";return "browser-managed"}catch{return "browser-managed"}}
 async function requestDurability(){try{if(navigator.storage?.persist&&await navigator.storage.persist())return "persistent"}catch{}return durability()}
 return {open,list,saveMonth,saveMonths,clear,removePeriod,durability,requestDurability,sanitizeRows,makeBackup,exportBackup,validateBackup,restoreBackup,MAX_BACKUP_BYTES};
})();
