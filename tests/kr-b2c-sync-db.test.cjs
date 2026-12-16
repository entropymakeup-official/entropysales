const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');

async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  grant usage on schema auth to authenticated;
  create schema if not exists public;grant usage on schema public to anon,authenticated;
  grant usage on schema erp to anon,authenticated;alter default privileges in schema erp grant select on tables to anon,authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 await d.exec(fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-sync.sql'),'utf8'));
 await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[crypto.createHash('sha256').update(KEY).digest('hex')]);
 return d;
}
const KEY='k'.repeat(48);
const order=(o={})=>({row_key:'P1',data:{product_order_id:'P1',order_id:'O1',product_order_status:'DELIVERED',claim_type:null,claim_status:null,product_id:'9',seller_product_code:null,option_code:null,
 ordered_at:'2026-11-02T09:00:00+09:00',paid_at:'2026-11-02T09:01:00+09:00',dispatched_at:'2026-11-03T15:00:00+09:00',delivered_at:null,decided_at:null,cancel_completed_at:null,return_completed_at:null,
 quantity:1,unit_price:21000,product_discount_amount:0,total_payment_amount:21000,expected_settlement_amount:20000,delivery_fee_amount:0,...o}});

test('kr_b2c_sync_ingest: 열쇠·칸·형식 검사, 같은 내용은 그대로, 바뀐 행은 이력',async()=>{
 const d=await db();
 try{
  const ingest=(src,acc,rows,key=KEY)=>d.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb) r',[key,src,acc,JSON.stringify(rows)]).then(x=>x.rows[0].r);
  await d.exec('set role anon');
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order()],'x'.repeat(48)),/열쇠/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({receiver_name:'홍길동'})]),/허용하지 않은 칸: receiver_name/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({quantity:'1'})]),/칸 형식 오류: quantity/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({dispatched_at:'2026-11-03 15:00:00'})]),/칸 형식 오류: dispatched_at/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({ordered_at:'2026-13-40T09:00:00+09:00'})]),/칸 형식 오류: ordered_at/);
  await assert.rejects(()=>ingest('NOPE','store-a',[order()]),/출처/);
  await assert.rejects(()=>ingest('NAVER_ORDER','Store A',[order()]),/계정/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[]),/1개부터 3000개/);
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order(),{...order(),row_key:'P2',data:{...order().data,product_order_id:'P2'}}]),{new:2,changed:0,same:0});
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order()]),{new:0,changed:0,same:1});
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order({product_order_status:'PURCHASE_DECIDED',decided_at:'2026-11-10T00:00:00+09:00'})]),{new:0,changed:1,same:0});
  assert.deepEqual(await ingest('NAVER_ORDER','store-b',[order()]),{new:1,changed:0,same:0},'다른 스토어는 다른 행');
  await assert.rejects(()=>d.query('select * from erp.kr_b2c_source_rows'),/permission denied/);
  await d.exec('reset role');
  const rows=(await d.query(`select account_code,row_key,revision,data->>'product_order_status' st from erp.kr_b2c_source_rows order by 1,2`)).rows;
  assert.deepEqual(rows,[{account_code:'store-a',row_key:'P1',revision:2,st:'PURCHASE_DECIDED'},{account_code:'store-a',row_key:'P2',revision:1,st:'DELIVERED'},{account_code:'store-b',row_key:'P1',revision:1,st:'DELIVERED'}]);
  const ch=(await d.query(`select before_data->>'product_order_status' b,after_data->>'product_order_status' a from erp.kr_b2c_source_changes`)).rows;
  assert.deepEqual(ch,[{b:'DELIVERED',a:'PURCHASE_DECIDED'}]);
  const v=(await d.query(`select store_code,product_order_id,dispatched_at,quantity,expected_settlement_amount::int esa from erp.kr_b2c_naver_product_orders where store_code='store-a' and product_order_id='P1'`)).rows[0];
  assert.equal(v.dispatched_at.toISOString(),'2026-11-03T06:00:00.000Z');assert.equal(v.quantity,1);assert.equal(v.esa,20000);
 }finally{await d.close();}
});

test('kr_b2c_sync_ingest: 다른 출처 칸 목록과 보기',async()=>{
 const d=await db();
 try{
  const ingest=(src,acc,rows)=>d.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb) r',[KEY,src,acc,JSON.stringify(rows)]).then(x=>x.rows[0].r);
  await d.exec('set role anon');
  await ingest('NAVER_SETTLE','store-a',[{row_key:'P1|PROD_ORDER|NORMAL_SETTLE_ORIGINAL|2026-11-05',data:{product_order_id:'P1',order_id:'O1',product_order_type:'PROD_ORDER',settle_type:'NORMAL_SETTLE_ORIGINAL',settle_basis_date:'2026-11-05',settle_expect_date:'2026-11-06',settle_complete_date:null,pay_settle_amount:10000,commission_amount:-1000,benefit_settle_amount:0,settle_amount:9000}}]);
  await ingest('CAFE24_ITEM','mall-a',[{row_key:'X-01',data:{order_item_code:'X-01',order_id:'X',order_status:'N40',claim_code:null,product_no:'1',product_code:'P0',variant_code:'P0V',payment_method:'card',market_id:'self',order_place_name:'PC쇼핑몰',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',shipped_date:'2026-11-03T12:00:00+09:00',delivered_date:null,purchase_confirmation_date:null,cancel_date:null,refund_date:null,return_confirmed_date:null,paid:true,canceled:false,quantity:2,product_price:21000,option_price:0,additional_discount_price:0,coupon_discount_price:1000,app_item_discount_amount:0,payment_amount:41000}}]);
  await ingest('CAFE24_ORDER','mall-a',[{row_key:'X',data:{order_id:'X',market_id:'self',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',cancel_date:null,paid:true,canceled:false,order_price_amount:42000,shipping_fee:3000,shipping_fee_discount_amount:0,coupon_shipping_fee_amount:0,points_spent_amount:2000,credits_spent_amount:0,naver_point:0,coupon_discount_price:1000,membership_discount_amount:0,set_product_discount_amount:0,app_discount_amount:0,market_other_discount_amount:0,payment_amount:42000}}]);
  await ingest('FASSTO_OUT','fassto',[{row_key:'S1',data:{slip_no:'S1',ord_no:'O1',shop_name:'스마트스토어',sales_channel:'NAVER',out_div:'parcel',work_status:'DONE',parcel_name:'CJ',ord_date:'2026-11-02',out_date:'2026-11-04',done_at:'2026-11-03T17:00:00+09:00',has_invoice:true}}]);
  await ingest('FASSTO_ITEM','fassto',[{row_key:'S1|P0',data:{slip_no:'S1',product_code:'P0',quantity:2}}]);
  await assert.rejects(()=>ingest('FASSTO_OUT','fassto',[{row_key:'S2',data:{slip_no:'S2',paid:true}}]),/허용하지 않은 칸: paid/);
  await d.exec('reset role');
  assert.deepEqual((await d.query('select pay_settle_amount::int p,settle_basis_date::text b from erp.kr_b2c_naver_settlements')).rows,[{p:10000,b:'2026-11-05'}]);
  assert.deepEqual((await d.query('select mall_id,quantity,paid,coupon_discount_price::int c from erp.kr_b2c_cafe24_order_items')).rows,[{mall_id:'mall-a',quantity:2,paid:true,c:1000}]);
  assert.deepEqual((await d.query('select order_id,shipping_fee::int f,points_spent_amount::int p from erp.kr_b2c_cafe24_orders')).rows,[{order_id:'X',f:3000,p:2000}]);
  assert.deepEqual((await d.query(`select ord_no,work_status,to_char(done_at at time zone 'Asia/Seoul','YYYY-MM-DD') d from erp.kr_b2c_fassto_outbounds`)).rows,[{ord_no:'O1',work_status:'DONE',d:'2026-11-03'}]);
  assert.deepEqual((await d.query('select slip_no,product_code,quantity from erp.kr_b2c_fassto_outbound_items')).rows,[{slip_no:'S1',product_code:'P0',quantity:2}]);
 }finally{await d.close();}
});

test('실행 기록: report·last·get_kr_b2c_sync_status, 최근 200건만',async()=>{
 const d=await db();
 try{
  const report=(...a)=>d.query('select public.kr_b2c_sync_report($1,$2,$3,$4,$5,$6,$7)',[KEY,...a]);
  await d.exec('set role anon');
  await assert.rejects(()=>d.query('select public.kr_b2c_sync_last($1)',['x'.repeat(48)]),/열쇠/);
  await report('NAVER_SETTLE','store-a','ok','2026-11-01','2026-11-30','정산 651행');
  await report('NAVER_SETTLE','store-a','error',null,null,'HTTP 401');
  await report('EZADMIN','ezadmin','ok','2026-10-25','2026-12-07','2,973행');
  await assert.rejects(()=>report('NAVER_SETTLE','store-a','maybe',null,null,''),/check|결과/);
  const last=(await d.query('select public.kr_b2c_sync_last($1) r',[KEY])).rows[0].r;
  const ns=last.find(x=>x.source==='NAVER_SETTLE');
  assert.deepEqual([ns.account,ns.status,ns.message,ns.last_ok_end],['store-a','error','HTTP 401','2026-11-30'],'최근 실행은 실패, 마지막 성공 끝은 유지');
  assert.equal(last.find(x=>x.source==='EZADMIN').last_ok_end,'2026-12-07');
  for(let i=0;i<205;i++)await report('FASSTO','fassto','ok','2026-11-01','2026-11-14','');
  await d.exec('reset role');
  assert.equal((await d.query(`select count(*)::int n from erp.kr_b2c_sync_runs where source_code='FASSTO'`)).rows[0].n,200);
  const call=()=>d.query('select public.get_kr_b2c_sync_status() r').then(x=>x.rows[0].r);
  await d.exec('set role anon');await assert.rejects(call,/permission denied/);await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'someone@example.com'})]);
  await d.exec('set role authenticated');await assert.rejects(call,/Unauthorized/);await d.exec('reset role');
  await d.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({email:'member@entropymakeup.com'})]);
  await d.exec('set role authenticated');
  const st=await call();assert.equal(st.length,3);assert.equal(st.find(x=>x.source==='NAVER_SETTLE').status,'error');
 }finally{await d.close();}
});

test('묶음 전체 거부·3001행 거부·같은 묶음 중복 행',async()=>{
 const d=await db();
 try{
  const ingest=(src,acc,rows)=>d.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb) r',[KEY,src,acc,JSON.stringify(rows)]).then(x=>x.rows[0].r);
  const count=async()=>{await d.exec('reset role');const n=(await d.query('select count(*)::int n from erp.kr_b2c_source_rows')).rows[0].n;await d.exec('set role anon');return n;};
  await d.exec('set role anon');
  const p2={...order(),row_key:'P2',data:{...order().data,product_order_id:'P2',receiver_name:'x'}};
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order(),p2]),/허용하지 않은 칸: receiver_name/);
  assert.equal(await count(),0,'앞 행이 유효해도 묶음 전체가 롤백');
  const many=Array.from({length:3001},(_,i)=>({row_key:'R'+i,data:{product_order_id:'R'+i}}));
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',many),/1개부터 3000개/);
  assert.equal(await count(),0);
  // 같은 묶음에 같은 row_key가 두 번: 순서대로 처리되어 첫째는 새 행, 둘째는 변경(revision 2, 이력 1건)
  const dup=[order(),order({quantity:5})];
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',dup),{new:1,changed:1,same:0});
  await d.exec('reset role');
  assert.deepEqual((await d.query(`select revision,(data->>'quantity')::int q from erp.kr_b2c_source_rows`)).rows,[{revision:2,q:5}]);
  assert.equal((await d.query('select count(*)::int n from erp.kr_b2c_source_changes')).rows[0].n,1);
 }finally{await d.close();}
});

test('권한: 회사 계정·anon 모두 원본 표·보기를 읽지 못하고 함수는 정해진 역할만',async()=>{
 const d=await db();
 try{
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'member@entropymakeup.com'})]);
  const rels=['kr_b2c_source_rows','kr_b2c_source_changes','kr_b2c_sync_runs','kr_b2c_source_fields','kr_b2c_naver_product_orders','kr_b2c_naver_settlements','kr_b2c_cafe24_order_items','kr_b2c_fassto_outbounds','kr_b2c_fassto_outbound_items'];
  for(const role of ['anon','authenticated']){
   await d.exec('set role '+role);
   for(const t of rels)await assert.rejects(()=>d.query('select * from erp.'+t),/permission denied/,role+' '+t);
   await assert.rejects(()=>d.query('select erp.kr_b2c_sync_summary()'),/permission denied/,role+' summary');
   await assert.rejects(()=>d.query('select erp.kr_b2c_value_ok($1,$2::jsonb)',['text','"a"']),/permission denied/,role+' value_ok');
   await d.exec('reset role');
  }
  await d.exec('set role authenticated');
  await assert.rejects(()=>d.query(`select public.kr_b2c_sync_ingest($1,'NAVER_ORDER','store-a','[]'::jsonb)`,[KEY]),/permission denied/);
  await assert.rejects(()=>d.query(`select public.kr_b2c_sync_report($1,'FASSTO','fassto','ok',null,'2026-11-01','')`,[KEY]),/permission denied/);
  await assert.rejects(()=>d.query('select public.kr_b2c_sync_last($1)',[KEY]),/permission denied/);
  await d.exec('reset role');
 }finally{await d.close();}
});
