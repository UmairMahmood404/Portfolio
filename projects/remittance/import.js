"use strict";
const CHANNELS=["Branch Transfer","Online","Online-Lite","Web Portal","Card","Card-Lite","Agent","Agent-Lite"];
const countryNames=new Intl.DisplayNames(["en"],{type:"region",fallback:"none"});
function normalizeCountry(v){const raw=String(v??"").trim().replace(/\s+/g," ");if(!raw||/^(unknown|unspecified|other|others|n\/?a|null|-|total|grand total)$/i.test(raw))return "";const aliases={"USA":"United States","UK":"United Kingdom","UAE":"United Arab Emirates","IND":"India","PAK":"Pakistan","PHL":"Philippines","BGD":"Bangladesh","NPL":"Nepal","LKA":"Sri Lanka","EGY":"Egypt","GBR":"United Kingdom","ARE":"United Arab Emirates","SAU":"Saudi Arabia","DEU":"Germany","FRA":"France","KSA":"Saudi Arabia","UNITED STATES OF AMERICA":"United States"};if(aliases[raw.toUpperCase()])return aliases[raw.toUpperCase()];if(/^[A-Z]{2}$/i.test(raw)){const name=countryNames.of(raw.toUpperCase());if(name)return name}return raw.toLowerCase().replace(/\b[a-z]/g,x=>x.toUpperCase())}
const normalizeChannel=v=>{const raw=String(v??"").trim();return CHANNELS.find(c=>c.toLowerCase()===raw.toLowerCase())||raw||"Unspecified";};
const BANK_HEADERS=["Transaction Date","Reference No","Status","Channel","Currency","Amount","Fee","FX Earnings","Destination"];
const BANK_REQUIRED=BANK_HEADERS;
const BANK_SCOPE_VERSION="consolidated-success-subchannel2-fx-floor-v3";
const PRIOR_CONSOLIDATED_SCOPE_VERSION="consolidated-success-subchannel2-v2";
const PRIOR_BANK_SCOPE_VERSION="outgoing-international-row-count-v1";
const SEGMENT_BLUE="Basic",SEGMENT_GENERAL="Standard";
const classifySegment=v=>{const key=String(v??"").trim().toLowerCase();return key==="lite"||key.endsWith("-lite")?SEGMENT_BLUE:SEGMENT_GENERAL};
function parseCSV(t){
 t=t.replace(/^\uFEFF/,"");let row=[],cell="",out=[],quoted=false;const first=t.split(/\r?\n/,1)[0];let delimiter=first.includes("\t")&&!first.includes(",")?"\t":first.includes(";")&&!first.includes(",")?";":",";
 for(let i=0;i<t.length;i++){const ch=t[i];if(ch==='"'){if(quoted&&t[i+1]==='"'){cell+='"';i++}else if(!quoted&&cell!=="")throw Error("Invalid quote in CSV field.");else quoted=!quoted}else if(ch===delimiter&&!quoted){row.push(cell);cell=""}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&t[i+1]==="\n")i++;row.push(cell);out.push(row);row=[];cell=""}else cell+=ch}
 if(quoted)throw Error("CSV contains an unclosed quoted field.");if(row.length||cell!==""){row.push(cell);out.push(row)}return out;
}
function xmlText(s){return s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v)=>{if(v[0]==="#"){let n=v[1].toLowerCase()==="x"?parseInt(v.slice(2),16):parseInt(v.slice(1),10);return Number.isInteger(n)&&n<=0x10ffff&&n>=0?String.fromCodePoint(n):""}return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[v.toLowerCase()]??""})}
function attr(s,name){const m=s.match(new RegExp("(?:^|\\s)"+name+"\\s*=\\s*(['\"])(.*?)\\1"));return m?xmlText(m[2]):""}
const tag=(s,name)=>{const m=s.match(new RegExp("<(?:[\\w.-]+:)?"+name+"(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?"+name+">"));return m?xmlText(m[1]):""};
const textRuns=s=>Array.from(s.matchAll(/<(?:[\w.-]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g),m=>xmlText(m[1])).join("");
function colIndex(ref){const letters=String(ref).match(/^[A-Z]+/i)?.[0]||"";let n=0;for(const c of letters.toUpperCase())n=n*26+c.charCodeAt(0)-64;return Math.max(0,n-1)}
async function unzipXlsx(buffer){const a=new Uint8Array(buffer),v=new DataView(buffer);if(a.length<22)throw Error("Invalid Excel file.");let e=-1;for(let i=a.length-22;i>=Math.max(0,a.length-65557);i--)if(v.getUint32(i,true)===0x06054b50){e=i;break}if(e<0)throw Error("Invalid or encrypted .xlsx workbook.");if(v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error("Split ZIP workbooks are not supported.");let count=v.getUint16(e+10,true),pos=v.getUint32(e+16,true),entries=new Map(),expanded=0;const decode=new TextDecoder();
for(let i=0;i<count;i++){if(pos+46>a.length||v.getUint32(pos,true)!==0x02014b50)throw Error("Invalid Excel archive.");const flag=v.getUint16(pos+8,true),method=v.getUint16(pos+10,true),size=v.getUint32(pos+20,true),raw=v.getUint32(pos+24,true),nameLen=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),off=v.getUint32(pos+42,true);let name=decode.decode(a.slice(pos+46,pos+46+nameLen));pos+=46+nameLen+extra+comment;if(!name.startsWith("xl/")||!name.endsWith(".xml")&&!name.endsWith(".rels"))continue;if(flag&1)throw Error("Encrypted .xlsx workbooks are not supported.");expanded+=raw;if(expanded>100*1024*1024||raw>60*1024*1024)throw Error("Workbook expands beyond the supported size.");if(off+30>a.length||v.getUint32(off,true)!==0x04034b50)throw Error("Invalid Excel archive entry.");const start=off+30+v.getUint16(off+26,true)+v.getUint16(off+28,true);if(start+size>a.length)throw Error("Invalid Excel archive length.");entries.set(name,{method,content:a.slice(start,start+size),raw})}
return {names:[...entries.keys()],async read(name){const x=entries.get(name);if(!x)return "";if(x.method===0)return decode.decode(x.content);if(x.method!==8)throw Error("Unsupported Excel compression.");if(typeof DecompressionStream==="undefined")throw Error("Excel decompression is not supported by this browser. Save the workbook as CSV.");const stream=new Blob([x.content]).stream().pipeThrough(new DecompressionStream("deflate-raw"));const r=stream.getReader();let total=0,parts=[];while(true){const {done,value}=await r.read();if(done)break;total+=value.length;if(total>x.raw+1024||total>60*1024*1024){await r.cancel();throw Error("Invalid Excel archive expansion.")}parts.push(value)}if(total!==x.raw)throw Error("Invalid Excel expansion length.");return await new Blob(parts).text()}};
}
async function parseXLSX(buffer){const z=await unzipXlsx(buffer),wb=await z.read("xl/workbook.xml"),ss=await z.read("xl/sharedStrings.xml"),shared=Array.from(ss.matchAll(/<(?:[\w.-]+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?si>/g),m=>textRuns(m[1])),date1904=/<(?:[\w.-]+:)?workbookPr\b[^>]*date1904=["'](?:1|true)["']/i.test(wb);let sheets=z.names.filter(n=>/^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));const rels=await z.read("xl/_rels/workbook.xml.rels"),relMap=new Map(Array.from(rels.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?\s*>/g),m=>[attr(m[1],"Id"),attr(m[1],"Target")])),ordered=[];for(const m of wb.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*?)\/?\s*>/g)){const target=relMap.get(attr(m[1],"r:id"));if(target){const path=target.startsWith("/")?target.slice(1):"xl/"+target.replace(/^\.\//,"");if(sheets.includes(path))ordered.push(path)}}sheets=[...new Set([...ordered,...sheets])];if(!sheets.length)throw Error("No worksheet found in this Excel workbook.");
for(const name of sheets){const xml=await z.read(name),rows=[];for(const m of xml.matchAll(/<(?:[\w.-]+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?row>/g)){const row=[];for(const c of m[1].matchAll(/<(?:[\w.-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c>)/g)){const idx=colIndex(attr(c[1],"r")),type=attr(c[1],"t"),body=c[2]||"",value=tag(body,"v");row[idx]=type==="s"?shared[Number(value)]??"":type==="inlineStr"?textRuns(body):value;}rows.push(row)}if(findHeader(rows).index>=0)return {rows,date1904,sheet:name.split("/").pop()};}throw Error("No worksheet contains the nine required transaction report headers.");
}
function findHeader(rows){
 for(let i=0;i<Math.min(rows.length,25);i++){
  const header=Array.from(rows[i],c=>String(c??"").trim().toLowerCase().replace(/\s+/g," "));
  const mapped=BANK_REQUIRED.map(c=>header.indexOf(c.toLowerCase()));
  if(mapped.every(x=>x>=0)){
   if(BANK_REQUIRED.some(c=>header.filter(v=>v===c.toLowerCase()).length!==1))throw Error("A required consolidated-report header is repeated.");
   return {index:i,bank:true,header,mapped};
  }
 }
 return {index:-1,mapped:[]};
}
function createBankValidator(found,date1904=false,options={}){
 const {mapped}=found,refs=new Set(),groups=new Map(),perMonth=new Map(),refsByMonth=new Map();
 const blankAudit=()=>({format:"bank",scopeVersion:BANK_SCOPE_VERSION,rowCount:0,sourceRowCount:0,excludedStatus:0,missingFxRows:0,negativeFxRows:0,missingCountryRows:0,duplicates:0});
 const total=blankAudit(),period=options.period||"";
 if(period&&!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(period))throw Error("Select a valid import month or year.");
 function auditFor(date){const key=date.slice(0,7);if(!perMonth.has(key))perMonth.set(key,blankAudit());return perMonth.get(key)}
 function add(r,line){
  if(!r.some(v=>String(v??"").trim()))return;
  try{
   const [date,reference,status,rawChannel,currency,value,charge,fxValue,rawCountry]=mapped.map(k=>r[k]);
   const success=String(status??"").trim().toUpperCase()==="SUCCESS";
   total.sourceRowCount++;
   let dateKey,monthly;
   if(success||period){
    dateKey=dateString(date,date1904);
    if(period&&!(dateKey.startsWith(period+"-")))throw Error("A transaction date falls outside the selected reporting "+(period.length===4?"year":"month")+".");
    monthly=auditFor(dateKey);monthly.sourceRowCount++;
   }else{
    // With no selected period, retain compatibility with older parser callers.
    try{dateKey=dateString(date,date1904);monthly=auditFor(dateKey);monthly.sourceRowCount++}catch{}
   }
   if(!success){total.excludedStatus++;if(monthly)monthly.excludedStatus++;return}
   const ref=String(reference??"").trim();
   if(!ref)throw Error("Reference No is required for successful transactions.");
   if(!/^\d+$/.test(ref))throw Error("Reference No must contain digits only.");
   if(refs.has(ref))throw Error("Repeated successful transaction reference. Ask the reporting team to correct the source; no data has been saved.");
   refs.add(ref);
   const monthKey=dateKey.slice(0,7);if(!refsByMonth.has(monthKey))refsByMonth.set(monthKey,[]);refsByMonth.get(monthKey).push(ref);
   const channel=normalizeChannel(rawChannel),ccy=String(currency??"").trim().toUpperCase(),segment=classifySegment(channel);
   if(!CHANNELS.includes(channel))throw Error("Channel is blank or not one of the eight recognized channels.");
   if(!/^[A-Z]{3}$/.test(ccy))throw Error("Currency must be a three-letter currency code.");
   const v=numeric(value,"Amount"),charges=numeric(charge,"Fee"),fx=String(fxValue??"").trim()?numeric(fxValue,"FX Earnings",false,true):null;
   if(fx===null){total.missingFxRows++;monthly.missingFxRows++}else if(fx<0){total.negativeFxRows++;monthly.negativeFxRows++}
   const country=normalizeCountry(rawCountry);if(!country){total.missingCountryRows++;monthly.missingCountryRows++}
   const k=JSON.stringify([dateKey,segment,ccy,channel,country]);let g=groups.get(k);
   if(!g){g={date:dateKey,segment,currency:ccy,channel,country,value:0,count:0,charges:0,fx:null,fxMissingRows:0,fxNegativeRows:0,commission:0,sourceRows:0};groups.set(k,g)}
   g.value+=v;g.count++;g.charges+=charges;g.commission+=charges;if(fx===null)g.fxMissingRows++;else{if(fx<0)g.fxNegativeRows++;g.fx=(g.fx??0)+Math.max(fx,0);}
   g.sourceRows++;total.rowCount++;monthly.rowCount++;
  }catch(e){throw Error("Row "+line+": "+e.message)}
 }
 function finish(){
  if(!total.rowCount)throw Error(total.sourceRowCount?"No SUCCESS transactions remain after filtering. No reporting data was saved.":"The file contains no transactions.");
  const results=[...groups.values()];results.importInfo=total;results.monthlyInfo=perMonth;results.referencesByMonth=refsByMonth;return results;
 }
 return {add,finish};
}
function validateBankRows(rows,found,date1904,options={}){const validator=createBankValidator(found,date1904,options);for(let i=found.index+1;i<rows.length;i++)validator.add(rows[i],i+1);return validator.finish()}
// Partition annual files by transaction date; preserve each month's own audit metadata.
function partitionBankRecords(records,period){
 if(!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(period))throw Error("Select a reporting year or month.");
 const groups=new Map();
 for(const r of records){
  if(!r.date.startsWith(period+"-"))throw Error("A transaction falls outside the selected import period.");
  const month=r.date.slice(0,7);if(!groups.has(month))groups.set(month,[]);groups.get(month).push(r);
 }
 return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([month,rows])=>{
  rows.importInfo=records.monthlyInfo?.get(month);
  if(!rows.importInfo)throw Error("Missing monthly import audit.");
  const references=records.referencesByMonth?.get(month);
  if(!references||references.length!==rows.importInfo.rowCount)throw Error("Missing monthly transaction references.");
  return {period:month,records:rows,references};
 });
}

function dateString(value,date1904=false){const s=String(value??"").trim();let y,m,d;if(/^\d+(?:\.\d+)?$/.test(s)&&Number(s)>0&&Number(s)<150000){const date=new Date((Math.floor(Number(s))+(date1904?1462:0)-25569)*86400000);y=date.getUTCFullYear();m=date.getUTCMonth()+1;d=date.getUTCDate()}else{let a=s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T].*)?$/);if(a){[,y,m,d]=a.map(Number)}else{a=s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T].*)?$/);if(!a)throw Error("Invalid date (use MM/DD/YYYY, YYYY-MM-DD or native Excel date).");[,m,d,y]=a.map(Number)}}const check=new Date(Date.UTC(y,m-1,d));if(y<1900||y>2100||check.getUTCFullYear()!==y||check.getUTCMonth()+1!==m||check.getUTCDate()!==d)throw Error("Invalid calendar date.");return [String(y),String(m).padStart(2,"0"),String(d).padStart(2,"0")].join("-")}
function numeric(v,label,integer=false,allowNegative=false){let s=String(v??"").trim();if(!s)throw Error(label+" is blank.");s=s.replace(/^USD\s*/i,"");const valid=/^-?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(s);if(!valid||!allowNegative&&s.startsWith("-"))throw Error(label+" must be a "+(allowNegative?"valid signed":"nonnegative")+" number.");let n=Number(s.replace(/,/g,""));if(!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER||integer&&!Number.isSafeInteger(n))throw Error(label+" is invalid.");return n}
function validateRows(rows,date1904=false,options={}){
 const found=findHeader(rows);
 if(found.index<0)throw Error("Required transaction report headers are missing. Expected: "+BANK_REQUIRED.join(", ")+".");
 return validateBankRows(rows,found,date1904,options);
}
// Streaming CSV parser: retain aggregated rows and reference checks, rather than
// retaining the full CSV text and every source cell for large annual reports.
const MONTH_FILE_LIMIT=25*1024*1024,YEAR_CSV_LIMIT=200*1024*1024;
async function readCsvStream(file,options={}){
 const start=(await file.slice(0,65536).text()).replace(/^\uFEFF/,""),first=start.split(/\r?\n/,1)[0];
 const delimiter=first.includes("\t")&&!first.includes(",")?"\t":first.includes(";")&&!first.includes(",")?";":",";
 let row=[],cell="",quoted=false,afterQuote=false,skipLF=false,line=0,validator=null,processed=0,lastProgress=-1;
 const emit=()=>{row.push(cell);line++;if(!validator){const found=findHeader([row]);if(found.index>=0)validator=createBankValidator(found,false,options);else if(line>=25)throw Error("Required transaction report headers are missing.");}else validator.add(row,line);row=[];cell="";};
 function feed(t){
  for(let i=0;i<t.length;i++){
   const ch=t[i];if(skipLF){skipLF=false;if(ch==="\n")continue}
   if(quoted){
    if(ch==='"'){quoted=false;afterQuote=true}else cell+=ch;
    continue;
   }
   if(afterQuote){
    if(ch==='"'){cell+='"';quoted=true;afterQuote=false;continue}
    if(![delimiter,"\r","\n"].includes(ch))throw Error("Invalid character after a quoted CSV field (row "+(line+1)+").");afterQuote=false;
   }
   if(ch==='"'){if(cell!=="")throw Error("Invalid quote in CSV field (row "+(line+1)+").");quoted=true}
   else if(ch===delimiter){row.push(cell);cell=""}
   else if(ch==="\n"||ch==="\r"){emit();skipLF=ch==="\r"}
   else cell+=ch;
  }
 }
 const reader=file.stream().getReader(),decoder=new TextDecoder();
 try{
  while(true){const {done,value}=await reader.read();if(done)break;feed(decoder.decode(value,{stream:true}));processed+=value.byteLength;const percent=Math.floor(processed/file.size*100);if(options.onProgress&&percent>=lastProgress+5){lastProgress=percent;options.onProgress(percent,line);await new Promise(resolve=>setTimeout(resolve,0))}}
  feed(decoder.decode());if(quoted)throw Error("CSV contains an unclosed quoted field.");if(row.length||cell!==""||afterQuote)emit();
 }catch(e){await reader.cancel().catch(()=>{});throw e}finally{reader.releaseLock()}
 if(!validator)throw Error("Required transaction report headers are missing. Expected: "+BANK_REQUIRED.join(", ")+".");
 return validator.finish();
}
async function readFile(file,options={}){
 if(!file)throw Error("Choose a file first.");
 const annual=String(options.period||"").length===4,csv=/\.csv$/i.test(file.name),limit=annual&&csv?YEAR_CSV_LIMIT:MONTH_FILE_LIMIT;
 if(file.size>limit)throw Error("File is larger than "+(limit/1024/1024)+" MB. "+(annual?"Use a consolidated CSV (or divide the report into monthly files).":"Select a monthly file within the supported limit."));
 if(csv)return readCsvStream(file,options);
 if(/\.xlsx$/i.test(file.name)){const parsed=await parseXLSX(await file.arrayBuffer());return validateRows(parsed.rows,parsed.date1904,options)}
 throw Error("Please select .csv or .xlsx. Legacy .xls files must be saved as .xlsx or CSV.");
}
