'use strict';
// 글로벌 B2C 파일 넣기의 계산 부분(네트워크·DB 없음). Shopify 주문 내보내기(CSV·ZIP)와 TikTok Shop 주문 CSV를
// 자동 업데이트와 같은 공통 주문 모양으로 바꾼다. 규칙은 ERP(BG-erpsystem lib/channel-sales source·normalize·adapters)의
// 파일 업로드와 같게 옮겼다. 구매자 이름·주소·이메일·전화·메모 열은 읽지 않는다.
const zlib=require('node:zlib');
const C=require('./b2c-sync-core.cjs');

// ── 셀 ────────────────────────────────────────────────────
function clean(v){if(v===null||v===undefined)return null;const s=String(v).replace(/\t/g,'').trim();return s===''||s==='/'?null:s;}
function required(v,code='MISSING_VALUE'){const s=clean(v);if(s===null)throw Error(code);return s;}
function count(v){const s=required(v,'MISSING_QUANTITY').replaceAll(',','');if(!/^\d+$/.test(s))throw Error('INVALID_QUANTITY');const n=Number(s);if(!Number.isSafeInteger(n))throw Error('INVALID_QUANTITY');return n;}
const cents=v=>C.toCents(required(v,'MISSING_AMOUNT'));
const optionalCents=v=>clean(v)===null?null:cents(v);
function sourceId(v){const s=required(v,'MISSING_ID');if(!/^\d{1,30}$/.test(s))throw Error('INVALID_ID');return s;}
function headerIndex(headers,names){
 const h=headers.map(x=>String(x??'').replace(/^﻿/,'').replace(/\t/g,'').trim()),out={};
 for(const n of names){const i=h.indexOf(n);if(i<0)throw Error('MISSING_COLUMN:'+n);if(h.indexOf(n,i+1)>=0)throw Error('DUPLICATE_COLUMN:'+n);out[n]=i;}
 return out;
}
// 따옴표 안의 쉼표·줄바꿈을 보존하는 CSV 파서.
function parseCsv(text){
 const rows=[];let row=[],value='',quoted=false;
 text=String(text).replace(/^﻿/,'');
 for(let i=0;i<text.length;i++){const c=text[i];
  if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
  else if(c===','&&!quoted){row.push(value);value='';}
  else if(c==='\n'&&!quoted){row.push(value.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);row=[];value='';}
  else value+=c;}
 if(quoted)throw Error('CSV_UNCLOSED_QUOTE');
 if(value||row.length){row.push(value.replace(/\r$/,''));if(row.some(Boolean))rows.push(row);}
 return rows;
}

// ── ZIP(Shopify 내보내기: CSV 한 개) ──────────────────────
const MAX_CSV=64*1024*1024,MAX_ROWS=200000,MAX_ORDERS=50000;
function unzipSingleCsv(buf){
 let eocd=-1;for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--)if(buf.readUInt32LE(i)===0x06054b50){eocd=i;break;}
 if(eocd<0)throw Error('ZIP_INVALID');
 const n=buf.readUInt16LE(eocd+10);let at=buf.readUInt32LE(eocd+16);const csv=[];
 if(n>100)throw Error('ZIP_TOO_MANY_FILES');
 for(let k=0;k<n;k++){
  if(at+46>buf.length||buf.readUInt32LE(at)!==0x02014b50)throw Error('ZIP_INVALID');
  const method=buf.readUInt16LE(at+10),nl=buf.readUInt16LE(at+28),el=buf.readUInt16LE(at+30),cl=buf.readUInt16LE(at+32);
  let size=buf.readUInt32LE(at+20),full=buf.readUInt32LE(at+24),local=buf.readUInt32LE(at+42);
  // ZIP64(Shopify 내보내기가 씀): 0xFFFFFFFF인 값은 추가 칸(0x0001)에 압축 전·압축 후·로컬 위치 순서로 8바이트씩 들어 있다.
  if(full===0xFFFFFFFF||size===0xFFFFFFFF||local===0xFFFFFFFF){
   const ex=buf.subarray(at+46+nl,at+46+nl+el);let z=null;
   for(let p=0;p+4<=ex.length;p+=4+ex.readUInt16LE(p+2))if(ex.readUInt16LE(p)===1){z=ex.subarray(p+4,p+4+ex.readUInt16LE(p+2));break;}
   if(!z)throw Error('ZIP_INVALID');
   let q=0;const next=()=>{if(q+8>z.length)throw Error('ZIP_INVALID');const v=Number(z.readBigUInt64LE(q));q+=8;return v;};
   if(full===0xFFFFFFFF)full=next();if(size===0xFFFFFFFF)size=next();if(local===0xFFFFFFFF)local=next();
  }
  const name=buf.toString('utf8',at+46,at+46+nl);at+=46+nl+el+cl;
  if(name.endsWith('/')||name.startsWith('__MACOSX/')||!name.toLowerCase().endsWith('.csv'))continue;
  csv.push({method,size,full,local});
 }
 if(csv.length!==1)throw Error('ZIP_NEEDS_ONE_CSV');
 const e=csv[0];if(e.full>MAX_CSV)throw Error('CSV_TOO_LARGE');
 if(buf.readUInt32LE(e.local)!==0x04034b50)throw Error('ZIP_INVALID');
 const start=e.local+30+buf.readUInt16LE(e.local+26)+buf.readUInt16LE(e.local+28),data=buf.subarray(start,start+e.size);
 if(e.method===0)return Buffer.from(data);
 if(e.method===8)return zlib.inflateRawSync(data,{maxOutputLength:MAX_CSV});
 throw Error('ZIP_UNSUPPORTED_METHOD');
}
function decodeUtf8(buf){try{return new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch(_){throw Error('NOT_UTF8');}}
// 파일 이름·내용으로 CSV 표를 얻는다.
function readRows(fileName,buf){
 const lower=String(fileName).toLowerCase();
 const text=lower.endsWith('.zip')?decodeUtf8(unzipSingleCsv(buf)):lower.endsWith('.csv')?decodeUtf8(buf):null;
 if(text===null)throw Error('NEEDS_CSV_OR_ZIP');
 const rows=parseCsv(text);if(rows.length>MAX_ROWS+1)throw Error('TOO_MANY_ROWS');
 return rows;
}

// ── Shopify 주문 내보내기 ─────────────────────────────────
const SHOPIFY_COLS=['Name','Financial Status','Fulfillment Status','Currency','Subtotal','Shipping','Taxes','Total','Discount Amount','Created at','Lineitem quantity','Lineitem name','Lineitem price','Lineitem sku','Cancelled at','Refunded Amount','Id','Source','Lineitem discount'];
// "2026-10-21 10:00:00 -0700" → ISO.
function shopifyInstant(v){
 const m=/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-])(\d{2})(\d{2})$/.exec(String(v).trim());if(!m)throw Error('INVALID_SOURCE_TIME');
 const out=`${m[1]}T${m[2]}${m[3]}${m[4]}:${m[5]}`;if(!Number.isFinite(Date.parse(out)))throw Error('INVALID_SOURCE_TIME');return out;
}
// 여러 행(품목)이 한 주문이다. 주문 값은 첫 행에만 있고, 다음 행은 Total이 비어 있어야 한다.
function parseShopifyRows(rows){
 if(rows.length<2)throw Error('EMPTY_EXPORT');
 const c=headerIndex(rows[0],SHOPIFY_COLS),orders=[],byName=new Map();
 for(let i=1;i<rows.length;i++){
  const r=rows[i];if(r.every(v=>clean(v)===null))continue;
  const name=required(r[c.Name],'MISSING_ORDER_NAME');let o=byName.get(name);
  if(!o){
   if(clean(r[c.Total])===null||clean(r[c.Id])===null)throw Error('ORDER_HEADER_MISSING');
   if(required(r[c.Currency],'MISSING_CURRENCY')!=='USD')throw Error('UNSUPPORTED_CURRENCY');
   const createdAt=required(r[c['Created at']],'MISSING_TIME'),cancelledAt=clean(r[c['Cancelled at']]);
   if(cancelledAt!==null)shopifyInstant(cancelledAt);
   o={name,orderedAt:shopifyInstant(createdAt),cancelledAt,financialStatus:required(r[c['Financial Status']],'MISSING_STATUS'),
    subtotal:cents(r[c.Subtotal]),shipping:cents(r[c.Shipping]),tax:cents(r[c.Taxes]),refunded:optionalCents(r[c['Refunded Amount']])??0n,lines:[]};
   byName.set(name,o);orders.push(o);
  }else if(clean(r[c.Total])!==null||shopifyInstant(required(r[c['Created at']],'MISSING_TIME'))!==o.orderedAt)throw Error('ORDER_LEVEL_MISMATCH');
  o.lines.push({sku:clean(r[c['Lineitem sku']]),name:required(r[c['Lineitem name']],'MISSING_PRODUCT'),quantity:count(r[c['Lineitem quantity']]),
   price:cents(r[c['Lineitem price']]),discount:optionalCents(r[c['Lineitem discount']])??0n});
 }
 return orders;
}
// 주문 Subtotal을 품목 (단가×수량−품목 할인) 비율로 나눈다. 환불은 첫 품목에, voided는 취소.
function normalizeShopifyOrder(o){
 if(!o.lines.length)throw Error('EMPTY_ORDER');
 const orderedAt=new Date(o.orderedAt).toISOString();
 const gross=o.lines.map(l=>l.price*BigInt(l.quantity)),net=C.allocate(o.subtotal,gross.map((g,k)=>g-o.lines[k].discount));
 return {channel:'SHOPIFY',externalOrderNumber:o.name,orderedAt,salesOn:C.pacificDay(orderedAt),orderStatusText:o.financialStatus,
  isCanceled:o.cancelledAt!==null||o.financialStatus==='voided',shipping:o.shipping,tax:o.tax,
  lines:o.lines.map((l,k)=>({sku:l.sku,name:l.name,quantity:l.quantity,gross:gross[k],discount:gross[k]-net[k],net:net[k],refund:k===0?o.refunded:0n,isCanceled:false,extra:{}}))};
}

// ── TikTok Shop 주문(All order) ───────────────────────────
const TIKTOK_COLS=['Order ID','Order Status','Order Substatus','Cancelation/Return Type','SKU ID','Seller SKU','Product Name','Quantity','SKU Subtotal Before Discount','SKU Platform Discount','SKU Seller Discount','SKU Subtotal After Discount','Shipping Fee After Discount','Taxes','Order Amount','Order Refund Amount','Created Time','Cancelled Time'];
// "09/28/2026 5:32:30 PM"(이미 미국 서부 현지 시각) → "YYYY-MM-DDTHH:MM:SS".
function usTime(v){
 const m=/^(\d{2})\/(\d{2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/.exec(required(v,'MISSING_TIME'));if(!m)throw Error('INVALID_SOURCE_TIME');
 const h12=Number(m[4]);if(h12<1||h12>12||Number(m[5])>59||Number(m[6])>59)throw Error('INVALID_SOURCE_TIME');
 const h=h12%12+(m[7]==='PM'?12:0);
 return `${C.validDay(`${m[3]}-${m[1]}-${m[2]}`)}T${String(h).padStart(2,'0')}:${m[5]}:${m[6]}`;
}
const optionalUsTime=v=>clean(v)===null?null:usTime(v);
const ORDER_LEVEL=['status','created','shipping','tax','amount'];
function parseTiktokRows(rows){
 if(!rows.length)throw Error('EMPTY_REPORT');
 const c=headerIndex(rows[0],TIKTOK_COLS),get=(r,n)=>r[c[n]],orders=new Map(),keys=new Set();
 rows.slice(1).forEach((r,i)=>{
  if(i===0&&!/^\d+$/.test(clean(get(r,'Order ID'))??''))return; // 선택적 설명 행
  const orderId=sourceId(get(r,'Order ID')),skuId=sourceId(get(r,'SKU ID')),key=orderId+':'+skuId;
  if(keys.has(key))throw Error('DUPLICATE_SOURCE_KEY');keys.add(key);
  const head={status:required(get(r,'Order Status'),'MISSING_STATUS'),created:usTime(get(r,'Created Time')),shipping:cents(get(r,'Shipping Fee After Discount')),tax:cents(get(r,'Taxes')),amount:cents(get(r,'Order Amount'))};
  let o=orders.get(orderId);
  if(o){for(const f of ORDER_LEVEL)if(o[f]!==head[f])throw Error('ORDER_LEVEL_MISMATCH:'+f);}
  else orders.set(orderId,o={orderId,...head,lines:[]});
  // Order Refund Amount는 품목 단위 값이다. 빈칸은 환불 없음(0). (ERP 어댑터 규칙)
  o.lines.push({skuId,sellerSku:clean(get(r,'Seller SKU')),name:required(get(r,'Product Name'),'MISSING_PRODUCT'),quantity:count(get(r,'Quantity')),
   cancelled:optionalUsTime(get(r,'Cancelled Time')),refund:optionalCents(get(r,'Order Refund Amount'))??0n,
   before:cents(get(r,'SKU Subtotal Before Discount')),platform:cents(get(r,'SKU Platform Discount')),seller:cents(get(r,'SKU Seller Discount')),after:cents(get(r,'SKU Subtotal After Discount'))});
 });
 if(!orders.size)throw Error('EMPTY_REPORT');
 return [...orders.values()];
}
function normalizeTiktokOrder(o){
 return {channel:'TIKTOK',externalOrderNumber:o.orderId,orderedAt:C.pacificLocalToInstant(o.created),salesOn:o.created.slice(0,10),orderStatusText:o.status,
  isCanceled:o.status==='Canceled',shipping:o.shipping,tax:o.tax,
  lines:o.lines.map(l=>({sku:l.sellerSku,name:l.name,quantity:l.quantity,gross:l.before,discount:l.seller+l.platform,net:l.after,refund:l.refund,isCanceled:l.cancelled!==null,extra:{sku_id:l.skuId}}))};
}

// ── 파일 → 공통 주문 ──────────────────────────────────────
// 머리글로 채널을 알아낸다.
function detectChannel(rows){
 const h=new Set((rows[0]||[]).map(x=>String(x??'').replace(/^﻿/,'').replace(/\t/g,'').trim()));
 if(h.has('Lineitem name')&&h.has('Financial Status'))return 'SHOPIFY';
 if(h.has('Order ID')&&h.has('SKU Subtotal After Discount'))return 'TIKTOK';
 throw Error('UNKNOWN_FILE');
}
function normalizeFile(rows){
 const channel=detectChannel(rows);
 const raw=channel==='SHOPIFY'?parseShopifyRows(rows):parseTiktokRows(rows);
 const orders=[],errors=[];
 for(const o of raw){try{orders.push(channel==='SHOPIFY'?normalizeShopifyOrder(o):normalizeTiktokOrder(o));}catch(e){errors.push({code:String(e.message).split(':')[0],orderRef:o.name||o.orderId});}}
 return {channel,orders,errors};
}
// 넣기 전 확인: 주문 수·품목 수 한도, 기간 밖 주문, 중복 주문번호.
function checkOrders(orders,start,end){
 C.validDay(start);C.validDay(end);if(start>end)throw Error('INVALID_RANGE');
 // DB에는 묶음(150건)으로 나눠 보내므로 파일 전체 한도는 넉넉히 둔다. 한 주문 품목은 DB 한도(100) 그대로.
 if(!orders.length||orders.length>MAX_ORDERS||orders.some(o=>o.lines.length>100))throw Error('ORDER_COUNT');
 const days=orders.filter(o=>o.salesOn<start||o.salesOn>end).map(o=>o.salesOn).sort();
 if(days.length)throw Error(`OUTSIDE_RANGE:${days.length}건(${days[0]}~${days[days.length-1]})`);
 if(new Set(orders.map(o=>o.externalOrderNumber)).size!==orders.length)throw Error('DUPLICATE_ORDER');
}
// 날짜별 주문·취소·순매출(취소 안 된 주문의 취소 안 된 품목 net 합). 시험 실행 요약용.
function dailySummary(orders){
 const byDay={};
 for(const o of orders){const d=byDay[o.salesOn]??={orders:0,canceled:0,netCents:0n};d.orders++;
  if(o.isCanceled)d.canceled++;else for(const l of o.lines)if(!l.isCanceled&&l.net!==null)d.netCents+=l.net;}
 return Object.fromEntries(Object.entries(byDay).sort().map(([k,v])=>[k,{orders:v.orders,canceled:v.canceled,net:C.decimalFromCents(v.netCents)}]));
}

module.exports={parseCsv,unzipSingleCsv,readRows,detectChannel,parseShopifyRows,normalizeShopifyOrder,parseTiktokRows,normalizeTiktokOrder,
 normalizeFile,checkOrders,dailySummary,shopifyInstant,usTime,SHOPIFY_COLS,TIKTOK_COLS};
