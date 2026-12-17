const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const A='00000000-0000-0000-0000-000000000001',U='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000003';
const CUST='10000000-0000-0000-0000-000000000001',NEWCUST='10000000-0000-0000-0000-000000000009';
const CH='20000000-0000-0000-0000-000000000001',CH2='20000000-0000-0000-0000-000000000002',ST='30000000-0000-0000-0000-000000000001';

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema erp;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb default '{}');
  insert into auth.users values('${A}','entropyadmin@entropy.internal',now(),'{}'),('${U}','member@entropymakeup.com',now(),'{}'),('${O}','outside@example.com',now(),'{}');
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
  create table customers(id uuid primary key default gen_random_uuid(),name text not null,biz text,country text,supply_rate numeric);
  create table documents(id uuid primary key default gen_random_uuid(),name text,customer text,type text);
  insert into customers(id,name,country) values('${CUST}','가상 플랫폼','South Korea');
  create table tax_invoice_amounts(approval_number text primary key,supplier_business_number text,buyer_business_number text not null,customer_id uuid references customers(id),written_date date not null,issued_date date not null,record_kind text not null,currency text not null,supply_amount numeric not null,vat_amount numeric not null,gross_amount numeric not null,evidence jsonb not null default '{}',created_at timestamptz default now());
  create table erp.kr_b2c_sellers(seller_code text primary key,seller_name text,type_code text);
  insert into erp.kr_b2c_sellers values('90001','가상몰A','A'),('90002','가상몰B','A'),('EXT_TEST','보완','A');
  grant usage on schema public,auth to authenticated,anon;`);
 for(const table of ['invoices','invoice_items','products','stocks','schedules','tax_records','app_settings','product_details','invoice_drive_documents'])await db.exec(`create table ${table}(id uuid primary key default gen_random_uuid(),name text)`);
 for(const name of ['change-approvals.sql','contracts.sql','contacts.sql','tax-invoice-amount-customer.sql','customer-retail-prices.sql','tax-issuance.sql'])await db.exec(sql(name));
 return db;
}
const sql=name=>fs.readFileSync(path.join(__dirname,'../sql/'+name),'utf8');
const fn=async db=>{await db.exec('reset role');return (await db.query("select pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure) d")).rows[0].d;};

test('kr channels, stores and seller links are approval-only, validated and readable by company users',async()=>{
 const db=await setup();
 try{
  const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  const submit=async ops=>(await db.query('select submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(Array.isArray(ops)?ops:[ops]),'채널 등록',crypto.randomUUID()])).rows[0].r;
  const review=async id=>(await db.query('select review_change_request($1::uuid,$2,$3) r',[id,true,'확인'])).rows[0].r;
  const approve=async ops=>{await login(U);const r=await submit(ops);await login(A);return review(r.id);};
  const all=async table=>{await db.exec('reset role');return (await db.query(`select * from ${table} order by created_at`)).rows;};
  const channel=patch=>({table:'kr_channels',action:'insert',values:{id:CH,channel_code:'test-mall',channel_name:'가상 채널',customer_id:CUST,brand:'엔트로피',settle_model:'위탁',close_scope:'대상',scope_note:'',status:'운영',owner:'',admin_url:'',invoice_receive_email:'',sort_order:1,note:'',...patch}});

  // 허용 목록: 운영과 같은 끝(...'purchase_confirmations') 뒤에 표 3개만 더한다. 대기 중 요청은 그대로.
  await login(U);const pending=await submit({table:'customers',action:'insert',values:{name:'대기 중 거래처'}});
  await db.exec('reset role');
  const snapshot=(await db.query('select to_jsonb(r) r from approval_private.requests r where id=$1',[pending.id])).rows[0].r;
  const original=await fn(db);
  await db.exec(sql('kr-channels.sql'));
  assert.equal(await fn(db),original.replace("'customer_retail_prices','purchase_confirmations') or a is null","'customer_retail_prices','purchase_confirmations','kr_channels','kr_stores','kr_channel_sellers') or a is null"));
  assert.deepEqual((await db.query('select to_jsonb(r) r from approval_private.requests r where id=$1',[pending.id])).rows[0].r,snapshot);

  // 읽기·직접 쓰기
  await db.exec('set role anon');await assert.rejects(()=>db.query('select * from kr_channels'),/permission denied/);
  await login(O);await assert.rejects(()=>submit(channel({})),/UNAUTHORIZED/);
  await assert.rejects(()=>db.query('select * from get_kr_sales_sellers()'),/UNAUTHORIZED/);
  await db.exec('set role anon');await assert.rejects(()=>db.query('select * from get_kr_sales_sellers()'),/permission denied/);
  await login(U);
  assert.deepEqual((await db.query('select seller_code from get_kr_sales_sellers()')).rows.map(r=>r.seller_code),['90001','90002','EXT_TEST']);
  for(const command of [`insert into kr_channels(channel_code,channel_name,customer_id,settle_model) values('x1','x','${CUST}','위탁')`,'update kr_channels set note=1','delete from kr_stores','truncate kr_channel_sellers'])
   await assert.rejects(()=>db.exec(command),/permission denied|APPROVAL_REQUIRED/);

  // 입력 검사
  for(const patch of [{channel_code:'Test'},{channel_code:'a'},{channel_code:'has space'},{channel_code:'x'.repeat(41)},{channel_name:'  '},
   {brand:'기타'},{settle_model:'수수료'},{close_scope:'아니오'},{close_scope:'제외',scope_note:''},{status:'중단'},
   {opened_on:'2026-02-01',closed_on:'2026-01-01'},{admin_url:'ftp://x'},{invoice_receive_email:'not-mail'},{sort_order:'1'},{customer_id:null}])
   await assert.rejects(()=>submit(channel(patch)),undefined,JSON.stringify(patch));

  // 새 거래처 + 채널 + 점포 + 판매처 연결을 한 요청으로(화면이 만든 uuid)
  const bundle=[
   {table:'customers',action:'insert',values:{id:NEWCUST,name:'새 가상 법인',country:'South Korea'}},
   channel({customer_id:NEWCUST,channel_name:'  가상 채널  ',close_scope:'제외',scope_note:'시험 제외'}),
   {table:'kr_stores',action:'insert',values:{id:ST,channel_id:CH,store_name:'가상 1호점',store_code:'',invoice_branch_text:'',status:'운영',note:''}},
   {table:'kr_channel_sellers',action:'insert',values:{seller_code:'90001',channel_id:CH,note:''}}];
  await login(U);const request=await submit(bundle);assert.equal(request.status,'pending');
  assert.equal((await all('kr_channels')).length,0);
  await login(U);await assert.rejects(()=>review(request.id),/FORBIDDEN|ADMIN/);
  await login(A);assert.equal((await review(request.id)).status,'approved');
  const [saved]=await all('kr_channels');
  assert.equal(saved.customer_id,NEWCUST);assert.equal(saved.channel_name,'가상 채널');assert.equal(saved.close_scope,'제외');
  assert.equal((await all('kr_stores')).length,1);assert.equal((await all('kr_channel_sellers')).length,1);
  // 행이 생긴 뒤 회사 밖 계정은 세 표 모두 읽을 수 없다.
  await login(O);for(const t of ['kr_channels','kr_stores','kr_channel_sellers'])await assert.rejects(()=>db.query(`select * from ${t}`),/UNAUTHORIZED/);

  // 중복·연결 규칙
  await login(U);
  await assert.rejects(()=>submit(channel({id:CH2})),/unique|duplicate/);
  await assert.rejects(()=>submit({table:'kr_stores',action:'insert',values:{channel_id:CH,store_name:'가상 1호점',status:'운영'}}),/unique|duplicate/);
  await approve(channel({id:CH2,channel_code:'test-mall-2',settle_model:'사입'}));
  await login(U);
  await assert.rejects(()=>submit({table:'kr_channel_sellers',action:'insert',values:{seller_code:'90001',channel_id:CH2,note:''}}),/unique|duplicate/);
  await assert.rejects(()=>submit({table:'kr_channel_sellers',action:'insert',values:{seller_code:'99999',channel_id:CH2,note:''}}),/foreign key|violates/);
  await assert.rejects(()=>submit({table:'kr_stores',action:'insert',values:{channel_id:CH2,store_name:'x',status:'휴점'}}),/kr_stores_status|check/);

  // 점포가 있는 채널은 지울 수 없고, 점포·연결을 먼저 지우면 된다.
  let current=(await all('kr_channels')).find(r=>r.id===CH);
  await login(U);await assert.rejects(()=>submit({table:'kr_channels',action:'delete',key:{id:CH},before:current}),/foreign key|violates/);
  const store=(await all('kr_stores'))[0],link=(await all('kr_channel_sellers'))[0];
  current=(await all('kr_channels')).find(r=>r.id===CH);
  await approve([
   {table:'kr_channel_sellers',action:'delete',key:{seller_code:'90001'},before:link},
   {table:'kr_stores',action:'delete',key:{id:store.id},before:store},
   {table:'kr_channels',action:'delete',key:{id:CH},before:current}]);
  assert.deepEqual((await all('kr_channels')).map(r=>r.id),[CH2]);

  // 수정은 승인 후 반영, 오래된 요청은 STALE_DATA
  current=(await all('kr_channels'))[0];
  const update={table:'kr_channels',action:'update',key:{id:CH2},before:current,values:{status:'휴점'}};
  await login(U);const first=await submit(update),stale=await submit({...update,values:{status:'종료'}});
  await login(A);await review(first.id);await assert.rejects(()=>review(stale.id),/STALE_DATA/);
  assert.equal((await all('kr_channels'))[0].status,'휴점');

  // 허용 목록이 예상과 다르면 전체 설치가 롤백된다.
  await db.exec('reset role');
  await assert.rejects(()=>db.exec(sql('kr-channels.sql')),/already exists|allowlist changed/);await db.exec('rollback');
 }finally{await db.close();}
});

test('kr-channels.sql aborts on an unexpected allowlist without leaving tables',async()=>{
 const db=await setup();
 try{
  const original=await fn(db);
  await db.exec(`do $x$begin execute replace(pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure),$m$'purchase_confirmations') or a is null$m$,$m$'purchase_confirmations','other') or a is null$m$);end $x$`);
  assert.notEqual(await fn(db),original);
  await assert.rejects(()=>db.exec(sql('kr-channels.sql')),/allowlist changed/);await db.exec('rollback');
  assert.equal((await db.query("select to_regclass('public.kr_channels') r")).rows[0].r,null);
 }finally{await db.close();}
});
