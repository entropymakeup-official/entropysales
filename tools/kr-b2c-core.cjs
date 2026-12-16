'use strict';
// 국내 B2C: 이지어드민 '확장주문검색' 다운로드(다운로드항목6, 상품 단위)를 읽어 운영 DB 적재용 행으로 바꾼다(순수 함수).
// 다운로드 파일은 같은 화면에서도 HTML 표(.xls 이름)와 실제 엑셀(OLE2, cp949) 두 가지로 온다. 둘 다 SheetJS로 읽는다.
// 수령자 이름·주소·전화 같은 개인정보 열은 이 양식에 없다. 있어도 아래 COLS에 없는 열은 버린다.
const crypto=require('node:crypto');

// 원본 열 이름 → 적재 필드. 하나라도 없으면 다른 양식으로 보고 멈춘다.
const COLS={
 '관리번호':'manage_no','상품관리번호':'product_manage_no','판매처코드':'seller_code','판매처':'seller_name','주문번호':'order_number',
 '주문상세번호':'order_detail_number','상태':'status_text','CS':'cs_text','사은품여부':'is_gift','상품코드':'product_code','바코드':'barcode',
 '상품명':'product_name','옵션명':'option_name','주문수량':'order_qty','상품수량':'product_qty','상품별판매금액':'sale_amount',
 '상품별정산금액':'settle_amount','환불액':'refund_amount','주문일':'ordered_on','발주일':'collected_on','배송일':'shipped_at',
 '취소일':'canceled_on','교환일':'exchanged_on','주문타입':'order_type',
};
const INT_FIELDS=['order_qty','product_qty','sale_amount','settle_amount','refund_amount'];
// 이지어드민 시스템 최대값(2,147,483,647) 같은 이상값을 막는다. 상품행 하나가 1억 원을 넘고 개당 금액도 10만 원을 넘으면 오류로 본다.
// 개당 금액 조건: 개당 금액이 평범한 진짜 대량 주문(예: 2025-10 B2B 기획세트 대량 주문)은 1억을 넘어도 넣는다.
const MAX_LINE_AMOUNT=100000000;
const MAX_UNIT_AMOUNT=100000;
const isAbnormalAmount=(v,qty)=>Math.abs(v)>MAX_LINE_AMOUNT&&Math.abs(v)/Math.max(Math.abs(qty),1)>MAX_UNIT_AMOUNT;

function readSheet(buf,XLSX=require('xlsx')){
 if(!Buffer.isBuffer(buf)||!buf.length)throw new Error('EMPTY_FILE');
 let wb;
 if(buf.slice(0,8).toString('hex')==='d0cf11e0a1b11ae1')wb=XLSX.read(buf,{type:'buffer',raw:false,codepage:949});
 else{
  const text=buf.toString('utf8');const i=text.search(/<table/i);
  if(i<0)throw new Error('UNKNOWN_FORMAT');
  wb=XLSX.read(text.slice(i),{type:'string',raw:true});
 }
 const ws=wb.Sheets[wb.SheetNames[0]];
 return XLSX.utils.sheet_to_json(ws,{header:1,raw:false,defval:''});
}

const clean=v=>String(v??'').replace(/ /g,' ').trim();
function toInt(v){const s=clean(v).replace(/,/g,'');if(s==='')return 0;if(!/^-?\d+$/.test(s))return NaN;return Number(s);}
function toDate(v){const s=clean(v);if(s==='')return null;const m=/^(\d{4}-\d{2}-\d{2})(?:\s.*)?$/.exec(s);return m?m[1]:undefined;}
// 배송일은 '2026-11-27 16:43:06' 또는 미배송이면 '3 일 지연' 같은 글자다. 날짜·시각이 아니면 비운다(배송 전).
function toShipped(v){const s=clean(v);const m=/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(s);if(m)return m[1]+' '+m[2];const d=/^(\d{4}-\d{2}-\d{2})$/.exec(s);return d?d[1]+' 00:00:00':null;}

// rows: readSheet 결과(첫 행 = 머리글). 반환: {lines, errors, skipped, sellers}
// 주문일이 빈 행(시딩·CS재발송·재고이동·공구 등 이지어드민에 직접 등록한 주문)은 발주일을 주문일로 쓰고 ordered_on_from_collected로 표시한다.
// skipAbnormal: 이상 금액 행(1억 원·개당 10만 원 초과)과 상품 없는 주문 머리 행을 오류 대신 skipped로 빼고 나머지를 넣는다(명시적으로 고른 경우만).
function normalize(rows,{skipAbnormal=false}={}){
 if(!Array.isArray(rows)||!rows.length)throw new Error('EMPTY_FILE');
 const head=rows[0].map(clean);
 const idx={};for(const [k,f] of Object.entries(COLS)){const i=head.indexOf(k);if(i<0)throw new Error('MISSING_COLUMN:'+k);idx[f]=i;}
 const lines=[],errors=[],skipped=[],seen=new Set();
 for(let r=1;r<rows.length;r++){
  const row=rows[r];if(!row||row.every(c=>clean(c)===''))continue;
  const g=f=>clean(row[idx[f]]);
  const err=msg=>errors.push({row:r+1,manage_no:g('manage_no'),message:msg});
  const l={manage_no:g('manage_no'),product_manage_no:g('product_manage_no'),seller_code:g('seller_code'),seller_name:g('seller_name'),
   order_number:g('order_number'),order_detail_number:g('order_detail_number'),status_text:g('status_text'),cs_text:g('cs_text'),
   is_gift:g('is_gift')==='1',product_code:g('product_code'),barcode:g('barcode'),product_name:g('product_name'),option_name:g('option_name'),
   order_type:g('order_type'),ordered_on:toDate(row[idx.ordered_on]),collected_on:toDate(row[idx.collected_on]),shipped_at:toShipped(row[idx.shipped_at]),
   canceled_on:toDate(row[idx.canceled_on]),exchanged_on:toDate(row[idx.exchanged_on])};
  for(const f of INT_FIELDS)l[f]=toInt(row[idx[f]]);
  // 상품이 하나도 연결되지 않은 주문 머리 행(상품관리번호·상품명 모두 빈 행, 예: 올리브영 셀아웃 2026-05). 이지어드민 '상품개수'에도 안 잡힌다.
  if(skipAbnormal&&l.product_manage_no===''&&l.product_name===''&&/^\d{1,12}$/.test(l.manage_no)){skipped.push({row:r+1,manage_no:l.manage_no,product_manage_no:'',seller_name:l.seller_name,sale_amount:0,reason:'상품 없는 주문'});continue;}
  if(!/^\d{1,12}$/.test(l.manage_no)||!/^\d{1,12}$/.test(l.product_manage_no)){err('관리번호·상품관리번호');continue;}
  if(!/^\d{1,10}$/.test(l.seller_code)||!l.seller_name){err('판매처코드·판매처');continue;}
  if(!l.order_number||!l.status_text){err('주문번호·상태');continue;}
  if(l.ordered_on===null&&l.collected_on){l.ordered_on=l.collected_on;l.ordered_on_from_collected=true;}
  if(!l.ordered_on||!l.collected_on){err('주문일·발주일');continue;}
  if(l.canceled_on===undefined||l.exchanged_on===undefined){err('취소일·교환일 형식');continue;}
  if(INT_FIELDS.some(f=>!Number.isFinite(l[f]))){err('수량·금액 형식');continue;}
  if([l.sale_amount,l.settle_amount,l.refund_amount].some(v=>isAbnormalAmount(v,l.product_qty))){
   if(skipAbnormal){skipped.push({row:r+1,manage_no:l.manage_no,product_manage_no:l.product_manage_no,seller_name:l.seller_name,sale_amount:l.sale_amount,reason:'이상 금액'});continue;}
   err('금액 이상값(1억 원·개당 10만 원 초과)');continue;
  }
  const key=l.manage_no+'/'+l.product_manage_no;
  if(seen.has(key)){err('같은 관리번호·상품관리번호 중복');continue;}
  seen.add(key);lines.push(l);
 }
 const sellers={};for(const l of lines)sellers[l.seller_code]=l.seller_name;
 return {lines,errors,skipped,sellers};
}

// 기간 검사: 발주일 기준 다운로드면 모든 행의 발주일이 기간 안이어야 한다.
function checkCoverage(lines,{basis,start,end}){
 if(!['collected','shipped'].includes(basis))throw new Error('BASIS');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start||'')||!/^\d{4}-\d{2}-\d{2}$/.test(end||'')||start>end)throw new Error('RANGE');
 const out=lines.filter(l=>{const d=basis==='collected'?l.collected_on:(l.shipped_at||'').slice(0,10);return !(d>=start&&d<=end);});
 return out.map(l=>l.manage_no+'/'+l.product_manage_no);
}

const sha256=buf=>crypto.createHash('sha256').update(buf).digest('hex');
// 한 번에 보내는 행 수를 나눈다. 묶음마다 원본 해시 + 묶음 번호로 다시 보내도 한 번만 반영된다.
function planChunks({lines,fileSha,fileName,basis,start,end,size=1500}){
 const total=Math.max(1,Math.ceil(lines.length/size)),out=[];
 for(let i=0;i<total;i++)out.push({source_file_name:fileName,source_sha256:fileSha,chunk_no:i+1,chunk_count:total,basis,coverage_start_on:start,coverage_end_on:end,lines:lines.slice(i*size,(i+1)*size)});
 return out;
}

function summary(lines){
 const by={};
 for(const l of lines){const s=by[l.seller_name]||(by[l.seller_name]={rows:0,sale:0,canceled:0});s.rows++;if(/취소/.test(l.cs_text))s.canceled++;else s.sale+=l.sale_amount;}
 return by;
}

module.exports={COLS,readSheet,normalize,checkCoverage,planChunks,sha256,summary,toShipped,toDate,toInt};
