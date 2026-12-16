const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const sql=f=>fs.readFileSync(path.join(__dirname,'../sql',f),'utf8');

const ADMIN='00000000-0000-0000-0000-000000000001',STAFF='00000000-0000-0000-0000-000000000002';
async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
  insert into auth.users values('${ADMIN}','boss@entropymakeup.com',now(),'{"dashboard_admin":true}'),('${STAFF}','staff@entropymakeup.com',now(),'{}');
  grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text not null);
  create table erp.sales_channel_daily_metric(order_channel_id bigint not null,metric_on date not null,our_sales_amount numeric,order_count integer,cancel_count integer,sold_quantity integer,return_amount numeric);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 for(const f of ['kr-b2c.sql','kr-b2c-sync.sql','kr-b2c-cafe24-order.sql','kr-b2c-typed.sql','kr-b2c-close-invoices.sql','kr-b2c-close.sql','kr-b2c-close-months.sql'])await d.exec(sql(f));
 // 가짜 세금계산서(실제 금액 아님)
 await d.exec(`insert into erp.kr_b2c_close_invoices(approval_number,seller_code,written_date,record_kind,supply_amount,vat_amount,gross_amount) values
  ('20261015-0000000001','EXT_SICOR','2026-10-15','original',100000,10000,110000),('20261110-0000000002','EXT_SICOR','2026-11-10','original',20000,2000,22000);`);
 return d;
}
const as=async(d,sub,email)=>{await d.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${sub}',false),set_config('request.jwt.claims','${JSON.stringify({email})}',false);`);};
const get=async(d,m)=>(await d.query(`select public.get_kr_b2c_close('${m}') r`)).rows[0].r;
const q=(d,s)=>d.query(s);
const ch=(r,c)=>r.rows.filter(x=>x.channel===c);
const adjust=async(d,m,f)=>(await d.query(`select public.get_kr_b2c_close_adjust('${m}','${f}') r`)).rows[0].r;

test('월 마감: 스냅샷 고정, 이전 달 조정, 풀기 규칙과 기록',async()=>{
 const d=await db();
 try{
  await as(d,STAFF,'staff@entropymakeup.com');
  let r=await get(d,'2026-10');
  assert.deepEqual([r.close.status,r.is_admin,ch(r,'EXT_SICOR')[0].total],['open',false,110000]);
  await assert.rejects(()=>q(d,"select public.close_kr_b2c_month('2026-10','x')"),/ADMIN_REQUIRED/,'관리자만 마감');

  await as(d,ADMIN,'boss@entropymakeup.com');
  assert.equal((await get(d,'2026-10')).is_admin,true);
  await q(d,"select public.close_kr_b2c_month('2026-10','10월 결산')");
  await assert.rejects(()=>q(d,"select public.close_kr_b2c_month('2026-10',null)"),/ALREADY_CLOSED/);
  const now=new Date(Date.now()+9*3600e3).toISOString().slice(0,7);
  await assert.rejects(()=>q(d,`select public.close_kr_b2c_month('${now}',null)`),/MONTH_NOT_ENDED/,'이번 달은 마감 못 함');
  await assert.rejects(()=>q(d,"select public.close_kr_b2c_month('2026-13',null)"),/INVALID_MONTH/);

  // 마감 뒤 10월 계산서가 늦게 들어옴: 10월 숫자는 그대로, 11월에 조정 줄
  await d.exec(`reset role;insert into erp.kr_b2c_close_invoices(approval_number,seller_code,written_date,record_kind,supply_amount,vat_amount,gross_amount) values('20261020-0000000003','EXT_SICOR','2026-10-20','original',10000,1000,11000);`);
  await as(d,STAFF,'staff@entropymakeup.com');
  r=await get(d,'2026-10');
  assert.deepEqual([r.close.status,r.close.closed_by,r.close.note,ch(r,'EXT_SICOR')[0].total],['closed','boss@entropymakeup.com','10월 결산',110000]);
  assert.deepEqual(r.log.map(x=>x.action),['close']);
  r=await get(d,'2026-11');
  assert.deepEqual(r.adjust_from,['2026-10']);
  assert.deepEqual(ch(r,'EXT_SICOR').map(x=>x.total),[22000],'조정 줄은 따로 부른다');
  await assert.rejects(()=>adjust(d,'2026-11','2026-09'),/NOT_ADJUST_TARGET/);
  await assert.rejects(()=>adjust(d,'2026-10','2026-10'),/NOT_ADJUST_TARGET/,'마감 달에는 조정 없음');
  const a=await adjust(d,'2026-11','2026-10');
  assert.deepEqual(a.rows.map(x=>[x.channel,x.adjust_month,x.total,x.supply,x.status,x.group]),[['EXT_SICOR','2026-10',11000,10000,'조정','이전 달 조정']]);

  // 11월 마감: 조정 줄도 스냅샷에, 10월 기준값이 올라가서 12월에는 조정이 다시 안 잡힘
  await as(d,ADMIN,'boss@entropymakeup.com');
  await d.exec("reset role;update erp.kr_b2c_close_live set computed_at=now()-interval '1 hour'");
  await as(d,ADMIN,'boss@entropymakeup.com');
  await assert.rejects(()=>q(d,"select public.close_kr_b2c_month('2026-11',null)"),/ADJUST_STALE/,'조정을 방금 계산하지 않았으면 마감 안 됨');
  await adjust(d,'2026-11','2026-10');
  await q(d,"select public.close_kr_b2c_month('2026-11',null)");
  r=await get(d,'2026-11');
  assert.deepEqual(ch(r,'EXT_SICOR').map(x=>x.total).sort(),[11000,22000]);
  r=await get(d,'2026-12');
  assert.deepEqual([r.close.status,r.adjust_from],['open',['2026-10','2026-11']]);
  assert.deepEqual((await adjust(d,'2026-12','2026-10')).rows,[],'고정한 조정은 다시 안 잡힘');
  assert.deepEqual((await adjust(d,'2026-12','2026-11')).rows,[]);

  // 풀기: 사유 필수, 뒤 달이 마감돼 있으면 안 됨, 풀면 10월 기준값을 되돌려 11월에 조정이 다시 보임
  await assert.rejects(()=>q(d,"select public.reopen_kr_b2c_month('2026-10','정정')"),/LATER_MONTH_CLOSED/);
  await assert.rejects(()=>q(d,"select public.reopen_kr_b2c_month('2026-11','  ')"),/REASON_REQUIRED/);
  await assert.rejects(()=>q(d,"select public.reopen_kr_b2c_month('2026-09','x')"),/NOT_CLOSED/);
  await as(d,STAFF,'staff@entropymakeup.com');
  await assert.rejects(()=>q(d,"select public.reopen_kr_b2c_month('2026-11','x')"),/ADMIN_REQUIRED/);
  await as(d,ADMIN,'boss@entropymakeup.com');
  await q(d,"select public.reopen_kr_b2c_month('2026-11','계산서 정정')");
  r=await get(d,'2026-11');
  assert.equal(r.close.status,'open');
  assert.deepEqual(r.adjust_from,['2026-10']);
  assert.equal((await adjust(d,'2026-11','2026-10')).rows[0].total,11000,'풀면 조정이 다시 열린 달에 보인다');
  assert.deepEqual(r.log.map(x=>[x.action,x.note]),[['reopen','계산서 정정'],['close',null]]);

  // 권한: 회사 밖 메일·익명은 못 씀, 표는 직접 못 읽음
  await as(d,STAFF,'someone@example.com');
  await assert.rejects(()=>get(d,'2026-11'),/Unauthorized/);
  await d.exec('reset role;set role anon');
  await assert.rejects(()=>q(d,"select public.close_kr_b2c_month('2026-10',null)"),/permission denied/);
  await d.exec('reset role;set role authenticated');
  await assert.rejects(()=>q(d,'select * from erp.kr_b2c_close_months'),/permission denied/);
  await assert.rejects(()=>q(d,'select * from erp.kr_b2c_close_live'),/permission denied/);
  await d.exec('reset role');
  // 다시 적용해도 된다
  await d.exec(sql('kr-b2c-close.sql'));await d.exec(sql('kr-b2c-close-months.sql'));
  assert.equal((await q(d,'select count(*)::int n from erp.kr_b2c_close_months')).rows[0].n,1);
 }finally{await d.close();}
});
