(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KrB2cModel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// 국내 B2C 관리 실적 화면의 계산(순수 함수). 자료: get_kr_b2c_sales RPC(이지어드민 상품행, 주문일 기준).
// 합계에는 판매처 유형 A(위탁판매)·B(공구·라이브)만 넣는다. C·D(매출 근거가 마감자료·계산서), N(비매출), X(해외), 미분류는 '합계 제외'로 따로 보여 준다.
// 금액은 원 단위 정수. 매출 = 취소(CS '…취소') 아닌 상품행의 상품별판매금액 합, 순매출 = 매출 − 환불액.
const DAY=86400000;
const TYPE_LABEL={A:'위탁판매',B:'공구·라이브',C:'판매분 정산',D:'사입',N:'비매출',X:'해외'};
const IN_TOTAL=new Set(['A','B']);
const EXCLUDE_REASON={C:'매출은 매장 마감자료 기준(참고)',D:'매출은 세금계산서 기준(참고)',N:'비매출 출고',X:'해외 판매처',null:'유형 미분류'};
const ms=d=>Date.parse(d+'T00:00:00Z');
const iso=t=>new Date(t).toISOString().slice(0,10);
const addDays=(d,n)=>iso(ms(d)+n*DAY);
const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))&&iso(ms(d))===d;
const num=v=>v==null||v===''?0:Math.round(Number(v));

function covers(ranges,start,end){
 const rs=(ranges||[]).filter(r=>r.start&&r.end).slice().sort((a,b)=>a.start<b.start?-1:a.start>b.start?1:0);
 let cur=start;
 for(const r of rs){if(r.start>cur)break;if(r.end>=cur)cur=addDays(r.end,1);if(cur>end)return true;}
 return cur>end;
}
function coverageEnd(coverage){const e=(coverage||[]).map(r=>r.end).sort();return e.length?e[e.length-1]:null;}
function coverageStart(coverage){const s=(coverage||[]).map(r=>r.start).sort();return s.length?s[0]:null;}
// 기본 기간: 적재된 마지막 날까지, 시작은 끝 달 포함 12개월 전 1일(단 적재 시작일보다 앞이면 적재 시작일).
function defaultRange(coverage){
 const end=coverageEnd(coverage),first=coverageStart(coverage);if(!end)return null;
 const y=+end.slice(0,4),m=+end.slice(5,7);let start=iso(Date.UTC(y,m-12,1));if(first&&first>start)start=first;
 return {start,end};
}
function sellerMap(data){const m={};for(const s of data.sellers||[])m[s.code]=s;return m;}
// 보기 범위: 'ALL' | 'BRAND:<브랜드>' | 'SELLER:<판매처코드>'
function scopeSellers(data,scope){
 const all=(data.sellers||[]).map(s=>s.code);const m=sellerMap(data);
 if(!scope||scope==='ALL')return all;
 if(scope.startsWith('BRAND:')){const b=scope.slice(6);return all.filter(c=>(m[c].brand||'')===b);}
 if(scope.startsWith('SELLER:')){const c=scope.slice(7);return all.includes(c)?[c]:[];}
 return all;
}
function brands(data){return [...new Set((data.sellers||[]).map(s=>s.brand).filter(Boolean))].sort();}
function emptyMetrics(){return {rev:0,refund:0,orders:0,zero:0,canceled:0,units:0};}
function addRow(m,r){m.rev+=num(r.rev);m.refund+=num(r.refund);m.orders+=+r.orders||0;m.zero+=+r.zero||0;m.canceled+=+r.canceled||0;m.units+=+r.units||0;}
function finish(m){return {...m,net:m.rev-m.refund,aov:m.orders?Math.round(m.rev/m.orders):null};}
function buckets(start,end,grain){
 const out=[];
 if(grain==='month'){
  for(let y=+start.slice(0,4),mo=+start.slice(5,7);;mo++){if(mo>12){mo=1;y++;}const f=iso(Date.UTC(y,mo-1,1));if(f>end)break;const last=iso(Date.UTC(y,mo,0));out.push({key:f.slice(0,7),start:f>start?f:start,end:last<end?last:end});}
  return out;
 }
 if(grain==='day'){for(let d=start;d<=end;d=addDays(d,1))out.push({key:d,start:d,end:d});return out;}
 for(let mon=addDays(start,-((new Date(ms(start)).getUTCDay()+6)%7));mon<=end;mon=addDays(mon,7)){const sun=addDays(mon,6);out.push({key:mon,start:mon>start?mon:start,end:sun<end?sun:end});}
 return out;
}

function summarize(data,scope,grain){
 const range=data.range,sm=sellerMap(data),codes=scopeSellers(data,scope);
 const single=!!scope&&scope.startsWith('SELLER:');
 const rows=codes.map(code=>{
  const s=sm[code],m=emptyMetrics();for(const r of data.daily||[])if(r.s===code)addRow(m,r);
  const type=s.type||null,inTotal=single||IN_TOTAL.has(type);
  return {code,name:s.name,brand:s.brand||'',type,typeLabel:type?TYPE_LABEL[type]:'미분류',dormant:!!s.dormant,inTotal,reason:inTotal?'':EXCLUDE_REASON[type],metrics:finish(m)};
 }).filter(r=>r.inTotal||r.metrics.rev||r.metrics.orders||r.metrics.zero||r.metrics.canceled||r.metrics.units);
 const included=rows.filter(r=>r.inTotal&&(r.metrics.rev||r.metrics.orders||r.metrics.zero||r.metrics.canceled||single));
 const excluded=rows.filter(r=>!r.inTotal);
 const t=emptyMetrics();for(const r of included){const m=r.metrics;t.rev+=m.rev;t.refund+=m.refund;t.orders+=m.orders;t.zero+=m.zero;t.canceled+=m.canceled;t.units+=m.units;}
 const total=finish(t);
 included.sort((a,b)=>b.metrics.rev-a.metrics.rev);
 for(const r of included)r.sharePct=total.rev>0?Math.round(r.metrics.rev*1000/total.rev)/10:null;
 const inc=new Set(included.map(r=>r.code));
 const series=g=>buckets(range.start,range.end,g).map(b=>{
  const by={};for(const r of included)by[r.code]=0;
  for(const r of data.daily||[])if(inc.has(r.s)&&r.d>=b.start&&r.d<=b.end)by[r.s]+=num(r.rev);
  return {key:b.key,start:b.start,end:b.end,bySeller:by,total:Object.values(by).reduce((a,v)=>a+v,0)};
 });
 const pm={};
 for(const p of data.products||[]){if(!inc.has(p.s))continue;const x=pm[p.code]||(pm[p.code]={code:p.code,name:p.name,rev:0,units:0,orders:0,sellers:new Set()});x.rev+=num(p.rev);x.units+=+p.units||0;x.orders+=+p.orders||0;x.sellers.add(p.s);if(!x.name&&p.name)x.name=p.name;}
 const products=Object.values(pm).map(p=>({...p,sellers:[...p.sellers].map(c=>sm[c]?.name||c)})).sort((a,b)=>b.rev-a.rev).slice(0,20);
 const covered=covers(data.coverage,range.start,range.end);
 return {range,scope:scope||'ALL',single,included,excluded,total,covered,coverageStart:coverageStart(data.coverage),coverageEnd:coverageEnd(data.coverage),
  trend:series(grain==='week'?'week':grain==='day'?'day':'month'),monthly:series('month'),products};
}
function won(n){if(n==null)return '—';return Number(n).toLocaleString('ko-KR')+'원';}
function int(n){return n==null?'—':Number(n).toLocaleString('ko-KR');}
return {TYPE_LABEL,covers,defaultRange,coverageEnd,coverageStart,scopeSellers,brands,summarize,buckets,won,int,validDate,addDays};
});
