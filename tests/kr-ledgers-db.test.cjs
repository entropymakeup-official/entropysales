const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');const {PGlite}=require('@electric-sql/pglite');
// 국내 영업관리 3단계 DB(sql/kr-ledgers.sql). 숫자·이름은 모두 가짜 값이다(공개 레포).
const A='00000000-0000-0000-0000-000000000001',U='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000003';
const CUST='10000000-0000-0000-0000-000000000001',CH='20000000-0000-0000-0000-000000000001',CH2='20000000-0000-0000-0000-000000000002',CH3='20000000-0000-0000-0000-000000000003';
const T1='70000000-0000-0000-0000-000000000001';
const L1='80000000-0000-0000-0000-000000000001',L2='80000000-0000-0000-0000-000000000002';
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
 for(const name of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-typed.sql','change-approvals.sql','contracts.sql','contract-clauses.sql','contract-returns.sql','contacts.sql','tax-invoice-amount-customer.sql','customer-retail-prices.sql','tax-issuance.sql','kr-channels.sql','kr-groupbuys.sql','kr-terms.sql'])await db.exec(sql(name));
 return db;
}
const fn=async db=>{await db.exec('reset role');return (await db.query("select pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure) d")).rows[0].d;};
function helpers(db){
 const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);if(id)await db.exec('set role authenticated');};
 const submit=async ops=>(await db.query('select submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(Array.isArray(ops)?ops:[ops]),'장부 입력',crypto.randomUUID()])).rows[0].r;
 const review=async id=>(await db.query('select review_change_request($1::uuid,$2,$3) r',[id,true,'확인'])).rows[0].r;
 const approve=async ops=>{await login(U);const r=await submit(ops);await login(A);return review(r.id);};
 const all=async table=>{await db.exec('reset role');return (await db.query(`select * from ${table} order by 1`)).rows;};
 const rpc=async(user,name,args=[])=>{await login(user);const ph=args.map((_,i)=>'$'+(i+1)).join(',');return (await db.query(`select ${name}(${ph}) r`,args)).rows[0].r;};
 return {login,submit,review,approve,all,rpc};
}
async function installed(){
 const db=await setup();const h=helpers(db);
 await h.approve([
  {table:'kr_channels',action:'insert',values:{id:CH,channel_code:'test-mall',channel_name:'가상몰',customer_id:CUST,settle_model:'위탁',status:'운영'}},
  {table:'kr_channels',action:'insert',values:{id:CH2,channel_code:'test-buy',channel_name:'가상 사입',customer_id:CUST,settle_model:'사입',status:'운영'}},
  {table:'kr_channels',action:'insert',values:{id:CH3,channel_code:'test-off',channel_name:'가상 제외',customer_id:CUST,settle_model:'위탁',status:'운영',close_scope:'제외',scope_note:'시험 제외'}}]);
 await h.approve([{table:'kr_trade_terms',action:'insert',values:{id:T1,channel_id:CH,effective_from:'2026-01-01',sales_basis:'구매확정',close_cycle:'월',fee_rate:10,invoice_issue_type:'플랫폼 발행'}},
  {table:'kr_payment_rules',action:'insert',values:{term_id:T1,base:'마감월 말일',month_offset:1,pay_day:10}}]);
 await db.exec('reset role');await db.exec(sql('kr-ledgers.sql'));
 return {db,h};
}

test('kr ledgers: tables, seed, approval-only writes, model check',async()=>{
 const before=await setup();const original=await fn(before);await before.close();
 const {db,h}=await installed();
 try{
  assert.equal(await fn(db),original.replace("'kr_trade_terms','kr_payment_rules') or a is null","'kr_trade_terms','kr_payment_rules','kr_line_types','kr_ledgers','kr_ledger_lines','kr_ledger_invoices','kr_offsets','kr_ledger_files') or a is null"));
  const types=await h.all('kr_line_types');
  assert.equal(types.length,23);
  assert.deepEqual(types.filter(t=>t.settle_model==='위탁'&&t.line_code==='FEE').map(t=>[t.settle_sign,t.invoice_sign,t.pay_sign]),[[-1,1,-1]]);
  // 읽기: 회사 밖·anon 불가
  await db.exec('set role anon');await assert.rejects(()=>db.query('select * from kr_ledgers'),/permission denied/);
  await h.login(O);await assert.rejects(()=>db.query('select * from kr_line_types'),/UNAUTHORIZED/);
  // 직접 쓰기 불가
  await h.login(U);
  for(const c of [`insert into kr_ledgers(channel_id,month) values('${CH}','2026-01')`,'update kr_line_types set label=label','delete from kr_ledger_lines','truncate kr_ledgers','insert into kr_ledger_logs(ledger_id,action,actor) values(gen_random_uuid(),\'생성\',\'x\')'])
   await assert.rejects(()=>db.exec(c),/permission denied|APPROVAL_REQUIRED/,c);
  // 승인으로 장부·항목 입력. 거래 방식이 다른 항목은 거부.
  await h.approve([{table:'kr_ledgers',action:'insert',values:{id:L1,channel_id:CH,month:'2026-01',term_id:T1}},
   {table:'kr_ledger_lines',action:'insert',values:{ledger_id:L1,settle_model:'위탁',line_code:'SALE',amount:1000000}}]);
  await h.login(U);
  await assert.rejects(()=>h.submit({table:'kr_ledger_lines',action:'insert',values:{ledger_id:L1,settle_model:'사입',line_code:'SUPPLY',amount:1}}),/KR_LINE_MODEL_MISMATCH/);
  await assert.rejects(()=>h.submit({table:'kr_ledgers',action:'insert',values:{channel_id:CH,month:'2026-01'}}),/unique|duplicate/);
  for(const v of [{month:'2026-13'},{close_scope:'제외'},{settle_status:'모름'},{invoice_required:false}])
   await assert.rejects(()=>h.submit({table:'kr_ledgers',action:'insert',values:{channel_id:CH2,month:'2026-02',...v}}),undefined,JSON.stringify(v));
  await assert.rejects(()=>h.submit({table:'kr_ledger_invoices',action:'insert',values:{ledger_id:L1,direction:'매입',status:'완료'}}),/kr_ledger_invoices_done/);
  await assert.rejects(()=>h.submit({table:'kr_ledger_files',action:'insert',values:{ledger_id:L1,step:'정산',file_name:'a',file_url:'drive'}}),undefined);
  const fee=(await h.all('kr_line_types')).find(t=>t.settle_model==='위탁'&&t.line_code==='FEE');
  await h.approve({table:'kr_line_types',action:'update',key:{settle_model:'위탁',line_code:'FEE'},before:fee,values:{label:'판매 수수료'}});
  assert.equal((await h.all('kr_line_types')).find(t=>t.line_code==='FEE'&&t.settle_model==='위탁').label,'판매 수수료');
 }finally{await db.close();}
});

test('kr ledgers: calc, close rules, lock, reopen',async()=>{
 const {db,h}=await installed();
 try{
  const calc=async id=>{await db.exec('reset role');return (await db.query('select approval_private.kr_ledger_calc($1) r',[id])).rows[0].r;};
  const line=(code,amount)=>({table:'kr_ledger_lines',action:'insert',values:{ledger_id:L1,settle_model:'위탁',line_code:code,amount}});
  await h.approve([{table:'kr_ledgers',action:'insert',values:{id:L1,channel_id:CH,month:'2026-01',term_id:T1}},
   line('SALE',1000000),line('DISCOUNT',50000),line('FEE',250000),line('FEE_CUT',100000),line('DEDUCT',30000),line('ADD',20000)]);
  // 요청서 9쪽 가상 예시: 정산 690,000 / 계산서 180,000 / 입금 690,000
  let c=await calc(L1);
  assert.deepEqual([c.settle,c.invoice,c.pay,c.unknown,c.diff],[690000,180000,690000,false,null]);
  // 관리자만
  await assert.rejects(()=>h.rpc(U,'close_kr_ledger',[L1]),/KR_LEDGER_NOT_ADMIN/);
  assert.equal(await h.rpc(U,'kr_ledger_is_admin'),false);assert.equal(await h.rpc(A,'kr_ledger_is_admin'),true);
  // 조건 하나씩
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_SETTLE_UNCONFIRMED/);
  const led=async()=>(await h.all('kr_ledgers')).find(r=>r.id===L1);
  const upd=async values=>h.approve({table:'kr_ledgers',action:'update',key:{id:L1},before:await led(),values});
  await upd({settle_status:'확인',settle_amount:680000});
  c=await calc(L1);assert.equal(c.diff,10000);
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_DIFF_NOTE/);
  await upd({diff_note:'가상 차이'});
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_INVOICE_OPEN/);
  await h.approve({table:'kr_ledger_invoices',action:'insert',values:{ledger_id:L1,direction:'매입',status:'기안중',planned_amount:180000}});
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_INVOICE_OPEN/);
  const inv=(await h.all('kr_ledger_invoices'))[0];
  await h.approve({table:'kr_ledger_invoices',action:'update',key:{id:inv.id},before:inv,values:{status:'완료',no_approval_reason:'4단계에서 연결'}});
  // 금액 빈 항목 → 정산 메모 필요
  await h.approve(line('EXTRA',null));
  c=await calc(L1);assert.equal(c.unknown,true);assert.equal(c.diff,null);
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_UNKNOWN_NOTE/);
  await upd({settle_note:'별도 청구 금액은 정산서에 없음'});
  const log=await h.rpc(A,'close_kr_ledger',[L1]);
  assert.equal(log.action,'마감');
  assert.ok((await led()).closed_at);
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L1]),/KR_LEDGER_ALREADY_CLOSED/);
  // 잠금: 승인 적용으로도 못 바꿈. 근거 파일은 더할 수 있음.
  await h.login(U);
  await assert.rejects(()=>h.submit(line('ADD',1)),/KR_LEDGER_CLOSED/);
  await assert.rejects(async()=>h.submit({table:'kr_ledgers',action:'update',key:{id:L1},before:await led(),values:{sales_note:'x'}}),/KR_LEDGER_CLOSED/);
  await h.approve({table:'kr_ledger_files',action:'insert',values:{ledger_id:L1,step:'입금',file_name:'가상 입금 확인',file_url:'https://drive.google.com/x'}});
  // 해제: 사유 필수, 기록과 당시 장부 전체
  await assert.rejects(()=>h.rpc(A,'reopen_kr_ledger',[L1,' ']),/KR_LEDGER_REOPEN_REASON/);
  await assert.rejects(()=>h.rpc(U,'reopen_kr_ledger',[L1,'시험']),/KR_LEDGER_NOT_ADMIN/);
  const re=await h.rpc(A,'reopen_kr_ledger',[L1,'가상 정정']);
  assert.equal(re.action,'해제');assert.equal(re.snapshot.ledger.id,L1);assert.equal(re.snapshot.lines.length,7);
  assert.equal((await led()).closed_at,null);
  await assert.rejects(()=>h.rpc(A,'reopen_kr_ledger',[L1,'다시']),/KR_LEDGER_NOT_CLOSED/);
  // 마감 제외 장부는 마감 대상 아님
  await h.approve({table:'kr_ledgers',action:'insert',values:{id:L2,channel_id:CH3,month:'2026-01',close_scope:'제외',scope_note:'시험 제외'}});
  await assert.rejects(()=>h.rpc(A,'close_kr_ledger',[L2]),/KR_LEDGER_NOT_TARGET/);
 }finally{await db.close();}
});

test('kr ledgers: monthly auto create and migration rollback',async()=>{
 const {db,h}=await installed();
 try{
  await assert.rejects(()=>h.rpc(U,'create_kr_ledgers',['2026-01']),/KR_LEDGER_NOT_ADMIN/);
  await assert.rejects(()=>h.rpc(A,'create_kr_ledgers',['2026-1']),/INVALID_MONTH/);
  // 전달 장부 문구 복사 확인용
  await h.approve({table:'kr_ledgers',action:'insert',values:{channel_id:CH,month:'2025-12',sales_basis:'가상 기준',invoice_basis:'가상 계산서 기준',settle_amount:5,sales_note:'복사 안 됨'}});
  assert.equal(await h.rpc(A,'create_kr_ledgers',['2026-01']),2); // CH(위탁), CH2(사입). CH3은 마감 제외 채널이라 안 만듦
  const rows=(await h.all('kr_ledgers')).filter(r=>r.month==='2026-01');
  const mall=rows.find(r=>r.channel_id===CH);
  assert.equal(mall.term_id,T1);assert.equal(mall.sales_basis,'가상 기준');assert.equal(mall.invoice_basis,'가상 계산서 기준');
  assert.equal(mall.sales_note,'');assert.equal(mall.settle_amount,null);
  assert.equal(rows.find(r=>r.channel_id===CH2).term_id,null);
  assert.equal((await h.all('kr_ledger_logs')).filter(l=>l.action==='생성').length,2);
  assert.equal(await h.rpc(A,'create_kr_ledgers',['2026-01']),0);
  // 로그인 없는 예약 실행(소유자 역할)은 허용
  await h.login(null);assert.equal((await db.query("select create_kr_ledgers('2026-02') r")).rows[0].r,2);
  // 이관 되돌리기: 이관 번호가 붙은 장부만, 마감돼 있어도 지운다
  await db.exec('reset role');
  await db.exec(`begin;insert into approval_private.kr_ledger_system_tx values(txid_current());
   insert into kr_ledgers(id,channel_id,month,migration_batch,settle_status,closed_at,closed_by) values('${L2}','${CH}','2024-01','M20261222','확인',now(),'마감표 이관');
   insert into kr_ledger_lines(ledger_id,settle_model,line_code,amount,source,migration_batch) values('${L2}','위탁','SALE',1,'마감표 이관','M20261222');
   delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();commit;`);
  await assert.rejects(()=>h.rpc(U,'rollback_kr_ledger_migration',['M20261222']),/KR_LEDGER_NOT_ADMIN/);
  await assert.rejects(()=>h.rpc(A,'rollback_kr_ledger_migration',['']),/INVALID_BATCH/);
  assert.equal(await h.rpc(A,'rollback_kr_ledger_migration',['M20261222']),1);
  assert.equal((await h.all('kr_ledgers')).filter(r=>r.id===L2).length,0);
  assert.equal((await h.all('kr_ledger_lines')).filter(r=>r.ledger_id===L2).length,0);
  await db.exec('reset role');assert.equal((await db.query('select count(*)::int n from approval_private.kr_ledger_system_tx')).rows[0].n,0);
 }finally{await db.close();}
});

test('kr-ledgers.sql aborts on an unexpected allowlist without leaving tables',async()=>{
 const db=await setup();
 try{
  await db.exec(`do $x$begin execute replace(pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure),$m$'kr_payment_rules') or a is null$m$,$m$'kr_payment_rules','other') or a is null$m$);end $x$`);
  await assert.rejects(()=>db.exec(sql('kr-ledgers.sql')),/allowlist changed/);await db.exec('rollback');
  assert.equal((await db.query("select to_regclass('public.kr_ledgers') r")).rows[0].r,null);
 }finally{await db.close();}
});
