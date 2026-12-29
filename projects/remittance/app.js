"use strict";
const $=id=>document.getElementById(id),months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],fullMonths=["January","February","March","April","May","June","July","August","September","October","November","December"];
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Monetary abbreviations truncate to two decimals instead of rounding upward.
function compactAmount(n){
 const abs=Math.abs(n),unit=abs>=1e9?1e9:abs>=1e6?1e6:abs>=1e3?1e3:1,suffix=unit===1e9?"B":unit===1e6?"M":unit===1e3?"K":"";
 if(unit===1)return n.toLocaleString("en-US",{maximumFractionDigits:2});
 const scaled=Math.trunc(Math.round(abs*100)/unit)/100;
 return (n<0?"−":"")+scaled.toFixed(2).replace(/\.?0+$/,"")+suffix;
}
const fmtNum=n=>Math.round(n).toLocaleString("en-US"),money=n=>n===null||n===undefined?"Not available":"USD "+compactAmount(n),ticket=n=>n===null||n===undefined?"Not available":"USD "+n.toLocaleString("en-US",{maximumFractionDigits:2}),fmt=(k,n)=>k==="count"?fmtNum(n):k==="ticket"?ticket(n):money(n),pct=(x,b)=>x===null||b===null||b<=0?null:100*(x-b)/b,sign=n=>n>0?"+":n<0?"−":"",pstr=n=>n===null?"N/A":sign(n)+Math.abs(n).toFixed(1)+"%",cls=n=>n===null||Math.abs(n)<.00001?"flat":n>0?"up":"down";
function chartValue(metric,n,paired=false){
 if(metric==="count")return fmtNum(n);
 const compact=metric==="ticket"?n.toLocaleString("en-US",{maximumFractionDigits:2}):compactAmount(n);
 return (paired?"USD ":"")+compact;
}
function chartTip(metric,n){
 if(metric==="count")return fmtNum(n)+" transactions";
 const exact="USD "+n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
 return metric==="ticket"?exact:"USD "+compactAmount(n)+" · "+exact;
}

const dateLabel=d=>{const [y,m,day]=d.split("-").map(Number);return day+" "+months[m-1]+" "+y},keyDate=(y,m,d)=>[y,String(m).padStart(2,"0"),String(d).padStart(2,"0")].join("-");
let storageReady=false,storageBusy=true,savedMonths=[],storageMode="browser-managed";
let bankMapping=null;let data=[],sourceName="",latest="",first="",segmentOptions=[],dataDates=new Set(),monthOptions=[],yearOptions=[],currencies=[];
let state={segment:"",frequency:"monthly",period:"",comparison:"",metric:"value",currency:"value",channelMetric:"count",countryChannels:new Set(["Online"]),countryMetric:"value"};
const lastMonthByYear=new Map();
function aggregate(rows){
 const a={value:0,count:0,income:0,fx:0,commission:0,charges:0,ticket:0,fxMissingRows:0,fxReportedRows:0,legacyFxIncomplete:false,byV:new Map(),byC:new Map(),byChannel:new Map(),byChannelValue:new Map(),rows:rows.length};
 let hasReportedFx=false;
 for(const r of rows){
  for(const k of ["value","count"])a[k]+=r[k];
  for(const k of ["commission","charges"])a[k]=a[k]===null||r[k]===null||r[k]===undefined?null:a[k]+r[k];
  const missing=r.fxMissingRows??(r.fx==null?r.count:0);
  a.fxMissingRows+=missing;a.fxReportedRows+=r.count-missing;
  if(r.fxMissingRows===undefined&&r.fx==null&&r.count)a.legacyFxIncomplete=true;
  if(r.fx!=null){a.fx+=r.fx;hasReportedFx=true}
  a.byV.set(r.currency,(a.byV.get(r.currency)||0)+r.value);a.byC.set(r.currency,(a.byC.get(r.currency)||0)+r.count);
  const channel=r.channel||"Unspecified";a.byChannel.set(channel,(a.byChannel.get(channel)||0)+r.count);a.byChannelValue.set(channel,(a.byChannelValue.get(channel)||0)+r.value)
 }
 if(!hasReportedFx&&a.fxMissingRows)a.fx=null;
 a.income=a.commission===null?null:a.commission+(a.fx??0);a.ticket=a.count?a.value/a.count:0;return a
}
const fxIncomplete=a=>!!a&&(a.fxMissingRows>0||a.legacyFxIncomplete);
const incomeFootnote=a=>a.legacyFxIncomplete?"FX unavailable for "+fmtNum(a.fxMissingRows)+" transactions in this selection. Older aggregates may have discarded reported FX; re-import the affected source reports to recover it.":fmtNum(a.fxMissingRows)+" of "+fmtNum(a.count)+" transactions missing FX earnings. Known income includes reported FX and all commission; missing FX is not assumed zero.";
const incomeDisplay=(a)=>money(a.income)+(fxIncomplete(a)&&a.income!==null?" †":"");
function filtered(key,segment=state.segment){return data.filter(r=>r.date.startsWith(key)&&(!segment||r.segment===segment))}
function fillSelect(el,opts,selected){el.innerHTML="";for(const [v,l] of opts){const o=document.createElement("option");o.value=v;o.textContent=l;el.appendChild(o)}el.value=selected;if(el.value!==selected)el.selectedIndex=0}
function datesFor(key){const [y,m]=key.split("-").map(Number);const from=m?keyDate(y,m,1):keyDate(y,1,1),to=m?keyDate(y,m,new Date(y,m,0).getDate()):keyDate(y,12,31);return {from,to}}
function coverage(key){if(!key)return {partial:false,missing:0};let {from,to}=datesFor(key),start=new Date(from+"T00:00:00Z"),end=new Date(to+"T00:00:00Z"),missing=0,available=0;for(let t=+start;t<=+end;t+=86400000){if(dataDates.has(new Date(t).toISOString().slice(0,10)))available++;else missing++}return {partial:missing>0,missing,available,from,to}}
function label(k,short=false){if(!k)return "No comparison";let [y,m]=k.split("-");let name=m?(short?months[Number(m)-1]:fullMonths[Number(m)-1])+" "+y:y;return name+(coverage(k).partial?(short?"*":" (partial)"):"")}
function defaults(freq){let options=freq==="yearly"?yearOptions:monthOptions;return {period:options[0]||"",comparison:freq==="daily"?"":options[1]||""}}
function rememberMonth(period){if(/^\d{4}-\d{2}$/.test(period))lastMonthByYear.set(period.slice(0,4),period)}
function monthInYear(year){
 const remembered=lastMonthByYear.get(year);
 return monthOptions.includes(remembered)?remembered:monthOptions.find(m=>m.startsWith(year+"-"))||"";
}
function changeFrequency(next){
 const previous=state.frequency,period=state.period,comparison=state.comparison;
 if(next===previous)return;
 rememberMonth(period);refreshOptions();
 const year=period.slice(0,4);
 state.frequency=next;
 state.period=next==="yearly"?year:previous==="yearly"?monthInYear(year):period;
 state.comparison="";
 // Carry a comparison forward only when it has a valid equivalent at the new frequency.
 if(previous!=="daily"&&next!=="daily"&&comparison){
  if(next==="yearly"){
   const comparedYear=comparison.slice(0,4);
   if(comparedYear!==state.period&&yearOptions.includes(comparedYear))state.comparison=comparedYear;
  }else if(previous==="yearly"&&state.period){
   const sameMonth=comparison.slice(0,4)+"-"+state.period.slice(5,7);
   if(sameMonth!==state.period&&monthOptions.includes(sameMonth))state.comparison=sameMonth;
  }
 }
 syncControls();render();
}
function refreshOptions(){const rows=state.segment?data.filter(r=>r.segment===state.segment):data;monthOptions=[...new Set(rows.map(r=>r.date.slice(0,7)))].sort().reverse();yearOptions=[...new Set(rows.map(r=>r.date.slice(0,4)))].sort().reverse()}
function syncControls(){refreshOptions();let opts=state.frequency==="yearly"?yearOptions:monthOptions;fillSelect($("period"),opts.map(k=>[k,label(k)]),state.period);state.period=$("period").value;rememberMonth(state.period);let disabled=state.frequency==="daily",comparisons=disabled?[]:opts.filter(k=>k!==state.period);fillSelect($("comparison"),[["",disabled?"Unavailable":"No comparison"],...comparisons.map(k=>[k,label(k)])],disabled?"":state.comparison);$("comparison").disabled=disabled;state.comparison=$("comparison").value;updateNotice()}
function updateNotice(){const affected=[state.period,state.comparison].filter(k=>k&&coverage(k).partial);$("notice").textContent=affected.length?"* "+affected.map(k=>label(k,true)+" contains "+coverage(k).available+" recorded day"+(coverage(k).available===1?"":"s")).join("; ")+". Missing dates are not assumed zero. "+(state.comparison?"Changes compare available totals, not equal-length periods.":""):"";if(bankMapping)$("notice").textContent+=($("notice").textContent?" ":"")+(bankMapping.legacy?"Legacy saved import: figures use previous reporting rules and may include negative FX earnings. Back up and re-import the source reports before relying on these figures. ":"Transaction report: only SUCCESS outgoing international transactions are counted. Negative FX earnings count as zero per transaction; blank FX remains incomplete. ")+(bankMapping.duplicates?"Repeated transaction references detected; rows were not deduplicated.":"")+(bankMapping.unindexedMonths?" "+bankMapping.unindexedMonths+" saved month(s) have no transaction reference index. Re-import or remove those months to enable complete cross-period duplicate checks.":"")}
function showReportSections(hasData){
 $("emptyState").hidden=hasData;
 for(const section of document.querySelectorAll(".report-only"))section.hidden=!hasData;
}
function loadEmpty(){
 data=[];dataDates=new Set();first="";latest="";segmentOptions=[];currencies=[];monthOptions=[];yearOptions=[];chartContext=null;bankMapping=null;
 state.period="";state.comparison="";state.segment="";state.frequency="monthly";lastMonthByYear.clear();dailyWindow.period="";
 $("dataStatus").classList.remove("ready");$("dataStatus").textContent=storageReady?"No reports imported":"Local storage unavailable";
 $("emptyTitle").textContent=storageReady?"No remittance reports imported":"Local database unavailable";
 $("emptyMessage").textContent=storageReady?"Import a monthly or annual CSV or Excel report to begin, or restore an existing JSON backup.":"Imports are disabled until the local database is available. Reopen the dashboard in a supported browser.";
 $("emptyImport").disabled=!storageReady;$("footer").textContent="Remittance Analytics · Portfolio edition · Local reporting";
 showReportSections(false);
}
function loadDataset(records,name){
 if(!records.length){loadEmpty();return}
 data=records;sourceName=name;dataDates=new Set(data.map(r=>r.date));let ds=[...dataDates].sort();first=ds[0];latest=ds[ds.length-1];segmentOptions=[...new Set(data.map(r=>r.segment))].sort();currencies=[...new Set(data.map(r=>r.currency))];state.segment="";state.frequency="monthly";state.metric="value";state.currency="value";state.channelMetric="count";state.countryChannels=new Set(["Online"]);if(!data.some(r=>r.channel==="Online"))state.countryChannels=null;dailyWindow.period="";lastMonthByYear.clear();refreshOptions();Object.assign(state,defaults("monthly"));fillSelect($("segment"),[["","All segments"],...segmentOptions.map(s=>[s,s])],"");$("frequency").value="monthly";$("metric").value="value";setCurrencyButtons("value");$("dataStatus").classList.add("ready");$("dataStatus").textContent=name+" · through "+dateLabel(latest);$("footer").textContent="Source: "+name+" · "+fmtNum(data.reduce((n,r)=>n+(r.sourceRows||1),0))+" included transactions · "+dateLabel(first)+"–"+dateLabel(latest)+" · Saved locally · Portfolio edition";showReportSections(true);syncControls();render()
}

const metrics=[["value","Remittance value"],["count","Transaction count"],["ticket","Average ticket size"],["income","Total income"]];
function render(){if(!state.period)return;updateNotice();let currentRows=filtered(state.period),current=aggregate(currentRows),base=state.comparison?aggregate(filtered(state.comparison)):null,periodName=label(state.period),baseName=label(state.comparison,true);
$("kpis").innerHTML=metrics.map(([k,name])=>{
 const partial=k==="income"&&(fxIncomplete(current)||fxIncomplete(base)),p=base&&!partial?pct(current[k],base[k]):null;
 const title=partial?"Known income":name,display=a=>k==="income"?incomeDisplay(a):fmt(k,a[k]);
 if(!base)return '<article class="card kpi"><div class="kpi-label">'+title+'</div><div class="number">'+display(current)+'</div><div class="change-row"><span class="muted">'+(partial?"† FX incomplete":state.frequency==="daily"?"Month total · daily detail below":periodName)+'</span></div></article>';
 return '<article class="card kpi paired-kpi"><div class="kpi-label">'+title+'</div><div class="period-pair"><div class="period-line selected"><span class="period-name"><i class="period-dot"></i>'+label(state.period,true)+'</span><div class="number current-value">'+display(current)+'</div></div><div class="period-line baseline"><span class="period-name"><i class="period-dot baseline"></i>'+baseName+'</span><div class="number baseline-number baseline-value">'+display(base)+'</div></div></div><div class="change-row"><span class="'+cls(p)+'">'+(partial?"†":pstr(p))+'</span><span class="muted">· '+(partial?"FX incomplete · change not reported":current[k]===null||base[k]===null?"Missing income data":sign(current[k]-base[k])+fmt(k,Math.abs(current[k]-base[k]))+' vs '+baseName)+'</span></div></article>'
}).join("");
renderChart(currentRows,current,base);renderCurrency(current,base);renderChannels(current,base);renderCountries(currentRows,state.comparison?filtered(state.comparison):null);renderIncome(current,base);
let insights=base?metrics.map(([k,n])=>k==="income"&&(fxIncomplete(current)||fxIncomplete(base))?"Income change is not reported because one or both periods have incomplete FX earnings. Known income is shown.":describeChange(n,current[k],base[k])):[fmtNum(current.count)+" transactions totaling "+money(current.value)+".","Average transaction value is "+ticket(current.ticket)+"."];const leaders=a=>{const best=m=>[...m.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||"N/A";return best(a.byV)+" leads by value; "+best(a.byC)+" by count"};insights.push(leaders(current)+" in "+label(state.period,true)+".");if(base)insights.push(leaders(base)+" in "+baseName+".");$("insightList").innerHTML=insights.map(s=>"<li>"+esc(s)+"</li>").join("");
}
function describeChange(name,a,b){if(a===null||b===null)return name+" is not available for a valid comparison.";if(a===b)return name+" remained unchanged.";let p=pct(a,b);if(p===null)return name+" "+(a>b?"increased":"decreased")+" by "+(name==="Transaction count"?fmtNum(Math.abs(a-b)):money(Math.abs(a-b)))+"; percentage change is not meaningful from a zero or negative baseline.";return Math.abs(p)<.001?name+" remained unchanged.":name+" "+(p>0?"increased":"decreased")+" by "+Math.abs(p).toFixed(1)+"%."}
function renderIncome(a,b){
 $("incomeSubtitle").textContent=b?label(state.period,true)+" vs "+label(state.comparison,true):label(state.period,true)+(a.income===null?" · earnings data unavailable":" · "+incomeDisplay(a)+(fxIncomplete(a)?" known income":" total"));
 const breakdown=v=>{
  if(v.income===null)return '<p class="muted">Commission earnings are missing; combined income is unavailable.</p>';
  if(v.fx===null)return '<p class="muted">No FX earnings reported for this selection. Known income consists of commission earnings only.</p>';
  if(v.fx<0){const gross=Math.abs(v.fx)+v.commission,loss=100*Math.abs(v.fx)/gross;return '<div class="signed-income-label"><span>FX loss</span><span>Commission earnings</span></div><div class="splitbar signed-income" role="img" aria-label="FX loss offsets commission earnings"><i style="width:'+loss+'%"></i><b style="width:'+(100-loss)+'%"></b><span class="income-zero" style="left:'+loss+'%" title="Zero"></span></div><p class="currency-note">FX losses reduce total income.</p>'}
  return '<div class="splitbar"><i style="width:'+(v.income?100*v.fx/v.income:0)+'%"></i><b style="width:'+(v.income?100*v.commission/v.income:0)+'%"></b></div>';
 };
 const section=(v,key,base=false)=>'<div class="income-period '+(base?"baseline":"selected")+'">'+(b?'<div class="income-head"><span class="period-name"><i class="period-dot '+(base?"baseline":"")+'"></i>'+label(key,true)+'</span><span class="income-total">'+incomeDisplay(v)+'</span></div>':'')+(fxIncomplete(v)?'<p class="fx-warning" role="status">† '+esc(incomeFootnote(v))+'</p>':'')+breakdown(v)+'<div class="income-row"><div><small>'+(fxIncomplete(v)?'Reported FX earnings':'FX earnings')+'</small><div class="number '+(v.fx<0?"down":"")+'">'+money(v.fx)+'</div></div><div><small>Commission earnings</small><div class="number">'+money(v.commission)+'</div></div></div>'+(v.charges!==null?'<p class="currency-note">Commission source: Fee. '+(bankMapping?.legacy?"Legacy FX rules; re-import needed.":"Negative FX counted as zero per transaction.")+'</p>':'')+'</div>';
 $("incomeDetails").classList.toggle("income-pair",!!b);$("incomeDetails").innerHTML=section(a,state.period)+(b?section(b,state.comparison,true):"")
}
const currencyColors=["#17385e","#3976aa","#267d78","#c3a46a","#7e6ca6","#c46f50","#78a9c6","#507d4e","#bc7496","#8c755e","#97a5b2"];
const shareLabel=share=>share>0&&share<.0005?"<0.1%":(share*100).toFixed(1)+"%";
function renderCurrency(a,b){
 const isValue=state.currency==="value",key=isValue?"byV":"byC",totalKey=isValue?"value":"count",measure=isValue?"remittance value":"transaction count",amt=v=>isValue?money(v).replace("USD ",""):fmtNum(v),other="__OTHER__";
 const val=(v,c)=>c===other?[...v[key]].reduce((sum,[code,n])=>sum+(top.includes(code)?0:n),0):v[key].get(c)||0;
 const rank=c=>(a[key].get(c)||0)+(b?.[key].get(c)||0);
 const top=[...new Set([...a[key].keys(),...(b?[...b[key].keys()]:[])])].filter(c=>!["OTHER","OTHERS"].includes(c)&&rank(c)>0).sort((c,d)=>rank(d)-rank(c)||c.localeCompare(d)).slice(0,10);
 const names=top.concat(val(a,other)>0||b&&val(b,other)>0?[other]:[]);
 const name=c=>c===other?"Other":c,color=c=>c===other?currencyColors[10]:currencyColors[top.indexOf(c)];
 const symbol=c=>'<span class="currency-symbol"><i style="background:'+color(c)+'"></i>'+esc(name(c))+'</span>';
 $("currencySubtitle").textContent=(b?label(state.period,true)+" vs "+label(state.comparison,true):label(state.period))+" · top 10 by "+(b?"combined ":"")+measure;
 const panel=(v,period)=>{const entries=names.map(c=>({c:name(c),amount:val(v,c),color:color(c)}));return '<div class="currency-pie-panel"><div class="pie-period-title">'+esc(label(period,true))+'</div>'+buildSharePie(entries,v[totalKey],x=>x.c+": "+shareLabel(x.share)+" · "+(isValue?money(x.amount):fmtNum(x.amount)+" transactions"),"Currency distribution by "+measure)+'</div>'};
 $("currencyPies").classList.toggle("currency-pie-pair",!!b);$("currencyPies").innerHTML=panel(a,state.period)+(b?panel(b,state.comparison):"");bindPieTips($("currencyPies"));
 $("currencyTable").classList.toggle("paired-currency",!!b);
 if(b){const cell=(v,t,base=false)=>{const share=t?v/t:0;return '<td><div class="currency-amount"><span>'+amt(v)+'</span><small>'+esc(shareLabel(share))+'</small></div><div class="track '+(base?"baseline":"")+'"><i style="width:'+(100*share)+'%"></i></div></td>'};
 $("currencyTable").innerHTML='<colgroup><col style="width:23%"><col style="width:38.5%"><col style="width:38.5%"></colgroup><thead><tr><th>Currency</th><th><span class="period-name"><i class="period-dot"></i>'+label(state.period,true)+'</span></th><th><span class="period-name"><i class="period-dot baseline"></i>'+label(state.comparison,true)+'</span></th></tr></thead><tbody>'+names.map(c=>'<tr><td class="symbol">'+symbol(c)+'</td>'+cell(val(a,c),a[totalKey])+cell(val(b,c),b[totalKey],true)+'</tr>').join("")+'</tbody>';
 }else{
 $("currencyTable").innerHTML='<colgroup><col style="width:23%"><col style="width:30%"><col style="width:29%"><col style="width:18%"></colgroup><thead><tr><th>Currency</th><th></th><th>'+(isValue?"Value (USD)":"Count")+'</th><th>Share</th></tr></thead><tbody>'+names.map(c=>{let v=val(a,c),share=a[totalKey]?v/a[totalKey]:0;return '<tr><td class="symbol">'+symbol(c)+'</td><td class="trackcell"><div class="track"><i style="width:'+(100*share)+'%;background:'+color(c)+'"></i></div></td><td>'+amt(v)+'</td><td>'+esc(shareLabel(share))+'</td></tr>'}).join("")+'</tbody>';
 }
 $("currencyNote").textContent=(isValue?"Amounts in USD. ":"Counts in transactions. ")+"Top "+top.length+" ranked by "+(b?"combined ":"")+measure+". Shares use each full period total."+(names.includes(other)?" Other includes all remaining currencies.":"");
}
function aggregateCountries(rows,channels){
 const result={countries:new Map(),value:0,count:0,unknownValue:0,unknownCount:0,unknownRows:0,rows:0};
 for(const r of rows){if(channels!==null&&!channels.has(r.channel||"Unspecified"))continue;result.rows++;result.value+=r.value;result.count+=r.count;
  const name=normalizeCountry(r.country);if(!name){result.unknownRows++;result.unknownValue+=r.value;result.unknownCount+=r.count;continue}
  const item=result.countries.get(name)||{value:0,count:0};item.value+=r.value;item.count+=r.count;result.countries.set(name,item);
 }return result;
}
function renderCountries(rows,baseRows){
 const options=[...new Set(data.map(r=>r.channel||"Unspecified"))].sort((a,b)=>a.localeCompare(b));
 const selected=state.countryChannels,all=selected===null,chosen=all?options:options.filter(c=>selected.has(c));
 const summary=all?"All channels":chosen.length===1?chosen[0]:chosen.length?chosen.length+" channels selected":"No channels selected";
 $("countryChannelSummary").textContent=summary;
 $("countryChannelSummary").title=chosen.join(", ");
 const picker=$("countryChannelOptions");
 // Preserve focused checkbox and open menu when toggling channels.
 if(picker.dataset.options!==JSON.stringify(options)){
  picker.replaceChildren();picker.dataset.options=JSON.stringify(options);
  for(const c of options){const l=document.createElement("label"),input=document.createElement("input"),name=document.createElement("span");input.type="checkbox";input.value=c;name.textContent=c;l.append(input,name);picker.append(l)}
 }
 for(const input of picker.querySelectorAll("input"))input.checked=all||selected.has(input.value);
 const k=state.countryMetric,value=k==="value",measure=value?"remittance value":"transaction count",a=aggregateCountries(rows,selected),b=baseRows?aggregateCountries(baseRows,selected):null;
 const val=(period,c)=>period.countries.get(c)?.[k]||0,score=c=>val(a,c)+(b?val(b,c):0);
 const names=[...new Set([...a.countries.keys(),...(b?[...b.countries.keys()]:[])])].filter(c=>score(c)>0).sort((x,y)=>score(y)-score(x)||x.localeCompare(y)).slice(0,10);
 $("countrySubtitle").textContent=(b?label(state.period,true)+" vs "+label(state.comparison,true):label(state.period))+" · "+summary+" · ranked by "+(b?"combined ":"")+measure;
 for(const [id,m] of [["countryValue","value"],["countryCount","count"]]){$(id).classList.toggle("active",k===m);$(id).setAttribute("aria-pressed",String(k===m))}
 const amount=n=>value?money(n):fmtNum(n),unknown=p=>p[k==="value"?"unknownValue":"unknownCount"];
 const cell=(p,c,baseline)=>{const n=val(p,c),share=p[k]?100*n/p[k]:0,missing=!p.countries.has(c)&&p.unknownRows>0;
  if(missing)return '<td><span class="muted">Not recorded</span></td>';
  return '<td><div class="currency-amount"><span>'+amount(n)+'</span><small>'+share.toFixed(1)+'%</small></div><div class="track '+(baseline?'baseline':'')+'"><i style="width:'+share+'%"></i></div></td>'};
 const head='<thead><tr><th>Destination country</th><th><span class="period-name"><i class="period-dot"></i>'+esc(label(state.period,true))+'</span></th>'+(b?'<th><span class="period-name"><i class="period-dot baseline"></i>'+esc(label(state.comparison,true))+'</span></th>':'')+'</tr></thead>';
 $("countryTable").innerHTML=names.length?'<colgroup><col style="width:'+ (b?30:38) +'%"><col style="width:'+(b?35:62)+'%">'+(b?'<col style="width:35%">':'')+'</colgroup>'+head+'<tbody>'+names.map((c,i)=>'<tr><td class="symbol"><span class="country-rank">'+(i+1)+'</span>'+esc(c)+'</td>'+cell(a,c,false)+(b?cell(b,c,true):'')+'</tr>').join("")+'</tbody>':'';
 $("countryEmpty").hidden=!!names.length;$("countryEmpty").textContent=!chosen.length?"Select at least one channel to see destination countries.":!a.rows&&!b?.rows?"No activity for the selected channels and reporting period.":"No recorded destination countries with activity for this selection.";
 let note="Shares use total "+measure+" across the selected channels in each period. ";
 if(a.unknownRows)note+=label(state.period,true)+": "+amount(unknown(a))+" has no recorded destination. ";
 if(b?.unknownRows)note+=label(state.comparison,true)+": "+amount(unknown(b))+" has no recorded destination. ";
 if(a.unknownRows||b?.unknownRows)note+="Missing destinations are excluded from rankings; recorded amounts may be incomplete.";
 $("countryNote").textContent=note;
}
function refreshCountries(){renderCountries(filtered(state.period),state.comparison?filtered(state.comparison):null)}
$("countryChannelOptions").addEventListener("change",()=>{const inputs=[...$("countryChannelOptions").querySelectorAll("input")];const checked=inputs.filter(i=>i.checked);state.countryChannels=checked.length===inputs.length?null:new Set(checked.map(i=>i.value));refreshCountries()});
$("channelAll").addEventListener("click",()=>{state.countryChannels=null;refreshCountries()});
$("channelNone").addEventListener("click",()=>{state.countryChannels=new Set();refreshCountries()});
document.addEventListener("click",e=>{if(!$("countryChannel").contains(e.target))$("countryChannel").open=false});
$("countryChannel").addEventListener("keydown",e=>{if(e.key==="Escape"){$("countryChannel").open=false;$("countryChannel").querySelector("summary").focus()}});
for(const [id,m] of [["countryValue","value"],["countryCount","count"]])$(id).addEventListener("click",()=>{state.countryMetric=m;renderCountries(filtered(state.period),state.comparison?filtered(state.comparison):null)});
const dailyWindow={period:"",size:0,start:0,last:0};
let chartContext=null;
function redrawTrend(){if(chartContext)renderChart(...chartContext)}
for(const button of $("dailyZoom").querySelectorAll("[data-zoom]"))button.addEventListener("click",()=>{dailyWindow.size=Number(button.dataset.zoom);dailyWindow.start=0;redrawTrend()});
$("zoomPrev").addEventListener("click",()=>{dailyWindow.start=Math.max(0,dailyWindow.start-dailyWindow.size);redrawTrend()});
$("zoomNext").addEventListener("click",()=>{dailyWindow.start=Math.min(Math.floor((dailyWindow.last-1)/dailyWindow.size)*dailyWindow.size,dailyWindow.start+dailyWindow.size);redrawTrend()});
function renderChart(rows,current,base){
 chartContext=[rows,current,base];
 let [year,month]=state.period.split("-").map(Number),groups=[],metric=state.metric,paired=!!base,daily=!paired&&state.frequency==="daily";
 const group=(lab,key,a,selected=false,compare=false)=>({lab,key,value:a?a[metric]:null,selected,compare});
 const make=(lab,key,rs,selected=false,compare=false)=>group(lab,key,rs.length?aggregate(rs):null,selected,compare);
 $("trendTitle").textContent=paired?"Remittance comparison":"Remittance trend";$("chart").classList.toggle("pair-chart",paired);$("chart").classList.toggle("daily-chart",daily);$("dailyZoom").hidden=!daily;
 if(paired){groups=[group(label(state.period,true),state.period,current,true),group(label(state.comparison,true),state.comparison,base,false,true)];$("trendSubtitle").textContent=label(state.period,true)+" vs "+label(state.comparison,true)}
 else if(daily){
  const days=new Date(year,month,0).getDate(),last=latest.startsWith(state.period)?Number(latest.slice(-2)):days,byDay=new Map();
  for(const row of rows){if(!byDay.has(row.date))byDay.set(row.date,[]);byDay.get(row.date).push(row)}
  groups=Array.from({length:last},(_,i)=>{const key=keyDate(year,month,i+1);return make(String(i+1),key,byDay.get(key)||[])});
  $("trendSubtitle").textContent="Daily totals · "+label(state.period,true);
 }else if(state.frequency==="monthly"){let yr=filtered(String(year));groups=months.map((m,i)=>{const k=String(year)+"-"+String(i+1).padStart(2,"0"),rs=yr.filter(r=>r.date.startsWith(k));return make(m+(rs.length&&coverage(k).partial?"*":""),k,rs,i+1===month)});$("trendSubtitle").textContent="Monthly totals · "+year+" · * incomplete coverage"}
 else{groups=yearOptions.slice().reverse().map(k=>make(label(k,true),k,filtered(k),k===state.period));$("trendSubtitle").textContent="Yearly totals · * incomplete coverage"}
 if(metric==="income"&&groups.every(g=>g.value===null))$("trendSubtitle").textContent+=" · Income unavailable";
 const min=Math.min(0,...groups.map(g=>g.value??0)),max=Math.max(0,...groups.map(g=>g.value??0)),extent=Math.max(1,max,Math.abs(min)),pow=10**Math.floor(Math.log10(extent/4)),step=[1,2,2.5,5,10].map(n=>n*pow).find(n=>n*4>=extent)||10*pow,top=min<0?Math.ceil(max/step)*step:step*4,bottom=min<0?Math.floor(min/step)*step:0,ticks=Math.round((top-bottom)/step),span=top-bottom;
 if(daily){
  if(dailyWindow.period!==state.period){dailyWindow.period=state.period;dailyWindow.start=0}
  dailyWindow.last=groups.length;
  const size=dailyWindow.size||groups.length;dailyWindow.start=Math.max(0,Math.min(dailyWindow.start,Math.floor((groups.length-1)/size)*size));
  groups=groups.slice(dailyWindow.start,dailyWindow.start+size);
  $("zoomRange").textContent=(dailyWindow.start+1)+"–"+(dailyWindow.start+groups.length)+" of "+dailyWindow.last;
  $("zoomPrev").disabled=dailyWindow.start===0;$("zoomNext").disabled=dailyWindow.start+groups.length>=dailyWindow.last;
  for(const b of $("dailyZoom").querySelectorAll("[data-zoom]"))b.setAttribute("aria-pressed",String(Number(b.dataset.zoom)===dailyWindow.size));
 }
 const W=daily?Math.max(280,$("chart").clientWidth||760):Math.max(760,80+groups.length*56),x0=daily?49:70,pw=W-x0-10,ph=daily?184:190,gap=pw/Math.max(1,groups.length),short=n=>metric==="count"?(n>=1e3?(n/1e3).toFixed(n%1000?1:0)+"K":fmtNum(n)):n>=1e9?(n/1e9).toFixed(2).replace(/0$/,"").replace(/\.$/,"")+"B":n>=1e6?(n/1e6).toFixed(n%1e6?1:0)+"M":n>=1e3?(n/1e3).toFixed(n%1000?1:0)+"K":fmtNum(n);
 let H=daily?300:264,y0=daily?258:220;
 const zeroRaw=y0+bottom/span*ph;
 const font=paired?15:daily?Math.min(11,Math.max(9,gap*.50)):10;
 const geometry=groups.map((g,i)=>({g,x:x0+gap*(i+.5),y:g.value===null?null:y0-(g.value-bottom)/span*ph,w:paired?Math.min(114,gap*.45):Math.min(55,gap*.62),text:g.value===null?"":chartValue(metric,g.value,paired)}));
 // Place horizontal values above nearby bars and above one another, using more headroom when needed.
 const placed=[];
 for(const item of geometry){
  if(item.y===null)continue;
  const half=(item.text.length*font*.66+4)/2,x=Math.min(W-half-2,Math.max(half+2,item.x));
  const negative=item.g.value<0;
  let bottom=negative?item.y+font+7:item.y-(paired?5:8);
  if(!paired){
   for(const other of geometry)if(other.y!==null&&Math.abs(other.x-x)<half+other.w/2+2){if(negative&&other.g.value<0)bottom=Math.max(bottom,other.y+font+7);else if(!negative&&other.g.value>=0)bottom=Math.min(bottom,other.y-8);}
   let moved=true;while(moved){moved=false;for(const label of placed)if(Math.abs(label.x-x)<label.half+half+2&&bottom+3>label.bottom-font&&bottom-font<label.bottom+3){bottom=negative?label.bottom+font+5:label.bottom-font-5;moved=true;}}
  }
  placed.push({item,x,half,bottom});
 }
 const headroom=Math.max(0,Math.ceil(25+font-Math.min(25+font,...placed.map(l=>l.bottom))));
 const footroom=Math.max(0,Math.ceil(Math.max(y0,...placed.filter(l=>l.item.g.value<0).map(l=>l.bottom))-y0+ (min<0?8:0)));
 H+=headroom+footroom;y0+=headroom;const zeroY=zeroRaw+headroom;
 let svg='<svg viewBox="0 0 '+W+' '+H+'" '+(daily?'':'style="min-width:'+(W>760?W:560)+'px"')+' role="img" aria-label="Remittance '+(paired?"comparison":"trend")+' chart"><text x="4" y="14" font-size="11" fill="#64748b">'+(metric==="count"?"Transactions":"USD")+'</text>';
 for(let i=0;i<=ticks;i++){let val=bottom+i*step,y=y0-ph*i/ticks;svg+='<line x1="'+x0+'" y1="'+y+'" x2="'+(x0+pw)+'" y2="'+y+'" stroke="'+(min<0&&Math.abs(val)<1e-8?"#64748b":"#dfe6ee")+'"/><text x="'+(x0-7)+'" y="'+(y+4)+'" text-anchor="end" font-size="10" fill="#64748b">'+(min<0?compactAmount(Math.abs(val)<1e-8?0:val):short(val))+'</text>'}
 let trendPoints=[];
 geometry.forEach(({g,x:center,y:rawY,w},i)=>{
  if(rawY!==null){
   let y=rawY+headroom,h=Math.abs(zeroY-y),color=g.selected?"#142c50":g.compare?"#c3a46a":"#9cb8d2",description=(daily?g.key:label(g.key))+": "+chartTip(metric,g.value);
   svg+='<rect tabindex="0" class="bar" data-tip="'+esc(description)+'" aria-label="'+esc(description)+'" x="'+(center-w/2)+'" y="'+(g.value<0?zeroY:zeroY-Math.max(h,1))+'" width="'+w+'" height="'+Math.max(h,1)+'" rx="3" fill="'+color+'"></rect>';
   if(!paired)trendPoints.push({x:center,y,key:g.key});
  }else if(!paired)trendPoints.push(null);
  svg+='<text x="'+center+'" y="'+(y0+footroom+19)+'" '+(daily&&gap<13?'transform="rotate(-90 '+center+' '+(y0+footroom+19)+')" ':'')+'text-anchor="middle" font-size="'+(paired?14:daily?Math.min(11,Math.max(7,gap-2)):11)+'" fill="#64748b">'+esc(g.lab)+'</text>'
 });
 // Connect recorded values with a consistent solid line.
 // Null records and missing calendar years remain genuine gaps.
 if(!paired){
  for(let i=1;i<trendPoints.length;i++){
   const a=trendPoints[i-1],b=trendPoints[i];
   if(!a||!b||(state.frequency==="yearly"&&Number(b.key)-Number(a.key)>1))continue;
   svg+='<line class="trend-line '+(daily?'daily-trend-line ':'')+'" x1="'+a.x+'" y1="'+a.y+'" x2="'+b.x+'" y2="'+b.y+'" stroke="#315d91" stroke-width="2" '+'stroke-linecap="round" pointer-events="none"/>';
  }
  for(const p of trendPoints)if(p)svg+='<circle class="trend-point" cx="'+p.x+'" cy="'+p.y+'" r="'+(gap<20?2:3)+'" fill="#315d91" stroke="white" stroke-width=".8" pointer-events="none"/>';
 }
 for(const l of placed)if(l.item.g.value<0?l.bottom-l.item.y>font+14:l.item.y-l.bottom>14)svg+='<line x1="'+l.item.x+'" y1="'+(l.item.y+headroom+(l.item.g.value<0?3:-3))+'" x2="'+l.x+'" y2="'+(l.bottom+headroom+(l.item.g.value<0?-font-3:3))+'" stroke="#8096ad" stroke-width=".7" stroke-dasharray="2 2" pointer-events="none"/>';
 for(const l of placed)svg+='<text class="bar-value" x="'+l.x+'" y="'+(l.bottom+headroom)+'" fill="#172b46" font-size="'+font+'" font-weight="600" text-anchor="middle" stroke="white" stroke-width="2" paint-order="stroke" pointer-events="none">'+esc(l.item.text)+'</text>';
 $("chart").innerHTML=svg+"</svg>";
 $("legend").innerHTML=paired?'<span><i style="background:#142c50"></i>'+label(state.period,true)+' (selected)</span><span><i style="background:#c3a46a"></i>'+label(state.comparison,true)+' (comparison)</span>':daily?'<span><i style="background:#9cb8d2"></i>Daily totals</span><span><i class="trend-line-key"></i>Daily trend · gaps indicate missing records</span>':'<span><i style="background:#142c50"></i>Selected period</span><span><i style="background:#9cb8d2"></i>Other periods</span><span><i class="trend-line-key"></i>'+ (state.frequency==="monthly"?"Monthly trend":"Yearly trend")+' · gaps indicate missing records</span>';
 if(metric==="value"||metric==="income")$("legend").innerHTML+='<span>Amounts abbreviated without rounding up · hover for full USD amount</span>';
 for(const b of $("chart").querySelectorAll(".bar")){
  const show=(x,y)=>{let t=$("tooltip");t.textContent=b.dataset.tip;t.style.display="block";t.style.left=Math.max(8,Math.min(x+12,window.innerWidth-t.offsetWidth-8))+"px";t.style.top=Math.max(8,y-32)+"px"};
  b.addEventListener("mouseenter",e=>show(e.clientX,e.clientY));b.addEventListener("mousemove",e=>show(e.clientX,e.clientY));b.addEventListener("mouseleave",()=>{$("tooltip").style.display="none"});b.addEventListener("focus",()=>{const r=b.getBoundingClientRect();show(r.left+r.width/2,r.top)});b.addEventListener("blur",()=>{$("tooltip").style.display="none"})
 }
}
let lastChartWidth=0;
if(typeof ResizeObserver!=="undefined")new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width!==lastChartWidth){lastChartWidth=width;if(state.frequency==="daily")redrawTrend()}}).observe($("chart"));
const channelColors=["#17385e","#3976aa","#78a9c6","#c3a46a","#267d78","#7e6ca6","#c46f50","#97a5b2"];
function buildSharePie(entries,total,tip,aria){
 const cx=160,cy=122,r=95,point=(t,rad)=>[cx+rad*Math.cos(t),cy+rad*Math.sin(t)],xy=p=>p.map(n=>n.toFixed(4)).join(" ");
 let angle=-Math.PI/2;
 const slices=entries.filter(e=>e.amount>0&&total>0).map(e=>{const share=e.amount/total,start=angle;angle+=share*Math.PI*2;return {...e,share,start,end:angle,mid:(start+angle)/2}});
 let svg='<svg class="share-pie-svg" viewBox="0 0 320 244" role="group" aria-label="'+esc(aria)+'">';
 if(!slices.length)return svg+'<circle cx="160" cy="122" r="95" fill="#edf3f9"/><text x="160" y="126" text-anchor="middle" fill="#64748b" font-size="14">No activity</text></svg>';
 for(const x of slices){
  const description=tip(x),attrs='class="channel-slice" tabindex="0" fill="'+x.color+'" data-tip="'+esc(description)+'" aria-label="'+esc(description)+'"';
  svg+=x.share>=1-1e-12?'<circle '+attrs+' cx="160" cy="122" r="95"><title>Remittance Analytics | Portfolio demo</title></circle>':'<path '+attrs+' d="M 160 122 L '+xy(point(x.start,r))+' A 95 95 0 '+(x.share>.5?1:0)+' 1 '+xy(point(x.end,r))+' Z"><title>Remittance Analytics | Portfolio demo</title></path>';
 }
 const exterior=[[],[]];
 for(const x of slices){
  if(x.share>=.085){
   const [lx,ly]=x.share>=1-1e-12?[cx,cy]:point(x.mid,62);
   const rgb=x.color.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
   const dark=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]>.179;
   svg+='<text class="pie-percentage" x="'+lx.toFixed(2)+'" y="'+ly.toFixed(2)+'" text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="700" fill="'+(dark?'#142c50':'white')+'" pointer-events="none">'+esc(shareLabel(x.share))+'</text>';
  }else{const p=point(x.mid,r),elbow=point(x.mid,r+7),side=Math.cos(x.mid)<0?0:1;exterior[side].push({x,p,elbow,y:elbow[1]})}
 }
 exterior.forEach((items,side)=>{
  items.sort((a,b)=>a.y-b.y);const gap=15;
  for(let i=0;i<items.length;i++)items[i].y=Math.max(9,items[i].y,i?items[i-1].y+gap:9);
  for(let i=items.length-1;i>=0;i--)items[i].y=Math.min(235,items[i].y,i<items.length-1?items[i+1].y-gap:235);
  for(const item of items){const endX=side?274:46,tx=side?278:42;
   svg+='<polyline class="pie-callout" points="'+xy(item.p)+' '+xy(item.elbow)+' '+endX+' '+item.y.toFixed(2)+'" fill="none" stroke="'+item.x.color+'" stroke-width="1.2" pointer-events="none"/><text class="pie-percentage" x="'+tx+'" y="'+item.y.toFixed(2)+'" dominant-baseline="central" text-anchor="'+(side?'start':'end')+'" fill="#172b46" font-size="11.5" font-weight="650" pointer-events="none">'+esc(shareLabel(item.x.share))+'</text>';
  }
 });
 return svg+'</svg>';
}
function bindPieTips(root){
 const t=$("tooltip");const show=(el,x,y)=>{t.textContent=el.dataset.tip;t.style.display="block";t.style.left=Math.max(8,Math.min(x+12,window.innerWidth-t.offsetWidth-8))+"px";t.style.top=Math.max(8,y-35)+"px"};
 for(const el of root.querySelectorAll("[data-tip]")){el.addEventListener("mouseenter",e=>show(el,e.clientX,e.clientY));el.addEventListener("mousemove",e=>show(el,e.clientX,e.clientY));el.addEventListener("mouseleave",()=>t.style.display="none");el.addEventListener("focus",()=>{const r=el.getBoundingClientRect();show(el,r.left+r.width/2,r.top)});el.addEventListener("blur",()=>t.style.display="none")}
}
function renderChannels(a,b){
 const isValue=state.channelMetric==="value",mapKey=isValue?"byChannelValue":"byChannel",totalKey=isValue?"value":"count",measure=isValue?"remittance value":"transaction count";
 for(const [id,k] of [["channelValue","value"],["channelCount","count"]]){$(id).classList.toggle("active",state.channelMetric===k);$(id).setAttribute("aria-pressed",String(state.channelMetric===k))}
 const names=[...CHANNELS,...new Set([...a[mapKey].keys(),...(b?[...b[mapKey].keys()]:[])].filter(c=>!CHANNELS.includes(c)))];
 const getColor=c=>channelColors[names.indexOf(c)%channelColors.length];
 const panel=(v,key)=>{
  const total=v[totalKey],slices=names.map(c=>({c,amount:v[mapKey].get(c)||0,color:getColor(c)})),tip=x=>x.c+": "+shareLabel(x.share)+" · "+(isValue?chartTip("value",x.amount):fmtNum(x.amount)+" transactions");
  const svg=buildSharePie(slices,total,tip,"Channel distribution by "+measure);
  return '<div class="channel-period"><div class="channel-heading"><strong title="'+esc(label(key))+'">'+esc(label(key,true))+'</strong><span title="'+esc(isValue?chartTip("value",total):fmtNum(total)+" transactions")+'">'+esc(isValue?money(total):fmtNum(total)+" transactions")+'</span></div><div class="channel-content"><div class="channel-pie">'+svg+'</div><div class="channel-legend">'+slices.map(x=>{const share=total?x.amount/total:0;return '<div class="channel-item" tabindex="0" data-tip="'+esc(tip({...x,share}))+'"><i style="background:'+x.color+'"></i><span>'+esc(x.c)+'</span><strong>'+esc(shareLabel(share))+'</strong></div>'}).join("")+'</div></div></div>';
 };
 $("channelSubtitle").textContent=(b?label(state.period,true)+" vs "+label(state.comparison,true):label(state.period))+" · share of "+measure;
 $("channelDetails").classList.toggle("channel-pair",!!b);
 $("channelDetails").innerHTML=panel(a,state.period)+(b?panel(b,state.comparison):"");
 $("channelNote").textContent=(a[mapKey].has("Unspecified")||b?.[mapKey].has("Unspecified")?"Unspecified represents transactions without a channel in the imported data. ":"")+"Hover over any slice for its percentage and "+measure+".";
 bindPieTips($("channelDetails"));
}
function setCurrencyButtons(v){for(const [id,k] of [["currencyValue","value"],["currencyCount","count"]]){$(id).classList.toggle("active",v===k);$(id).setAttribute("aria-pressed",String(v===k))}}
$("segment").addEventListener("change",()=>{state.segment=$("segment").value;syncControls();render()});$("frequency").addEventListener("change",()=>changeFrequency($("frequency").value));$("period").addEventListener("change",()=>{state.period=$("period").value;if(state.period===state.comparison)state.comparison="";syncControls();render()});$("comparison").addEventListener("change",()=>{state.comparison=$("comparison").value;render()});$("metric").addEventListener("change",()=>{state.metric=$("metric").value;render()});for(const [id,v] of [["currencyValue","value"],["currencyCount","count"]])$(id).addEventListener("click",()=>{state.currency=v;setCurrencyButtons(v);renderCurrency(aggregate(filtered(state.period)),state.comparison?aggregate(filtered(state.comparison)):null)});
for(const [id,v] of [["channelValue","value"],["channelCount","count"]])$(id).addEventListener("click",()=>{state.channelMetric=v;renderChannels(aggregate(filtered(state.period)),state.comparison?aggregate(filtered(state.comparison)):null)});
function message(s,kind=""){$("importMessage").textContent=s;$("importMessage").className="message"+(kind?" "+kind:"")}
function importPeriod(){return $("importYear").value+($("importGranularity").value==="yearly"?"":"-"+$("importMonth").value)}
function updateImportState(){
 updateBackupControls();const annual=$("importGranularity").value==="yearly",period=importPeriod(),overlap=savedMonths.filter(m=>annual?m.period.startsWith(period+"-"):m.period===period);
 $("importMonthField").hidden=annual;$("importPeriodFields").classList.toggle("annual-import",annual);$("importMonth").disabled=annual||storageBusy;
 $("importLimit").textContent=annual?"Annual CSV up to 200 MB; .xlsx up to 25 MB (workbook expansion limits apply). For larger Excel reports, save as CSV.":"Monthly CSV or .xlsx up to 25 MB.";
 $("importPeriodHelp").textContent=annual?"Transactions are grouped by their dates into individual months. Only months with SUCCESS records in the file are added or replaced. Other saved months stay unchanged.":"Only this reporting month is added or replaced. Other saved months stay unchanged.";
 $("replaceNotice").hidden=!overlap.length;$("replaceText").textContent=annual?"Replace any of the "+overlap.length+" saved month(s) in "+period+" that are included in this file.":"Replace the existing records for this month.";
 $("applyImport").disabled=!storageReady||storageBusy||!$("dataFile").files.length||!$("confirmScope").checked||(overlap.length&&!$("confirmReplace").checked);
 $("resetDemo").disabled=!storageReady||storageBusy||!savedMonths.length;
 const missing=missingReferenceMonths();
 $("referenceStatus").hidden=!missing;
 $("referenceStatus").textContent=missing?missing+" saved month(s) lack transaction references. Re-import those months or remove them before adding new months. Duplicate checking is incomplete until every saved month is indexed.":"";
 $("removePeriod").disabled=!storageReady||storageBusy||!overlap.length;
 $("removePeriod").textContent=annual?"Remove selected year":"Remove selected month";
 $("removeSummary").textContent=overlap.length?fmtNum(overlap.length)+" saved month"+(overlap.length===1?"":"s")+" · "+fmtNum(overlap.reduce((n,m)=>n+m.meta.rowCount,0))+" included transactions in the selected period.":"No saved reports for the selected period.";
 $("importYear").disabled=storageBusy;$("importGranularity").disabled=storageBusy;
}
function missingReferenceMonths(months=savedMonths){return months.filter(m=>m.referenceCount==null).length}
function showStorageStatus(){
 const status=$("storageStatus");
 status.textContent=!storageReady?"Local storage unavailable — imports disabled.":savedMonths.length?fmtNum(savedMonths.length)+" reporting month"+(savedMonths.length===1?"":"s")+" saved locally · "+(storageMode==="persistent"?"Persistent storage granted":"Browser-managed storage"):"Local database ready · No saved reporting months";
 if(storageReady&&savedMonths.length){const missing=missingReferenceMonths();status.textContent+=" · "+(missing?missing+" month(s) lack transaction references — re-import required":"All saved transactions indexed for duplicate checks")}
 status.classList.toggle("ready",storageReady);
}
function loadSaved(months){
 savedMonths=months;
 if(!months.length){loadEmpty();showStorageStatus();return}
 const records=months.flatMap(m=>m.rows);
 bankMapping={format:months[0].meta.format,legacy:months.some(m=>m.meta.scopeVersion!==BANK_SCOPE_VERSION),duplicates:months.reduce((n,m)=>n+m.meta.duplicates,0),unindexedMonths:missingReferenceMonths(months)};
 loadDataset(records,"Saved monthly reports");showStorageStatus();
}
$("openImport").addEventListener("click",()=>{message(storageReady?"":"Local storage is unavailable. Reload in the intended browser before importing.");$("dataFile").value="";$("confirmReplace").checked=false;$("confirmScope").checked=false;$("importGranularity").value="monthly";const now=new Date(),fallback=keyDate(now.getFullYear(),now.getMonth()+1,1).slice(0,7);const [y,m]=(state.period.length===7?state.period:latest?latest.slice(0,7):fallback).split("-");fillSelect($("importMonth"),fullMonths.map((m,i)=>[String(i+1).padStart(2,"0"),m]),m);fillSelect($("importYear"),Array.from({length:201},(_,i)=>[String(2100-i),String(2100-i)]),y);updateImportState();$("importDialog").showModal()});$("closeImport").addEventListener("click",()=>$("importDialog").close());$("dataFile").addEventListener("change",()=>{const f=$("dataFile").files[0];updateImportState();message(f?f.name+" selected.":"")});
$("emptyImport").addEventListener("click",()=>$("openImport").click());
for(const id of ["importGranularity","importMonth","importYear"])$(id).addEventListener("change",()=>{$("confirmReplace").checked=false;message("");updateImportState()});
$("confirmReplace").addEventListener("change",updateImportState);$("confirmScope").addEventListener("change",updateImportState);
$("downloadTemplate").addEventListener("click",()=>{
 const examples=[["11/1/2026","90000001","SUCCESS","Online-Lite","INR",9000,15,36,"INDIA"],["11/2/2026","90000002","SUCCESS","Branch Transfer","USD",4000,10,23.50,"UNITED STATES"],["11/2/2026","90000003","FAILED","Card","PHP",1000,0,0,"PHILIPPINES"],["11/3/2026","90000004","SUCCESS","Web Portal","USD",1200,10,0,"UNITED ARAB EMIRATES"],["11/3/2026","90000005","SUCCESS","Branch Transfer","USD",2500,5,-12.50,"UNITED STATES"],["11/3/2026","90000006","SUCCESS","Branch Transfer","USD",1000,5,"","UNITED STATES"]];
 const csv=[BANK_HEADERS,...examples].map(r=>r.join(",")).join("\n")+"\n";const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const link=document.createElement("a");link.href=url;link.download="remittance_consolidated_sample.csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
});
$("removePeriod").addEventListener("click",async()=>{
 if($("removePeriod").disabled)return;
 const period=importPeriod(),annual=period.length===4,targets=savedMonths.filter(m=>annual?m.period.startsWith(period+"-"):m.period===period);
 if(!targets.length)return;
 const expected=savedMonths.map(m=>({period:m.period,revision:m.revision}));
 const title=annual?period:fullMonths[Number(period.slice(5))-1]+" "+period.slice(0,4),count=targets.reduce((n,m)=>n+m.meta.rowCount,0);
 if(!window.confirm("Remove saved data for "+title+"? This deletes "+targets.length+" reporting month(s) and "+fmtNum(count)+" included transactions from this browser. Other periods will stay unchanged. Export a JSON backup first if you need to recover this data."))return;
 storageBusy=true;updateImportState();let committed=false;
 try{const remaining=await RemittanceStorage.removePeriod(period,expected);committed=true;loadSaved(remaining);$("dataFile").value="";$("confirmReplace").checked=false;$("confirmScope").checked=false;message("Removed "+targets.length+" reporting month(s) for "+title+". "+remaining.length+" saved month(s) remain. Other periods are unchanged.","success")}
 catch(e){message(committed?"Data was removed, but the dashboard could not refresh. Reload the dashboard. "+e.message:"Could not remove selected data. "+e.message,"error")}
 finally{storageBusy=false;updateImportState()}
});
$("resetDemo").addEventListener("click",async()=>{
 if(!storageReady||storageBusy||!savedMonths.length)return;
 if(!window.confirm("Delete all "+savedMonths.length+" saved reporting month(s) from this browser? Keep the original reports for re-import."))return;
 storageBusy=true;updateImportState();
 try{await RemittanceStorage.clear(savedMonths);loadSaved([]);message("Saved reports cleared. The dashboard is empty.","success");$("dataFile").value="";$("confirmReplace").checked=false}
 catch(e){message("Could not clear saved reports. "+e.message,"error")}
 finally{storageBusy=false;updateImportState()}
});
$("applyImport").addEventListener("click",async()=>{
 const input=$("dataFile"),file=input.files[0],period=importPeriod(),annual=period.length===4,expected=savedMonths.map(m=>({period:m.period,revision:m.revision}));
 if(!file||$("applyImport").disabled)return;
 storageBusy=true;input.disabled=true;$("importMonth").disabled=true;$("importYear").disabled=true;$("importGranularity").disabled=true;updateImportState();message("Validating file…");
 let committed=false;
 try{
  const records=await readFile(file,{period,onProgress:(percent,rows)=>message("Validating file… "+percent+"% · "+fmtNum(rows)+" rows read")});
  const batch=partitionBankRecords(records,period);
  if(batch.some(m=>expected.some(e=>e.period===m.period))&&!$("confirmReplace").checked)throw Error("Confirm replacement of existing reporting months before importing.");
  message("Checking transaction references across saved months and saving "+batch.length+" validated reporting month(s)…");
  const months=await RemittanceStorage.saveMonths(batch,expected);committed=true;loadSaved(months);
  state.frequency=annual?"yearly":"monthly";$("frequency").value=state.frequency;state.period=period;state.comparison="";syncControls();render();
  storageMode=await RemittanceStorage.requestDurability();showStorageStatus();
  const info=records.importInfo,emptyMonths=[...records.monthlyInfo].filter(([,m])=>!m.rowCount).map(([k])=>k);
  const summary="Read "+fmtNum(info.sourceRowCount)+" rows; included "+fmtNum(info.rowCount)+" successful transactions; excluded "+fmtNum(info.excludedStatus)+" non-SUCCESS rows. "+(info.negativeFxRows?fmtNum(info.negativeFxRows)+" negative FX entries counted as zero. ":"");
  message(summary+"Saved "+batch.length+" reporting month(s) for "+(annual?period:label(period))+". Other saved months are unchanged."+(emptyMonths.length?" No SUCCESS transactions in "+emptyMonths.join(", ")+"; those months were not imported.":"")+(info.missingFxRows?" FX earnings missing for "+fmtNum(info.missingFxRows)+" included rows; dashboard shows known income with an FX completeness warning.":"")+(info.missingCountryRows?" Destination country missing for "+fmtNum(info.missingCountryRows)+" included rows.":""),"success");
  input.value="";$("confirmReplace").checked=false;
 }catch(e){message(committed?"Data was saved, but the dashboard could not refresh. Reload to reopen the saved reports. "+e.message:"Import failed. The existing saved data has not changed. "+e.message,"error")}
 finally{storageBusy=false;input.disabled=false;$("importMonth").disabled=false;$("importYear").disabled=false;$("importGranularity").disabled=false;updateImportState()}
});
let pendingBackup=null,restoreExpected=[],restoreReading=false,restoreBusy=false,restoreReadId=0;
function updateBackupControls(){
 const disabled=!storageReady||storageBusy;
 $("exportBackup").disabled=disabled||!savedMonths.length;
 $("openRestore").disabled=disabled;
 $("applyRestore").disabled=disabled||restoreBusy||restoreReading||!pendingBackup||!$("confirmRestore").checked;
 $("backupFile").disabled=restoreBusy||restoreReading;
 $("closeRestore").disabled=restoreBusy;$("cancelRestore").disabled=restoreBusy;
}
function restoreMessage(text,kind=""){$("restoreMessage").textContent=text;$("restoreMessage").className="message"+(kind?" "+kind:"")}
function resetRestore(){
 restoreReadId++;restoreReading=false;pendingBackup=null;$("backupFile").value="";$("confirmRestore").checked=false;
 $("backupPreview").hidden=true;$("backupPreview").textContent="";$("restoreConfirmWrap").hidden=true;restoreMessage("");updateBackupControls();
}
$("exportBackup").addEventListener("click",async()=>{
 if($("exportBackup").disabled)return;storageBusy=true;updateImportState();$("backupStatus").textContent="Preparing backup…";
 try{
  const backup=await RemittanceStorage.exportBackup(),months=backup.months;
  const blob=new Blob([JSON.stringify(backup)],{type:"application/json"});
  if(blob.size>RemittanceStorage.MAX_BACKUP_BYTES)throw Error("Backup exceeds the prototype's 100 MB portable backup limit. Contact the dashboard administrator before clearing any saved data.");
  const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="remittance-backup-"+new Date().toISOString().slice(0,10)+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  $("backupStatus").textContent="Backup prepared for "+months.length+" reporting month"+(months.length===1?"":"s")+". Contains transaction references when available. Keep it in an location.";
 }catch(e){$("backupStatus").textContent="Export failed. "+e.message}
 finally{storageBusy=false;updateImportState()}
});
$("openRestore").addEventListener("click",async()=>{
 if($("openRestore").disabled)return;resetRestore();storageBusy=true;updateImportState();
 try{restoreExpected=(await RemittanceStorage.list()).map(m=>({period:m.period,revision:m.revision}));$("restoreDialog").showModal()}
 catch(e){$("backupStatus").textContent="Could not open restore dialog. "+e.message}
 finally{storageBusy=false;updateImportState()}
});
function closeRestore(){if(restoreBusy)return;resetRestore();$("restoreDialog").close()}
$("closeRestore").addEventListener("click",closeRestore);$("cancelRestore").addEventListener("click",closeRestore);
$("restoreDialog").addEventListener("cancel",e=>{e.preventDefault();closeRestore()});
$("backupFile").addEventListener("change",async()=>{
 const file=$("backupFile").files[0],id=++restoreReadId;pendingBackup=null;$("confirmRestore").checked=false;$("backupPreview").hidden=true;$("restoreConfirmWrap").hidden=true;
 if(!file){restoreReading=false;restoreMessage("");updateBackupControls();return}
 restoreReading=true;restoreMessage("Validating backup…");updateBackupControls();
 try{
  if(!/\.json$/i.test(file.name)||file.size>RemittanceStorage.MAX_BACKUP_BYTES)throw Error("Select a JSON backup of 100 MB or less.");
  const backup=RemittanceStorage.validateBackup(JSON.parse(await file.text()));if(id!==restoreReadId)return;
  pendingBackup=backup;const months=backup.months,rows=months.reduce((n,m)=>n+m.rows.length,0);
  $("backupPreview").textContent=months.length+" reporting month"+(months.length===1?"":"s")+" · "+months[0].period+" to "+months[months.length-1].period+" · "+fmtNum(rows)+" aggregated records. Exported "+new Date(backup.exportedAt).toLocaleString()+". This will replace "+restoreExpected.length+" currently saved month"+(restoreExpected.length===1?"":"s")+".";
  const unindexed=months.filter(m=>m.references===null).length;
  $("backupPreview").textContent+=" "+(unindexed?unindexed+" month(s) have no transaction references. Re-import their source reports or remove those months before adding new periods.":"All saved months include the transaction reference index.");
  $("backupPreview").hidden=false;$("restoreConfirmWrap").hidden=false;restoreMessage("Backup validated. Review the summary before restoring.","success");
 }catch(e){if(id===restoreReadId)restoreMessage("Invalid backup. "+(e instanceof SyntaxError?"The file is not valid JSON.":e.message),"error")}
 finally{if(id===restoreReadId){restoreReading=false;updateBackupControls()}}
});
$("confirmRestore").addEventListener("change",updateBackupControls);
$("applyRestore").addEventListener("click",async()=>{
 if($("applyRestore").disabled||!pendingBackup)return;storageBusy=true;restoreBusy=true;updateImportState();restoreMessage("Restoring saved reporting months…");
 let committed=false;
 try{const months=await RemittanceStorage.restoreBackup(pendingBackup,restoreExpected);committed=true;loadSaved(months);storageMode=await RemittanceStorage.requestDurability();showStorageStatus();
  $("backupStatus").textContent="Restored "+months.length+" reporting month"+(months.length===1?"":"s")+" from JSON backup.";
  restoreBusy=false;storageBusy=false;closeRestore();
 }catch(e){restoreMessage(committed?"Backup was restored, but the dashboard could not refresh. Reload to see the saved reports.":"Restore failed. Existing saved data was not changed. "+e.message,"error")}
 finally{restoreBusy=false;storageBusy=false;updateImportState()}
});
async function initializeStorage(){
 $("openImport").disabled=true;
 try{const months=await RemittanceStorage.list();storageReady=true;storageMode=await RemittanceStorage.durability();loadSaved(months)}
 catch(e){storageReady=false;loadEmpty();$("storageStatus").title=e.message;showStorageStatus()}
 finally{storageBusy=false;$("openImport").disabled=false;updateImportState()}
}
initializeStorage();
