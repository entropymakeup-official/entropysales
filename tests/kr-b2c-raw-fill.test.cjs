const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');

const KEY='k'.repeat(48);
async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  grant usage on schema public to anon,authenticated;grant usage on schema erp to anon,authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text not null);
  create table erp.sales_channel_daily_metric(order_channel_id bigint not null,metric_on date not null,our_sales_amount numeric,order_count integer,cancel_count integer,sold_quantity integer,return_amount numeric);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 for(const f of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-raw-fill.sql'])await d.exec(fs.readFileSync(path.join(__dirname,'../sql',f),'utf8'));
 await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[crypto.createHash('sha256').update(KEY).digest('hex')]);
 return d;
}
const raw=(d,src,acc,key,data)=>d.query('insert into erp.kr_b2c_source_rows(source_code,account_code,row_key,data) values($1,$2,$3,$4::jsonb)',[src,acc,key,JSON.stringify(data)]);
const po=(id,order,o={})=>({product_order_id:id,order_id:order,product_order_status:'PURCHASE_DECIDED',product_id:'111',ordered_at:'2026-11-30T23:30:00+09:00',quantity:2,...o});
const st=(id,order,amt,o={})=>({product_order_id:id,order_id:order,product_order_type:'PROD_ORDER',settle_type:'NORMAL_SETTLE_ORIGINAL',settle_basis_date:'2026-12-05',pay_settle_amount:amt,...o});
const item=(code,order,o={})=>({order_item_code:code,order_id:order,order_status:'N50',product_code:'P0001',order_date:'2026-12-02T10:00:00+09:00',paid:true,canceled:false,quantity:2,product_price:18000,option_price:1000,...o});

test('kr_b2c_fill_from_raw: 스마트스토어 정산·자사몰 품목을 이지어드민에 없는 주문만 보완 행으로, 손으로 넣은 행은 그대로',async()=>{
 const d=await db();
 try{
  // 스마트스토어: 1001 정산됨(보완), 1002 정산 안 됨, 1003 이지어드민에 있음, 1004 손으로 넣은 행, 배송비 행·다른 스토어는 제외
  await raw(d,'NAVER_ORDER','entropy-smartstore','2026001',po('2026001','209001'));
  await raw(d,'NAVER_ORDER','entropy-smartstore','2026002',po('2026002','209002'));
  await raw(d,'NAVER_ORDER','entropy-smartstore','2026003',po('2026003','209003'));
  await raw(d,'NAVER_ORDER','entropy-smartstore','2026004',po('2026004','209004'));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','a',st('2026001','209001',30000));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','a2',st('2026001','209001',-5000,{settle_type:'RETURN_SETTLE'}));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','b',st('2026003','209003',20000));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','c',st('2026004','209004',99999));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','dlv',st('2026001','209001',3000,{product_order_type:'DELIVERY'}));
  await raw(d,'NAVER_SETTLE','morandipark-smartstore','m',st('2027001','209101',7000));
  await d.query(`insert into erp.kr_b2c_naver_lines(product_order_id,order_id,ordered_on,product_id,product_name,quantity,settle_amount,source_file_name) values('2026004','209004','2026-11-30','111','브로우 펜슬',1,12000,'manual.csv')`);
  // 자사몰: A 정상(보완), B 취소, C 이지어드민에 있음, D 반품 완료, 다른 몰은 제외
  await raw(d,'CAFE24_ITEM','pshsh0801','A-01',item('A-01','A'));
  await raw(d,'CAFE24_ITEM','pshsh0801','B-01',item('B-01','B',{order_status:'C40',canceled:true}));
  await raw(d,'CAFE24_ITEM','pshsh0801','C-01',item('C-01','C'));
  await raw(d,'CAFE24_ITEM','pshsh0801','D-01',item('D-01','D',{order_status:'R40',refund_date:'2026-12-06T10:00:00+09:00'}));
  await raw(d,'CAFE24_ITEM','pshsh0821','M-01',item('M-01','M'));
  await d.exec(`insert into erp.kr_b2c_import_files(source_file_name,source_sha256,chunk_no,chunk_count,basis_code,coverage_start_on,coverage_end_on,row_count) values('t.xls',repeat('a',64),1,1,'collected','2026-11-01','2026-12-31',0)`);
  let mn=0;
  const ez=(seller,order,detail)=>d.query(`insert into erp.kr_b2c_order_lines(manage_no,product_manage_no,seller_code,order_number,order_detail_number,status_text,cs_text,order_qty,product_qty,sale_amount,settle_amount,refund_amount,ordered_on,collected_on,first_import_file_id,last_import_file_id)
   values($1,1,$2,$3,$4,'배송','정상',1,1,1,1,0,'2026-12-02','2026-12-02',1,1)`,[++mn,seller,order,detail]);
  await ez('10051','209003','2026003');
  await ez('10072','C','D-20261202-0000001-00');

  await d.exec('set role anon');
  await assert.rejects(()=>d.query('select public.kr_b2c_fill_from_raw($1)',['x'.repeat(48)]),/열쇠/);
  const first=(await d.query('select public.kr_b2c_fill_from_raw($1) r',[KEY])).rows[0].r;
  assert.deepEqual(first,{naver:{new:1,changed:0},cafe24:{new:3,changed:0,removed:0}});
  assert.deepEqual((await d.query('select public.kr_b2c_fill_from_raw($1) r',[KEY])).rows[0].r,{naver:{new:0,changed:0},cafe24:{new:0,changed:0,removed:0}},'두 번째는 바뀐 것 없음');
  await d.exec('reset role');

  const nv=(await d.query(`select product_order_id,order_id,ordered_on::text,product_name,quantity,settle_amount::int,settle_basis_on::text,source_file_name from erp.kr_b2c_naver_lines order by 1`)).rows;
  assert.deepEqual(nv,[
   {product_order_id:'2026001',order_id:'209001',ordered_on:'2026-11-30',product_name:'브로우 펜슬',quantity:2,settle_amount:25000,settle_basis_on:'2026-12-05',source_file_name:'auto:naver-settle'},
   {product_order_id:'2026004',order_id:'209004',ordered_on:'2026-11-30',product_name:'브로우 펜슬',quantity:1,settle_amount:12000,settle_basis_on:null,source_file_name:'manual.csv'}],
   '주문일은 한국 날짜, 정산은 상품주문별 합(배송비 제외), 손으로 넣은 행은 그대로');
  const ex=(await d.query(`select line_id,order_id,ordered_on::text,quantity,sale_amount::int,refund_amount::int,canceled from erp.kr_b2c_ext_lines where seller_code='EXT_CAFE_ENTROPY' order by 1`)).rows;
  assert.deepEqual(ex,[
   {line_id:'A-01',order_id:'A',ordered_on:'2026-12-02',quantity:2,sale_amount:38000,refund_amount:0,canceled:false},
   {line_id:'B-01',order_id:'B',ordered_on:'2026-12-02',quantity:2,sale_amount:38000,refund_amount:0,canceled:true},
   {line_id:'D-01',order_id:'D',ordered_on:'2026-12-02',quantity:2,sale_amount:38000,refund_amount:38000,canceled:false}]);

  // 이지어드민에 A 주문이 나중에 들어오면: 조회에서 빠지고, 다음 채우기 때 자동 행도 지운다.
  await ez('10072','A','D-20261202-0000002-00');
  await d.exec(`set request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';set request.jwt.claims='{"email":"x@entropymakeup.com"}';set role authenticated`);
  const sales=(await d.query(`select public.get_kr_b2c_sales('2026-11-01','2026-12-31') r`)).rows[0].r;
  const by=s=>sales.daily.filter(x=>x.s===s).reduce((a,x)=>a+Number(x.rev),0);
  assert.equal(by('EXT_CAFE_ENTROPY'),38000,'A는 이지어드민과 겹쳐 빠지고 D만(B는 취소)');
  assert.equal(by('EXT_NAVER_SS'),37000,'1001 25,000 + 손으로 넣은 1004 12,000');
  await d.exec('reset role');
  assert.deepEqual((await d.query('select erp.kr_b2c_fill_from_raw() r')).rows[0].r.cafe24,{new:0,changed:0,removed:1});
  // 정산이 바뀌면(추가 차감) 자동 행만 고친다.
  await raw(d,'NAVER_SETTLE','entropy-smartstore','a3',st('2026001','209001',-1000,{settle_type:'RETURN_SETTLE'}));
  await raw(d,'NAVER_SETTLE','entropy-smartstore','c2',st('2026004','209004',1));
  assert.deepEqual((await d.query('select erp.kr_b2c_fill_from_raw() r')).rows[0].r.naver,{new:0,changed:1});
  assert.equal((await d.query(`select settle_amount::int a from erp.kr_b2c_naver_lines where product_order_id='2026001'`)).rows[0].a,24000);
  assert.equal((await d.query(`select settle_amount::int a from erp.kr_b2c_naver_lines where product_order_id='2026004'`)).rows[0].a,12000);
 }finally{await d.close();}
});
