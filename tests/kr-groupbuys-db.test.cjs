const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const {PGlite}=require('@electric-sql/pglite');
// 공구 관리 DB(sql/kr-groupbuys.sql). 숫자·이름은 모두 가짜 값이다(공개 레포).
const A='00000000-0000-0000-0000-000000000001',U='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000003';
const P1='40000000-0000-0000-0000-000000000001',P2='40000000-0000-0000-0000-000000000002';
const G1='50000000-0000-0000-0000-000000000001',G2='50000000-0000-0000-0000-000000000002',G3='50000000-0000-0000-0000-000000000003';
const KEY='k'.repeat(48);
const sql=name=>fs.readFileSync(path.join(__dirname,'../sql/'+name),'utf8');

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema erp;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb default '{}');
  insert into auth.users values('${A}','entropyadmin@entropy.internal',now(),'{}'),('${U}','member@entropymakeup.com',now(),'{}'),('${O}','outside@example.com',now(),'{}');
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
  create table customers(id uuid primary key default gen_random_uuid(),name text not null,biz text,country text,supply_rate numeric);
  create table documents(id uuid primary key default gen_random_uuid(),name text,customer text,type text);
  create table tax_invoice_amounts(approval_number text primary key,supplier_business_number text,buyer_business_number text not null,customer_id uuid references customers(id),written_date date not null,issued_date date not null,record_kind text not null,currency text not null,supply_amount numeric not null,vat_amount numeric not null,gross_amount numeric not null,evidence jsonb not null default '{}',created_at timestamptz default now());
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;
  grant usage on schema public,auth to authenticated,anon;grant usage on schema erp to anon,authenticated;`);
 for(const table of ['invoices','invoice_items','products','stocks','schedules','tax_records','app_settings','product_details','invoice_drive_documents'])await db.exec(`create table ${table}(id uuid primary key default gen_random_uuid(),name text)`);
 await db.exec(`insert into products(id,name) values('${P1}','가상 브로우 컬러'),('${P2}','가상 파우치')`);
 for(const name of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-typed.sql','change-approvals.sql','contracts.sql','contacts.sql','tax-invoice-amount-customer.sql','customer-retail-prices.sql','tax-issuance.sql','kr-channels.sql'])await db.exec(sql(name));
 await db.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[crypto.createHash('sha256').update(KEY).digest('hex')]);
 return db;
}
const fn=async db=>{await db.exec('reset role');return (await db.query("select pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure) d")).rows[0].d;};
const kstToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const ymd=d=>d.replaceAll('-','');

test('kr groupbuys: approval-only tables, validation, source/sale-mode check, stats and candidates',async()=>{
 const db=await setup();
 try{
  const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  const submit=async ops=>(await db.query('select submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(Array.isArray(ops)?ops:[ops]),'공구 등록',crypto.randomUUID()])).rows[0].r;
  const review=async id=>(await db.query('select review_change_request($1::uuid,$2,$3) r',[id,true,'확인'])).rows[0].r;
  const approve=async ops=>{await login(U);const r=await submit(ops);await login(A);return review(r.id);};
  const gb=(id,patch={})=>({table:'kr_groupbuys',action:'insert',values:{id,name:'가상 공구',partner:'가상 인플루언서',brand:'엔트로피',sale_mode:'자사몰 링크',start_on:'2026-11-12',end_on:'2026-11-16',
   commission_rate:10,owner:'담당자',evidence_url:'https://drive.google.com/file/d/fake',no_gift:false,close_state:'열림',note:'',...patch}});
  const src=(groupbuy_id,source_kind,source_ref)=>({table:'kr_groupbuy_sources',action:'insert',values:{groupbuy_id,source_kind,source_ref}});

  // 상품명 칸 추가 SQL은 이미 설치된 수집 표에 여러 번 적용해도 된다.
  await db.exec(sql('kr-b2c-cafe24-product-name.sql'));await db.exec(sql('kr-b2c-cafe24-product-name.sql'));
  assert.equal((await db.query("select count(*)::int n from erp.kr_b2c_source_fields where source_code='CAFE24_ITEM' and field_name='product_name'")).rows[0].n,1);

  // 허용 목록: 운영과 같은 끝(...'kr_channel_sellers') 뒤에 표 4개만 더한다. 대기 중 요청은 그대로.
  await login(U);const pending=await submit({table:'customers',action:'insert',values:{name:'대기 중 거래처'}});
  await db.exec('reset role');
  const snapshot=(await db.query('select to_jsonb(r) r from approval_private.requests r where id=$1',[pending.id])).rows[0].r;
  const original=await fn(db);
  await db.exec(sql('kr-groupbuys.sql'));
  assert.equal(await fn(db),original.replace("'kr_channels','kr_stores','kr_channel_sellers') or a is null","'kr_channels','kr_stores','kr_channel_sellers','kr_groupbuys','kr_groupbuy_products','kr_groupbuy_gifts','kr_groupbuy_sources') or a is null"));
  assert.deepEqual((await db.query('select to_jsonb(r) r from approval_private.requests r where id=$1',[pending.id])).rows[0].r,snapshot);

  // 읽기·직접 쓰기
  await db.exec('set role anon');await assert.rejects(()=>db.query('select * from kr_groupbuys'),/permission denied/);
  await assert.rejects(()=>db.query('select get_kr_groupbuy_stats()'),/permission denied/);
  await login(O);await assert.rejects(()=>submit(gb(G1)),/UNAUTHORIZED/);
  await assert.rejects(()=>db.query('select get_kr_groupbuy_stats()'),/UNAUTHORIZED/);
  await assert.rejects(()=>db.query('select get_kr_groupbuy_candidates()'),/UNAUTHORIZED/);
  await login(U);
  for(const command of [`insert into kr_groupbuys(name,partner,sale_mode,start_on,end_on,commission_rate,owner,evidence_url) values('x','x','자사몰 링크','2026-11-01','2026-11-02',1,'x','https://x')`,'update kr_groupbuys set note=1','delete from kr_groupbuy_sources','truncate kr_groupbuy_gifts'])
   await assert.rejects(()=>db.exec(command),/permission denied|APPROVAL_REQUIRED/);

  // 입력 검사
  for(const patch of [{name:'  '},{partner:''},{brand:'기타'},{sale_mode:'라이브'},{end_on:'2026-11-01'},{commission_rate:101},{commission_rate:-1},{owner:''},
   {evidence_url:'http://drive.google.com/x'},{evidence_url:'드라이브'},{close_state:'완료'}])
   await assert.rejects(()=>approve(gb(G1,patch)),/violates check constraint|INVALID/,JSON.stringify(patch));
  await assert.rejects(()=>approve(gb(G1,{commission_rate:'10'})),/INVALID_NUMBER/);

  // 등록: 공구 + 대상 상품 + 사은품 + 카페24 출처를 한 요청으로. 앞뒤 공백은 지운다.
  await approve([gb(G1,{name:'  가상 공구  '}),
   {table:'kr_groupbuy_products',action:'insert',values:{groupbuy_id:G1,product_id:P1,sale_price:19000,expected_qty:100}},
   {table:'kr_groupbuy_gifts',action:'insert',values:{groupbuy_id:G1,product_id:P2,gift_text:'',qty:100}},
   src(G1,'카페24 상품','410')]);
  await login(U);
  assert.equal((await db.query('select name from kr_groupbuys where id=$1',[G1])).rows[0].name,'가상 공구');
  for(const ops of [[{table:'kr_groupbuy_products',action:'insert',values:{groupbuy_id:G1,product_id:P1,sale_price:1,expected_qty:1}}],
   [{table:'kr_groupbuy_products',action:'insert',values:{groupbuy_id:G1,product_id:P2,sale_price:-1,expected_qty:1}}],
   [{table:'kr_groupbuy_products',action:'insert',values:{groupbuy_id:G1,product_id:P2,sale_price:1,expected_qty:0}}],
   [{table:'kr_groupbuy_gifts',action:'insert',values:{groupbuy_id:G1,product_id:null,gift_text:' ',qty:1}}],
   [src(G1,'카페24 상품','A410')],[src(G1,'카페24 상품','410')],[src(G1,'매출 보완행','GB-1')]])
   await assert.rejects(()=>approve(ops),/violates|duplicate key|INVALID/,JSON.stringify(ops));
  // 출처가 있는데 판매 방식을 바꾸면 거부.
  await db.exec('reset role');const before=(await db.query('select to_jsonb(g) r from kr_groupbuys g where id=$1',[G1])).rows[0].r;
  await assert.rejects(()=>approve({table:'kr_groupbuys',action:'update',key:{id:G1},before,values:{sale_mode:'공구사 몰'}}),/INVALID_GROUPBUY_SOURCE/);

  // 공구사 몰 공구 + 보완 행 출처, 취소된 공구.
  await approve([gb(G2,{name:'가상 몰 공구',sale_mode:'공구사 몰',no_gift:true}),src(G2,'매출 보완행','GB-FAKE-1'),src(G2,'매출 보완행','GB-MISSING')]);
  await approve([gb(G3,{name:'취소된 공구',close_state:'취소'}),src(G3,'카페24 상품','410')]);

  // 카페24 품목(자동 수집 경로)과 공구 보완 행.
  await db.exec('reset role');
  const today=kstToday();
  const item=(code,d,patch={})=>({row_key:code,data:{order_item_code:code,order_id:code.slice(0,-3),order_status:'N40',product_no:'410',product_name:'[히든링크] 가상 X ENTROPY',
   order_date:d+'T10:00:00+09:00',canceled:false,quantity:1,product_price:20000,option_price:0,additional_discount_price:0,coupon_discount_price:500,app_item_discount_amount:0,...patch}});
  const rows=[item('20261112-0000001-01','2026-11-12'),item('20261112-0000001-02','2026-11-12',{product_no:'99',product_name:'일반 상품'}),
   item('20261113-0000002-01','2026-11-13',{quantity:2,option_price:1000}),
   item('20261113-0000003-01','2026-11-13',{canceled:true,order_status:'C40'}),
   item('20261114-0000004-01','2026-11-14',{order_status:'R40',refund_date:'2026-11-20T10:00:00+09:00'}),
   item('20261120-0000005-01','2026-11-20'),item('20261020-0000006-01','2026-10-20'),
   item(ymd(today)+'-0000007-01',today,{product_no:'500',product_name:'공구 세트'}),item(ymd(today)+'-0000008-01',today,{product_no:'501',product_name:'일반'})];
  await db.exec('set role anon');
  await db.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb)',[KEY,'CAFE24_ITEM','pshsh0801',JSON.stringify(rows)]);
  await db.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb)',[KEY,'CAFE24_ITEM','pshsh0821',JSON.stringify([item('20261112-0000009-01','2026-11-12')])]);
  await db.exec('reset role');
  await db.exec(`insert into erp.kr_b2c_ext_lines(seller_code,line_id,order_id,ordered_on,quantity,sale_amount,refund_amount,canceled,source_file_name) values
   ('EXT_GROUPBUY','GB-FAKE-1-1','GB-FAKE-1','2026-11-30',10,300000,0,false,'test'),('EXT_GROUPBUY','GB-FAKE-1-2','GB-FAKE-1','2026-11-30',2,60000,5000,false,'test'),
   ('EXT_GROUPBUY','GB-FAKE-1-3','GB-FAKE-1','2026-11-30',1,30000,0,true,'test')`);

  await login(U);
  const stats=(await db.query('select get_kr_groupbuy_stats() r')).rows[0].r;
  assert.equal(stats.cafe24_through.pshsh0801,today);
  assert.deepEqual(stats.stats.map(s=>s.groupbuy_id).sort(),[G1,G2],'취소된 공구는 빠진다');
  const s1=stats.stats.find(s=>s.groupbuy_id===G1);
  // 기간 안 410번(다른 몰·다른 상품번호 제외): 주문 1(1개) + 주문 2(2개, 옵션 1000) + 반품 주문 4(1개). 취소 주문 3은 취소 수량.
  assert.deepEqual(s1.cafe24,{orders:3,units:4,gross:20000+42000+20000,discount:1500,canceled_units:1,returns:20000,outside_orders:2,
   first_on:'2026-11-12',last_on:'2026-11-14',products:[{product_no:'410',name:'[히든링크] 가상 X ENTROPY',units:4,gross:82000}]});
  assert.equal(s1.ext,null);
  const s2=stats.stats.find(s=>s.groupbuy_id===G2);
  assert.equal(s2.cafe24,null);
  assert.deepEqual(s2.ext,{lines:3,units:12,gross:360000,returns:5000,first_on:'2026-11-30',last_on:'2026-11-30',missing:['GB-MISSING']});

  const cand=(await db.query('select get_kr_groupbuy_candidates() r')).rows[0].r;
  // 공구 후보(이름에 '히든'·'공구'·'X ENTROPY')가 먼저, 그 안에서는 최근 판매 순. 취소 품목은 수량에서 뺀다.
  assert.deepEqual(cand.cafe24.map(c=>[c.mall,c.product_no,c.flagged,c.units]),
   [['pshsh0801','500',true,1],['pshsh0801','410',true,6],['pshsh0821','410',true,1],['pshsh0801','501',false,1],['pshsh0801','99',false,1]]);
  assert.deepEqual(cand.ext.map(e=>[e.order_id,e.gross]),[['GB-FAKE-1',360000]]);
 }finally{await db.close();}
});
