// 영업 전체 대시보드의 순수 계산. 금액은 각 메뉴 화면과 같은 함수로 계산한다.
// 설계: docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md
(function(root,factory){
  const isNode=typeof module==='object'&&module.exports;
  const deps=isNode?{DM:require('./dashboard-model.js'),KM:require('./kr-b2c-model.js'),IA:require('./invoice-amounts.js'),
      CS:require('./consignment-settlement.js'),CT:require('./contracts.js'),SS:require('./sheet-sync-status.js')}
    :{DM:root.DashboardModel,KM:root.KrB2cModel,IA:root.InvoiceAmounts,CS:root.ConsignmentSettlement,CT:root.Contracts,SS:root.SheetSyncStatus};
  const api=factory(deps);
  if(isNode)module.exports=api;else root.SalesOverviewModel=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(deps){
'use strict';
const {DM,KM,IA,CS,CT,SS}=deps;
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
// 실적 B2C 자료는 1년치를 한 번에 부르면 DB 시간 제한(약 8초)을 넘길 수 있다(2026-12-15 국내 B2C 6~9초, 첫 화면에서 실패).
// 분기 단위로 나눠 부르고 합친다. coverage·sellers는 기간과 상관없는 전체 목록이라 첫 조각 것을 쓴다.
function splitRange(start,end){
  const out=[];let s=start;
  while(s<=end){
    const y=+s.slice(0,4),q=Math.floor((+s.slice(5,7)-1)/3);
    const qEnd=iso(Date.UTC(y,q*3+3,0));
    const e=qEnd<end?qEnd:end;
    out.push({p_start:s,p_end:e});s=addDays(e,1);
  }
  return out;
}
function mergeParts(parts,start,end){
  const first=parts[0]||{};
  const merged={...first,range:{start,end},daily:[],products:[]};
  for(const p of parts){merged.daily.push(...(p.daily||[]));merged.products.push(...(p.products||[]));
    if(p.loaded_at&&(!merged.loaded_at||p.loaded_at>merged.loaded_at))merged.loaded_at=p.loaded_at;}
  return merged;
}
function performance({invoices,items,customers,year,today,krData,usData}){
  const months=monthsOf(year);
  const krB2b=b2bByMonth(invoices,items,customers,'kr',year);
  const globalB2b=b2bByMonth(invoices,items,customers,'global',year);
  const gaps=[],usGaps=[];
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
      usGaps.push(...gapLabels(label,status,months));
      return {code,label,totalCents,byMonth,status};
    });
    usB2c={totalCents:channels.reduce((a,c)=>a+c.totalCents,0),channels};
  }
  const krwTotal=krB2b.total+globalB2b.total+(krB2c?krB2c.total:0);
  return {year,months,krB2b,globalB2b,krB2c,usB2c,krwTotal,krwTotalExcludesKrB2c:!krB2c,gaps,usGaps};
}
const STALE_DAYS=3,DOC_DAYS=30;
const daysBetween=(from,to)=>Math.round((ms(to)-ms(from))/DAY);
function cell(key,label,go,extra){return {key,label,go,state:'ok',count:0,...extra};}
function fromState(c,src){
  if(src==null)return {...c,state:'loading'};
  if(src.status==='error')return {...c,state:'error'};
  if(src.status==='denied')return {...c,state:'denied'};
  return null;
}
function counted(c,count,extra={}){return {...c,...extra,count,state:count?'alert':'ok'};}
function b2bCell(key,label,go,list,amountOf,customers,withAmount){
  const split={kr:0,global:0};let amount=0;
  for(const v of list){split[DM.customerRegion(customers,v.customer)]++;amount+=amountOf(v);}
  return counted(cell(key,label,go),list.length,withAmount?{split,amount}:{split});
}
function checks({invoices,items,customers,today,shipMissingEvidence,b2c,consign,contracts,docs,approvals,sheet,drive}){
  const paidOf=v=>items.filter(i=>i.invoice_id===v.id&&i.sales_type==='Paid').reduce((a,i)=>a+IA.amount(i),0);
  const supply=DM.summarizeSupply(invoices,items,{start:'1900-01-01',end:'2999-12-31'},customers);
  const recordedById=new Map(supply.rows.map(r=>[r.invoice.id,r.recordedRevenue]));
  const recOf=v=>recordedById.get(v.id)??paidOf(v);
  const unpaid=invoices.filter(v=>!['Paid','Closed','Provisional','Cancelled'].includes(v.status));
  const shipWait=invoices.filter(v=>v.status==='Paid'&&(v.ship_status||'준비중')==='준비중');
  const noEvidence=drive&&drive.status==='ready'?invoices.filter(v=>v.status!=='Cancelled'&&shipMissingEvidence(v)):[];
  const provisional=invoices.filter(v=>v.status==='Provisional');
  // summarizeSupply의 pendingCount와 같은 조건(세금 확인 필요 + Paid 줄 있음)
  const pendingRows=supply.rows.filter(r=>r.tax?.pending&&r.lines.some(i=>i.sales_type==='Paid'));
  const out=[];
  out.push(b2bCell('b2b-unpaid','B2B 미입금',{page:'invoices',preset:{pay:'미입금'}},unpaid,recOf,customers,true));
  out.push(b2bCell('b2b-ship-wait','B2B 출고 대기',{page:'invoices',preset:{pay:'입금완료',ship:'준비중'}},shipWait,recOf,customers,true));
  {
    const c=cell('b2b-no-evidence','출고완료(증빙없음)',{page:'invoices',preset:{ship:'출고완료(증빙없음)'}});
    // 선적서류 Drive 자료를 읽기 전에는 증빙 없음을 알 수 없다.
    out.push(fromState(c,drive)||b2bCell(c.key,c.label,c.go,noEvidence,recOf,customers,false));
  }
  // B2C 적재 지연
  {
    const c=cell('b2c-stale','B2C 자료 적재 지연',{page:'kr-b2c'});
    const early=fromState(c,b2c);
    if(early)out.push(early);
    else{
      const sources=[['국내 B2C','kr-b2c',b2c.kr],...US_CHANNELS.map(([code,label])=>[label,code==='AMAZON'?'b2c-amazon':code==='TIKTOK'?'b2c-tiktok':'b2c-shopify',b2c.us==null?null:b2c.us.filter(r=>r.channel===code)])];
      const stale=[];
      for(const [label,page,ranges] of sources){
        if(ranges==null)continue;
        const end=(ranges||[]).map(r=>r.end).filter(Boolean).sort().pop()||null;
        if(!end||daysBetween(end,today)>STALE_DAYS)stale.push({label,page,end});
      }
      out.push(counted(c,stale.length,{detail:stale.map(s=>`${s.label} ${s.end?s.end+'까지':'적재 기록 없음'}`).join(' · '),go:{page:stale[0]?.page||'kr-b2c'}}));
    }
  }
  // 세금 기준 확인 필요 (전체 기간)
  {
    const list=pendingRows.map(r=>r.invoice);
    const split={kr:0,global:0};for(const v of list)split[DM.customerRegion(customers,v.customer)]++;
    out.push(counted(cell('tax-pending','세금 기준 확인 필요',{page:'dash'}),supply.pendingCount,{split,amount:supply.pendingRevenue}));
  }
  out.push(b2bCell('provisional','가발주',{page:'invoices',preset:{pay:'가발주'}},provisional,paidOf,customers,true));
  // 면세점 정산
  {
    const c=cell('consign','면세점 정산 확인 필요',{page:'consign'});
    out.push(fromState(c,consign&&!['ready','error','denied'].includes(consign.status)?null:consign)||counted(c,CS.checkRows(consign.rows||[]).filter(r=>r.status!=='ok').length));
  }
  // 계약
  {
    const c=cell('contracts','계약 갱신·만료 임박',{page:'contracts'});
    out.push(fromState(c,contracts)||counted(c,(contracts.rows||[]).filter(r=>CT.alerts(r,today).length).length));
  }
  // 거래처 서류
  {
    const c=cell('docs','거래처 서류 만료 임박',{page:'docs'});
    out.push(docs==null?{...c,state:'loading'}:counted(c,docs.filter(d=>d.exp_date&&daysBetween(today,d.exp_date)<=DOC_DAYS).length));
  }
  // 변경 요청
  {
    const c=cell('approvals','변경 요청 승인 대기',{href:'admin.html'});
    out.push(fromState(c,approvals)||counted(c,(approvals.requests||[]).filter(r=>r.status==='pending').length,{detail:approvals.isAdmin?'전체 요청':'내 요청'}));
  }
  // 시트 반영
  {
    const c=cell('sheet','Google 시트 반영 오류',{page:'invoices'});
    const early=fromState(c,sheet);
    if(early)out.push(early);
    else{
      const view=SS.describe(sheet);
      if(view.kind==='unavailable')out.push({...c,state:'error'});
      else{const d=view.data;const x=counted(c,d.failed_count+d.delayed_count+d.missing_count,{detail:view.kind==='paused'?view.title:''});if(view.kind==='paused')x.state='alert';out.push(x);}
    }
  }
  return out;
}
return {monthCoverage,splitRange,mergeParts,performance,checks,US_CHANNELS,STALE_DAYS,DOC_DAYS};
});
