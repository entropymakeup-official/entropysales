const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createDatabase,ADMIN,MEMBER}=require('./helpers/invoice-amount-db.cjs');
const sql=n=>fs.readFileSync(path.join(__dirname,'../sql',n),'utf8');
const op=(over={},no='BL_20260910_2')=>({action:'invoice',auto_number:true,id:null,before:null,invoice:{no,customer:'Synthetic customer',order_date:'2026-09-10',status:'Ordered',foc:false,...over},items:[{name:'Synthetic item',barcode:'TEST',qty:100,price:5760,sales_type:'Paid'}]});
const setup=async()=>{
 const db=await createDatabase();
 await db.exec("alter table public.customers add column code text; alter table public.customers add column country text; alter table public.customers disable trigger user;"+
  "insert into public.customers(name,code,country) values('Synthetic customer','BL','Japan'),('Synthetic UK','QX',' united kingdom '),('Synthetic ME','MZ','Middle East'),('Synthetic done','GL-XY','Global'),('Synthetic blank',null,null),('Synthetic nocode','','Japan');"+
  "alter table public.customers enable trigger user;");
 await db.exec(sql('invoice-number-allocation.sql'));await db.exec(sql('request-revisions.sql'));
 return db;
};
const codes=async db=>Object.fromEntries((await db.query('select name,code from public.customers')).rows.map(r=>[r.name,r.code]));

test('data step prefixes customer codes with the country, is idempotent and keeps the approval trigger enabled',async()=>{
 const db=await setup();
 try{
  await db.exec("alter table public.customers disable trigger user;insert into public.customers(name,code,country) values('Synthetic odd','QQ','Atlantis');alter table public.customers enable trigger user;");
  await assert.rejects(()=>db.exec(sql('invoice-number-country-code.sql')),/CUSTOMER_COUNTRY_UNMAPPED/);
  await db.exec('rollback').catch(()=>{});
  assert.equal((await codes(db))['Synthetic customer'],'BL','aborted install changes nothing');
  await db.exec("alter table public.customers disable trigger user;delete from public.customers where name='Synthetic odd';alter table public.customers enable trigger user;");
  await db.exec(sql('invoice-number-country-code.sql'));
  const c=await codes(db);
  assert.deepEqual([c['Synthetic customer'],c['Synthetic UK'],c['Synthetic ME'],c['Synthetic done'],c['Synthetic blank'],c['Synthetic nocode']],['JP-BL','UK-QX','ME-MZ','GL-XY',null,'']);
  await db.exec(sql('invoice-number-country-code.sql'));
  assert.deepEqual(await codes(db),c,'re-running changes nothing');
  assert.equal((await db.query("select tgenabled from pg_trigger where tgrelid='public.customers'::regclass and tgname='require_change_approval'")).rows[0].tgenabled,'O');
  await assert.rejects(()=>db.query("update public.customers set code='XX-1'"),/APPROVAL_REQUIRED/);
 }finally{await db.close();}
});

test('new automatic numbers are [code]-[date]-[NN], server-assigned, and never touch issued or custom numbers',async()=>{
 const db=await setup();
 try{
  await db.exec(sql('invoice-number-country-code.sql'));
  await db.exec("alter table public.invoices disable trigger user;alter table public.invoice_items disable trigger user;insert into public.invoices(no,customer) values('BL_20260911','Synthetic customer'),('BL_20260911_2','Synthetic customer'),('INV_20260929_217','Synthetic customer'),('PLL_20260820_반품','Synthetic customer');"+
   "insert into public.invoices(no,customer) select 'JP-BL-20260912-'||lpad(g::text,2,'0'),'Synthetic customer' from generate_series(1,99) g;alter table public.invoices enable trigger user;alter table public.invoice_items enable trigger user;");
  const login=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  const submit=async(ops,client=randomUUID())=>(await db.query('select public.submit_change_request($1::jsonb,$2,$3::uuid) r',[JSON.stringify(ops),'Synthetic request',client])).rows[0].r;
  const list=async()=>(await db.query('select public.list_change_requests() r')).rows[0].r.requests;
  const nos=async r=>(await list()).find(x=>x.id===r.id).operations.map(o=>o.invoice.no);
  const review=async(id,approve=true)=>(await db.query('select public.review_change_request($1::uuid,$2,$3) r',[id,approve,approve?'':'Synthetic rejection'])).rows[0].r;
  await login(MEMBER);
  const a=await submit([op()]);
  assert.deepEqual(await nos(a),['JP-BL-20260910-01'],'first of the day gets -01 even with an old-shape candidate');
  const client=randomUUID(),b=await submit([op({},'JP-BL-20260910-01')],client);
  assert.deepEqual(await nos(b),['JP-BL-20260910-02'],'pending request is reserved');
  assert.deepEqual(await submit([op({},'JP-BL-20260910-01')],client),b,'retry returns the same reservation');
  await login(ADMIN);await review(b.id);await login(MEMBER);
  assert.deepEqual(await nos(await submit([op()])),['JP-BL-20260910-03'],'01 pending + 02 confirmed');
  await login(ADMIN);await review(a.id,false);await login(MEMBER);
  assert.deepEqual(await nos(await submit([op(),op()])),['JP-BL-20260910-01','JP-BL-20260910-04'],'same batch counts up; rejected number is reusable');
  assert.deepEqual(await nos(await submit([op({order_date:'2026-09-11'})])),['JP-BL-20260911-01'],'issued old-shape numbers do not shift the new sequence');
  assert.deepEqual(await nos(await submit([op({order_date:'2026-09-12'})])),['JP-BL-20260912-100'],'more than 99 keeps counting');
  assert.deepEqual(await nos(await submit([op({customer:'Synthetic UK'})])),['UK-QX-20260910-01'],'codes are per customer');
  assert.deepEqual(await nos(await submit([op({customer:'Synthetic blank'})])),['UNK-20260910-01'],'customer without a code falls back to UNK');
  await assert.rejects(()=>submit([op({order_date:'not-a-date'})]),/./,'no number is invented without a valid date');
  const custom=op({},'CUSTOM-123');delete custom.auto_number;
  assert.deepEqual(await nos(await submit([custom])),['CUSTOM-123'],'explicit custom numbers are kept');
  const explicit=op({},'JP-BL-20260910-02');delete explicit.auto_number;
  await assert.rejects(()=>submit([explicit]),/INVOICE_NUMBER_CONFLICT/,'explicit numbers still conflict');
  await login(ADMIN);
  const invoice=(await db.query("select to_jsonb(i) r from public.invoices i where no='JP-BL-20260910-02'")).rows[0].r;
  const items=(await db.query('select to_jsonb(i) r from public.invoice_items i where invoice_id=$1 order by id',[invoice.id])).rows.map(r=>r.r);
  await login(MEMBER);
  const edit={...op({},invoice.no),id:invoice.id,before:{invoice,items}};
  assert.deepEqual(await nos(await submit([edit])),['JP-BL-20260910-02'],'editing keeps the number');
 }finally{await db.close();}
});
