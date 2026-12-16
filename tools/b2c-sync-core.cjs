'use strict';
// 글로벌 B2C 자동 업데이트의 계산 부분(네트워크·파일 없음). 규칙은 ERP(BG-erpsystem lib/channel-sales)의
// 파일 업로드와 같게 옮겼다: 주문일=미국 서부(PT) 날짜, 매출=취소 안 된 품목의 (단가×수량−할인), 세금·배송 별도.
// 원본 구매자 이름·주소·이메일은 읽지 않는다.
const crypto=require('node:crypto');

// ── 날짜·금액 ─────────────────────────────────────────────
const TZ='America/Los_Angeles';
const dayFmt=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'});
const localFmt=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function pacificDay(instant){const t=typeof instant==='number'?instant:Date.parse(instant);if(!Number.isFinite(t))throw Error('INVALID_SOURCE_TIME');return dayFmt.format(t);}
function pacificLocal(t){const p=Object.fromEntries(localFmt.formatToParts(t).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;}
// PT 현지 시각 "YYYY-MM-DDTHH:MM:SS" → UTC ISO. 서머타임 종료 때 겹치는 시각은 앞(PDT)으로.
function pacificLocalToInstant(local){
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(local))throw Error('INVALID_SOURCE_TIME');
 for(const off of ['-07:00','-08:00']){const t=Date.parse(local+off);if(Number.isFinite(t)&&pacificLocal(t)===local)return new Date(t).toISOString();}
 throw Error('INVALID_SOURCE_TIME');
}
function validDay(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('INVALID_DAY');return v;}
function addDays(day,n){validDay(day);return new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);}
// 미국 서부 기준 마지막으로 끝난 날(어제).
const lastCompleteDay=nowMs=>addDays(pacificDay(nowMs),-1);
// PT 하루의 시작·끝 시각(UTC ISO). 끝은 다음날 0시 직전.
const pacificStart=day=>pacificLocalToInstant(day+'T00:00:00');
const pacificEnd=day=>new Date(Date.parse(pacificLocalToInstant(addDays(day,1)+'T00:00:00'))-1000).toISOString();

function toCents(input){
 let s=String(input).replaceAll(',','').trim(),neg=false;
 if(s.startsWith('-')){neg=true;s=s.slice(1);}
 if(s.startsWith('$'))s=s.slice(1);
 if(!/^\d+(?:\.\d{1,2})?$/.test(s))throw Error('AMOUNT_PRECISION');
 const [w,f='']=s.split('.');const v=BigInt(w)*100n+BigInt(f.padEnd(2,'0'));return neg?-v:v;
}
function decimalFromCents(c){const n=BigInt(c),a=n<0n?-n:n;return `${n<0n?'-':''}${a/100n}.${String(a%100n).padStart(2,'0')}`;}
const cOrNull=v=>v===null||v===undefined||String(v).trim()===''?null:toCents(v);
const sOrNull=v=>v===null?null:v.toString();
const sumOrNull=vs=>vs.every(v=>v===null)?null:vs.reduce((a,v)=>a+(v??0n),0n);
const sha256=s=>crypto.createHash('sha256').update(s).digest('hex');

// ── 셀 ────────────────────────────────────────────────────
function clean(v){if(v===null||v===undefined)return null;const s=String(v).replace(/\t/g,'').trim();return s===''||s==='/'?null:s;}
function required(v,code='MISSING_VALUE'){const s=clean(v);if(s===null)throw Error(code);return s;}
function count(v){const s=required(v,'MISSING_QUANTITY').replaceAll(',','');if(!/^\d+$/.test(s))throw Error('INVALID_QUANTITY');return Number(s);}
function headerIndex(headers,names){
 const h=headers.map(x=>String(x??'').replace(/^﻿/,'').trim()),out={};
 for(const n of names){const i=h.indexOf(n);if(i<0)throw Error('MISSING_COLUMN:'+n);out[n]=i;}
 return out;
}
// Amazon TSV는 따옴표를 특별 취급하지 않는다(상품명에 큰따옴표가 섞일 수 있다).
const parseTsv=text=>String(text).replace(/^﻿/,'').split('\n').map(l=>l.replace(/\r$/,'')).filter(l=>l.length>0).map(l=>l.split('\t'));

// ── Amazon 전체주문 리포트(GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL) ──
const AMAZON_COLS=['amazon-order-id','purchase-date','last-updated-date','order-status','sales-channel','product-name','sku','asin','item-status','quantity','currency','item-price','item-tax','shipping-price','item-promotion-discount','order-item-id'];
function amazonInstant(v){const s=required(v,'MISSING_TIME');if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)$/.test(s)||!Number.isFinite(Date.parse(s)))throw Error('INVALID_SOURCE_TIME');return s;}
function parseAmazonReport(text){
 const rows=parseTsv(text);if(!rows.length)return [];
 const c=headerIndex(rows[0],AMAZON_COLS),byKey=new Map();
 for(const r of rows.slice(1)){
  if(r.every(v=>clean(v)===null))continue;
  const cur=clean(r[c.currency]);if(cur!==null&&cur!=='USD')throw Error('UNSUPPORTED_CURRENCY');
  const l={orderId:required(r[c['amazon-order-id']],'MISSING_ID'),orderItemId:required(r[c['order-item-id']],'MISSING_ID'),purchasedAt:amazonInstant(r[c['purchase-date']]),
   lastUpdatedAt:amazonInstant(r[c['last-updated-date']]),orderStatus:required(r[c['order-status']],'MISSING_STATUS'),itemStatus:required(r[c['item-status']],'MISSING_STATUS'),
   salesChannel:required(r[c['sales-channel']],'MISSING_CHANNEL'),sku:clean(r[c.sku]),asin:clean(r[c.asin]),productName:clean(r[c['product-name']]),quantity:count(r[c.quantity]),
   itemPrice:cOrNull(r[c['item-price']]),itemTax:cOrNull(r[c['item-tax']]),shippingPrice:cOrNull(r[c['shipping-price']]),promo:cOrNull(r[c['item-promotion-discount']])};
  if(l.promo!==null&&l.promo<0n)throw Error('NEGATIVE_DISCOUNT');
  // 같은 (주문, 주문 항목)은 last-updated가 늦은 행이 이긴다.
  const k=l.orderId+'|'+l.orderItemId,prev=byKey.get(k);
  if(!prev||Date.parse(l.lastUpdatedAt)>=Date.parse(prev.lastUpdatedAt))byKey.set(k,l);
 }
 return [...byKey.values()];
}
// 판매 채널이 Amazon.com이 아닌 주문(다채널 풀필먼트 등)은 제외한다. 한 주문 안에서 채널이 섞이면 오류.
function normalizeAmazon(lines){
 const byOrder=new Map();for(const l of lines)(byOrder.get(l.orderId)??byOrder.set(l.orderId,[]).get(l.orderId)).push(l);
 const orders=[],errors=[];let excluded=0;
 for(const [id,ls] of byOrder){
  try{
   if(new Set(ls.map(l=>l.salesChannel)).size>1)throw Error('MIXED_SALES_CHANNEL');
   if(ls[0].salesChannel!=='Amazon.com'){excluded++;continue;}
   const rows=[...ls].sort((a,b)=>a.orderItemId.localeCompare(b.orderItemId));
   const orderedAt=new Date(Math.min(...rows.map(r=>Date.parse(r.purchasedAt)))).toISOString();
   orders.push({channel:'AMAZON',externalOrderNumber:id,orderedAt,salesOn:pacificDay(orderedAt),orderStatusText:rows[0].orderStatus,
    isCanceled:rows.some(r=>r.orderStatus==='Cancelled')||rows.every(r=>r.itemStatus==='Cancelled'),
    shipping:sumOrNull(rows.map(r=>r.shippingPrice)),tax:sumOrNull(rows.map(r=>r.itemTax)),
    lines:rows.map(r=>({sku:r.sku,name:r.productName,quantity:r.quantity,gross:r.itemPrice,discount:r.promo,net:r.itemPrice===null?null:r.itemPrice-(r.promo??0n),
     refund:null,isCanceled:r.itemStatus==='Cancelled',extra:r.asin?{asin:r.asin}:{}}))});
  }catch(e){errors.push({code:String(e.message).split(':')[0],orderRef:id});}
 }
 return {orders,errors,excluded};
}

// ── Shopify(Admin GraphQL 주문) ──────────────────────────
// 주문 Subtotal(할인 후, 배송·세금 제외)을 라인 (단가×수량−라인 할인) 비율로 나눈다(최대 잔여법). ERP 파일 적재와 같다.
function allocate(total,weights){
 const pos=weights.map(w=>w>0n?w:0n),sum=pos.reduce((a,w)=>a+w,0n);
 if(sum===0n)return weights.map((_,i)=>i===0?total:0n);
 const base=pos.map(w=>w*total/sum),rem=pos.map((w,i)=>w*total-base[i]*sum);
 let left=total-base.reduce((a,b)=>a+b,0n);
 const order=rem.map((r,i)=>[r,i]).sort((x,y)=>x[0]===y[0]?x[1]-y[1]:(y[0]>x[0]?1:-1));
 for(const [,i] of order){if(left<=0n)break;base[i]+=1n;left-=1n;}
 return base;
}
const money=set=>set&&set.shopMoney?set.shopMoney:null;
function shopifyAmount(set,label){const m=money(set);if(!m)return 0n;if(m.currencyCode&&m.currencyCode!=='USD')throw Error('UNSUPPORTED_CURRENCY:'+label);return toCents(m.amount);}
// GraphQL 주문 노드 → 공통 주문. 상태 글자는 파일 내보내기와 같은 소문자(paid, refunded …)로 맞춘다.
function normalizeShopifyNode(n){
 const items=(n.lineItems&&n.lineItems.nodes)||[];
 if(!items.length)throw Error('EMPTY_ORDER');
 const orderedAt=new Date(n.createdAt).toISOString(),status=String(n.displayFinancialStatus||'').toLowerCase();
 const gross=items.map(l=>shopifyAmount(l.originalUnitPriceSet,'price')*BigInt(l.quantity));
 const disc=items.map(l=>(l.discountAllocations||[]).reduce((a,d)=>a+shopifyAmount(d.allocatedAmountSet,'discount'),0n));
 const net=allocate(shopifyAmount(n.subtotalPriceSet,'subtotal'),gross.map((g,k)=>g-disc[k]));
 return {channel:'SHOPIFY',externalOrderNumber:n.name,orderedAt,salesOn:pacificDay(orderedAt),orderStatusText:status||'unknown',
  isCanceled:Boolean(n.cancelledAt)||status==='voided',shipping:shopifyAmount(n.totalShippingPriceSet,'shipping'),tax:shopifyAmount(n.totalTaxSet,'tax'),
  lines:items.map((l,k)=>({sku:l.sku||null,name:l.name||null,quantity:l.quantity,gross:gross[k],discount:gross[k]-net[k],net:net[k],
   refund:k===0?shopifyAmount(n.totalRefundedSet,'refund'):0n,isCanceled:false,extra:{}}))};
}
function normalizeShopify(nodes){
 const orders=[],errors=[];
 for(const n of nodes){try{orders.push(normalizeShopifyNode(n));}catch(e){errors.push({code:String(e.message).split(':')[0],orderRef:n&&n.name});}}
 return {orders,errors,excluded:0};
}

// ── DB로 보낼 묶음 ────────────────────────────────────────
const dec=v=>v===null||v===undefined?null:decimalFromCents(v);
function wireOrder(o){
 return {external_order_number:o.externalOrderNumber,ordered_at:o.orderedAt,sales_on:o.salesOn,order_status_text:String(o.orderStatusText).slice(0,100),is_canceled:o.isCanceled,
  shipping_amount:dec(o.shipping),tax_amount:dec(o.tax),
  lines:o.lines.map(l=>({external_sku:l.sku,product_name:l.name?String(l.name).slice(0,300):null,quantity:String(l.quantity),gross_amount:dec(l.gross),discount_amount:dec(l.discount),
   net_amount:dec(l.net),refund_amount:dec(l.refund),is_canceled:l.isCanceled,source_extra:l.extra}))};
}
// 미국 서부 날짜 단위로 자르고, 묶음 자료 기간을 이어 붙여 [start,end]를 빈틈없이 덮는다. 하루치는 한 묶음에 둔다.
// 주문이 없는 기간도 묶음으로 보내야 "그날 주문 0건"이 적재 기간으로 남는다.
function planChunks({channel,start,end,orders,label,maxOrders=150}){
 validDay(start);validDay(end);if(start>end)throw Error('INVALID_RANGE');
 const seen=new Set(),byDay=new Map();
 for(const o of orders){
  if(seen.has(o.externalOrderNumber))throw Error('DUPLICATE_ORDER:'+o.externalOrderNumber);seen.add(o.externalOrderNumber);
  if(o.salesOn<start||o.salesOn>end)continue; // 요청 기간 밖(리포트 경계) 주문은 이번에 넣지 않는다
  if(!o.lines.length||o.lines.length>100)throw Error('LINE_COUNT:'+o.externalOrderNumber);
  (byDay.get(o.salesOn)??byDay.set(o.salesOn,[]).get(o.salesOn)).push(o);
 }
 const groups=[];
 for(const day of [...byDay.keys()].sort()){
  const list=byDay.get(day),cur=groups[groups.length-1];
  if(cur&&cur.orders.length+list.length<=maxOrders)cur.orders.push(...list);else groups.push({first:day,orders:[...list]});
 }
 if(!groups.length)groups.push({first:start,orders:[]});
 return groups.map((g,i)=>{
  const from=i===0?start:g.first,to=i===groups.length-1?end:addDays(groups[i+1].first,-1);
  const wire=g.orders.sort((a,b)=>a.externalOrderNumber.localeCompare(b.externalOrderNumber)).map(wireOrder);
  return {channel,source_file_name:`${label} ${from}~${to} #${i+1}/${groups.length}`.slice(0,200),source_sha256:sha256(JSON.stringify([channel,from,to,wire])),
   coverage_start_on:from,coverage_end_on:to,orders:wire};
 });
}

// 이번에 받을 기간: 마지막 적재일 다음날과 (어제−lookback+1) 중 이른 날부터 어제까지. 너무 오래 꺼져 있었으면 maxBackfill일까지만.
function syncWindow({lastCovered,nowMs,lookbackDays=30,maxBackfillDays=90}){
 const end=lastCompleteDay(nowMs),recent=addDays(end,-(lookbackDays-1)),floor=addDays(end,-(maxBackfillDays-1));
 let start=recent;
 if(lastCovered){const next=addDays(lastCovered,1);if(next<start)start=next;}
 if(start<floor)start=floor;
 return {start,end};
}
// [start,end]를 최대 days일 단위 구간으로 나눈다(Amazon 리포트 한 번 30일 한도).
function splitRange(start,end,days=30){const out=[];for(let s=start;s<=end;s=addDays(s,days)){const e=addDays(s,days-1);out.push([s,e<end?e:end]);}return out;}

module.exports={pacificDay,pacificLocalToInstant,pacificStart,pacificEnd,addDays,lastCompleteDay,validDay,toCents,decimalFromCents,sha256,
 parseTsv,parseAmazonReport,normalizeAmazon,normalizeShopifyNode,normalizeShopify,allocate,wireOrder,planChunks,syncWindow,splitRange};
