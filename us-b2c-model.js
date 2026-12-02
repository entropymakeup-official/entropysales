(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.UsB2cModel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// 미국 B2C 매출 화면의 계산(순수 함수). 자료는 get_us_b2c_sales RPC가 주는 일별·상품·적재기간이다.
// 규칙: 조회 기간을 적재 기간이 빈틈없이 덮는 채널만 합계·추이에 넣는다(ERP와 같음). 금액은 센트 정수로 더한다.
const CHANNELS=['AMAZON','TIKTOK','SHOPIFY'];
const LABEL={AMAZON:'Amazon',TIKTOK:'TikTok Shop',SHOPIFY:'Shopify'};
const DAY=86400000;
const ms=d=>Date.parse(d+'T00:00:00Z');
const iso=t=>new Date(t).toISOString().slice(0,10);
const addDays=(d,n)=>iso(ms(d)+n*DAY);
const cents=v=>v==null||v===''?null:Math.round(Number(v)*100);
const validDate=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''))&&iso(ms(d))===d;

function covers(ranges,start,end){
 const rs=(ranges||[]).map(r=>({s:r.start,e:r.end})).filter(r=>r.s&&r.e).sort((a,b)=>a.s<b.s?-1:a.s>b.s?1:0);
 let cur=start;
 for(const r of rs){if(r.s>cur)break;if(r.e>=cur)cur=addDays(r.e,1);if(cur>end)return true;}
 return cur>end;
}
const rangesOf=(coverage,ch)=>(coverage||[]).filter(r=>r.channel===ch);
function channelEnd(coverage,ch){const e=rangesOf(coverage,ch).map(r=>r.end).sort();return e.length?e[e.length-1]:null;}
function channelStart(coverage,ch){const s=rangesOf(coverage,ch).map(r=>r.start).sort();return s.length?s[0]:null;}
// 기본 기간: 전체 보기는 모든 채널이 갖춰진 날까지, 채널 보기는 그 채널 자료가 있는 날까지. 시작은 끝 달 포함 12개월 전 1일.
function defaultRange(coverage,channel){
 const ends=(channel&&channel!=='ALL'?[channelEnd(coverage,channel)]:CHANNELS.map(c=>channelEnd(coverage,c))).filter(Boolean).sort();
 if(!ends.length)return null;
 const end=ends[0],y=+end.slice(0,4),m=+end.slice(5,7);
 return {start:iso(Date.UTC(y,m-12,1)),end};
}
function emptyMetrics(){return {revCents:0,orders:0,zero:0,canceled:0,unpriced:0,units:0,refundCents:0};}
function addRow(m,r){
 m.revCents+=cents(r.rev)||0;m.orders+=+r.orders||0;m.zero+=+r.zero||0;m.canceled+=+r.canceled||0;m.unpriced+=+r.unpriced||0;m.units+=+r.units||0;
 const rf=cents(r.refund);m.refundCents=m.refundCents==null||rf==null?null:m.refundCents+rf;
}
const aov=m=>m.orders?Math.round(m.revCents/m.orders):null;
function buckets(start,end,grain){
 const out=[];
 if(grain==='month'){
  for(let y=+start.slice(0,4),mo=+start.slice(5,7);;mo++){if(mo>12){mo=1;y++;}const f=iso(Date.UTC(y,mo-1,1));if(f>end)break;const last=iso(Date.UTC(y,mo,0));out.push({key:f.slice(0,7),start:f>start?f:start,end:last<end?last:end});}
  return out;
 }
 for(let mon=addDays(start,-((new Date(ms(start)).getUTCDay()+6)%7));mon<=end;mon=addDays(mon,7)){const sun=addDays(mon,6);out.push({key:mon,start:mon>start?mon:start,end:sun<end?sun:end});}
 return out;
}
// data: RPC 결과, channel: 'ALL'|채널코드, grain: 'month'|'week'
function summarize(data,channel,grain){
 const range=data.range,chs=channel&&channel!=='ALL'?[channel]:CHANNELS;
 const cards=chs.map(ch=>{
  const covered=covers(rangesOf(data.coverage,ch),range.start,range.end);
  const m=emptyMetrics();for(const r of data.daily||[])if(r.ch===ch)addRow(m,r);
  return {channel:ch,label:LABEL[ch],covered,coverageStart:channelStart(data.coverage,ch),coverageEnd:channelEnd(data.coverage,ch),metrics:m,aovCents:aov(m)};
 });
 const inTotal=cards.filter(c=>c.covered);
 const total=emptyMetrics();for(const c of inTotal){const m=c.metrics;total.revCents+=m.revCents;total.orders+=m.orders;total.zero+=m.zero;total.canceled+=m.canceled;total.unpriced+=m.unpriced;total.units+=m.units;total.refundCents=total.refundCents==null||m.refundCents==null?null:total.refundCents+m.refundCents;}
 for(const c of inTotal)c.sharePct=total.revCents>0?Math.round(c.metrics.revCents*1000/total.revCents)/10:null;
 const series=g=>buckets(range.start,range.end,g).map(b=>{
  const by={};for(const c of cards)by[c.channel]=c.covered?0:null;
  for(const r of data.daily||[])if(by[r.ch]!=null&&r.d>=b.start&&r.d<=b.end)by[r.ch]+=cents(r.rev)||0;
  return {key:b.key,start:b.start,end:b.end,byChannel:by,totalCents:Object.values(by).reduce((a,v)=>a+(v||0),0)};
 });
 const products=(data.products||[]).filter(p=>chs.includes(p.ch)).map(p=>({...p,revCents:cents(p.rev)})).sort((a,b)=>b.revCents-a.revCents).slice(0,20);
 return {range,channels:chs,cards,total,totalAovCents:aov(total),excluded:cards.filter(c=>!c.covered).map(c=>c.channel),trend:series(grain==='week'?'week':'month'),monthly:series('month'),products};
}
function usd(c){if(c==null)return '—';const neg=c<0,v=Math.abs(c);return (neg?'-':'')+'$'+Math.floor(v/100).toLocaleString('en-US')+'.'+String(v%100).padStart(2,'0');}
function int(n){return n==null?'—':Number(n).toLocaleString('ko-KR');}
return {CHANNELS,LABEL,covers,channelEnd,channelStart,defaultRange,summarize,buckets,usd,int,validDate,addDays};
});
