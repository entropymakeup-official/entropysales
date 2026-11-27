const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const A='00000000-0000-0000-0000-000000000001',U='00000000-0000-0000-0000-000000000002';
const WRONG='10000000-0000-0000-0000-000000000001',RIGHT='10000000-0000-0000-0000-000000000002',OTHER='10000000-0000-0000-0000-000000000003';
test('tax invoice and purchase confirmation inserts go through approval with buyer checks; rollback restores the function',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb default '{}');
   insert into auth.users values('${A}','entropyadmin@entropy.internal',now(),'{}'),('${U}','member@entropymakeup.com',now(),'{}');
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create table storage.objects(id uuid primary key,bucket_id text,name text);alter table storage.objects enable row level security;
   create table customers(id uuid primary key default gen_random_uuid(),name text not null,biz text);
   create table documents(id uuid primary key default gen_random_uuid(),name text,customer text,type text);
   insert into customers values('${WRONG}','거래처A','100-00-00001'),('${RIGHT}','거래처B','100-00-00002'),('${OTHER}','다른 거래처',null);
   create table tax_invoice_amounts(approval_number text primary key,supplier_business_number text,buyer_business_number text not null,customer_id uuid references customers(id),written_date date not null,issued_date date not null,record_kind text not null,currency text not null,supply_amount numeric not null,vat_amount numeric not null,gross_amount numeric not null,evidence jsonb not null default '{}',created_at timestamptz default now());
   grant usage on schema public,auth to authenticated,anon;`);
  for(const table of ['invoices','invoice_items','products','stocks','schedules','tax_records','app_settings','product_details','invoice_drive_documents'])await db.exec(`create table ${table}(id uuid primary key default gen_random_uuid(),name text)`);
  const sql=name=>fs.readFileSync(path.join(__dirname,'../sql/'+name),'utf8');
  // 운영과 같은 상태: customer-retail-prices.sql까지 설치해 허용 목록이 ...'customer_retail_prices') or a is null 로 끝나게 한다.
  for(const name of ['change-approvals.sql','contracts.sql','contacts.sql','tax-invoice-amount-customer.sql','customer-retail-prices.sql'])await db.exec(sql(name));
  const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  const submit=async ops=>(await db.query('select submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(Array.isArray(ops)?ops:[ops]),'Tax issuance',crypto.randomUUID()])).rows[0].r;
  const review=async id=>(await db.query('select review_change_request($1::uuid,$2,$3) r',[id,true,'Reviewed'])).rows[0].r;
  const fn=async()=>{await db.exec('reset role');return (await db.query("select pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure) d")).rows[0].d;};
  const original=await fn();
  await db.exec(sql('tax-issuance.sql'));
  assert.notEqual(await fn(),original);
  await assert.rejects(()=>db.exec(sql('tax-issuance.sql')),/allowlist changed/);await db.exec('rollback');
  const inv=(over={})=>({table:'tax_invoice_amounts',action:'insert',values:{approval_number:'T-9',supplier_business_number:'9990000000',buyer_business_number:'100-00-00002',customer_id:RIGHT,written_date:'2026-01-31',issued_date:'2026-02-01',record_kind:'original',currency:'KRW',supply_amount:1000,vat_amount:0,gross_amount:1000,evidence:{source:'clobe',tax_kind:'영세율'},...over}});
  await login(U);
  await assert.rejects(()=>submit(inv({customer_id:OTHER})),/TAX_INVOICE_AMOUNT_BUYER_MISMATCH/);
  await assert.rejects(()=>submit(inv({gross_amount:999})),/TAX_INVOICE_AMOUNT_INSERT_INVALID/);
  await assert.rejects(()=>submit(inv({currency:'USD'})),/TAX_INVOICE_AMOUNT_INSERT_INVALID/);
  await assert.rejects(()=>submit(inv({record_kind:'x'})),/TAX_INVOICE_AMOUNT_INSERT_INVALID/);
  await assert.rejects(()=>submit(inv({written_date:null})),/TAX_INVOICE_AMOUNT_INSERT_INVALID/);
  const noSupply=inv();delete noSupply.values.supply_amount;
  await assert.rejects(()=>submit(noSupply),/TAX_INVOICE_AMOUNT_INSERT_INVALID/);
  const r1=await submit(inv());assert.equal(r1.status,'pending');
  await login(A);assert.equal((await review(r1.id)).status,'approved');
  // 기존 규칙 유지: update는 customer_id만, delete 금지
  await login(U);
  const t9=await (async()=>{await db.exec('reset role');const r=(await db.query("select to_jsonb(t) r from tax_invoice_amounts t where approval_number='T-9'")).rows[0].r;await login(U);return r;})();
  await assert.rejects(()=>submit({table:'tax_invoice_amounts',action:'update',key:{approval_number:'T-9'},before:t9,values:{supply_amount:1}}),/CUSTOMER_ONLY/);
  await assert.rejects(()=>submit({table:'tax_invoice_amounts',action:'delete',key:{approval_number:'T-9'},before:t9}),/CUSTOMER_ONLY/);
  // 구매확인서
  const pc=(over={})=>({table:'purchase_confirmations',action:'insert',values:{doc_number:'P-1',customer_id:RIGHT,buyer_business_number:'1000000002',issued_date:'2026-01-20',amount_krw:1000,qty_text:'10 EA',tax_invoice_approval_number:'T-9',evidence:{source:'utradehub'},...over}});
  await assert.rejects(()=>submit(pc({customer_id:WRONG})),/PURCHASE_CONFIRMATION_BUYER_MISMATCH/);
  await assert.rejects(()=>submit(pc({amount_krw:null})),/PURCHASE_CONFIRMATION_INVALID/);
  const noAmt=pc();delete noAmt.values.amount_krw;
  await assert.rejects(()=>submit(noAmt),/PURCHASE_CONFIRMATION_INVALID/);
  const r2=await submit(pc());await login(A);assert.equal((await review(r2.id)).status,'approved');
  await login(U);
  await db.exec('reset role');const p1=(await db.query("select to_jsonb(t) r from purchase_confirmations t where doc_number='P-1'")).rows[0].r;await login(U);
  await assert.rejects(()=>submit({table:'purchase_confirmations',action:'update',key:{doc_number:'P-1'},before:p1,values:{amount_krw:5}}),/PURCHASE_CONFIRMATION_LINK_ONLY/);
  await assert.rejects(()=>submit({table:'purchase_confirmations',action:'delete',key:{doc_number:'P-1'},before:p1}),/PURCHASE_CONFIRMATION_LINK_ONLY/);
  const relink=await submit({table:'purchase_confirmations',action:'update',key:{doc_number:'P-1'},before:p1,values:{tax_invoice_approval_number:null}});assert.equal(relink.status,'pending');
  // 직접 쓰기 금지
  await assert.rejects(()=>db.exec("insert into purchase_confirmations(doc_number,customer_id,buyer_business_number,issued_date,amount_krw) values('P-2','"+RIGHT+"','1',current_date,1)"),/permission denied|APPROVAL_REQUIRED/);
  // 롤백
  await db.exec('reset role');await db.exec(sql('tax-issuance-rollback.sql'));
  assert.equal(await fn(),original);
  await assert.rejects(()=>db.exec(sql('tax-issuance-rollback.sql')),/allowlist changed/);await db.exec('rollback');
 }finally{await db.close();}
});
