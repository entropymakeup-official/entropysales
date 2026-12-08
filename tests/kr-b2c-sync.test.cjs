const {test}=require('node:test');const assert=require('node:assert/strict');
const C=require('../tools/kr-b2c-sync-core.cjs');
const fs=require('node:fs'),path=require('node:path');

// 가짜 값만 쓴다(실제 주문·개인정보 없음).
const naverDetail={order:{orderId:'O1',orderDate:'2026-11-02T09:00:00.0+09:00',paymentDate:'2026-11-02T09:01:00.0+09:00',ordererName:'가짜',ordererTel:'010-0000-0000'},
 productOrder:{productOrderId:'P1',productOrderStatus:'DELIVERED',claimType:null,claimStatus:null,productId:9,sellerProductCode:'S-1',optionCode:'',quantity:1,unitPrice:21000,
  productDiscountAmount:0,totalPaymentAmount:21000,expectedSettlementAmount:20000,deliveryFeeAmount:3000,decisionDate:null,shippingAddress:{name:'가짜',tel1:'010',baseAddress:'서울'}},
 delivery:{sendDate:'2026-11-03T15:00:00.0+09:00',deliveredDate:'2026-11-04T11:00:00.0+09:00',trackingNumber:'1'},
 return:{returnCompletedDate:null,collectCompletedDate:'2026-11-09T10:00:00.0+09:00'},cancel:{}};

test('kstTs·day: 형식 정규화',()=>{
 assert.equal(C.kstTs('2026-11-03T15:00:00.0+09:00'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs('2026-11-03T06:00:00Z'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs('2026-11-03 15:00:00'),'2026-11-03T15:00:00+09:00','시간대 없으면 KST');
 assert.equal(C.kstTs('20261103150000'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs(''),null);assert.equal(C.kstTs(null),null);
 assert.throws(()=>C.kstTs('3일 지연'),/시각 형식/);
 assert.equal(C.day('2026-11-02 10:00'),'2026-11-02');assert.equal(C.day('20261102'),'2026-11-02');assert.equal(C.day(''),null);
 assert.throws(()=>C.day('2026-02-30'),/날짜 형식/);
});

test('naverOrderRow: 허용 칸만, 개인정보 없음, 반품 완료는 수거완료로 대신',()=>{
 const r=C.naverOrderRow(naverDetail);
 assert.equal(r.row_key,'P1');
 assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.NAVER_ORDER].sort());
 assert.equal(r.data.dispatched_at,'2026-11-03T15:00:00+09:00');assert.equal(r.data.return_completed_at,'2026-11-09T10:00:00+09:00');
 assert.equal(r.data.product_id,'9');assert.equal(r.data.option_code,null,'빈 글자는 null');assert.equal(r.data.delivery_fee_amount,3000);
 assert.doesNotMatch(JSON.stringify(r),/가짜|010|서울/);
 assert.throws(()=>C.naverOrderRow({productOrder:{}}),/상품주문번호/);
});

test('naverSettleRows: 키 = 상품주문번호|상품주문구분|정산구분|정산기준일, 같은 키는 합산',()=>{
 const e=(o={})=>({productOrderId:'P1',orderId:'O1',productOrderType:'PROD_ORDER',settleType:'NORMAL_SETTLE_ORIGINAL',settleBasisDate:'2026-11-05',settleExpectDate:'2026-11-06',settleCompleteDate:'',
  paySettleAmount:21000,totalPayCommissionAmount:-600,sellingInterlockCommissionAmount:-200,freeInstallmentCommissionAmount:null,benefitSettleAmount:0,settleExpectAmount:20200,merchantName:'가짜',...o});
 const rows=C.naverSettleRows([e(),e({productOrderType:'DELIVERY',paySettleAmount:3000,totalPayCommissionAmount:-100,sellingInterlockCommissionAmount:0,settleExpectAmount:2900}),e({paySettleAmount:-1000,totalPayCommissionAmount:30,sellingInterlockCommissionAmount:0,settleExpectAmount:-970})]);
 assert.deepEqual(rows.map(r=>r.row_key),['P1|PROD_ORDER|NORMAL_SETTLE_ORIGINAL|2026-11-05','P1|DELIVERY|NORMAL_SETTLE_ORIGINAL|2026-11-05']);
 assert.deepEqual([rows[0].data.pay_settle_amount,rows[0].data.commission_amount,rows[0].data.settle_amount],[20000,-770,19230]);
 assert.equal(rows[0].data.settle_complete_date,null);
 assert.deepEqual(Object.keys(rows[0].data).sort(),[...C.FIELDS.NAVER_SETTLE].sort());
});

test('cafe24Rows: 품목마다 한 행, 결제수단 배열은 쉼표로',()=>{
 const o={order_id:'X',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',paid:'T',canceled:'F',payment_method:['card','point'],market_id:'self',order_place_name:'PC쇼핑몰',
  billing_name:'가짜',buyer_email:'a@b.c',
  items:[{order_item_code:'X-01',order_status:'N40',claim_code:null,product_no:1,product_code:'P0',variant_code:'P0V',quantity:2,product_price:'21000.00',option_price:'0.00',
   additional_discount_price:'0.00',coupon_discount_price:'1000.00',app_item_discount_amount:'0.00',payment_amount:'41000.00',shipped_date:'2026-11-03T12:00:00+09:00',delivered_date:'',
   purchaseconfirmation_date:null,cancel_date:null,refund_date:null,return_confirmed_date:null,tracking_no:'1'}]};
 const [r]=C.cafe24Rows([o]);
 assert.equal(r.row_key,'X-01');assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.CAFE24_ITEM].sort());
 assert.deepEqual([r.data.paid,r.data.canceled,r.data.payment_method,r.data.product_price,r.data.coupon_discount_price,r.data.delivered_date],[true,false,'card,point',21000,1000,null]);
 assert.doesNotMatch(JSON.stringify(r),/가짜|a@b\.c/);
});

test('fasstoOutRow·fasstoItemRows: 출고완료만 done_at, 같은 상품코드 합산',()=>{
 const x={slipNo:'S1',ordNo:'O1',shopNm:'스마트스토어',salChanel:'NAVER',outDiv:'1',wrkStat:'3',parcelNm:'CJ',ordDt:'20261102',updTime:'2026-11-03 17:00:00',invoiceNo:'123',remark:'가짜 주소'};
 const r=C.fasstoOutRow(x);
 assert.deepEqual(r.data,{slip_no:'S1',ord_no:'O1',shop_name:'스마트스토어',sales_channel:'NAVER',out_div:'parcel',work_status:'DONE',parcel_name:'CJ',ord_date:'2026-11-02',done_at:'2026-11-03T17:00:00+09:00',has_invoice:true});
 assert.equal(C.fasstoOutRow({...x,wrkStat:'2'}).data.done_at,null);
 const items=C.fasstoItemRows('S1',[{goods:[{cstGodCd:'P0',godNm:'a',distTermDt:'20271201',ordQty:2},{cstGodCd:'P0',godNm:'a',distTermDt:'20280101',ordQty:1},{cstGodCd:'P9',godNm:'b',ordQty:1}]}]);
 assert.deepEqual(items.map(i=>[i.row_key,i.data.quantity]),[['S1|P0',3],['S1|P9',1]]);
});

test('window·daySlices·chunk',()=>{
 assert.deepEqual(C.window({last:null,today:'2026-12-08',backDays:3,endDay:'2026-12-08'}),{start:'2026-11-01',end:'2026-12-08'});
 assert.deepEqual(C.window({last:'2026-12-07',today:'2026-12-08',backDays:3,endDay:'2026-12-08'}),{start:'2026-12-04',end:'2026-12-08'});
 assert.deepEqual(C.window({last:'2026-12-07',today:'2026-12-08',backDays:7,endDay:'2026-12-07'}),{start:'2026-11-30',end:'2026-12-07'});
 assert.deepEqual(C.window({last:null,today:'2027-03-15',backDays:3,endDay:'2027-03-15'}),{start:'2026-11-01',end:'2027-01-29'},'90일까지만, 나머지는 다음 실행');
 const now=Date.parse('2026-12-08T10:30:00+09:00');
 assert.deepEqual(C.daySlices('2026-12-07','2026-12-08',now),[
  {from:'2026-12-07T00:00:00.000+09:00',to:'2026-12-08T00:00:00.000+09:00'},
  {from:'2026-12-08T00:00:00.000+09:00',to:'2026-12-08T10:30:00.000+09:00'}]);
 assert.deepEqual(C.chunk([1,2,3,4,5],2),[[1,2],[3,4],[5]]);
});

test('FIELDS가 SQL 칸 목록과 같다',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-sync.sql'),'utf8');
 const got={};for(const m of sql.matchAll(/\('(NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO_OUT|FASSTO_ITEM)','([a-z_]+)','(text|int|date|ts|bool)'\)/g))(got[m[1]]??=[]).push(m[2]);
 for(const k of Object.keys(C.FIELDS))assert.deepEqual([...C.FIELDS[k]].sort(),got[k].sort(),k);
});
