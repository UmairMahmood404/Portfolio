"use strict";
// Loads fictional data on a first visit so visitors see a filled dashboard.
(async()=>{
 try{
  if((await RemittanceStorage.list()).length)return;
  let seed=7;const rnd=n=>(seed=(seed*48271)%2147483647)%n,pick=a=>a[rnd(a.length)];
  const places=[["INR","India"],["PHP","Philippines"],["NPR","Nepal"],["BDT","Bangladesh"],["LKR","Sri Lanka"],["PKR","Pakistan"],["EGP","Egypt"],["GBP","United Kingdom"],["USD","United States"],["EUR","France"]];
  const rows=[BANK_HEADERS];let ref=10000000;
  for(let m=1;m<=12;m++)for(let i=0,n=120+rnd(80);i<n;i++){
   const [ccy,country]=places[Math.min(rnd(10),rnd(10))];
   rows.push([m+"/"+(1+rnd(28))+"/2026",String(++ref),rnd(20)?"SUCCESS":"FAILED",pick(CHANNELS),ccy,200+rnd(9000),5+rnd(20),rnd(60),country]);
  }
  const batch=partitionBankRecords(validateRows(rows,false,{period:"2026"}),"2026");
  loadSaved(await RemittanceStorage.saveMonths(batch,[]));
 }catch(e){console.warn("Demo data not loaded:",e.message)}
})();
