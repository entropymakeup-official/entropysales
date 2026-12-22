(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ProductSalesModel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// 상품 판매(판매수량) 계산. 자료: get_product_sales RPC(sql/product-sales.sql). 화면: product-sales.js.
// 수량은 소비자 판매·거래처 발주·무상 출고로 나눠 세고 섞지 않는다. 금액은 다루지 않는다.
const KINDS=['consumer','order','free'];
const KIND_LABEL={consumer:'소비자 판매',order:'거래처 발주',free:'무상 출고',excluded:'제외'};
const GROUPS=['국내 온라인','공구·라이브','국내 매장','해외 B2C','국내 B2B','해외 B2B','무상 출고','제외'];
const PRESETS=[['last-month','지난달'],['this-month','이번 달'],['4w','최근 4주'],['12w','최근 12주'],['3m','최근 3개월'],['12m','최근 12개월'],['ytd','올해'],['custom','직접 지정']];
const COMPARES=[['prev','전기 대비'],['yoy','전년 같은 기간'],['none','비교 안 함']];
const NO_ITEM='(품목 구분 없음)';
// 부자재·굿즈(키링·케이스·바디캡·쇼핑백·시딩박스·협업 상품 등)는 요약표에서 이 라인 하나로 모인다. 색상 칸 = 품목 이름, 분류 = 묶음.
// 화면 기본값은 판매 합계·순위에서 빼고 따로 보여 준다(f.goods=true면 함께 센다).
const GOODS='부자재·굿즈';
const isGoods=r=>r&&r.line===GOODS;
const SRC_LABEL={ez:'이지어드민',naver:'네이버 정산 보완',ext:'판매처 자료 보완',erp:'ERP 품목 일별',us:'해외 B2C 주문',inv:'인보이스',fassto:'파스토 출고',rg:'ERP 쿠팡 일별',consign:'면세점 정산'};
// 시각(timestamptz) → 한국 시각 'YYYY-MM-DD HH:MM'
function kst(v){if(!v)return '';const d=new Date(String(v).replace(' ','T').replace(/([+-]\d{2})$/,'$1:00'));if(isNaN(d))return String(v);const k=new Date(d.getTime()+9*3600e3);return k.toISOString().slice(0,16).replace('T',' ');}

const pad=n=>String(n).padStart(2,'0');
const iso=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse=s=>{const [y,m,d]=String(s).split('-').map(Number);return new Date(y,m-1,d);};
const addDays=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return iso(d);};
const days=(a,b)=>Math.round((parse(b)-parse(a))/864e5);
function validDate(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(s||'')))return false;return iso(parse(s))===s;}
function int(v){const n=Math.round(Number(v)||0);return n.toLocaleString('ko-KR');}
function pct(v,digits=0){return v==null||!isFinite(v)?'—':(v*100).toFixed(digits)+'%';}

// 기간 버튼 → 날짜. today는 Date(한국 시각 기준으로 쓰는 쪽에서 넘긴다).
function range(preset,today=new Date(),custom={}){
 const t=iso(today),y=today.getFullYear(),m=today.getMonth();
 switch(preset){
  case 'this-month':return {start:iso(new Date(y,m,1)),end:t};
  case '4w':return {start:addDays(t,-27),end:t};
  case '12w':return {start:addDays(t,-83),end:t};
  case '3m':return {start:iso(new Date(y,m-2,1)),end:t};
  case '12m':return {start:iso(new Date(y,m-11,1)),end:t};
  case 'ytd':return {start:`${y}-01-01`,end:t};
  case 'custom':if(validDate(custom.start)&&validDate(custom.end)&&custom.start<=custom.end)return {start:custom.start,end:custom.end};
  // fallthrough: 잘못된 직접 지정은 지난달
  default:return {start:iso(new Date(y,m-1,1)),end:iso(new Date(y,m,0))};
 }
}
// 비교 기간: 전기 = 바로 앞 같은 길이(달 단위 기간은 앞 달들), 전년 = 1년 전 같은 날짜.
function compareRange(r,mode){
 if(!r||mode==='none')return null;
 if(mode==='yoy'){const s=parse(r.start),e=parse(r.end);s.setFullYear(s.getFullYear()-1);e.setFullYear(e.getFullYear()-1);return {start:iso(s),end:iso(e)};}
 const s=parse(r.start),e=parse(r.end);
 const monthAligned=s.getDate()===1&&parse(addDays(r.end,1)).getDate()===1;
 if(monthAligned){const months=(e.getFullYear()-s.getFullYear())*12+e.getMonth()-s.getMonth()+1;return {start:iso(new Date(s.getFullYear(),s.getMonth()-months,1)),end:iso(new Date(s.getFullYear(),s.getMonth(),0))};}
 const len=days(r.start,r.end)+1;return {start:addDays(r.start,-len),end:addDays(r.start,-1)};
}

// RPC 결과 → 쓰기 쉬운 모양
function prepare(data){
 const channels=(data?.channels||[]).map(c=>({...c,qty:Number(c.qty)||0,nomap:Number(c.nomap)||0,noitem:Number(c.noitem)||0,goods:Number(c.goods)||0}));
 const chMap=new Map(channels.map(c=>[c.ch+'|'+c.kind,c]));
 const info=(kind,ch)=>chMap.get(ch+'|'+kind)||{ch,kind,grp:'제외',name:ch};
 const items=(data?.items||[]).map(([kind,ch,line,color,cat,brand,qty,mapped])=>({kind,ch,line,color:color||'',cat:cat||'',brand:brand||'',qty:Number(qty)||0,mapped:!!mapped,grp:info(kind,ch).grp,name:info(kind,ch).name}));
 const cmp=(data?.cmp||[]).map(([kind,ch,line,color,qty])=>({kind,ch,line,color:color||'',qty:Number(qty)||0,grp:info(kind,ch).grp}));
 const monthly=(data?.monthly||[]).map(([kind,ch,m,qty,goods])=>({kind,ch,m,qty:Number(qty)||0,goods:Number(goods)||0,grp:info(kind,ch).grp}));
 const weekly=(data?.weekly||[]).map(([kind,ch,line,w,qty])=>({kind,ch,line,w,qty:Number(qty)||0,grp:info(kind,ch).grp}));
 const stock=(data?.stock||[]).map(([line,color,qty])=>({line,color:color||'',qty:Number(qty)||0}));
 const brandOfLine=new Map();for(const i of items)if(!brandOfLine.has(i.line))brandOfLine.set(i.line,i.brand);
 return {range:data?.range||null,compare:data?.compare||null,meta:data?.meta||{},stockAt:data?.stock_at||null,channels,items,cmp,monthly,weekly,stock,unmapped:data?.unmapped||[],info,brandOfLine};
}

const keyOf=(r,unit)=>unit==='color'&&r.color?r.line+' · '+r.color:r.line;
function pass(r,f,P){
 if(f.kind&&r.kind!==f.kind)return false;
 if(!f.goods&&isGoods(r))return false;
 if(f.grp&&f.grp!=='all'&&r.grp!==f.grp)return false;
 if(f.brand&&f.brand!=='all'){const b=r.brand||P.brandOfLine.get(r.line)||'';if(b!==f.brand)return false;}
 return true;
}
function sumBy(rows,key){const m=new Map();for(const r of rows){const k=key(r);m.set(k,(m.get(k)||0)+r.qty);}return m;}
function ranked(map){return [...map.entries()].filter(([k,v])=>k!=null&&v!==0).sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(String(b[0]),'ko'));}
function rankMap(map){const m=new Map();ranked(map).forEach(([k],i)=>m.set(k,i+1));return m;}

// 자료 상태: 원본별 마지막 자료일. 이지어드민은 판매처를 합쳐 하나로 본다. 인보이스는 주문이 있을 때만 생겨 빼고 본다.
function sources(P){
 const out=new Map();
 const add=(key,label,cadence,c)=>{const o=out.get(key)||{key,label,cadence,last:null,first:null,qty:0};if(c.last&&(!o.last||c.last>o.last))o.last=c.last;if(c.first&&(!o.first||c.first<o.first))o.first=c.first;o.qty+=c.qty;out.set(key,o);};
 for(const c of P.channels){
  if(c.kind==='excluded'||c.ch.startsWith('INV:'))continue;
  if(c.ch.startsWith('ERP:'))add(c.ch,c.name,'month',c);
  else if(c.ch.startsWith('CONSIGN:'))add('CONSIGN','면세점 월 정산','month',c);
  else if(c.ch.startsWith('FASSTO:'))add(c.ch,c.name,'day',c);
  else if(c.ch==='ERP_COUPANG_RG')add(c.ch,c.name,'fixed',c);
  else if(['AMAZON','TIKTOK','SHOPIFY'].includes(c.ch))add(c.ch,c.name,'day',c);
  else if(c.ch==='EXT_NAVER_SS')add('NAVER','스마트스토어 정산 보완','day',c);
  else if(/^EXT_/.test(c.ch))add(c.ch,c.name,'month',c);
  else add('EZ','이지어드민(국내 온라인·매장 입고·무상)','day',c);
 }
 const end=P.range?.end;
 return [...out.values()].map(s=>{
  const lag=end&&s.last?days(s.last,end):null;
  const limit=s.cadence==='month'?35:3;
  const stale=s.cadence!=='fixed'&&lag!=null&&lag>limit;
  return {...s,lag,stale,ended:s.cadence==='fixed'};
 }).sort((a,b)=>(b.stale-a.stale)||a.label.localeCompare(b.label,'ko'));
}

// 채널 수량(굿즈를 빼고 보면 굿즈만큼 뺀다)
const chQty=(c,f)=>c.qty-(f.goods?0:c.goods);
// ① 요약
function summary(P,f){
 const cards=KINDS.map(kind=>{
  const ch=P.channels.filter(c=>c.kind===kind&&(f.grp==='all'||!f.grp||c.grp===f.grp));
  const brandOn=f.brand&&f.brand!=='all';
  const qty=brandOn?P.items.filter(i=>pass(i,{...f,kind},P)).reduce((s,i)=>s+i.qty,0):ch.reduce((s,c)=>s+chQty(c,f),0);
  const cmpRows=P.cmp.filter(r=>r.kind===kind&&(f.grp==='all'||!f.grp||r.grp===f.grp)&&(f.goods||!isGoods(r))&&(!brandOn||(r.line&&pass({...r,brand:P.brandOfLine.get(r.line)},{...f,kind},P))));
  const cmpQty=P.compare?cmpRows.reduce((s,r)=>s+r.qty,0):null;
  const nomap=ch.reduce((s,c)=>s+c.nomap,0),noitem=ch.reduce((s,c)=>s+c.noitem,0);
  return {kind,label:KIND_LABEL[kind],qty,cmpQty,change:cmpQty?qty/cmpQty-1:null,nomapPct:qty?nomap/qty:0,noitemPct:qty?noitem/qty:0};
 });
 const rows=P.items.filter(i=>pass(i,f,P));
 const cur=sumBy(rows,r=>keyOf(r,f.unit));
 const prev=sumBy(P.cmp.filter(r=>r.line&&pass({...r,brand:P.brandOfLine.get(r.line)},f,P)),r=>keyOf(r,f.unit));
 const prevRank=rankMap(prev);
 const chCount=new Map();for(const r of rows){const k=keyOf(r,f.unit);if(!chCount.has(k))chCount.set(k,new Set());chCount.get(k).add(r.ch);}
 const mapped=new Map();for(const r of rows){const k=keyOf(r,f.unit);mapped.set(k,(mapped.get(k)??true)&&r.mapped);}
 const total=[...cur.values()].reduce((s,v)=>s+v,0);
 const top=ranked(cur).map(([key,qty],i)=>{
  const p=P.compare?(prev.get(key)||0):null,pr=prevRank.get(key)||null;
  return {key,line:key.split(' · ')[0],qty,share:total?qty/total:0,rank:i+1,cmpQty:p,change:p?qty/p-1:null,rankMove:P.compare?(pr?pr-(i+1):'NEW'):null,channels:chCount.get(key)?.size||0,mapped:mapped.get(key)};
 });
 const itemCount=top.filter(t=>t.qty>0&&!t.key.startsWith('(미연결)')).length;
 // 월별(묶음별). 그 묶음의 마지막 자료일보다 뒤 달은 '미적재'(null).
 const kind=f.kind||'consumer';
 const months=monthList(P.range);
 const grps=GROUPS.filter(g=>g!=='제외'&&(f.grp==='all'||!f.grp||g===f.grp)&&P.channels.some(c=>c.kind===kind&&c.grp===g));
 const lastOf=g=>P.channels.filter(c=>c.kind===kind&&c.grp===g&&c.last).reduce((m,c)=>c.last>m?c.last:m,'');
 const monthly=grps.map(g=>{const last=lastOf(g);const vals=months.map(m=>{if(!last||m>last.slice(0,7))return null;return P.monthly.filter(x=>x.kind===kind&&x.grp===g&&x.m===m).reduce((s,x)=>s+x.qty-(f.goods?0:x.goods),0);});return {grp:g,vals,total:vals.reduce((s,v)=>s+(v||0),0)};}).filter(r=>r.total||r.vals.some(v=>v===null));
 const cat=ranked(sumBy(rows.filter(r=>!r.line.startsWith('(미연결)')),r=>r.cat||'(분류 없음)')).map(([k,v])=>({cat:k,qty:v,share:total?v/total:0}));
 return {cards,top,total,itemCount,months,monthly,cat,goods:goodsList(P,f)};
}
// 부자재·굿즈 표: 묶음·품목별로 소비자 판매·거래처 발주·무상 출고 수량(채널 묶음·브랜드 필터는 따른다)
function goodsList(P,f){
 const rows=P.items.filter(i=>isGoods(i)&&pass(i,{...f,kind:null,goods:true},P));
 const m=new Map();
 for(const r of rows){const k=(r.cat||'')+'|'+r.color;const o=m.get(k)||{grp:r.cat||'(묶음 없음)',name:r.color||'(이름 없음)',consumer:0,order:0,free:0,total:0};o[r.kind]+=r.qty;o.total+=r.qty;m.set(k,o);}
 const list=[...m.values()].filter(o=>o.total).sort((a,b)=>a.grp.localeCompare(b.grp,'ko')||b.total-a.total||a.name.localeCompare(b.name,'ko'));
 const sum=k=>list.reduce((s,o)=>s+o[k],0);
 return {list,consumer:sum('consumer'),order:sum('order'),free:sum('free'),total:sum('total')};
}
function monthList(r){
 if(!r)return [];const out=[];let d=parse(r.start);d.setDate(1);const e=parse(r.end);
 while(d<=e&&out.length<40){out.push(`${d.getFullYear()}-${pad(d.getMonth()+1)}`);d.setMonth(d.getMonth()+1);}
 return out;
}

// ② 채널별 베스트: 채널마다 상위 N개와 채널 안 비중, 순위 변화. 채널 × 제품 라인 비중표.
function best(P,f,topN=5,cols=12){
 const kind=f.kind||'consumer';
 const rows=P.items.filter(i=>pass(i,{...f,kind},P));
 const byCh=new Map();for(const r of rows){if(!byCh.has(r.ch))byCh.set(r.ch,[]);byCh.get(r.ch).push(r);}
 const cmpByCh=new Map();for(const r of P.cmp)if(r.kind===kind&&r.line){if(!cmpByCh.has(r.ch))cmpByCh.set(r.ch,[]);cmpByCh.get(r.ch).push(r);}
 const cards=[];
 for(const c of P.channels){
  if(c.kind!==kind||(f.grp&&f.grp!=='all'&&c.grp!==f.grp))continue;
  const list=byCh.get(c.ch)||[];
  const cur=sumBy(list,r=>keyOf(r,f.unit));const itemTotal=[...cur.values()].reduce((s,v)=>s+v,0);
  if(!itemTotal&&!chQty(c,f))continue;
  const prevRank=rankMap(sumBy(cmpByCh.get(c.ch)||[],r=>keyOf(r,f.unit)));
  const top=ranked(cur).slice(0,topN).map(([key,qty],i)=>{const pr=prevRank.get(key)||null;return {key,qty,share:itemTotal?qty/itemTotal:0,rankMove:P.compare?(pr?pr-(i+1):'NEW'):null};});
  cards.push({ch:c.ch,name:c.name,grp:c.grp,note:c.note,qty:chQty(c,f),itemTotal,noitem:c.noitem,last:c.last,top});
 }
 cards.sort((a,b)=>GROUPS.indexOf(a.grp)-GROUPS.indexOf(b.grp)||b.qty-a.qty);
 const lineTotals=ranked(sumBy(rows.filter(r=>!r.line.startsWith('(미연결)')),r=>r.line)).slice(0,cols).map(([k])=>k);
 const matrix=cards.filter(c=>c.itemTotal).map(c=>{const m=sumBy(byCh.get(c.ch)||[],r=>r.line);return {ch:c.ch,name:c.name,grp:c.grp,total:c.itemTotal,cells:lineTotals.map(l=>({line:l,qty:m.get(l)||0,share:c.itemTotal?(m.get(l)||0)/c.itemTotal:0}))};});
 return {cards,cols:lineTotals,matrix};
}

// ③ 품목 상세: 라인 하나의 색상 × 채널, 주별 추이, 재고·소진 예상
function lines(P,f){
 const m=sumBy(P.items.filter(i=>(!f.brand||f.brand==='all'||i.brand===f.brand)&&!i.line.startsWith('(미연결)')&&(f.goods||!isGoods(i))),r=>r.line);
 return ranked(m).map(([line,qty])=>({line,qty}));
}
const OUTFLOW=r=>r.kind==='order'||r.kind==='free'||(r.kind==='consumer'&&(r.grp==='국내 온라인'||r.grp==='공구·라이브'));
function detail(P,line,f){
 if(!line)return null;
 const all=P.items.filter(i=>i.line===line);
 const kinds=KINDS.map(k=>({kind:k,label:KIND_LABEL[k],qty:all.filter(i=>i.kind===k).reduce((s,i)=>s+i.qty,0)}));
 const kind=f.kind||'consumer';
 const rows=all.filter(i=>pass(i,{...f,kind,brand:'all'},P));
 const colors=ranked(sumBy(rows,r=>r.color||'(단일)')).map(([c])=>c);
 const chs=ranked(sumBy(rows,r=>r.ch)).map(([ch])=>ch);
 const cell=new Map();for(const r of rows){const k=(r.color||'(단일)')+'|'+r.ch;cell.set(k,(cell.get(k)||0)+r.qty);}
 const chTotal=new Map(chs.map(ch=>[ch,rows.filter(r=>r.ch===ch).reduce((s,r)=>s+r.qty,0)]));
 const table=colors.map(color=>({color,total:chs.reduce((s,ch)=>s+(cell.get(color+'|'+ch)||0),0),cells:chs.map(ch=>({ch,qty:cell.get(color+'|'+ch)||0}))}));
 const topColor=new Map(chs.map(ch=>[ch,colors.reduce((b,c)=>(cell.get(c+'|'+ch)||0)>(cell.get(b+'|'+ch)||0)?c:b,colors[0])]));
 // 주별(묶음별, 고른 수량 종류)
 const w=P.weekly.filter(x=>x.line===line&&x.kind===kind);
 const weeks=[...new Set(w.map(x=>x.w))].sort();
 const grps=GROUPS.filter(g=>w.some(x=>x.grp===g));
 const weekly={weeks,rows:grps.map(g=>({grp:g,vals:weeks.map(wk=>w.filter(x=>x.grp===g&&x.w===wk).reduce((s,x)=>s+x.qty,0))}))};
 // 소진 예상: 파스토 가용 재고 ÷ 최근 4주 주평균 '우리 창고 출고'(국내 온라인·공구 판매 + 거래처 발주 + 무상 출고)
 const stockRows=P.stock.filter(s=>s.line===line);
 const stock=stockRows.reduce((s,x)=>s+x.qty,0);
 // 기간 끝에서 4주(기간이 짧으면 기간 전체). 주 단위 자료라 시작은 그 주 월요일로 맞춘다.
 let perWeek=null;
 if(P.range&&days(P.range.start,P.range.end)>=6){
  const from=mondayOf(addDays(P.range.end,-27)>P.range.start?addDays(P.range.end,-27):P.range.start);
  const n=Math.max(1,Math.round((days(from,P.range.end)+1)/7));
  perWeek=P.weekly.filter(x=>x.line===line&&OUTFLOW(x)&&x.w>=from).reduce((s,x)=>s+x.qty,0)/n;
 }
 const weeksLeft=perWeek>0?stock/perWeek:null;
 const stockByColor=stockRows.map(s=>({color:s.color||'(단일)',qty:s.qty})).sort((a,b)=>b.qty-a.qty);
 return {line,kinds,colors,chs:chs.map(ch=>({ch,name:P.info(kind,ch).name,total:chTotal.get(ch)})),table,topColor,weekly,stock,stockByColor,perWeek,weeksLeft,cat:all[0]?.cat||''};
}
function mondayOf(s){const d=parse(s);const k=(d.getDay()+6)%7;d.setDate(d.getDate()-k);return iso(d);}

// 자료·연결 탭: 채널 전체(제외 포함)
function channelTable(P){
 return GROUPS.map(g=>({grp:g,rows:P.channels.filter(c=>c.grp===g).sort((a,b)=>KINDS.concat('excluded').indexOf(a.kind)-KINDS.concat('excluded').indexOf(b.kind)||b.qty-a.qty)}))
  .filter(x=>x.rows.length);
}

function exportSheets(P,f,{tab,line}={}){
 const s=summary(P,f),b=best(P,f),out={};
 const head=[`기간 ${P.range?.start}~${P.range?.end}`,P.compare?`비교 ${P.compare.start}~${P.compare.end}`:'비교 없음',`수량 종류 ${KIND_LABEL[f.kind||'consumer']}`,`묶음 ${f.grp==='all'||!f.grp?'전체':f.grp}`,`브랜드 ${f.brand==='all'||!f.brand?'전체':f.brand}`,f.goods?'부자재·굿즈 포함':'부자재·굿즈 제외'];
 out['요약']=[head,[],['구분','수량','비교 기간','증감률'],...s.cards.map(c=>[c.label,c.qty,c.cmpQty,c.change==null?'':Math.round(c.change*1000)/10+'%'])];
 out['품목 순위']=[head,[],['순위',f.unit==='color'?'제품 라인 · 색상':'제품 라인','수량','비중','비교 기간','증감률','순위 변화','팔린 채널 수','연결'],
  ...s.top.map(t=>[t.rank,t.key,t.qty,Math.round(t.share*1000)/10+'%',t.cmpQty,t.change==null?'':Math.round(t.change*1000)/10+'%',t.rankMove??'',t.channels,t.mapped?'연결':'미연결'])];
 out['채널별 베스트']=[head,[],['묶음','채널','채널 수량','순위','품목','수량','채널 안 비중','순위 변화'],...b.cards.flatMap(c=>c.top.length?c.top.map((t,i)=>[c.grp,c.name,c.qty,i+1,t.key,t.qty,Math.round(t.share*1000)/10+'%',t.rankMove??'']):[[c.grp,c.name,c.qty,'',NO_ITEM,'','','']])];
 out['채널×라인']=[head,[],['묶음','채널',...b.cols],...b.matrix.map(r=>[r.grp,r.name,...r.cells.map(c=>c.qty)])];
 if(line){const d=detail(P,line,f);if(d)out['품목 상세']=[[...head,`제품 라인 ${line}`],[],['색상',...d.chs.map(c=>c.name),'합계'],...d.table.map(r=>[r.color,...r.cells.map(c=>c.qty),r.total])];}
 const g=s.goods;
 if(g.list.length)out['부자재·굿즈']=[head,[],['묶음','품목','소비자 판매','거래처 발주','무상 출고','합계'],...g.list.map(o=>[o.grp,o.name,o.consumer,o.order,o.free,o.total])];
 out['채널 목록']=[['묶음','채널','수량 종류','기간 수량','미연결 수량','품목 구분 없음','처음 자료일','마지막 자료일','메모'],...P.channels.map(c=>[c.grp,c.name,KIND_LABEL[c.kind],c.qty,c.nomap,c.noitem,c.first,c.last,c.note])];
 out['미연결 코드']=[['자료','채널','상품코드','상품명(원본)','추정 라인','수량'],...P.unmapped.map(u=>[SRC_LABEL[u.src]||u.src,P.info(u.kind,u.ch).name,u.code,u.raw,u.line,Number(u.qty)])];
 return out;
}

return {GOODS,isGoods,goodsList,SRC_LABEL,kst,KINDS,KIND_LABEL,GROUPS,PRESETS,COMPARES,NO_ITEM,range,compareRange,validDate,prepare,summary,best,lines,detail,sources,channelTable,exportSheets,int,pct,monthList,mondayOf,addDays};
});
