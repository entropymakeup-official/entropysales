const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const {PGlite}=require('@electric-sql/pglite');
// 국내 영업관리 2단계 DB(sql/kr-terms.sql). 숫자·이름은 모두 가짜 값이다(공개 레포).
const A='00000000-0000-0000-0000-000000000001',U='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000003';
const CUST='10000000-0000-0000-0000-000000000001',CH='20000000-0000-0000-0000-000000000001',CH2='20000000-0000-0000-0000-000000000002';
const ST='30000000-0000-0000-0000-000000000001',ST2='30000000-0000-0000-0000-000000000002';
const K1='60000000-0000-0000-0000-000000000001',K2='60000000-0000-0000-0000-000000000002';
const T1='70000000-0000-0000-0000-000000000001',T2='70000000-0000-0000-0000-000000000002',T3='70000000-0000-0000-0000-000000000003';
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
  insert into customers(id,name,country) values('${CUST}','가상 플랫폼','South Korea');
  create table tax_invoice_amounts(approval_number text primary key,supplier_business_number text,buyer_business_number text not null,customer_id uuid references customers(id),written_date date not null,issued_date date not null,record_kind text not null,currency text not null,supply_amount numeric not null,vat_amount numeric not null,gross_amount numeric not null,evidence jsonb not null default '{}',created_at timestamptz default now());
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;
  grant usage on schema public,auth to authenticated,anon;grant usage on schema erp to anon,authenticated;`);
 for(const table of ['invoices','invoice_items','products','stocks','schedules','tax_records','app_settings','product_details','invoice_drive_documents'])await db.exec(`create table ${table}(id uuid primary key default gen_random_uuid(),name text)`);
 for(const name of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-typed.sql','change-approvals.sql','contracts.sql','contract-clauses.sql','contract-returns.sql','contacts.sql','tax-invoice-amount-customer.sql','customer-retail-prices.sql','tax-issuance.sql','kr-channels.sql','kr-groupbuys.sql'])await db.exec(sql(name));
 return db;
}
const fn=async db=>{await db.exec('reset role');return (await db.query("select pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure) d")).rows[0].d;};

test('kr terms: contract extension, approval-only term tables, overlap, store and share rules',async()=>{
 const db=await setup();
 try{
  const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  const submit=async ops=>(await db.query('select submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(Array.isArray(ops)?ops:[ops]),'거래조건 등록',crypto.randomUUID()])).rows[0].r;
  const review=async id=>(await db.query('select review_change_request($1::uuid,$2,$3) r',[id,true,'확인'])).rows[0].r;
  const approve=async ops=>{await login(U);const r=await submit(ops);await login(A);return review(r.id);};
  const all=async table=>{await db.exec('reset role');return (await db.query(`select * from ${table} order by created_at,id`)).rows;};

  // 기존 계약(설치 전)은 그대로 유효
  await approve({table:'contracts',action:'insert',before:null,values:{id:K1,customer_id:CUST,name:'기존 해외 계약',status:'유효',start_date:'2026-01-01',end_date:'2026-12-31'}});

  // 허용 목록: 공구 표 뒤에 표 3개만 더한다. 대기 중 계약 요청이 있으면 설치하지 않는다.
  await login(U);const pending=await submit({table:'contracts',action:'insert',before:null,values:{customer_id:CUST,name:'대기 계약'}});
  await db.exec('reset role');
  await assert.rejects(()=>db.exec(sql('kr-terms.sql')),/Pending contract requests/);await db.exec('rollback');
  await login(A);await db.query('select review_change_request($1::uuid,false,$2)',[pending.id,'시험 반려']);
  const original=await fn(db);
  await db.exec('reset role');await db.exec(sql('kr-terms.sql'));
  assert.equal(await fn(db),original.replace("'kr_groupbuy_gifts','kr_groupbuy_sources') or a is null","'kr_groupbuy_gifts','kr_groupbuy_sources','kr_contract_scopes','kr_trade_terms','kr_payment_rules') or a is null"));
  const old=(await all('contracts'))[0];
  assert.equal(old.term_type,'기간 정함');assert.equal(old.contract_form,'');assert.equal(old.status,'유효');

  // 계약서 확장: 기간 정함 유효는 종료일 필수, 기간 없음은 종료일 없이 유효. 새 계약 유형·형태 검사.
  const contract=patch=>({table:'contracts',action:'insert',before:null,values:{customer_id:CUST,name:'가상 입점 약관',status:'유효',start_date:'2026-02-01',...patch}});
  await login(U);
  for(const patch of [{},{term_type:'모름',end_date:'2026-12-31'},{term_type:'기간 없음',contract_form:'구두'},{term_type:'기간 없음',original_status:'있음'},{term_type:'기간 없음',contract_type:'수수료'},{term_type:'기간 없음',start_date:null}])
   await assert.rejects(()=>submit(contract(patch)),undefined,JSON.stringify(patch));
  await approve(contract({id:K2,term_type:'기간 없음',contract_type:'입점·위탁판매',contract_form:'약관동의',original_status:'사본만',original_location:'공유드라이브',terms_agreed_on:'2026-02-01'}));
  const k2=(await all('contracts')).find(r=>r.id===K2);
  assert.equal(k2.end_date,null);assert.equal(k2.contract_type,'입점·위탁판매');

  // 채널·점포 준비
  await approve([
   {table:'kr_channels',action:'insert',values:{id:CH,channel_code:'test-mall',channel_name:'가상 채널',customer_id:CUST,settle_model:'위탁'}},
   {table:'kr_channels',action:'insert',values:{id:CH2,channel_code:'test-store',channel_name:'가상 매장',customer_id:CUST,settle_model:'특약매입'}},
   {table:'kr_stores',action:'insert',values:{id:ST,channel_id:CH2,store_name:'가상 1호점'}},
   {table:'kr_stores',action:'insert',values:{id:ST2,channel_id:CH2,store_name:'가상 2호점'}}]);

  // 읽기·직접 쓰기 막힘
  await db.exec('set role anon');await assert.rejects(()=>db.query('select * from kr_trade_terms'),/permission denied/);
  await login(U);
  for(const command of [`insert into kr_trade_terms(channel_id,effective_from,sales_basis,close_cycle,invoice_issue_type) values('${CH}','2026-01-01','판매일','월','없음')`,'update kr_payment_rules set seq=2','delete from kr_contract_scopes','truncate kr_trade_terms'])
   await assert.rejects(()=>db.exec(command),/permission denied|APPROVAL_REQUIRED/);

  const term=patch=>({table:'kr_trade_terms',action:'insert',values:{id:T1,channel_id:CH,contract_id:K2,effective_from:'2026-01-01',sales_basis:'구매확정',close_cycle:'월',fee_rate:12.5,invoice_issue_type:'플랫폼 발행',verified_by:'계약서',evidence_url:'https://drive.google.com/x',...patch}});
  const rule=patch=>({table:'kr_payment_rules',action:'insert',values:{term_id:T1,seq:1,share_pct:100,base:'마감월 말일',month_offset:1,pay_day:10,...patch}});
  await login(U);
  for(const patch of [{sales_basis:'주문일'},{close_cycle:'분기'},{fee_rate:101},{fee_rate:-1},{invoice_issue_type:'수기'},{verified_by:'메일'},{evidence_url:'drive'},{effective_to:'2025-12-31'},{channel_id:null},{effective_from:null}])
   await assert.rejects(()=>submit(term(patch)),undefined,JSON.stringify(patch));
  // 점포는 같은 채널의 점포여야 한다
  await assert.rejects(()=>submit(term({store_id:ST})),/KR_STORE_CHANNEL_MISMATCH/);
  for(const patch of [{base:'출고일'},{month_offset:13},{pay_day:32},{pay_day:null},{pay_day:10,day_offset:40},{share_pct:0},{seq:0}])
   await assert.rejects(()=>submit([term({}),rule(patch)]),undefined,JSON.stringify(patch));

  // 거래조건 + 나눠 지급(60/40) + 적용 범위를 한 요청으로
  const scope={table:'kr_contract_scopes',action:'insert',values:{contract_id:K2,channel_id:CH}};
  const created=await approve([term({}),rule({share_pct:60}),rule({seq:2,share_pct:40,base:'계산서 작성일',month_offset:0,pay_day:null,day_offset:40}),scope]);
  assert.equal(created.status,'approved');
  assert.equal((await all('kr_trade_terms')).length,1);assert.equal((await all('kr_payment_rules')).length,2);
  await login(U);await assert.rejects(()=>submit(scope),/unique|duplicate/);

  // 지급 비율 합이 100이 아니면 승인이 막힌다(요청 전체가 반영되지 않음).
  await login(U);const half=await submit([term({id:T3,channel_id:CH2,store_id:ST}),rule({term_id:T3,share_pct:50})]);
  await login(A);await assert.rejects(()=>review(half.id),/KR_PAYMENT_SHARE_NOT_100/);
  assert.equal((await all('kr_trade_terms')).length,1);

  // 같은 채널 기간이 겹치면 막힘. 이전 조건을 먼저 끝내고 새 줄을 넣으면 한 요청으로 된다.
  await login(U);await assert.rejects(()=>submit(term({id:T2,effective_from:'2026-06-01'})),/KR_TERMS_OVERLAP/);
  const before=(await all('kr_trade_terms'))[0];
  await approve([
   {table:'kr_trade_terms',action:'update',key:{id:T1},before,values:{effective_to:'2026-05-31'}},
   term({id:T2,effective_from:'2026-06-01',fee_rate:15,verified_by:'추정',evidence_url:'',contract_id:null}),
   rule({term_id:T2})]);
  const terms=await all('kr_trade_terms');
  assert.deepEqual(terms.map(t=>[t.id,t.effective_from instanceof Date?t.effective_from.toISOString().slice(0,10):t.effective_from]).length,2);
  // 점포별 조건은 채널 전체 조건과 따로 본다
  await approve([term({id:T3,channel_id:CH2,store_id:ST}),rule({term_id:T3})]);
  await approve([term({id:crypto.randomUUID(),channel_id:CH2,store_id:ST2,contract_id:null})]);

  // 회사 밖 계정은 읽을 수 없다
  await login(O);for(const t of ['kr_contract_scopes','kr_trade_terms','kr_payment_rules'])await assert.rejects(()=>db.query(`select * from ${t}`),/UNAUTHORIZED/);
 }finally{await db.close();}
});

test('kr-terms.sql aborts on an unexpected allowlist without leaving tables',async()=>{
 const db=await setup();
 try{
  await db.exec(`do $x$begin execute replace(pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure),$m$'kr_groupbuy_sources') or a is null$m$,$m$'kr_groupbuy_sources','other') or a is null$m$);end $x$`);
  await assert.rejects(()=>db.exec(sql('kr-terms.sql')),/allowlist changed/);await db.exec('rollback');
  assert.equal((await db.query("select to_regclass('public.kr_trade_terms') r")).rows[0].r,null);
  assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_name='contracts' and column_name='term_type'")).rows[0].n,0);
 }finally{await db.close();}
});
