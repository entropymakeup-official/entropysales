const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');

const sql=f=>fs.readFileSync(path.join(__dirname,'../sql',f),'utf8');
async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
  grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text not null);
  create table erp.sales_channel_daily_metric(order_channel_id bigint not null,metric_on date not null,our_sales_amount numeric,order_count integer,cancel_count integer,sold_quantity integer,return_amount numeric);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 for(const f of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-cafe24-order.sql','kr-b2c-typed.sql','kr-b2c-close-invoices.sql','kr-b2c-close.sql','kr-b2c-close-months.sql'])await d.exec(sql(f));
 return d;
}

// 가짜 자료(실제 주문·금액 아님)
async function seed(d){
 await d.exec(`insert into erp.kr_b2c_sellers(seller_code,seller_name,type_code) values('EXT_GROUPBUY','공구 보완','B') on conflict do nothing;
  insert into erp.kr_b2c_import_files(source_file_name,source_sha256,chunk_no,chunk_count,basis_code,coverage_start_on,coverage_end_on,row_count)
   values('t.xlsx',repeat('a',64),1,1,'collected','2026-10-01','2026-11-30',1);`);
 const L=[ // seller,order,detail,cs,sale,refund,ordered,shipped,canceled
  ['10052','M1','M1-1','정상',10000,0,'2026-11-04','2026-11-05',null],
  ['10052','M2','M2-1','정상',5000,0,'2026-11-20',null,null],
  ['10052','M3','M3-1','배송전 전체 취소',3000,0,'2026-11-03',null,'2026-11-03'],
  ['10052','M4','M4-1','정상',4000,0,'2026-10-25','2026-11-02',null],
  ['10052','M5','M5-1','정상',6000,0,'2026-10-20','2026-10-28',null],
  ['10052','M6','M6-1','배송후 전체 취소',2000,0,'2026-10-08','2026-10-10','2026-11-15'],
  ['10051','2026110200000001','2026110211111111','정상',21000,0,'2026-11-02','2026-11-03',null],
  ['10051','2026110300000002','2026110322222222','정상',15000,0,'2026-11-03','2026-11-04',null],
  ['10072','20261105-0000001','C1-1','정상',30000,0,'2026-11-05','2026-11-06',null],
  ['10072','20261030-0000000','C0-1','정상',8000,0,'2026-10-30','2026-11-07',null],
  ['10093','S1','S1-1','정상',1000,0,'2026-11-05','2026-11-05',null],
  ['10184','Y1','Y1-1','정상',9000,0,'2026-11-08','2026-11-08',null],
 ];
 let n=0;
 for(const [s,o,dn,cs,sale,ref,od,sh,cn] of L){n++;
  await d.query(`insert into erp.kr_b2c_order_lines(manage_no,product_manage_no,seller_code,order_number,order_detail_number,status_text,cs_text,order_qty,product_qty,
   sale_amount,settle_amount,refund_amount,ordered_on,collected_on,shipped_at,canceled_on,first_import_file_id,last_import_file_id)
   values($1,1,$2,$3,$4,'배송',$5,1,1,$6,$6,$7,$8,$8,$9,$10,1,1)`,[n,s,o,dn,cs,sale,ref,od,sh,cn]);}
 const src=(code,acc,key,data)=>d.query('insert into erp.kr_b2c_source_rows(source_code,account_code,row_key,data) values($1,$2,$3,$4)',[code,acc,key,JSON.stringify(data)]);
 await src('NAVER_SETTLE','entropy-smartstore','2026110211111111|PROD_ORDER|NORMAL_SETTLE_ORIGINAL|2026-11-10',{product_order_id:'2026110211111111',order_id:'2026110200000001',product_order_type:'PROD_ORDER',settle_basis_date:'2026-11-10',pay_settle_amount:19000});
 await src('NAVER_SETTLE','entropy-smartstore','2026110200000001|DELIVERY|NORMAL_SETTLE_ORIGINAL|2026-11-10',{product_order_id:null,order_id:'2026110200000001',product_order_type:'DELIVERY',settle_basis_date:'2026-11-10',pay_settle_amount:3000});
 await src('NAVER_ORDER','entropy-smartstore','2026101999999999',{order_id:'2026101900000009',dispatched_at:'2026-10-20T10:00:00+09:00',return_completed_at:'2026-11-20T10:00:00+09:00',total_payment_amount:12000});
 await src('CAFE24_ORDER','pshsh0801','20261105-0000001',{order_id:'20261105-0000001',paid:true,canceled:false,order_price_amount:30000,coupon_discount_price:2000,membership_discount_amount:1000,
  points_spent_amount:500,naver_point:1000,credits_spent_amount:0,shipping_fee:3000,shipping_fee_discount_amount:0});
 await src('CAFE24_ITEM','pshsh0801','20261105-0000001-01',{order_id:'20261105-0000001',order_status:'N40',product_price:20000,option_price:0,quantity:1,additional_discount_price:1000,coupon_discount_price:1500});
 await src('CAFE24_ITEM','pshsh0801','20261105-0000001-02',{order_id:'20261105-0000001',order_status:'C40',product_price:10000,option_price:0,quantity:1,additional_discount_price:0,coupon_discount_price:500});
 await src('CAFE24_ITEM','pshsh0801','20261020-0000005-01',{order_id:'20261020-0000005',order_status:'R40',product_price:7000,option_price:0,quantity:1,refund_date:'2026-11-25T10:00:00+09:00'});
 await d.exec(`insert into erp.kr_b2c_close_invoices(approval_number,seller_code,written_date,record_kind,supply_amount,vat_amount,gross_amount) values
  ('20261130-0000000001','EXT_SICOR','2026-11-30','original',100000,10000,110000),('20261115-0000000002','EXT_SICOR','2026-11-15','original',-50000,-5000,-55000);
  insert into erp.kr_b2c_ext_lines(seller_code,line_id,order_id,ordered_on,quantity,sale_amount,source_file_name) values('EXT_GROUPBUY','G1','G1','2026-11-14',1,100000,'가짜');`);
}
const asUser=async(d,email)=>{await d.exec(`set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false),
 set_config('request.jwt.claims','${JSON.stringify({email})}',false);`);};

test('get_kr_b2c_close: 채널별 결산 금액·상태·제외 표',async()=>{
 const d=await db();
 try{
  await seed(d);
  await asUser(d,'staff@entropymakeup.com');
  const r=(await d.query("select public.get_kr_b2c_close('2026-11') r")).rows[0].r;
  const by=Object.fromEntries(r.rows.map(x=>[x.channel,x]));
  const pick=(c,...k)=>k.map(x=>by[c][x]);
  assert.equal(r.api_on,true);
  // 위탁: 배송일 달, 배송일 없으면 주문일(임시), 배송 전 전체 취소 제외, '배송후 취소'는 취소일 달 반품(임시)
  assert.deepEqual(pick('10052','product','returns','total','status','st_shipping','st_returns','provisional'),[19000,2000,17000,'임시','자료 없음','임시',1]);
  // 스마트스토어: 정산 금액, 정산 전 이지어드민(임시), 정산 배송비, 반품 완료일 달 차감
  assert.deepEqual(pick('10051','product','shipping','returns','total','status','st_shipping','st_returns'),[34000,3000,12000,25000,'임시','임시','확정']);
  // 자사몰: 할인 전 − 배송 전 취소 품목 − 회사 부담 할인 − 적립금 + 배송비, 네이버포인트는 차감 안 함. 카페24 자료 없는 주문은 이지어드민(임시)
  assert.deepEqual(pick('10072','product','discount','points','shipping','returns','total','status'),[28000,3500,500,3000,7000,20000,'임시']);
  assert.deepEqual(pick('10096','group','product','status','st_shipping'),['공구(총액)',100000,'확정','자료 없음']);
  assert.deepEqual(pick('EXT_SICOR','group','total','supply','status','st_shipping'),['역발행·직매입(순액)',55000,50000,'확정','해당 없음']);
  assert.deepEqual(pick('10184','total','status','lines'),[0,'자료 없음',1],'계산서 채널인데 계산서가 없으면 자료 없음');
  assert.equal(by['10052'].supply,Math.round(17000/1.1));
  assert.deepEqual(r.excluded.map(x=>[x.code,x.amount,x.lines]),[['10093',1000,1]]);
  // 10월: 지난 기간 보충으로 카페24·네이버 정산은 2025-04부터 쓴다. 네이버 반품 완료일은 2026-11부터라 그 전은 이지어드민 '배송후 취소'(임시).
  const o=(await d.query("select public.get_kr_b2c_close('2026-10') r")).rows[0].r;
  const ob=Object.fromEntries(o.rows.map(x=>[x.channel,x]));
  assert.deepEqual([o.api_on,o.cafe_on,o.settle_on,o.ret_on],[true,true,true,false]);
  assert.deepEqual([ob['10052'].product,ob['10052'].status],[8000,'확정']);
  assert.deepEqual([ob['10051'].total,ob['10051'].st_shipping,ob['10051'].st_returns],[0,'확정','자료 없음'],'반품 완료일 자료 전');
  assert.deepEqual([ob['10072'].total,ob['10072'].st_shipping],[0,'확정'],'자사몰은 카페24 주문 금액(10월 출고 없음)');
  // 2025-03: API 자료 전 달은 이지어드민 금액, 배송비 자료 없음
  const p=(await d.query("select public.get_kr_b2c_close('2025-03') r")).rows[0].r;
  assert.deepEqual([p.api_on,p.cafe_on,p.settle_on],[false,false,false]);
  assert.equal(p.rows.find(x=>x.channel==='10051'),undefined);
  await assert.rejects(()=>d.query("select public.get_kr_b2c_close('2026-13')"),/INVALID_MONTH/);
  await asUser(d,'someone@example.com');
  await assert.rejects(()=>d.query("select public.get_kr_b2c_close('2026-11')"),/Unauthorized/);
  await d.exec('reset role');
  await d.exec('set role anon');
  await assert.rejects(()=>d.query("select public.get_kr_b2c_close('2026-11')"),/permission denied/);
  await d.exec('reset role');
  await d.exec(sql('kr-b2c-close.sql'));await d.exec(sql('kr-b2c-close-months.sql'));
 }finally{await d.close();}
});
