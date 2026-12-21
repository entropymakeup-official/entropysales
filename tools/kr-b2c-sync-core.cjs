'use strict';
// 국내 B2C 자동 수집: 채널 API 응답 → kr_b2c_sync_ingest 행. 순수 함수만(네트워크·파일은 kr-b2c-sync.cjs).
// 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
// 개인정보(이름·주소·연락처·이메일·계좌)는 읽어도 행에 옮기지 않는다. 칸 목록은 sql/kr-b2c-sync.sql과 같아야 한다.
const F=require('./fassto-sync-core.cjs');
const KST=9*3600000,FIRST_DAY='2026-11-01';

const FIELDS={
 NAVER_ORDER:['product_order_id','order_id','product_order_status','claim_type','claim_status','product_id','seller_product_code','option_code',
  'ordered_at','paid_at','dispatched_at','delivered_at','decided_at','cancel_completed_at','return_completed_at',
  'quantity','unit_price','product_discount_amount','total_payment_amount','expected_settlement_amount','delivery_fee_amount'],
 NAVER_SETTLE:['product_order_id','order_id','product_order_type','settle_type','settle_basis_date','settle_expect_date','settle_complete_date',
  'pay_settle_amount','commission_amount','benefit_settle_amount','settle_amount'],
 CAFE24_ITEM:['order_item_code','order_id','order_status','claim_code','product_no','product_code','variant_code','payment_method','market_id','order_place_name',
  'order_date','payment_date','shipped_date','delivered_date','purchase_confirmation_date','cancel_date','refund_date','return_confirmed_date',
  'paid','canceled','quantity','product_price','option_price','additional_discount_price','coupon_discount_price','app_item_discount_amount','payment_amount','product_name'],
 CAFE24_ORDER:['order_id','market_id','order_date','payment_date','cancel_date','paid','canceled',
  'order_price_amount','shipping_fee','shipping_fee_discount_amount','coupon_shipping_fee_amount','points_spent_amount','credits_spent_amount','naver_point',
  'coupon_discount_price','membership_discount_amount','set_product_discount_amount','app_discount_amount','market_other_discount_amount','payment_amount'],
 FASSTO_OUT:['slip_no','ord_no','shop_name','sales_channel','out_div','work_status','parcel_name','ord_date','out_date','done_at','has_invoice'],
 FASSTO_ITEM:['slip_no','product_code','quantity'],
};

const s=v=>{if(v==null)return null;const t=String(v).trim();return t||null;};
function int(v){if(v==null||String(v).trim()==='')return null;const n=Number(v);if(!Number.isFinite(n))throw new Error('숫자 형식: '+v);return Math.round(n);}
const bool=v=>v===true||v==='T'?true:v===false||v==='F'?false:null;
const kstDay=ms=>new Date(ms+KST).toISOString().slice(0,10);
function addDays(day,n){const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);}
function validYmd(y,m,d){const iso=`${y}-${m}-${d}`;const dt=new Date(iso+'T00:00:00Z');return !Number.isNaN(dt.getTime())&&dt.toISOString().slice(0,10)===iso?iso:null;}

// 시각 → KST ISO(초 단위). 시간대가 있으면 변환, 없으면 KST로 본다.
function kstTs(v){
 const t=s(v);if(!t)return null;
 const okHms=(h,mi,se)=>+h<24&&+mi<60&&+se<60;
 // 숫자만: 14자리(초까지) 또는 12자리(분까지, 파스토 updTime)
 let m=/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(t);
 if(m){const se=m[6]||'00';if(!validYmd(m[1],m[2],m[3])||!okHms(m[4],m[5],se))throw new Error('시각 형식: '+t);return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${se}+09:00`;}
 m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
 if(!m||!validYmd(m[1],m[2],m[3])||!okHms(m[4],m[5],m[6]))throw new Error('시각 형식: '+t);
 if(!m[8])return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;
 const ms=Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[8].length===5?m[8].slice(0,3)+':'+m[8].slice(3):m[8]}`);
 if(!Number.isFinite(ms))throw new Error('시각 형식: '+t);
 return new Date(ms+KST).toISOString().slice(0,19)+'+09:00';
}
function day(v){
 const t=s(v);if(!t)return null;
 const m=/^(\d{4})-?(\d{2})-?(\d{2})/.exec(t);const iso=m&&validYmd(m[1],m[2],m[3]);
 if(!iso)throw new Error('날짜 형식: '+t);return iso;
}

function naverOrderRow(d){
 const po=d.productOrder||{},o=d.order||{},dl=d.delivery||{},rt=d.return||{},cc=d.cancel||{};
 const id=s(po.productOrderId);if(!id)throw new Error('상품주문번호가 없는 응답');
 // 취소·반품 완료일은 그 클레임이 완료(_DONE)일 때만 둔다. 거절(예: CANCEL_REJECT)된 클레임에도 날짜가 오는 경우가 있다(11월 대조).
 const claimOk=(obj,type,done)=>{const st=s(obj.claimStatus)||(po.claimType===type?s(po.claimStatus):null);return st==null||st.endsWith(done);};
 return {row_key:id,data:{product_order_id:id,order_id:s(o.orderId),product_order_status:s(po.productOrderStatus),claim_type:s(po.claimType),claim_status:s(po.claimStatus),
  product_id:s(po.productId),seller_product_code:s(po.sellerProductCode),option_code:s(po.optionCode),
  ordered_at:kstTs(o.orderDate),paid_at:kstTs(o.paymentDate),dispatched_at:kstTs(dl.sendDate),delivered_at:kstTs(dl.deliveredDate),decided_at:kstTs(po.decisionDate),
  cancel_completed_at:claimOk(cc,'CANCEL','CANCEL_DONE')?kstTs(cc.cancelCompletedDate):null,
  return_completed_at:claimOk(rt,'RETURN','RETURN_DONE')?kstTs(rt.returnCompletedDate||rt.collectCompletedDate):null,
  quantity:int(po.quantity),unit_price:int(po.unitPrice),product_discount_amount:int(po.productDiscountAmount),total_payment_amount:int(po.totalPaymentAmount),
  expected_settlement_amount:int(po.expectedSettlementAmount),delivery_fee_amount:int(po.deliveryFeeAmount)}};
}

function naverSettleRows(elements){
 const map=new Map(),add=(a,b)=>a==null&&b==null?null:(a||0)+(b||0);
 for(const e of elements||[]){
  const id=s(e.productOrderId)||s(e.orderId),type=s(e.productOrderType),st=s(e.settleType),basis=day(e.settleBasisDate);
  if(!id||!type||!st||!basis)throw new Error('정산 행 키가 비어 있어요');
  const key=`${id}|${type}|${st}|${basis}`;
  const comm=[e.totalPayCommissionAmount,e.sellingInterlockCommissionAmount,e.freeInstallmentCommissionAmount].map(int).reduce(add,null);
  const row={product_order_id:s(e.productOrderId),order_id:s(e.orderId),product_order_type:type,settle_type:st,settle_basis_date:basis,
   settle_expect_date:day(e.settleExpectDate),settle_complete_date:day(e.settleCompleteDate),
   pay_settle_amount:int(e.paySettleAmount),commission_amount:comm,benefit_settle_amount:int(e.benefitSettleAmount),settle_amount:int(e.settleExpectAmount)};
  const prev=map.get(key);
  if(!prev){map.set(key,row);continue;}
  for(const k of ['pay_settle_amount','commission_amount','benefit_settle_amount','settle_amount'])prev[k]=add(prev[k],row[k]);
 }
 return [...map].map(([row_key,data])=>({row_key,data}));
}

function cafe24Rows(orders){
 const out=[];
 for(const o of orders||[])for(const it of o.items||[]){
  const code=s(it.order_item_code);if(!code)throw new Error('카페24 품목코드가 없는 응답');
  out.push({row_key:code,data:{order_item_code:code,order_id:s(o.order_id),order_status:s(it.order_status),claim_code:s(it.claim_code),product_no:s(it.product_no),
   product_code:s(it.product_code),variant_code:s(it.variant_code),payment_method:Array.isArray(o.payment_method)?s(o.payment_method.join(',')):s(o.payment_method),
   market_id:s(o.market_id),order_place_name:s(o.order_place_name),
   order_date:kstTs(o.order_date),payment_date:kstTs(o.payment_date),shipped_date:kstTs(it.shipped_date),delivered_date:kstTs(it.delivered_date),
   purchase_confirmation_date:kstTs(it.purchaseconfirmation_date),cancel_date:kstTs(it.cancel_date),refund_date:kstTs(it.refund_date),return_confirmed_date:kstTs(it.return_confirmed_date),
   paid:bool(o.paid),canceled:bool(o.canceled),quantity:int(it.quantity),product_price:int(it.product_price),option_price:int(it.option_price),
   additional_discount_price:int(it.additional_discount_price),coupon_discount_price:int(it.coupon_discount_price),app_item_discount_amount:int(it.app_item_discount_amount),
   payment_amount:int(it.payment_amount),
   // 상품명은 공구 상품을 고를 때 쓴다(2026-12-21, docs/superpowers/specs/2026-12-21-kr-groupbuys-design.md). DB 텍스트 칸은 300자까지.
   product_name:s(it.product_name)?.slice(0,300)??null}});
 }
 return out;
}

// 카페24 주문 단위 금액(배송비·적립금·예치금·네이버포인트·주문 할인). 결산 매출에서 품목 금액과 함께 쓴다(2026-12-15).
// 금액은 actual_order_amount(취소·반품 반영 뒤 금액). 개인정보 칸은 읽지 않는다.
function cafe24OrderRows(orders){
 const out=[];
 for(const o of orders||[]){
  const id=s(o.order_id);if(!id)throw new Error('카페24 주문번호가 없는 응답');
  const a=o.actual_order_amount||{};
  out.push({row_key:id,data:{order_id:id,market_id:s(o.market_id),order_date:kstTs(o.order_date),payment_date:kstTs(o.payment_date),cancel_date:kstTs(o.cancel_date),
   paid:bool(o.paid),canceled:bool(o.canceled),
   order_price_amount:int(a.order_price_amount),shipping_fee:int(a.shipping_fee),shipping_fee_discount_amount:int(a.shipping_fee_discount_amount),
   coupon_shipping_fee_amount:int(a.coupon_shipping_fee_amount),points_spent_amount:int(a.points_spent_amount),credits_spent_amount:int(a.credits_spent_amount),
   naver_point:int(o.naver_point),coupon_discount_price:int(a.coupon_discount_price),membership_discount_amount:int(a.membership_discount_amount),
   set_product_discount_amount:int(a.set_product_discount_amount),app_discount_amount:int(a.app_discount_amount),
   market_other_discount_amount:int(a.market_other_discount_amount),payment_amount:int(a.payment_amount)}});
 }
 return out;
}

function fasstoOutRow(x){
 const slip=s(x.slipNo);if(!slip)throw new Error('파스토 출고요청번호가 없는 응답');
 const st=F.statusOf(x);
 return {row_key:slip,data:{slip_no:slip,ord_no:s(x.ordNo),shop_name:s(x.shopNm),sales_channel:s(x.salChanel),out_div:s(x.outDiv)==='2'?'car':'parcel',
  work_status:st,parcel_name:s(x.parcelNm),ord_date:day(x.ordDt),out_date:st==='DONE'?day(x.outDt):null,done_at:st==='DONE'?kstTs(x.updTime):null,has_invoice:!!s(x.invoiceNo)}};
}
function fasstoItemRows(slipNo,detail){
 const sum=new Map();for(const g of F.toItems(detail))sum.set(g.product_code,(sum.get(g.product_code)||0)+g.qty);
 return [...sum].map(([code,qty])=>({row_key:`${slipNo}|${code}`,data:{slip_no:slipNo,product_code:code,quantity:qty}}));
}

// 마지막 성공 기간 끝(last)에서 backDays 전부터 endDay까지. 처음이면 first부터. 한 번에 maxDays일까지(나머지는 다음 실행).
function window({last,today,backDays,endDay,first=FIRST_DAY,maxDays=90}){
 let start=last?addDays(last,-backDays):first;if(start<first)start=first;
 const cap=addDays(start,maxDays-1),end=endDay||today;
 return {start,end:cap<end?cap:end};
}
// 파스토·카페24용: 시작 = min(오늘−backDays, (last||first)−backDays)를 first보다 이르지 않게, 끝 = 오늘. 90일 상한은 window와 같다.
function lookbackWindow({last,today,backDays,first=FIRST_DAY,maxDays=90}){
 let start=addDays(last||first,-backDays);const floor=addDays(today,-backDays);if(floor<start)start=floor;
 if(start<first)start=first;
 const cap=addDays(start,maxDays-1);
 return {start,end:cap<today?cap:today};
}
// 네이버 변경 목록은 한 번에 24시간까지: 날짜마다 0시~다음 0시, 마지막 날은 지금까지.
function daySlices(start,endDay,nowMs){
 const nowIso=new Date(nowMs+KST).toISOString().slice(0,23)+'+09:00',out=[];
 for(let d=start;d<=endDay;d=addDays(d,1)){
  const from=`${d}T00:00:00.000+09:00`,next=`${addDays(d,1)}T00:00:00.000+09:00`;
  const to=Date.parse(next)>nowMs?nowIso:next;if(Date.parse(from)>=nowMs)break;
  out.push({from,to});
 }
 return out;
}
const chunk=(a,n)=>{const o=[];for(let i=0;i<a.length;i+=n)o.push(a.slice(i,i+n));return o;};

module.exports={FIRST_DAY,FIELDS,kstDay,addDays,kstTs,day,naverOrderRow,naverSettleRows,cafe24Rows,cafe24OrderRows,fasstoOutRow,fasstoItemRows,window,lookbackWindow,daySlices,chunk};
