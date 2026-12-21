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
 assert.equal(C.kstTs('202611031049'),'2026-11-03T10:49:00+09:00','12자리(파스토 updTime)');
 assert.throws(()=>C.kstTs('20261103256100'),/시각 형식/);assert.throws(()=>C.kstTs('2026-11-03 24:00:00'),/시각 형식/);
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
 const rej=C.naverOrderRow({...naverDetail,productOrder:{...naverDetail.productOrder,claimType:'CANCEL',claimStatus:'CANCEL_REJECT'},cancel:{cancelCompletedDate:'2026-11-09T15:00:00.0+09:00'}});
 assert.equal(rej.data.cancel_completed_at,null,'거절된 취소는 완료일 없음');
 const done=C.naverOrderRow({...naverDetail,productOrder:{...naverDetail.productOrder,claimType:'CANCEL',claimStatus:'CANCEL_DONE'},cancel:{cancelCompletedDate:'2026-11-09T15:00:00.0+09:00'}});
 assert.equal(done.data.cancel_completed_at,'2026-11-09T15:00:00+09:00');
 const adm=C.naverOrderRow({...naverDetail,productOrder:{...naverDetail.productOrder,claimType:'CANCEL',claimStatus:'ADMIN_CANCEL_DONE'},cancel:{cancelCompletedDate:'2026-11-09T15:00:00.0+09:00'}});
 assert.equal(adm.data.cancel_completed_at,'2026-11-09T15:00:00+09:00','ADMIN_CANCEL_DONE도 완료');
 const rrej=C.naverOrderRow({...naverDetail,return:{claimStatus:'RETURN_REJECT',collectCompletedDate:'2026-11-09T10:00:00.0+09:00'}});
 assert.equal(rrej.data.return_completed_at,null,'거절된 반품은 완료일 없음');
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
  items:[{order_item_code:'X-01',product_name:'[히든링크] 가상 공구 세트',order_status:'N40',claim_code:null,product_no:1,product_code:'P0',variant_code:'P0V',quantity:2,product_price:'21000.00',option_price:'0.00',
   additional_discount_price:'0.00',coupon_discount_price:'1000.00',app_item_discount_amount:'0.00',payment_amount:'41000.00',shipped_date:'2026-11-03T12:00:00+09:00',delivered_date:'',
   purchaseconfirmation_date:null,cancel_date:null,refund_date:null,return_confirmed_date:null,tracking_no:'1'}]};
 const [r]=C.cafe24Rows([o]);
 assert.equal(r.row_key,'X-01');assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.CAFE24_ITEM].sort());
 assert.deepEqual([r.data.paid,r.data.canceled,r.data.payment_method,r.data.product_price,r.data.coupon_discount_price,r.data.delivered_date],[true,false,'card,point',21000,1000,null]);
 assert.equal(r.data.product_name,'[히든링크] 가상 공구 세트');
 assert.equal(C.cafe24Rows([{...o,items:[{...o.items[0],product_name:'가'.repeat(400)}]}])[0].data.product_name.length,300);
 assert.equal(C.cafe24Rows([{...o,items:[{...o.items[0],product_name:'  '}]}])[0].data.product_name,null);
 assert.doesNotMatch(JSON.stringify(r),/가짜|a@b\.c/);
});

test('cafe24OrderRows: 주문마다 한 행, actual_order_amount 금액·네이버포인트, 개인정보 안 읽음',()=>{
 const o={order_id:'X',market_id:'self',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',cancel_date:null,paid:'T',canceled:'F',naver_point:'500.00',
  billing_name:'가짜',buyer_email:'a@b.c',initial_order_amount:{shipping_fee:'9999.00'},
  actual_order_amount:{order_price_amount:'42000.00',shipping_fee:'3000.00',shipping_fee_discount_amount:'0.00',coupon_shipping_fee_amount:'0.00',points_spent_amount:'2000.00',
   credits_spent_amount:'0.00',coupon_discount_price:'1000.00',membership_discount_amount:'0.00',set_product_discount_amount:'0.00',app_discount_amount:'0.00',
   market_other_discount_amount:'0.00',payment_amount:'41500.00'},items:[]};
 const [r]=C.cafe24OrderRows([o]);
 assert.equal(r.row_key,'X');assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.CAFE24_ORDER].sort());
 assert.deepEqual([r.data.shipping_fee,r.data.points_spent_amount,r.data.naver_point,r.data.payment_amount,r.data.paid],[3000,2000,500,41500,true]);
 assert.doesNotMatch(JSON.stringify(r),/가짜|a@b\.c|9999/);
 assert.throws(()=>C.cafe24OrderRows([{...o,order_id:''}]),/주문번호/);
});

test('fasstoOutRow·fasstoItemRows: 출고완료만 done_at, 같은 상품코드 합산',()=>{
 const x={slipNo:'S1',ordNo:'O1',shopNm:'스마트스토어',salChanel:'NAVER',outDiv:'1',wrkStat:'3',parcelNm:'CJ',ordDt:'20261102',outDt:'20261104',updTime:'202611031700',invoiceNo:'123',remark:'가짜 주소'};
 const r=C.fasstoOutRow(x);
 assert.deepEqual(r.data,{slip_no:'S1',ord_no:'O1',shop_name:'스마트스토어',sales_channel:'NAVER',out_div:'parcel',work_status:'DONE',parcel_name:'CJ',ord_date:'2026-11-02',out_date:'2026-11-04',done_at:'2026-11-03T17:00:00+09:00',has_invoice:true});
 assert.equal(C.fasstoOutRow({...x,wrkStat:'2'}).data.done_at,null);assert.equal(C.fasstoOutRow({...x,wrkStat:'2'}).data.out_date,null);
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
 const got={};for(const m of sql.matchAll(/\('(NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|CAFE24_ORDER|FASSTO_OUT|FASSTO_ITEM)','([a-z_]+)','(text|int|date|ts|bool)'\)/g))(got[m[1]]??=[]).push(m[2]);
 for(const k of Object.keys(C.FIELDS))assert.deepEqual([...C.FIELDS[k]].sort(),got[k].sort(),k);
});

const K=require('../tools/kr-b2c-sync.cjs');
const bcrypt=require('bcryptjs');
const jsonRes=(body,status=200)=>({ok:status<300,status,text:async()=>JSON.stringify(body)});

test('naverClient: bcrypt 서명 토큰, 변경 목록 이어받기, 300개씩 상세 조회, 정산 페이지',async()=>{
 const salt=bcrypt.genSaltSync(4),calls=[];
 const fetch=async(url,opt={})=>{calls.push({url,opt});
  if(url.endsWith('/v1/oauth2/token')){const p=new URLSearchParams(opt.body);
   assert.equal(Buffer.from(p.get('client_secret_sign'),'base64').toString(),bcrypt.hashSync(`id_${p.get('timestamp')}`,salt));
   assert.equal(p.get('type'),'SELF');return jsonRes({access_token:'T',expires_in:10800});}
  if(url.includes('last-changed-statuses')){const q=new URL(url).searchParams;
   return q.get('moreSequence')?jsonRes({data:{lastChangeStatuses:[{productOrderId:'P2'},{productOrderId:'P1'}]}})
    :jsonRes({data:{lastChangeStatuses:[{productOrderId:'P1'}],more:{moreFrom:'2026-12-07T05:00:00.000+09:00',moreSequence:'7'}}});}
  if(url.endsWith('/product-orders/query')){const ids=JSON.parse(opt.body).productOrderIds;return jsonRes({data:ids.map(i=>({productOrder:{productOrderId:i}}))});}
  if(url.includes('/settle/case')){const p=Number(new URL(url).searchParams.get('pageNumber'));return jsonRes({elements:[{productOrderId:'P'+p}],pagination:{totalPages:2}});}
  throw new Error('unexpected '+url);};
 const n=K.naverClient({cred:{id:'id',secret:salt},fetch,wait:async()=>{}});
 assert.deepEqual(await n.changedIds('2026-12-07T00:00:00.000+09:00','2026-12-08T00:00:00.000+09:00'),['P1','P2']);
 const second=calls.filter(c=>c.url.includes('last-changed'))[1];assert.equal(new URL(second.url).searchParams.get('lastChangedFrom'),'2026-12-07T05:00:00.000+09:00');
 assert.equal((await n.productOrders(Array.from({length:301},(_,i)=>'P'+i))).length,301);
 assert.equal(calls.filter(c=>c.url.endsWith('/product-orders/query')).length,2);
 assert.deepEqual((await n.settleCase('2026-11-05')).map(e=>e.productOrderId),['P1','P2']);
 assert.equal(calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1,'토큰은 한 번만');
});

test('cafe24Client: 만료 10분 전이면 갱신해 바로 저장, 500건씩 페이지, 갱신 실패는 재연결 필요',async()=>{
 const saved=[],now=Date.parse('2026-12-08T10:00:00+09:00');
 const tokens={load:()=>({access_token:'OLD',refresh_token:'R1',expires_at:'2026-12-08T10:05:00.000'}),save:(m,t)=>saved.push([m,t])};
 let page=0;
 const fetch=async(url,opt={})=>{
  if(url.endsWith('/oauth/token')){assert.equal(opt.headers.Authorization,'Basic '+Buffer.from('cid:csec').toString('base64'));
   assert.equal(new URLSearchParams(opt.body).get('refresh_token'),'R1');return jsonRes({access_token:'NEW',refresh_token:'R2',expires_at:'2026-12-08T12:00:00.000'});}
  assert.equal(opt.headers.Authorization,'Bearer NEW');page++;
  return jsonRes({orders:Array.from({length:page===1?500:3},(_,i)=>({order_id:`${page}-${i}`,items:[]}))});};
 const c=K.cafe24Client({mall:'mall-a',app:{id:'cid',secret:'csec'},tokens,fetch,nowMs:()=>now,wait:async()=>{}});
 assert.equal((await c.orders('2026-10-10','2026-12-08')).length,503);
 assert.deepEqual(saved.map(x=>[x[0],x[1].refresh_token]),[['mall-a','R2']]);
 const bad=K.cafe24Client({mall:'mall-a',app:{id:'cid',secret:'csec'},tokens,nowMs:()=>now,wait:async()=>{},fetch:async()=>jsonRes({error:'invalid_grant'},400)});
 await assert.rejects(()=>bad.orders('2026-12-01','2026-12-08'),/^Error: 카페24 재연결 필요\(mall-a\)/);
});

test('DPAPI 도우미: PowerShell에 값은 표준입력·환경변수로만',()=>{
 const seen=[],file=path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'krcred-')),'app.dpapi.xml');fs.writeFileSync(file,'');
 const exec=(cmd,args,opt)=>{seen.push({cmd,args,opt});
  if(opt.env.KR_DPAPI_FILE)return JSON.stringify({id:'cid',secret:'csec'});
  return Buffer.from(opt.input,'base64').reverse().toString('base64');};
 assert.deepEqual(K.readCredential(file,exec),{id:'cid',secret:'csec'});
 assert.equal(seen[0].opt.env.KR_DPAPI_FILE,file);assert.doesNotMatch(seen[0].args.join(' '),/app\.dpapi/);
 assert.throws(()=>K.readCredential(file+'.none',exec),/암호화 저장 파일이 없어요/);
 assert.deepEqual([...K.dpapiBlob('protect',Buffer.from([1,2,3]),exec)],[3,2,1]);
 assert.equal(seen[1].opt.env.KR_DPAPI_MODE,'protect');
});

const os=require('node:os');
function fakeDb(last=[]){
 const calls=[];
 const fetch=async(url,opt)=>{const fn=url.split('/rpc/')[1],args=JSON.parse(opt.body);calls.push({fn,args});
  if(fn==='kr_b2c_sync_last')return {ok:true,status:200,text:async()=>JSON.stringify(last)};
  if(fn==='kr_b2c_sync_ingest')return {ok:true,status:200,text:async()=>JSON.stringify({new:args.p_rows.length,changed:0,same:0})};
  if(fn==='kr_b2c_sync_report')return {ok:true,status:204,text:async()=>''};
  if(fn==='kr_b2c_fill_from_raw')return {ok:true,status:200,text:async()=>JSON.stringify({naver:{new:1,changed:0},cafe24:{new:2,changed:0,removed:0}})};
  throw new Error('unexpected '+url);};
 return {calls,fetch};
}
const baseDeps=(o={})=>({b2cConfig:{supabase:{url:'https://db.example',anonKey:'anon'}},secrets:{SYNC_KEY:'k'.repeat(48)},accounts:{naver:['store-a'],cafe24:['mall-a']},
 naver:()=>({changedIds:async()=>['P1'],productOrders:async ids=>ids.map(i=>({...naverDetail,productOrder:{...naverDetail.productOrder,productOrderId:i}})),
  settleCase:async d=>[{productOrderId:'P1',orderId:'O1',productOrderType:'PROD_ORDER',settleType:'NORMAL_SETTLE_ORIGINAL',settleBasisDate:d,paySettleAmount:1000,settleExpectAmount:900}]}),
 cafe24:()=>({orders:async()=>[{order_id:'X',paid:'T',canceled:'F',items:[{order_item_code:'X-01',quantity:1,payment_amount:'1000.00'}]}]}),
 fassto:()=>({deliveries:async(s,e,div)=>div==='1'?[{slipNo:'S1',ordNo:'O1',outDiv:'',wrkStat:'3',updTime:'2026-12-07 17:00:00',ordDt:'20261207'}]:[],
  detail:async()=>[{goods:[{cstGodCd:'P0',ordQty:2}]}]}),...o});
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'krsync-'));

test('run: 출처·계정별 기간, 500행 묶음 적재, 성공 기록, 파스토 상세는 바뀐 출고만',async()=>{
 const dir=tmp(),db=fakeDb([{source:'NAVER_ORDER',account:'store-a',status:'ok',last_ok_end:'2026-12-07'}]);
 const now=Date.parse('2026-12-08T08:00:00+09:00');
 let details=0;const deps=baseDeps({fassto:()=>({...baseDeps().fassto(),detail:async()=>{details++;return [{goods:[{cstGodCd:'P0',ordQty:2}]}];}})});
 const r=await K.run({dir,fetch:db.fetch,nowMs:now,out:()=>{},deps});
 assert.equal(r.status,'ok');
 const rep=db.calls.filter(c=>c.fn==='kr_b2c_sync_report').map(c=>[c.args.p_source,c.args.p_account,c.args.p_status,c.args.p_start,c.args.p_end]);
 assert.deepEqual(rep,[['NAVER_ORDER','store-a','ok','2026-12-04','2026-12-08'],['NAVER_SETTLE','store-a','ok','2026-11-01','2026-12-07'],
  ['CAFE24_ITEM','mall-a','ok','2026-11-01','2026-12-08'],['FASSTO','fassto','ok','2026-11-01','2026-12-08']]);
 const ing=db.calls.filter(c=>c.fn==='kr_b2c_sync_ingest').map(c=>[c.args.p_source,c.args.p_account,c.args.p_rows.length]);
 assert.deepEqual(ing.filter(x=>x[0]==='NAVER_SETTLE'),[['NAVER_SETTLE','store-a',37]],'11/1~12/7 하루 1행씩');
 assert.deepEqual(ing.filter(x=>x[0].startsWith('FASSTO')),[['FASSTO_OUT','fassto',1],['FASSTO_ITEM','fassto',1]]);
 await K.run({dir,fetch:db.fetch,nowMs:now,out:()=>{},deps});
 assert.equal(details,1,'같은 updTime 출고는 상세를 다시 부르지 않음');
});

test('run: 한 출처 실패는 기록하고 나머지는 계속, 묶음은 500행씩',async()=>{
 const dir=tmp(),db=fakeDb();
 const deps=baseDeps({accounts:{naver:['store-a'],cafe24:['mall-a','mall-b']},
  cafe24:acc=>acc==='mall-a'?{orders:async()=>{throw new Error('카페24 재연결 필요(mall-a): HTTP 400');}}
   :{orders:async()=>[{order_id:'Y',items:Array.from({length:1201},(_,i)=>({order_item_code:'Y-'+i,quantity:1}))}]}});
 const out=[];const r=await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:l=>out.push(l),deps,sources:['CAFE24_ITEM']});
 assert.equal(r.status,'error');
 const rep=db.calls.filter(c=>c.fn==='kr_b2c_sync_report').map(c=>[c.args.p_account,c.args.p_status,c.args.p_message]);
 assert.deepEqual(rep.map(r=>[r[0],r[1]]),[['mall-a','error'],['mall-b','ok']]);
 assert.match(rep[0][2],/^카페24 재연결 필요\(mall-a\)/);assert.match(rep[1][2],/^품목·주문 1202행 · 새 1202/);
 assert.deepEqual(db.calls.filter(c=>c.fn==='kr_b2c_sync_ingest').map(c=>c.args.p_rows.length),[500,500,201,1],'품목 1201행 + 주문 1행');
 assert.ok(out.some(l=>l.includes('mall-a') && l.includes('재연결')));
});

test('run: 수집 뒤 보완 행 채우기를 한 번 부르고, 파스토만 돌면 부르지 않음, 실패는 결과에 남김',async()=>{
 const now=Date.parse('2026-12-08T08:00:00+09:00');
 const db=fakeDb();const r=await K.run({dir:tmp(),fetch:db.fetch,nowMs:now,out:()=>{},deps:baseDeps()});
 assert.equal(r.status,'ok');assert.equal(db.calls.filter(c=>c.fn==='kr_b2c_fill_from_raw').length,1);
 assert.equal(db.calls.at(-1).fn,'kr_b2c_fill_from_raw','모든 적재가 끝난 뒤');assert.deepEqual(r.fill.cafe24,{new:2,changed:0,removed:0});
 const db2=fakeDb();await K.run({dir:tmp(),fetch:db2.fetch,nowMs:now,out:()=>{},deps:baseDeps(),sources:['FASSTO']});
 assert.equal(db2.calls.filter(c=>c.fn==='kr_b2c_fill_from_raw').length,0);
 const db3=fakeDb();const f3=db3.fetch;
 const r3=await K.run({dir:tmp(),fetch:async(u,o)=>u.endsWith('/kr_b2c_fill_from_raw')?{ok:false,status:500,text:async()=>'boom'}:f3(u,o),nowMs:now,out:()=>{},deps:baseDeps(),sources:['CAFE24_ITEM']});
 assert.equal(r3.status,'error');assert.equal(r3.results.at(-1).source,'FILL');
});

test('run --dry-run: DB에 쓰지 않고 dry-run 폴더에 행 저장(개인정보 없음)',async()=>{
 const dir=tmp(),db=fakeDb();
 await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},dryRun:true,range:{start:'2026-11-01',end:'2026-11-30'},deps:baseDeps(),sources:['NAVER_ORDER']});
 assert.equal(db.calls.length,0);
 const f=JSON.parse(fs.readFileSync(path.join(dir,'dry-run','NAVER_ORDER-store-a.json'),'utf8'));
 assert.deepEqual([f.start,f.end,f.rows.length],['2026-11-01','2026-11-30',1]);
 assert.doesNotMatch(JSON.stringify(f),/가짜|010|서울/);
});

test('accounts·parseArgs·report·status',async()=>{
 const nd=tmp(),cd=tmp();
 for(const f of ['store-a.dpapi.xml','store-b.dpapi.xml','note.txt'])fs.writeFileSync(path.join(nd,f),'');
 for(const f of ['app.dpapi.xml','mall-a.token.dpapi'])fs.writeFileSync(path.join(cd,f),'');
 assert.deepEqual(K.accounts({naverDir:nd,cafe24Dir:cd}),{naver:['store-a','store-b'],cafe24:['mall-a']});
 assert.deepEqual(K.parseArgs(['--source','fassto','--dry-run']),{mode:'run',sources:['FASSTO'],dryRun:true,range:null});
 assert.deepEqual(K.parseArgs(['--report','EZADMIN','ok','--start','2026-10-25','--end','2026-12-07','--message','2,973행']),
  {mode:'report',source:'EZADMIN',status:'ok',start:'2026-10-25',end:'2026-12-07',message:'2,973행'});
 assert.throws(()=>K.parseArgs(['--report','EZADMIN','maybe']),/ok 또는 error/);
 assert.throws(()=>K.parseArgs(['--start','2026-11-01']),/함께/);
 const db=fakeDb([{source:'CAFE24_ITEM',account:'mall-a',status:'error',message:'카페24 재연결 필요(mall-a): HTTP 400',at:'2026-12-08T08:00:03+09:00',last_ok_end:'2026-12-07'}]);
 await K.report({source:'EZADMIN',status:'ok',start:'2026-10-25',end:'2026-12-07',message:'2,973행',fetch:db.fetch,deps:baseDeps()});
 assert.deepEqual(db.calls.at(-1).args,{p_key:'k'.repeat(48),p_source:'EZADMIN',p_account:'ezadmin',p_status:'ok',p_start:'2026-10-25',p_end:'2026-12-07',p_message:'2,973행'});
 const lines=await K.status({fetch:db.fetch,deps:baseDeps(),nowMs:Date.parse('2026-12-08T09:00:00+09:00')});
 assert.deepEqual(lines,['실패 CAFE24_ITEM mall-a 2026-12-08 08:00 KST 카페24 재연결 필요(mall-a): HTTP 400 (마지막 성공 끝 2026-12-07)']);
});

test('status: 30시간 넘게 멈춘 출처 표시, 최근 정상·EZADMIN은 제외, 기록이 없으면 한 줄',async()=>{
 const now=Date.parse('2026-12-10T09:00:00+09:00');
 const st=async rows=>K.status({fetch:fakeDb(rows).fetch,deps:baseDeps(),nowMs:now});
 const row=(source,account,at,o={})=>({source,account,status:'ok',message:'',at,last_ok_end:'2026-12-09',...o});
 assert.deepEqual(await st([row('NAVER_ORDER','store-a','2026-12-10T08:00:00+09:00'),row('FASSTO','fassto','2026-12-08T10:00:00Z')]),
  ['멈춤 FASSTO fassto 마지막 실행 2026-12-08 19:00 KST'],'신선한 행은 제외, 오래된 행은 KST로');
 assert.deepEqual(await st([row('NAVER_ORDER','store-a','2026-12-09T02:59:00+09:00'),row('EZADMIN','ezadmin','2026-11-01T09:00:00+09:00')]),
  ['멈춤 NAVER_ORDER store-a 마지막 실행 2026-12-09 02:59 KST'],'30시간 1분 전은 멈춤, EZADMIN은 검사 제외');
 assert.deepEqual(await st([row('CAFE24_ITEM','mall-a','2026-12-09T03:01:00+09:00')]),[],'29시간 59분 전은 정상');
 assert.deepEqual(await st([]),['수집 기록 없음']);
 assert.deepEqual(await st([row('EZADMIN','ezadmin','2026-12-10T08:00:00+09:00')]),['수집 기록 없음'],'EZADMIN만 있으면 API 기록 없음');
});

test('parseArgs: 오늘 이후 --end·start>end 거부, --report는 EZADMIN만',()=>{
 const now=Date.parse('2026-12-08T10:00:00+09:00');
 assert.throws(()=>K.parseArgs(['--start','2026-12-01','--end','2026-12-09'],now),/오늘/);
 assert.throws(()=>K.parseArgs(['--start','2026-12-05','--end','2026-12-01'],now),/시작/);
 assert.deepEqual(K.parseArgs(['--start','2026-12-01','--end','2026-12-08'],now).range,{start:'2026-12-01',end:'2026-12-08'});
 assert.throws(()=>K.parseArgs(['--report','FASSTO','ok'],now),/EZADMIN/);
 assert.equal(K.parseArgs(['--report','ezadmin','ok'],now).source,'EZADMIN');
});

test('window 도우미: Fassto·카페24 기간은 last_ok_end와 FIRST_DAY를 따른다',()=>{
 const T='2026-12-08',w=(last,back)=>C.lookbackWindow({last,today:T,backDays:back});
 assert.deepEqual(w(null,14),{start:'2026-11-01',end:T},'처음이면 FIRST_DAY');
 assert.deepEqual(w('2026-12-08',14),{start:'2026-11-24',end:T},'오늘 끝난 직후면 오늘−14');
 assert.deepEqual(w('2026-12-07',14),{start:'2026-11-23',end:T},'어제 끝났으면 last−14');
 assert.deepEqual(w('2026-12-07',59),{start:'2026-11-01',end:T},'오늘−59가 FIRST_DAY보다 이르면 FIRST_DAY');
 assert.deepEqual(w('2026-10-29',14),{start:'2026-11-01',end:T},'FIRST_DAY보다 이르면 잘라냄');
 assert.deepEqual(w('2026-11-18',14),{start:'2026-11-04',end:T},'last 40일 전 = last−14');
 assert.deepEqual(C.lookbackWindow({last:'2026-11-20',today:'2027-03-15',backDays:14}),{start:'2026-11-06',end:'2027-02-03'},'90일 상한');
 assert.deepEqual(C.lookbackWindow({last:null,today:'2027-03-15',backDays:14}),{start:'2026-11-01',end:'2027-01-29'});
});

test('collect: Fassto·카페24는 last_ok_end·FIRST_DAY 기준 기간, --start/--end가 우선',async()=>{
 const dir=tmp(),seen={};
 const cafe={orders:async(s,e)=>{seen.cafe=[s,e];return [];}},fas={deliveries:async(s,e)=>{(seen.fas??=[]).push([s,e]);return [];},detail:async()=>[]};
 const base={today:'2026-12-08',nowMs:Date.parse('2026-12-08T08:00:00+09:00'),dir};
 let g=await K.collect({...base,source:'CAFE24_ITEM',account:'m',client:cafe,lastOk:null});assert.deepEqual([g.start,g.end],['2026-11-01','2026-12-08']);
 g=await K.collect({...base,source:'CAFE24_ITEM',account:'m',client:cafe,lastOk:'2026-12-07'});assert.deepEqual([g.start,g.end],['2026-11-01','2026-12-08'],'today−59가 FIRST_DAY보다 이르면 FIRST_DAY');
 g=await K.collect({...base,today:'2027-01-20',source:'CAFE24_ITEM',account:'m',client:cafe,lastOk:'2027-01-19'});assert.deepEqual([g.start,g.end],['2026-11-21','2027-01-20'],'last−59가 오늘−59보다 이르면 last−59');
 g=await K.collect({...base,today:'2027-01-20',source:'CAFE24_ITEM',account:'m',client:cafe,lastOk:'2026-12-01'});assert.deepEqual([g.start,g.end],['2026-11-01','2027-01-20'],'last−59는 FIRST_DAY로 잘림');
 g=await K.collect({...base,source:'FASSTO',account:'fassto',client:fas,lastOk:null});assert.deepEqual([g.start,g.end],['2026-11-01','2026-12-08']);
 g=await K.collect({...base,source:'FASSTO',account:'fassto',client:fas,lastOk:'2026-12-08'});assert.deepEqual([g.start,g.end],['2026-11-24','2026-12-08'],'오늘−14');
 g=await K.collect({...base,source:'FASSTO',account:'fassto',client:fas,lastOk:'2026-11-20'});assert.deepEqual([g.start,g.end],['2026-11-06','2026-12-08'],'last−14');
 g=await K.collect({...base,today:'2027-03-15',source:'FASSTO',account:'fassto',client:fas,lastOk:null});assert.deepEqual([g.start,g.end],['2026-11-01','2027-01-29'],'90일 상한');
 g=await K.collect({...base,source:'FASSTO',account:'fassto',client:fas,lastOk:'2026-12-07',range:{start:'2026-11-10',end:'2026-11-12'}});assert.deepEqual([g.start,g.end],['2026-11-10','2026-11-12']);
});

test('cafe24Client 토큰: 400·401만 재연결 필요, 일시 오류는 재시도 안내, 저장은 한 번 재시도',async()=>{
 const now=Date.parse('2026-12-08T10:00:00+09:00');
 const mk=(fetch,save)=>K.cafe24Client({mall:'mall-a',app:{id:'cid',secret:'csec'},nowMs:()=>now,wait:async()=>{},fetch,
  tokens:{load:()=>({access_token:'OLD',refresh_token:'R1',expires_at:'2026-12-08T10:05:00.000'}),save}});
 const okFetch=async url=>url.endsWith('/oauth/token')?jsonRes({access_token:'NEWTOKEN',refresh_token:'R2',expires_at:'2026-12-08T12:00:00.000'}):jsonRes({orders:[]});
 for(const st of [400,401])await assert.rejects(()=>mk(async()=>jsonRes({error:'x'},st),()=>{}).orders('2026-12-01','2026-12-08'),/^Error: 카페24 재연결 필요\(mall-a\)/);
 await assert.rejects(()=>mk(async()=>jsonRes({error:'x'},503),()=>{}).orders('2026-12-01','2026-12-08'),/^Error: 카페24 토큰 갱신 일시 실패 — 다음 실행에서 다시 시도$/);
 await assert.rejects(()=>mk(async()=>{throw new Error('network down');},()=>{}).orders('2026-12-01','2026-12-08'),/일시 실패/);
 let n=0;const calls=[];
 assert.deepEqual(await mk(okFetch,(m,t)=>{calls.push(t.refresh_token);if(++n===1)throw new Error('디스크 오류');}).orders('2026-12-01','2026-12-08'),[]);
 assert.deepEqual(calls,['R2','R2'],'저장 한 번 재시도 후 성공');
 let err;try{await mk(okFetch,()=>{throw new Error('NEWTOKEN 쓰기 실패');}).orders('2026-12-01','2026-12-08');}catch(e){err=e;}
 assert.equal(err.message,'카페24 새 토큰 저장 실패 — 재연결 필요');assert.doesNotMatch(err.message,/NEWTOKEN|R2/);
});

test('복호화 결과 JSON이 깨지면 내용 없이 형식 오류',()=>{
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'krcred-')),'a.dpapi.xml');fs.writeFileSync(file,'');
 assert.throws(()=>K.readCredential(file,()=>'{secret: SECRETVALUE'),e=>e.message==='암호화 저장 파일 형식을 읽지 못했어요');
 const dir=tmp();fs.writeFileSync(path.join(dir,'m.token.dpapi'),'x');
 const store=K.cafe24TokenStore({dir,blob:()=>Buffer.from('not json SECRETVALUE')});
 assert.throws(()=>store.load('m'),e=>e.message==='암호화 저장 파일 형식을 읽지 못했어요');
});

test('이지어드민 예약 절차: API 실패 줄은 성공 시에도 DM으로, 성공·실패 없으면 DM 없음',()=>{
 const t=fs.readFileSync(path.join(__dirname,'../tools/kr-b2c-ezadmin-routine.txt'),'utf8');
 assert.match(t,/성공하면\(0번[^\n]*실패·멈춤 줄이 있으면[^\n]*DM 한 통을 \.done 만들기 전에/);
 assert.match(t,/아무것도 실패하지 않았으면 보내지 않는다/);
});

test('run: 새 잠금 파일이 있으면 locked, DB·API 호출 없음',async()=>{
 const dir=tmp(),db=fakeDb();fs.writeFileSync(path.join(dir,'sync.lock'),'1');
 let made=0;const deps=baseDeps({naver:()=>{made++;throw new Error('호출되면 안 됨');}});
 const r=await K.run({dir,fetch:db.fetch,nowMs:Date.now(),out:()=>{},deps});
 assert.equal(r.status,'locked');assert.equal(db.calls.length,0);assert.equal(made,0);
 assert.ok(fs.existsSync(path.join(dir,'sync.lock')),'남의 잠금은 지우지 않음');
});

test('run: 1시간 넘은 잠금은 넘겨받고 진행, 끝나면 잠금 없음',async()=>{
 const dir=tmp(),db=fakeDb(),lock=path.join(dir,'sync.lock');fs.writeFileSync(lock,'1');
 const old=new Date(Date.now()-2*3600000);fs.utimesSync(lock,old,old);
 const r=await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},deps:baseDeps(),sources:['CAFE24_ITEM']});
 assert.equal(r.status,'ok');assert.ok(db.calls.length>0);assert.ok(!fs.existsSync(lock));
});

test('run: 작업이 실패하거나 로그 준비가 실패해도 잠금은 풀린다, 종료 코드는 건드리지 않음',async()=>{
 const before=process.exitCode;
 const dir=tmp(),db=fakeDb(),lock=path.join(dir,'sync.lock');
 const r=await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},sources:['CAFE24_ITEM'],
  deps:baseDeps({cafe24:()=>({orders:async()=>{throw new Error('boom');}})})});
 assert.equal(r.status,'error');assert.ok(!fs.existsSync(lock));
 const dir2=tmp();fs.mkdirSync(path.join(dir2,'logs'));fs.writeFileSync(path.join(dir2,'logs','x'),'');
 fs.rmSync(path.join(dir2,'logs'),{recursive:true});fs.writeFileSync(path.join(dir2,'logs'),'파일이라 폴더를 못 만듦');
 const r2=await K.run({dir:dir2,fetch:db.fetch,nowMs:Date.now(),out:()=>{},deps:baseDeps()});
 assert.equal(r2.status,'error');assert.ok(!fs.existsSync(path.join(dir2,'sync.lock')),'로그 준비 실패에도 잠금 해제');
 assert.equal(process.exitCode,before);
});

test('run FASSTO: 여러 구간에 같은 출고가 와도 상세 1번·출고 1행, 적재 실패면 상태 파일 안 씀',async()=>{
 const dir=tmp(),db=fakeDb();let details=0,slices=0;
 const mk=()=>baseDeps({fassto:()=>({deliveries:async(s,e,div)=>{if(div!=='1')return [];slices++;
   return [{slipNo:'S1',ordNo:'O1',outDiv:'',wrkStat:'3',updTime:'2026-12-07 17:00:00',ordDt:'20261207'}];},
  detail:async()=>{details++;return [{goods:[{cstGodCd:'P0',ordQty:2}]}];}})});
 const range={start:'2026-11-01',end:'2026-12-07'};
 const dry=await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},dryRun:true,range,deps:mk(),sources:['FASSTO']});
 assert.ok(slices>=3);assert.equal(details,1);assert.equal(dry.results[0].rows,2,'출고 1행 + 품목 1행');
 const statePath=path.join(dir,'fassto-state.json');
 assert.ok(!fs.existsSync(statePath),'미리보기는 상태 파일을 쓰지 않음');
 const bad={calls:[],fetch:async(url,opt)=>{const fn=url.split('/rpc/')[1];if(fn==='kr_b2c_sync_ingest')return {ok:false,status:500,text:async()=>'err'};
  return {ok:true,status:fn==='kr_b2c_sync_last'?200:204,text:async()=>fn==='kr_b2c_sync_last'?'[]':''};}};
 const r=await K.run({dir,fetch:bad.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},range,deps:mk(),sources:['FASSTO']});
 assert.equal(r.status,'error');assert.ok(!fs.existsSync(statePath),'적재 실패면 상태 파일 안 씀');
});
