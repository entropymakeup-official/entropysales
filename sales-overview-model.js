// 영업 전체 대시보드의 순수 계산. 금액은 각 메뉴 화면과 같은 함수로 계산한다.
// 설계: docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md
(function(root,factory){
  const isNode=typeof module==='object'&&module.exports;
  const deps=isNode?{DM:require('./dashboard-model.js'),KM:require('./kr-b2c-model.js'),UM:require('./us-b2c-model.js')}
    :{DM:root.DashboardModel,KM:root.KrB2cModel,UM:root.UsB2cModel};
  const api=factory(deps);
  if(isNode)module.exports=api;else root.SalesOverviewModel=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(deps){
'use strict';
const {DM,KM,UM}=deps;
const DAY=86400000;
const ms=d=>Date.parse(d+'T00:00:00Z');
const iso=t=>new Date(t).toISOString().slice(0,10);
const addDays=(d,n)=>iso(ms(d)+n*DAY);
const monthEnd=m=>iso(Date.UTC(+m.slice(0,4),+m.slice(5,7),0));
const cents=v=>v==null||v===''?0:Math.round(Number(v)*100);
const US_CHANNELS=[['AMAZON','Amazon'],['TIKTOK','TikTok Shop'],['SHOPIFY','Shopify']];

// 한 달(오늘 이후는 잘라서)이 적재 기간에 얼마나 덮이는지.
function monthCoverage(ranges,month,today){
  const start=month+'-01';
  if(start>today)return 'future';
  const end=monthEnd(month)<today?monthEnd(month):today;
  const rs=(ranges||[]).filter(r=>r.start&&r.end&&r.start<=end&&r.end>=start).sort((a,b)=>a.start<b.start?-1:1);
  if(!rs.length)return 'none';
  let cur=start;
  for(const r of rs){if(r.start>cur)return 'partial';if(r.end>=cur)cur=addDays(r.end,1);if(cur>end)return 'full';}
  return cur>end?'full':'partial';
}
function monthsOf(year){return Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0'));}
// 미적재·일부 미적재 달을 '이름 시작~끝' 구간으로 묶는다.
function gapLabels(name,status,months){
  const out=[];let run=null;
  for(const m of months){
    const bad=status[m]==='none'||status[m]==='partial';
    if(bad){if(run)run.end=m;else run={start:m,end:m};}
    else if(run){out.push(run);run=null;}
  }
  if(run)out.push(run);
  return out.map(r=>`${name} ${r.start===r.end?r.start:r.start+'~'+r.end}`);
}
function b2bByMonth(invoices,items,customers,region,year){
  const s=DM.summarizeSupply(DM.invoicesInRegion(invoices,customers,region),items,{start:year+'-01-01',end:year+'-12-31'},customers);
  const byMonth={};let total=0;
  for(const r of s.rows){const m=String(r.invoice.order_date||'').slice(0,7);byMonth[m]=(byMonth[m]||0)+r.recordedRevenue;total+=r.recordedRevenue;}
  return {total,byMonth};
}
function performance({invoices,items,customers,year,today,krData,usData}){
  const months=monthsOf(year);
  const krB2b=b2bByMonth(invoices,items,customers,'kr',year);
  const globalB2b=b2bByMonth(invoices,items,customers,'global',year);
  const gaps=[];
  let krB2c=null;
  if(krData){
    const s=KM.summarize(krData,'ALL','month');
    const byMonth={};for(const b of s.monthly)byMonth[b.key]=b.total;
    const status={};for(const m of months)status[m]=monthCoverage(krData.coverage,m,today);
    krB2c={total:s.total.rev,byMonth,status};
    gaps.push(...gapLabels('국내 B2C',status,months));
  }
  let usB2c=null;
  if(usData){
    const channels=US_CHANNELS.map(([code,label])=>{
      const byMonth={};let totalCents=0;
      for(const r of usData.daily||[])if(r.ch===code){const m=String(r.d).slice(0,7);const c=cents(r.rev);byMonth[m]=(byMonth[m]||0)+c;totalCents+=c;}
      const ranges=(usData.coverage||[]).filter(r=>r.channel===code);
      const status={};for(const m of months)status[m]=monthCoverage(ranges,m,today);
      gaps.push(...gapLabels(label,status,months));
      return {code,label,totalCents,byMonth,status};
    });
    usB2c={totalCents:channels.reduce((a,c)=>a+c.totalCents,0),channels};
  }
  const krwTotal=krB2b.total+globalB2b.total+(krB2c?krB2c.total:0);
  return {year,months,krB2b,globalB2b,krB2c,usB2c,krwTotal,krwTotalExcludesKrB2c:!krB2c,gaps};
}
return {monthCoverage,performance,US_CHANNELS};
});
