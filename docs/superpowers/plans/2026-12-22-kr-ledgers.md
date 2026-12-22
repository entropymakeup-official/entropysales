# 국내 영업관리 3단계(월 장부) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 국내 채널별 월 장부(항목·계산서 확인·상계·근거 파일·마감 기록)와 월 장부 화면·마감 현황판을 만들고, 과거 마감표를 일괄 적재·되돌릴 수 있게 한다.

**Architecture:** 새 표 7개는 public 스키마, 쓰기는 기존 변경 요청 승인(`apply_operations`)으로만 한다. 승인 없이 써야 하는 세 경로(빈 장부 자동 생성, 본부장 마감·해제, 이관 적재·되돌리기)는 security definer 함수가 `approval_private.kr_ledger_system_tx`에 현재 트랜잭션을 적어 두고 쓴다. 계산 규칙은 `kr-ledgers-model.js`(화면)와 `approval_private.kr_ledger_calc`(마감 검사)가 같은 기준표로 계산한다.

**Tech Stack:** Supabase Postgres 17(SQL 파일), PGlite + node:test, 바닐라 JS 정적 화면(GitHub Pages).

**Spec:** `docs/superpowers/specs/2026-12-22-kr-ledgers-design.md`

## Global Constraints

- 공개 레포: 실제 정산 금액·수수료율·거래처 조건·마감표 원본·적재 스크립트를 레포, 시험, PR·커밋 글에 넣지 않는다. 시험 값은 가상 숫자와 가상 이름만.
- 파일은 LF 줄바꿈. Python으로 쓰면 바이너리 모드로 쓴다.
- `index.html`의 `app.js?v=<sha256 앞 12자리>`는 app.js 내용과 맞아야 한다(`tests/`가 검사). app.js를 고치면 갱신한다.
- 운영 DB 적용·PR 병합·이관 적재는 본부장이 직접 말할 때만 한다.
- 끝나면 `npm run check`와 `npm test` 전부 통과.
- 사용자에게 보이는 문구는 한국어.
- 승인 허용 목록 패치는 설치된 정의의 마커를 정확히 한 번 찾아 바꾼다. 현재 마커 끝: `'kr_contract_scopes','kr_trade_terms','kr_payment_rules') or a is null`.

---

## 파일 구조

| 파일 | 역할 |
|---|---|
| `sql/kr-ledgers.sql` (새로) | 표 7개, 기준표 초기값, 트리거, 계산·마감·해제·자동 생성·되돌리기 함수, pg_cron, 허용 목록 |
| `kr-ledgers-model.js` (새로) | 순수 함수: 계산, 마감 조건 메시지, 현황판 요약, 오류 문구, 변경 요청 만들기 |
| `kr-ledgers.js` (새로) | `KrLedgersPage.mount(...)`: 월 장부 화면, 마감 현황판 |
| `index.html`, `app.js`, `package.json`, `admin-approvals.js` | 메뉴 2개·스크립트·라우트·검사 명령·승인 화면 라벨 |
| `tests/kr-ledgers-db.test.cjs` (새로) | DB 시험(PGlite) |
| `tests/kr-ledgers.test.cjs` (새로) | 모델·연결 시험 |
| `KR-SALES.md` | 3단계 절 |
| 레포 밖 `scratchpad/kr-ledger-load/` | 이관 적재 스크립트·대조표(Task 7, 운영 반영 뒤) |

---

### Task 1: 표·기준표·승인 연결 (`sql/kr-ledgers.sql` 1부)

**Files:**
- Create: `sql/kr-ledgers.sql`
- Test: `tests/kr-ledgers-db.test.cjs`

**Interfaces:**
- Produces: 표 `kr_line_types(settle_model,line_code,label,settle_sign,invoice_sign,pay_sign,sort_order)`, `kr_ledgers`, `kr_ledger_lines`, `kr_ledger_invoices`, `kr_offsets`, `kr_ledger_files`, `kr_ledger_logs`; 표 `approval_private.kr_ledger_system_tx(transaction_id bigint primary key)`; 트리거 함수 `approval_private.require_kr_ledger_write()`, `approval_private.check_kr_ledger_row()`, `approval_private.touch_kr_ledger_row()`.
- Error codes: `APPROVAL_REQUIRED`, `KR_LINE_MODEL_MISMATCH`, `KR_LEDGER_STORE_MISMATCH`.

- [ ] **Step 1: 시험 뼈대와 첫 시험 쓰기**

`tests/kr-ledgers-db.test.cjs`:

```js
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
 const all=async table=>{await db.exec('reset role');return (await db.query(`select * from ${table} order by created_at,id`)).rows;};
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
  await h.login(O);await assert.rejects(()=>db.query('select * from kr_ledgers'),/UNAUTHORIZED/);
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
 }finally{await db.close();}
});
```

- [ ] **Step 2: 시험이 실패하는지 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs`
Expected: FAIL — `ENOENT ... sql/kr-ledgers.sql`

- [ ] **Step 3: SQL 1부 쓰기**

`sql/kr-ledgers.sql` (이 Task에서는 `commit;` 앞까지 아래 내용, Task 2·3이 같은 파일의 `-- ─── 계산 ───` 표시 뒤에 함수를 더한다):

```sql
-- 국내 영업관리 3단계: 월 장부 (KR-SALES.md, docs/superpowers/specs/2026-12-22-kr-ledgers-design.md).
-- Install after kr-terms.sql (approval allowlist marker). Additive only.
-- Writes: change requests only, except three definer paths (auto create, close/reopen, migration load/rollback)
-- that mark the transaction in approval_private.kr_ledger_system_tx. No real amounts in this repo.
begin;
lock table approval_private.requests in share row exclusive mode;

create table approval_private.kr_ledger_system_tx(transaction_id bigint primary key);
alter table approval_private.kr_ledger_system_tx enable row level security;
revoke all on approval_private.kr_ledger_system_tx from public,anon,authenticated;

create function approval_private.kr_ledger_system() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from approval_private.kr_ledger_system_tx where transaction_id=txid_current());
$$;
revoke all on function approval_private.kr_ledger_system() from public,anon,authenticated;

-- ─── 장부 항목 기준표 ───
create table public.kr_line_types (
 settle_model text not null check(settle_model in ('위탁','판매분매입','특약매입','사입')),
 line_code text not null check(line_code ~ '^[A-Z_]{2,20}$'),
 label text not null check(length(label) between 1 and 100),
 settle_sign smallint not null check(settle_sign in (-1,0,1)),
 invoice_sign smallint not null check(invoice_sign in (-1,0,1)),
 pay_sign smallint not null check(pay_sign in (-1,0,1)),
 sort_order integer not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(settle_model,line_code)
);
insert into public.kr_line_types(settle_model,line_code,label,settle_sign,invoice_sign,pay_sign,sort_order) values
 ('위탁','SALE','판매',1,0,1,10),('위탁','DISCOUNT','우리 부담 할인',-1,0,-1,20),('위탁','FEE','판매수수료',-1,1,-1,30),
 ('위탁','FEE_CUT','수수료 차감(플랫폼 부담 할인)',0,-1,0,40),('위탁','DEDUCT','기타 공제(물류비, 광고비 등)',-1,1,-1,50),
 ('위탁','ADD','가산(배송비, 지원금 등)',1,0,1,60),('위탁','EXTRA','정산 밖 별도 청구',0,1,0,70),('위탁','OFFSET','상계',0,0,-1,80),
 ('판매분매입','SALE','판매',1,1,1,10),('판매분매입','MARGIN','채널 마진',-1,-1,-1,20),('판매분매입','OFFSET','상계',0,0,-1,80),
 ('특약매입','SALE_REF','매장 판매액(참고)',0,0,0,10),('특약매입','SUPPLY','입고 매입가',1,1,1,20),('특약매입','RETURN','반품',-1,-1,-1,30),
 ('특약매입','COST_ADJ','할인 원가조정',-1,-1,-1,40),('특약매입','NET','정산 합계(세부 미확인)',1,1,1,50),('특약매입','OFFSET','상계',0,0,-1,80),
 ('사입','SUPPLY','납품',1,1,1,10),('사입','RETURN','반품',-1,-1,-1,20),('사입','PREORDER','선발주 상계',-1,-1,-1,30),
 ('사입','OFFSET','집기비 등 입금 상계',0,0,-1,40),('사입','SUPPORT','지원금 공제',0,0,-1,50),('사입','NET','정산 합계(세부 미확인)',1,1,1,60);

-- ─── 월 장부 ───
create table public.kr_ledgers (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 month text not null check(month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 term_id uuid references public.kr_trade_terms(id) on delete restrict,
 close_scope text not null default '대상' check(close_scope in ('대상','제외')),
 scope_note text not null default '',
 sales_basis text not null default '', sales_note text not null default '', deduct_note text not null default '',
 invoice_basis text not null default '',
 settle_amount numeric(14,0),
 settle_status text not null default '미확인' check(settle_status in ('미확인','확인')),
 settle_note text not null default '',
 ref_sales_amount numeric(14,0), ref_diff_note text not null default '',
 diff_note text not null default '',
 invoice_required boolean not null default true, deposit_required boolean not null default true,
 invoice_exempt_note text not null default '', deposit_exempt_note text not null default '',
 handover_needed boolean not null default false, handover_note text not null default '',
 closed_at timestamptz, closed_by text not null default '',
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_ledgers_unique unique(channel_id,month),
 constraint kr_ledgers_scope_note check(close_scope='대상' or scope_note<>''),
 constraint kr_ledgers_invoice_exempt check(invoice_required or invoice_exempt_note<>''),
 constraint kr_ledgers_deposit_exempt check(deposit_required or deposit_exempt_note<>''),
 constraint kr_ledgers_handover check(not handover_needed or handover_note<>''),
 constraint kr_ledgers_lengths check(length(scope_note)<=500 and length(sales_basis)<=500 and length(sales_note)<=4000 and length(deduct_note)<=4000
  and length(invoice_basis)<=500 and length(settle_note)<=4000 and length(ref_diff_note)<=2000 and length(diff_note)<=2000
  and length(invoice_exempt_note)<=500 and length(deposit_exempt_note)<=500 and length(handover_note)<=2000)
);
create index kr_ledgers_month on public.kr_ledgers(month);

-- ─── 상계·보증금 ───
create table public.kr_offsets (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 offset_type text not null check(offset_type in ('음수 정산','보증금','선발주','집기비','기타')),
 direction text not null check(direction in ('차감','수령')),
 occurred_on date not null,
 original_amount numeric(14,0) not null check(original_amount>0),
 source_ledger_id uuid references public.kr_ledgers(id) on delete restrict,
 agreed_note text not null default '' check(length(agreed_note)<=2000),
 closed_on date,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- ─── 세부 항목 ───
create table public.kr_ledger_lines (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 settle_model text not null,
 line_code text not null,
 store_id uuid references public.kr_stores(id) on delete restrict,
 item_name text not null default '' check(length(item_name)<=200),
 amount numeric(14,0),
 offset_id uuid references public.kr_offsets(id) on delete restrict,
 invoice_id uuid references public.invoices(id) on delete restrict,
 source text not null default '직접 입력' check(source in ('직접 입력','정산서','인보이스','마감표 이관')),
 note text not null default '' check(length(note)<=2000),
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(settle_model,line_code) references public.kr_line_types(settle_model,line_code) on delete restrict
);
create index kr_ledger_lines_ledger on public.kr_ledger_lines(ledger_id);

-- ─── 계산서 확인(3단계 기본 칸. 승인번호 칸은 4단계) ───
create table public.kr_ledger_invoices (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 direction text not null check(direction in ('매출','매입')),
 status text not null default '예정' check(status in ('예정','기안중','완료')),
 planned_amount numeric(14,0),
 due_date date,
 allocated_amount numeric(14,0),
 no_approval_reason text not null default '' check(length(no_approval_reason)<=200),
 note text not null default '' check(length(note)<=2000),
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_ledger_invoices_done check(status<>'완료' or no_approval_reason<>'')
);
create index kr_ledger_invoices_ledger on public.kr_ledger_invoices(ledger_id);

-- ─── 근거 파일 ───
create table public.kr_ledger_files (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 step text not null check(step in ('판매','정산','계산서','입금','기타')),
 file_name text not null check(length(file_name) between 1 and 300),
 file_url text not null check(length(file_url)<=500 and file_url ~* '^https?://[^[:space:]]+$'),
 captured_on date,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- ─── 마감 기록(함수만 쓴다) ───
create table public.kr_ledger_logs (
 id bigint generated always as identity primary key,
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 action text not null check(action in ('생성','마감','해제')),
 actor text not null,
 acted_at timestamptz not null default now(),
 reason text not null default '',
 snapshot jsonb not null default '{}'
);
create index kr_ledger_logs_ledger on public.kr_ledger_logs(ledger_id,id);

-- 승인 적용 중이거나 시스템 경로일 때만 쓴다.
create function approval_private.require_kr_ledger_write() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='TRUNCATE' then raise exception 'APPROVAL_REQUIRED: 일괄 비우기는 허용되지 않습니다.' using errcode='42501';end if;
 if not (approval_private.kr_ledger_system()
   or exists(select 1 from approval_private.apply_context where transaction_id=txid_current() and actor_id=auth.uid())) then
  raise exception 'APPROVAL_REQUIRED: 변경 요청 후 관리자 페이지에서 승인해 주세요.' using errcode='42501';
 end if;
 if TG_OP='DELETE' then return old; else return new; end if;
end $$;
revoke all on function approval_private.require_kr_ledger_write() from public,anon,authenticated;

-- 항목의 거래 방식 = 장부 채널의 거래 방식. 점포는 같은 채널의 점포.
create function approval_private.check_kr_ledger_row() returns trigger language plpgsql set search_path='' as $$
declare ch uuid; model text;
begin
 select l.channel_id,c.settle_model into ch,model from public.kr_ledgers l join public.kr_channels c on c.id=l.channel_id where l.id=new.ledger_id;
 if new.settle_model is distinct from model then raise exception 'KR_LINE_MODEL_MISMATCH' using errcode='23514';end if;
 if new.store_id is not null and not exists(select 1 from public.kr_stores s where s.id=new.store_id and s.channel_id=ch) then
  raise exception 'KR_LEDGER_STORE_MISMATCH' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function approval_private.check_kr_ledger_row() from public,anon,authenticated;
create trigger check_kr_ledger_row before insert or update on public.kr_ledger_lines for each row execute function approval_private.check_kr_ledger_row();

create function approval_private.touch_kr_ledger_row() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=clock_timestamp(); return new; end $$;
revoke all on function approval_private.touch_kr_ledger_row() from public,anon,authenticated;

do $setup$
declare t text;
begin
 foreach t in array array['kr_line_types','kr_ledgers','kr_ledger_lines','kr_ledger_invoices','kr_offsets','kr_ledger_files','kr_ledger_logs'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select approval_private.can_read_kr_channels()))',t||'_company_read',t);
  execute format('create trigger require_change_approval before insert or update or delete on public.%I for each row execute function approval_private.require_kr_ledger_write()',t);
  execute format('create trigger require_approval_truncate before truncate on public.%I for each statement execute function approval_private.require_kr_ledger_write()',t);
  if t<>'kr_ledger_logs' then
   execute format('create trigger touch_kr_ledger_row before insert or update on public.%I for each row execute function approval_private.touch_kr_ledger_row()',t);
  end if;
 end loop;
end $setup$;

-- ─── 계산 ───
-- (Task 2·3에서 이 아래에 함수를 더한다)

do $patch$
declare definition text; marker text := $m$'kr_contract_scopes','kr_trade_terms','kr_payment_rules') or a is null$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(marker in definition)=0 or length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval allowlist changed; review installed definition before applying kr_ledgers.';
 end if;
 execute replace(definition,marker,$m$'kr_contract_scopes','kr_trade_terms','kr_payment_rules','kr_line_types','kr_ledgers','kr_ledger_lines','kr_ledger_invoices','kr_offsets','kr_ledger_files') or a is null$m$);
end $patch$;
notify pgrst,'reload schema';
commit;
```

- [ ] **Step 4: 시험 통과 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs`
Expected: PASS (1 test). `kr_line_types`가 허용 목록에 있어도 `kr_ledger_logs`는 없어야 한다. 실패하면 `apply_operations`가 테이블마다 요구하는 키(예: `id` 기본 키)를 확인한다. `kr_line_types`는 `id`가 없으므로 승인 경로에서 키 `{settle_model,line_code}`로 update가 되는지 Step 5에서 확인한다.

- [ ] **Step 5: 기준표 수정이 승인으로 되는지 시험 추가 후 통과 확인**

같은 test 끝(`finally` 앞)에 추가:

```js
  const fee=(await h.all('kr_line_types')).find(t=>t.settle_model==='위탁'&&t.line_code==='FEE');
  await h.approve({table:'kr_line_types',action:'update',key:{settle_model:'위탁',line_code:'FEE'},before:fee,values:{label:'판매 수수료'}});
  assert.equal((await h.all('kr_line_types')).find(t=>t.line_code==='FEE'&&t.settle_model==='위탁').label,'판매 수수료');
```

Run: `node --test tests/kr-ledgers-db.test.cjs` → PASS. `apply_operations`가 `id` 없는 표를 못 다루면 `kr_line_types`에 `id uuid primary key default gen_random_uuid()`를 두고 `(settle_model,line_code)`는 `unique`로 바꾸며, 항목 표의 외래 키는 그 unique를 참조하게 한다. 시험의 `key`도 `{id:fee.id}`로 바꾼다.

- [ ] **Step 6: 설치 중단 시험 추가**

```js
test('kr-ledgers.sql aborts on an unexpected allowlist without leaving tables',async()=>{
 const db=await setup();
 try{
  await db.exec(`do $x$begin execute replace(pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure),$m$'kr_payment_rules') or a is null$m$,$m$'kr_payment_rules','other') or a is null$m$);end $x$`);
  await assert.rejects(()=>db.exec(sql('kr-ledgers.sql')),/allowlist changed/);await db.exec('rollback');
  assert.equal((await db.query("select to_regclass('public.kr_ledgers') r")).rows[0].r,null);
 }finally{await db.close();}
});
```

Run → PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add sql/kr-ledgers.sql tests/kr-ledgers-db.test.cjs
git commit -m "월 장부: 표 7개·항목 기준표·승인 연결"
```

---

### Task 2: 계산·마감 잠금·마감·해제 (`sql/kr-ledgers.sql` 2부)

**Files:**
- Modify: `sql/kr-ledgers.sql` (`-- ─── 계산 ───` 아래)
- Test: `tests/kr-ledgers-db.test.cjs`

**Interfaces:**
- Consumes: Task 1의 표와 `approval_private.kr_ledger_system_tx`.
- Produces:
  - `approval_private.kr_ledger_calc(uuid) returns jsonb` → `{settle,invoice,pay,unknown,line_count,diff}` (`diff`는 unknown이거나 정산서 정산액이 비면 null).
  - `approval_private.kr_ledger_actor() returns jsonb` → `{email,is_admin}`.
  - `public.kr_ledger_is_admin() returns boolean` (authenticated).
  - `public.close_kr_ledger(p_id uuid) returns jsonb` → 마감 기록 1줄.
  - `public.reopen_kr_ledger(p_id uuid,p_reason text) returns jsonb`.
  - 오류 코드: `KR_LEDGER_NOT_ADMIN`, `KR_LEDGER_NOT_FOUND`, `KR_LEDGER_ALREADY_CLOSED`, `KR_LEDGER_NOT_CLOSED`, `KR_LEDGER_NOT_TARGET`, `KR_LEDGER_SETTLE_UNCONFIRMED`, `KR_LEDGER_DIFF_NOTE`, `KR_LEDGER_UNKNOWN_NOTE`, `KR_LEDGER_INVOICE_OPEN`, `KR_LEDGER_REOPEN_REASON`, `KR_LEDGER_CLOSED`.

- [ ] **Step 1: 시험 쓰기**

```js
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
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs` → FAIL (`function approval_private.kr_ledger_calc(unknown) does not exist`).

- [ ] **Step 3: 함수 쓰기** (`-- ─── 계산 ───` 아래)

```sql
create function approval_private.kr_ledger_calc(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with s as (
  select sum(l.amount*t.settle_sign) settle,sum(l.amount*t.invoice_sign) invoice,sum(l.amount*t.pay_sign) pay,
   coalesce(bool_or(l.amount is null),false) unknown,count(l.id) n
  from public.kr_ledger_lines l join public.kr_line_types t on t.settle_model=l.settle_model and t.line_code=l.line_code
  where l.ledger_id=p_id)
 select jsonb_build_object('settle',coalesce(s.settle,0),'invoice',coalesce(s.invoice,0),'pay',coalesce(s.pay,0),'unknown',s.unknown,'line_count',s.n,
  'diff',case when s.unknown or g.settle_amount is null then null else coalesce(s.settle,0)-g.settle_amount end)
 from s cross join public.kr_ledgers g where g.id=p_id;
$$;
revoke all on function approval_private.kr_ledger_calc(uuid) from public,anon,authenticated;

create function approval_private.kr_ledger_actor() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('email',lower(u.email),'is_admin',
   lower(u.email)='entropyadmin@entropy.internal' or coalesce(u.raw_app_meta_data->'dashboard_admin'='true'::jsonb,false))
 from auth.users u
 where u.id=auth.uid() and u.email_confirmed_at is not null
  and (split_part(lower(u.email),'@',2)='entropymakeup.com' or lower(u.email)='entropyadmin@entropy.internal');
$$;
revoke all on function approval_private.kr_ledger_actor() from public,anon,authenticated;

create function public.kr_ledger_is_admin() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false);
$$;
revoke all on function public.kr_ledger_is_admin() from public,anon,authenticated;
grant execute on function public.kr_ledger_is_admin() to authenticated;

create function approval_private.kr_ledger_snapshot(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('ledger',to_jsonb(g),'calc',approval_private.kr_ledger_calc(p_id),
  'lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at,l.id) from public.kr_ledger_lines l where l.ledger_id=p_id),'[]'),
  'invoices',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from public.kr_ledger_invoices i where i.ledger_id=p_id),'[]'))
 from public.kr_ledgers g where g.id=p_id;
$$;
revoke all on function approval_private.kr_ledger_snapshot(uuid) from public,anon,authenticated;

-- 마감된 장부의 장부 칸·항목·계산서 확인은 시스템 경로가 아니면 바꿀 수 없다.
create function approval_private.check_kr_ledger_lock() returns trigger language plpgsql security definer set search_path='' as $$
declare lid uuid; closed timestamptz;
begin
 if approval_private.kr_ledger_system() then if TG_OP='DELETE' then return old; else return new; end if; end if;
 if tg_table_name='kr_ledgers' then
  if TG_OP<>'INSERT' and old.closed_at is not null then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
  if TG_OP<>'DELETE' and (new.closed_at is not null or new.closed_by<>'') then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
 else
  foreach lid in array array[case when TG_OP<>'INSERT' then old.ledger_id end, case when TG_OP<>'DELETE' then new.ledger_id end] loop
   if lid is not null then
    select g.closed_at into closed from public.kr_ledgers g where g.id=lid;
    if closed is not null then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
   end if;
  end loop;
 end if;
 if TG_OP='DELETE' then return old; else return new; end if;
end $$;
revoke all on function approval_private.check_kr_ledger_lock() from public,anon,authenticated;
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledgers for each row execute function approval_private.check_kr_ledger_lock();
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledger_lines for each row execute function approval_private.check_kr_ledger_lock();
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledger_invoices for each row execute function approval_private.check_kr_ledger_lock();

create function approval_private.kr_ledger_log(p_id uuid,p_action text,p_actor text,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.kr_ledger_logs;
begin
 insert into public.kr_ledger_logs(ledger_id,action,actor,reason,snapshot)
 values(p_id,p_action,p_actor,coalesce(p_reason,''),approval_private.kr_ledger_snapshot(p_id)) returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function approval_private.kr_ledger_log(uuid,text,text,text) from public,anon,authenticated;

create function public.close_kr_ledger(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare who jsonb:=approval_private.kr_ledger_actor(); g public.kr_ledgers; c jsonb; result jsonb;
begin
 if not coalesce((who->>'is_admin')::boolean,false) then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 select * into g from public.kr_ledgers where id=p_id for update;
 if not found then raise exception 'KR_LEDGER_NOT_FOUND'; end if;
 if g.closed_at is not null then raise exception 'KR_LEDGER_ALREADY_CLOSED'; end if;
 if g.close_scope<>'대상' then raise exception 'KR_LEDGER_NOT_TARGET'; end if;
 if g.settle_status<>'확인' then raise exception 'KR_LEDGER_SETTLE_UNCONFIRMED'; end if;
 c:=approval_private.kr_ledger_calc(p_id);
 if (c->>'unknown')::boolean and btrim(g.settle_note)='' then raise exception 'KR_LEDGER_UNKNOWN_NOTE'; end if;
 if c->>'diff' is not null and (c->>'diff')::numeric<>0 and btrim(g.diff_note)='' then raise exception 'KR_LEDGER_DIFF_NOTE'; end if;
 if g.invoice_required and (not exists(select 1 from public.kr_ledger_invoices i where i.ledger_id=p_id)
   or exists(select 1 from public.kr_ledger_invoices i where i.ledger_id=p_id and i.status<>'완료')) then
  raise exception 'KR_LEDGER_INVOICE_OPEN';
 end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 update public.kr_ledgers set closed_at=clock_timestamp(),closed_by=who->>'email' where id=p_id;
 result:=approval_private.kr_ledger_log(p_id,'마감',who->>'email','');
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return result;
end $$;
revoke all on function public.close_kr_ledger(uuid) from public,anon,authenticated;
grant execute on function public.close_kr_ledger(uuid) to authenticated;

create function public.reopen_kr_ledger(p_id uuid,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
declare who jsonb:=approval_private.kr_ledger_actor(); g public.kr_ledgers; result jsonb;
begin
 if not coalesce((who->>'is_admin')::boolean,false) then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 if btrim(coalesce(p_reason,''))='' or length(p_reason)>500 then raise exception 'KR_LEDGER_REOPEN_REASON'; end if;
 select * into g from public.kr_ledgers where id=p_id for update;
 if not found then raise exception 'KR_LEDGER_NOT_FOUND'; end if;
 if g.closed_at is null then raise exception 'KR_LEDGER_NOT_CLOSED'; end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 result:=approval_private.kr_ledger_log(p_id,'해제',who->>'email',btrim(p_reason));
 update public.kr_ledgers set closed_at=null,closed_by='' where id=p_id;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return result;
end $$;
revoke all on function public.reopen_kr_ledger(uuid,text) from public,anon,authenticated;
grant execute on function public.reopen_kr_ledger(uuid,text) to authenticated;
```

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs` → PASS (3 tests). `submit`이 시험 적용 중 `KR_LEDGER_CLOSED`를 내는지 확인한다(제출 단계에서 막혀야 승인 대기 요청이 쌓이지 않는다).

- [ ] **Step 5: Commit**

```bash
git add sql/kr-ledgers.sql tests/kr-ledgers-db.test.cjs
git commit -m "월 장부: 계산·마감 조건·잠금·해제"
```

---

### Task 3: 빈 장부 자동 생성·이관 되돌리기 (`sql/kr-ledgers.sql` 3부)

**Files:**
- Modify: `sql/kr-ledgers.sql` (Task 2 함수 뒤, 허용 목록 패치 앞)
- Test: `tests/kr-ledgers-db.test.cjs`

**Interfaces:**
- Produces:
  - `public.create_kr_ledgers(p_month text) returns integer` — 만든 장부 수. 사용자 호출은 관리자만, 예약 작업(로그인 없음)은 허용.
  - `public.rollback_kr_ledger_migration(p_batch text) returns integer` — 지운 장부 수. 관리자만.
  - pg_cron 작업 `kr-ledgers-monthly` (매일 15:10 UTC = 한국 00:10, 전월 장부를 빠짐없이 만든다. 이미 있으면 건너뛰므로 매일 돌려도 같다).
  - 오류 코드: `KR_LEDGER_NOT_ADMIN`, `INVALID_MONTH`, `INVALID_BATCH`.

- [ ] **Step 1: 시험 쓰기**

```js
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
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs` → FAIL (`create_kr_ledgers` 없음).

- [ ] **Step 3: 함수 쓰기**

```sql
create function public.create_kr_ledgers(p_month text) returns integer language plpgsql security definer set search_path='' as $$
declare first_day date; last_day date; made integer:=0; r record; prev public.kr_ledgers; new_id uuid;
begin
 if auth.uid() is not null and not coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false) then
  raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501';
 end if;
 if auth.uid() is null and session_user in ('authenticator','anon','authenticated') then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 first_day:=(p_month||'-01')::date; last_day:=(first_day+interval '1 month'-interval '1 day')::date;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 for r in select c.* from public.kr_channels c
   where c.status='운영' and c.close_scope='대상'
    and (c.opened_on is null or c.opened_on<=last_day) and (c.closed_on is null or c.closed_on>=first_day)
    and not exists(select 1 from public.kr_ledgers g where g.channel_id=c.id and g.month=p_month)
 loop
  select * into prev from public.kr_ledgers g where g.channel_id=r.id and g.month<p_month order by g.month desc limit 1;
  insert into public.kr_ledgers(channel_id,month,term_id,close_scope,scope_note,sales_basis,invoice_basis)
  values(r.id,p_month,
   (select t.id from public.kr_trade_terms t where t.channel_id=r.id and t.store_id is null and t.effective_from<=last_day
     and (t.effective_to is null or t.effective_to>=first_day) order by t.effective_from desc limit 1),
   r.close_scope,coalesce(r.scope_note,''),coalesce(prev.sales_basis,''),coalesce(prev.invoice_basis,''))
  returning id into new_id;
  perform approval_private.kr_ledger_log(new_id,'생성',coalesce(approval_private.kr_ledger_actor()->>'email','자동 생성'),'');
  made:=made+1;
 end loop;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return made;
end $$;
revoke all on function public.create_kr_ledgers(text) from public,anon,authenticated;
grant execute on function public.create_kr_ledgers(text) to authenticated;

create function public.rollback_kr_ledger_migration(p_batch text) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false) and (auth.uid() is not null or session_user in ('authenticator','anon','authenticated')) then
  raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501';
 end if;
 if p_batch is null or p_batch !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'INVALID_BATCH'; end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 delete from public.kr_ledger_lines where migration_batch=p_batch;
 delete from public.kr_ledger_invoices where migration_batch=p_batch;
 delete from public.kr_ledgers where migration_batch=p_batch;
 get diagnostics n=row_count;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return n;
end $$;
revoke all on function public.rollback_kr_ledger_migration(text) from public,anon,authenticated;
grant execute on function public.rollback_kr_ledger_migration(text) to authenticated;

do $cron$ begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname='kr-ledgers-monthly';
  perform cron.schedule('kr-ledgers-monthly','10 15 * * *',
   $c$select public.create_kr_ledgers(to_char((now() at time zone 'Asia/Seoul')-interval '1 month','YYYY-MM'))$c$);
 end if;
end $cron$;
```

주의: `kr_channels.scope_note`가 null 허용이 아니면 `coalesce`는 그대로 둬도 된다. `rows` 안 장부 생성 기록의 actor는 예약 실행이면 '자동 생성'.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/kr-ledgers-db.test.cjs` → PASS (4 tests). 시험의 `h.login(null)`은 `reset role` 후 `request.jwt.claim.sub`를 빈 값으로 둔다(PGlite의 session_user는 postgres라 예약 실행과 같다).

- [ ] **Step 5: Commit**

```bash
git add sql/kr-ledgers.sql tests/kr-ledgers-db.test.cjs
git commit -m "월 장부: 매월 빈 장부 자동 생성과 이관 되돌리기"
```

---

### Task 4: 화면 모델 (`kr-ledgers-model.js`)

**Files:**
- Create: `kr-ledgers-model.js`
- Test: `tests/kr-ledgers.test.cjs`

**Interfaces:**
- Produces (`globalThis.KrLedgers` / `module.exports`):
  - `calc(lines, types, ledger) → {settle, invoice, pay, unknown, lineCount, diff}` (DB `kr_ledger_calc`와 같은 규칙)
  - `closeProblems(ledger, c, invoices) → string[]` (빈 배열이면 마감 가능)
  - `errorText(error) → string` (DB 오류 코드 → 한국어)
  - `stageOf(ledger, c, invoices) → {sales, settle, invoice}` 각 `'완료'|'남음'|'해당 없음'`
  - `board(month, channels, ledgers, lines, types, invoices) → {target, excluded, closed, salesConsign, salesBuy, settledTotal, remaining:{sales,settle,invoice}, handover:[...], rows:[...]}`
  - `lineChange(ledger, draft) → ['kr_ledger_lines','insert'|'update', key, values, before]`
  - `SALES_CODES = {'위탁':['SALE'],'판매분매입':['SALE'],'특약매입':['SUPPLY','NET'],'사입':['SUPPLY','NET']}`

- [ ] **Step 1: 시험 쓰기**

```js
const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../kr-ledgers-model.js');
// 국내 영업관리 3단계 화면 계산. 값은 모두 가짜다(공개 레포).
const types=[['위탁','SALE',1,0,1],['위탁','DISCOUNT',-1,0,-1],['위탁','FEE',-1,1,-1],['위탁','FEE_CUT',0,-1,0],['위탁','DEDUCT',-1,1,-1],['위탁','ADD',1,0,1],['위탁','EXTRA',0,1,0],['사입','SUPPLY',1,1,1],['사입','NET',1,1,1]]
 .map(([settle_model,line_code,settle_sign,invoice_sign,pay_sign])=>({settle_model,line_code,settle_sign,invoice_sign,pay_sign}));
const L=(line_code,amount,model='위탁')=>({ledger_id:'g1',settle_model:model,line_code,amount});
const sample=[L('SALE',1000000),L('DISCOUNT',50000),L('FEE',250000),L('FEE_CUT',100000),L('DEDUCT',30000),L('ADD',20000)];

test('계산: 요청서 가상 예시와 빈 금액',()=>{
  assert.deepEqual(M.calc(sample,types,{settle_amount:null}),{settle:690000,invoice:180000,pay:690000,unknown:false,lineCount:6,diff:null});
  assert.equal(M.calc(sample,types,{settle_amount:'680000'}).diff,10000);
  const u=M.calc([...sample,L('EXTRA',null)],types,{settle_amount:690000});
  assert.equal(u.unknown,true);assert.equal(u.diff,null);
  assert.equal(M.calc([],types,{settle_amount:0}).diff,0);
});

test('마감 조건 메시지',()=>{
  const base={close_scope:'대상',settle_status:'확인',settle_amount:690000,invoice_required:true,diff_note:'',settle_note:''};
  const c=M.calc(sample,types,base);const done=[{status:'완료'}];
  assert.deepEqual(M.closeProblems(base,c,done),[]);
  assert.match(M.closeProblems({...base,close_scope:'제외'},c,done).join(),/마감 대상이 아닙니다/);
  assert.match(M.closeProblems({...base,settle_status:'미확인'},c,done).join(),/정산 상태/);
  assert.match(M.closeProblems({...base,settle_amount:1},M.calc(sample,types,{settle_amount:1}),done).join(),/검산 차이 사유/);
  assert.match(M.closeProblems(base,{...c,unknown:true,diff:null},done).join(),/정산 메모/);
  assert.match(M.closeProblems(base,c,[]).join(),/계산서/);
  assert.match(M.closeProblems(base,c,[{status:'기안중'}]).join(),/계산서/);
  assert.deepEqual(M.closeProblems({...base,invoice_required:false},c,[]),[]);
  assert.match(M.closeProblems({...base,closed_at:'2026-02-01'},c,done).join(),/이미 마감/);
});

test('오류 문구와 단계',()=>{
  assert.match(M.errorText({message:'KR_LEDGER_CLOSED'}),/마감된 장부/);
  assert.match(M.errorText({message:'KR_LINE_MODEL_MISMATCH'}),/거래 방식/);
  assert.match(M.errorText({message:'APPROVAL_REQUIRED: x'}),/변경 요청/);
  assert.equal(M.errorText({message:'other'}),'other');
  const s=M.stageOf({close_scope:'대상',settle_status:'확인',invoice_required:true},M.calc(sample,types,{}),[{status:'예정'}]);
  assert.deepEqual(s,{sales:'완료',settle:'완료',invoice:'남음'});
  assert.equal(M.stageOf({close_scope:'대상',settle_status:'미확인',invoice_required:false},M.calc([],types,{}),[]).sales,'남음');
});

test('현황판 요약',()=>{
  const channels=[{id:'a',channel_name:'가상몰',settle_model:'위탁',sort_order:1},{id:'b',channel_name:'가상 사입',settle_model:'사입',sort_order:2},{id:'x',channel_name:'가상 제외',settle_model:'위탁',sort_order:3}];
  const ledgers=[{id:'g1',channel_id:'a',month:'2026-01',close_scope:'대상',settle_status:'확인',settle_amount:690000,invoice_required:true,closed_at:'2026-02-05',handover_needed:true,handover_note:'가상 넘길 일'},
   {id:'g2',channel_id:'b',month:'2026-01',close_scope:'대상',settle_status:'미확인',settle_amount:null,invoice_required:true},
   {id:'g3',channel_id:'x',month:'2026-01',close_scope:'제외',scope_note:'제외',settle_status:'미확인',invoice_required:true},
   {id:'g9',channel_id:'a',month:'2025-12',close_scope:'대상',settle_status:'확인'}];
  const lines=[...sample,{ledger_id:'g2',settle_model:'사입',line_code:'SUPPLY',amount:300000}];
  const b=M.board('2026-01',channels,ledgers,lines,types,[{ledger_id:'g1',status:'완료'}]);
  assert.equal(b.target,2);assert.equal(b.excluded,1);assert.equal(b.closed,1);
  assert.equal(b.salesConsign,1000000);assert.equal(b.salesBuy,300000);
  assert.equal(b.settledTotal,690000);
  assert.deepEqual(b.remaining,{sales:0,settle:1,invoice:1});
  assert.deepEqual(b.handover.map(h=>h.note),['가상 넘길 일']);
  assert.deepEqual(b.rows.map(r=>[r.channel.channel_name,r.group]),[['가상몰','위탁'],['가상 사입','매입·사입']]);
  assert.equal(b.rows[0].feeRate,25);
});

test('항목 변경 요청 만들기',()=>{
  const g={id:'g1',settle_model:'위탁'};
  assert.deepEqual(M.lineChange(g,{line_code:'FEE',amount:'1,000',item_name:' 수수료 '},'위탁'),['kr_ledger_lines','insert',null,{ledger_id:'g1',settle_model:'위탁',line_code:'FEE',amount:1000,item_name:'수수료',note:'',store_id:null},null]);
  const before={id:'l1',ledger_id:'g1',settle_model:'위탁',line_code:'FEE',amount:1000,item_name:'',note:'',store_id:null};
  assert.deepEqual(M.lineChange(g,{...before,amount:''},'위탁'),['kr_ledger_lines','update',{id:'l1'},{amount:null},before]);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/kr-ledgers.test.cjs` → FAIL (`Cannot find module '../kr-ledgers-model.js'`).

- [ ] **Step 3: 모델 쓰기**

```js
(function(root){
  'use strict';
  // 국내 영업관리 > 월 장부 계산·검사 (KR-SALES.md 3단계). DB approval_private.kr_ledger_calc와 같은 규칙.
  const SALES_CODES={'위탁':['SALE'],'판매분매입':['SALE'],'특약매입':['SUPPLY','NET'],'사입':['SUPPLY','NET']};
  const num=v=>v===null||v===undefined||v===''?null:Number(String(v).replace(/,/g,''));
  const typeKey=(m,c)=>m+'|'+c;

  function calc(lines,types,ledger){
    const map=new Map(types.map(t=>[typeKey(t.settle_model,t.line_code),t]));
    let settle=0,invoice=0,pay=0,unknown=false;
    for(const l of lines){
      const t=map.get(typeKey(l.settle_model,l.line_code));if(!t)continue;
      const a=num(l.amount);if(a===null){unknown=true;continue;}
      settle+=a*t.settle_sign;invoice+=a*t.invoice_sign;pay+=a*t.pay_sign;
    }
    const s=num(ledger?.settle_amount);
    return {settle,invoice,pay,unknown,lineCount:lines.length,diff:unknown||s===null?null:settle-s};
  }

  function closeProblems(g,c,invoices){
    const out=[];
    if(g.closed_at)return ['이미 마감된 장부입니다.'];
    if(g.close_scope!=='대상')out.push('이 달은 마감 대상이 아닙니다.');
    if(g.settle_status!=='확인')out.push('정산 상태를 "확인"으로 바꿔 주세요.');
    if(c.unknown&&!String(g.settle_note||'').trim())out.push('금액을 모르는 항목이 있습니다. 정산 메모에 이유를 적어 주세요.');
    if(c.diff!==null&&c.diff!==0&&!String(g.diff_note||'').trim())out.push('검산 차이가 있습니다. 검산 차이 사유를 적어 주세요.');
    if(g.invoice_required!==false&&(!invoices.length||invoices.some(i=>i.status!=='완료')))out.push('계산서 확인이 끝나지 않았습니다. 모두 "완료"로 하거나 계산서 없음으로 표시해 주세요.');
    return out;
  }

  const ERRORS={
    KR_LEDGER_CLOSED:'마감된 장부라 바꿀 수 없습니다. 본부장이 마감을 해제한 뒤 다시 요청해 주세요.',
    KR_LINE_MODEL_MISMATCH:'이 채널의 거래 방식에 없는 항목입니다.',
    KR_LEDGER_STORE_MISMATCH:'이 채널의 점포만 고를 수 있습니다.',
    KR_LEDGER_NOT_ADMIN:'마감과 해제는 본부장만 할 수 있습니다.',
    KR_LEDGER_ALREADY_CLOSED:'이미 마감된 장부입니다.',
    KR_LEDGER_NOT_CLOSED:'마감되지 않은 장부입니다.',
    KR_LEDGER_NOT_TARGET:'이 달은 마감 대상이 아닙니다.',
    KR_LEDGER_SETTLE_UNCONFIRMED:'정산 상태를 "확인"으로 바꿔 주세요.',
    KR_LEDGER_DIFF_NOTE:'검산 차이 사유를 적어 주세요.',
    KR_LEDGER_UNKNOWN_NOTE:'금액을 모르는 항목이 있습니다. 정산 메모에 이유를 적어 주세요.',
    KR_LEDGER_INVOICE_OPEN:'계산서 확인이 끝나지 않았습니다.',
    KR_LEDGER_REOPEN_REASON:'해제 사유를 적어 주세요(500자 이하).',
    APPROVAL_REQUIRED:'변경 요청으로 올려 본부장 승인을 받아야 합니다.',
    INVALID_MONTH:'월은 YYYY-MM 형식이어야 합니다.'
  };
  function errorText(e){const m=String(e?.message||e||'');const k=Object.keys(ERRORS).find(k=>m.includes(k));return k?ERRORS[k]:m;}

  function stageOf(g,c,invoices){
    const salesDone=c.lineCount>0&&!c.unknown;
    return {sales:salesDone?'완료':'남음',settle:g.settle_status==='확인'?'완료':'남음',
      invoice:g.invoice_required===false?'해당 없음':(invoices.length&&invoices.every(i=>i.status==='완료')?'완료':'남음')};
  }

  function board(month,channels,ledgers,lines,types,invoices){
    const out={target:0,excluded:0,closed:0,salesConsign:0,salesBuy:0,settledTotal:0,remaining:{sales:0,settle:0,invoice:0},handover:[],rows:[]};
    const byChannel=new Map(channels.map(c=>[c.id,c]));
    const mine=ledgers.filter(g=>g.month===month&&byChannel.has(g.channel_id));
    for(const g of mine){
      if(g.close_scope!=='대상'){out.excluded++;continue;}
      const ch=byChannel.get(g.channel_id);
      const ls=lines.filter(l=>l.ledger_id===g.id),inv=invoices.filter(i=>i.ledger_id===g.id);
      const c=calc(ls,types,g),st=stageOf(g,c,inv);
      const sales=ls.filter(l=>(SALES_CODES[ch.settle_model]||[]).includes(l.line_code)).reduce((s,l)=>s+(num(l.amount)||0),0);
      const consign=ch.settle_model==='위탁';
      out.target++;if(g.closed_at)out.closed++;
      if(consign)out.salesConsign+=sales;else out.salesBuy+=sales;
      if(g.settle_status==='확인')out.settledTotal+=num(g.settle_amount)||0;
      for(const k of ['sales','settle','invoice'])if(st[k]==='남음')out.remaining[k]++;
      if(g.handover_needed)out.handover.push({ledger:g,channel:ch,note:g.handover_note});
      const fee=ls.filter(l=>l.line_code==='FEE').reduce((s,l)=>s+(num(l.amount)||0),0);
      out.rows.push({ledger:g,channel:ch,group:consign?'위탁':'매입·사입',calc:c,stage:st,sales,
        feeRate:consign&&sales?Math.round(fee/sales*1000)/10:null,
        settleRate:!consign&&sales&&num(g.settle_amount)!==null?Math.round(num(g.settle_amount)/sales*1000)/10:null});
    }
    out.rows.sort((a,b)=>(a.group===b.group?0:a.group==='위탁'?-1:1)||(a.channel.sort_order||0)-(b.channel.sort_order||0));
    return out;
  }

  function lineChange(g,draft,model){
    const values={ledger_id:g.id,settle_model:model,line_code:draft.line_code,amount:num(draft.amount),
      item_name:String(draft.item_name||'').trim(),note:String(draft.note||'').trim(),store_id:draft.store_id||null};
    if(!draft.id)return ['kr_ledger_lines','insert',null,values,null];
    const before=draft._before||draft;const changed={};
    for(const k of ['line_code','amount','item_name','note','store_id'])if(values[k]!==(before[k]??(k==='store_id'||k==='amount'?null:'')))changed[k]=values[k];
    return ['kr_ledger_lines','update',{id:draft.id},changed,before];
  }

  const api={SALES_CODES,calc,closeProblems,errorText,stageOf,board,lineChange};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.KrLedgers=api;
})(typeof globalThis!=='undefined'?globalThis:this);
```

주의: `lineChange` update 시험은 `{...before,amount:''}`를 넘기므로 `draft._before`가 없을 때 `before`가 draft 자신이 된다. 시험이 기대하는 `before`는 원래 줄이므로, 화면은 항상 `_before`를 붙여 넘기고 시험도 `{...before,amount:'',_before:before}`로 넘긴다. 시험 Step 1의 마지막 줄을 그렇게 고친다:

```js
  assert.deepEqual(M.lineChange(g,{...before,amount:'',_before:before},'위탁'),['kr_ledger_lines','update',{id:'l1'},{amount:null},before]);
```

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/kr-ledgers.test.cjs` → PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add kr-ledgers-model.js tests/kr-ledgers.test.cjs
git commit -m "월 장부: 화면 계산·마감 조건·현황판 요약"
```

---

### Task 5: 월 장부 화면·마감 현황판 (`kr-ledgers.js`)과 연결

**Files:**
- Create: `kr-ledgers.js`
- Modify: `index.html` (메뉴 2줄은 `nav-kr-terms` 다음, 스크립트 2줄은 `kr-terms.js` 다음, `app.js?v=` 갱신), `app.js` (라우트·숨김·mount), `package.json` (check), `admin-approvals.js` (라벨)
- Test: `tests/kr-ledgers.test.cjs`

**Interfaces:**
- Consumes: `globalThis.KrLedgers`(Task 4), RPC `close_kr_ledger`, `reopen_kr_ledger`, `create_kr_ledgers`, `kr_ledger_is_admin`(Task 2·3), app.js의 `queueChanges`, `rowChange`, `toast`, `go`, `_krChannels`, `_krStores`.
- Produces: `globalThis.KrLedgersPage.mount({document,sb,getData,submit,onMessage}) → {show(view), hide()}` (`view`: `'ledger'` | `'board'`), 페이지 이름 `kr-ledgers`, `kr-close-board`.

- [ ] **Step 1: 연결 시험 쓰기** (`tests/kr-ledgers.test.cjs` 끝에 추가)

```js
const fs=require('node:fs');const path=require('node:path');
test('메뉴·스크립트·검사 명령·라벨 연결',()=>{
  const root=path.join(__dirname,'..');
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8'),app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  assert.match(index,/id="nav-kr-terms">[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-ledgers'\)" id="nav-kr-ledgers">[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-close-board'\)" id="nav-kr-close-board">/);
  const order=['kr-terms.js','kr-ledgers-model.js','kr-ledgers.js','app.js?v='].map(x=>index.indexOf(x));
  assert.ok(order.every(i=>i>0)&&order.every((v,i)=>!i||order[i-1]<v));
  assert.match(app,/if\(page==='kr-ledgers'\)\{[^\n]*globalThis\.krLedgers\?\.show\('ledger'\);return;\}/);
  assert.match(app,/if\(page==='kr-close-board'\)\{[^\n]*globalThis\.krLedgers\?\.show\('board'\);return;\}/);
  assert.match(app,/if\(page!=='kr-ledgers'&&page!=='kr-close-board'\)globalThis\.krLedgers\?\.hide\(\);/);
  assert.match(fs.readFileSync(path.join(root,'package.json'),'utf8'),/node --check kr-ledgers-model\.js && node --check kr-ledgers\.js/);
  assert.match(fs.readFileSync(path.join(root,'admin-approvals.js'),'utf8'),/kr_ledgers:'국내 월 장부'/);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/kr-ledgers.test.cjs` → FAIL (메뉴 정규식 불일치).

- [ ] **Step 3: `kr-ledgers.js` 쓰기**

```js
(function(root){
  'use strict';
  // 국내 영업관리 > 월 장부, 마감 현황판 (KR-SALES.md 3단계). 계산은 kr-ledgers-model.js.
  // 장부 입력은 변경 요청(본부장 승인)으로만 한다. 마감·해제는 본부장 버튼(RPC)으로 바로 한다.
  const M=root.KrLedgers;
  const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const won=v=>v===null||v===undefined||v===''?'<span style="color:var(--text3)">미확인</span>':Number(v).toLocaleString('ko-KR');
  const badge=(t,cls)=>`<span class="badge ${cls}">${esc(t)}</span>`;
  const STAGE_CLS={'완료':'bg-green','남음':'bg-amber','해당 없음':'bg-gray'};
  const prevMonth=()=>{const d=new Date(Date.now()+9*3600000);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);};

  function mount({document,sb,getData,submit,onMessage=()=>{}}){
    const state={active:false,view:'board',month:prevMonth(),channelId:'',loading:false,error:'',admin:false,
      types:[],ledgers:[],lines:[],invoices:[],files:[],logs:[],editing:null,generation:0};
    const channels=()=>((getData()||{}).channels||[]).slice().sort((a,b)=>(a.sort_order||0)-(b.sort_order||0));

    async function readAll(table,filter){
      const rows=[];
      for(let from=0;;from+=1000){
        let q=sb.from(table).select('*');if(filter)q=filter(q);
        const {data,error}=await q.order('id').range(from,from+999);
        if(error)throw error;rows.push(...data);if(data.length<1000)return rows;
      }
    }
    async function load(){
      const ticket=++state.generation;state.loading=true;state.error='';paint();
      try{
        const [types,ledgers,admin]=await Promise.all([readAll('kr_line_types'),readAll('kr_ledgers',q=>q.eq('month',state.month)),sb.rpc('kr_ledger_is_admin')]);
        const ids=ledgers.map(g=>g.id);
        const by=table=>ids.length?readAll(table,q=>q.in('ledger_id',ids)):Promise.resolve([]);
        const [lines,invoices,files,logs]=await Promise.all([by('kr_ledger_lines'),by('kr_ledger_invoices'),by('kr_ledger_files'),by('kr_ledger_logs')]);
        if(ticket!==state.generation)return;
        Object.assign(state,{types,ledgers,lines,invoices,files,logs,admin:!!admin.data});
      }catch(e){if(ticket===state.generation)state.error='월 장부를 불러오지 못했습니다: '+M.errorText(e);}
      finally{if(ticket===state.generation){state.loading=false;paint();}}
    }

    function show(view){
      state.active=true;state.view=view;
      const top=document.getElementById('topbar-actions');
      if(top){top.innerHTML='<button class="btn" type="button" data-kl="reload">새로고침</button>';top.onclick=onClick;}
      const content=document.getElementById('content');
      content.innerHTML=`<div class="fb">
        <input type="month" data-kl-filter="month" value="${esc(state.month)}"/>
        ${view==='ledger'?`<select data-kl-filter="channel"><option value="">채널 선택</option>${channels().map(c=>`<option value="${esc(c.id)}"${c.id===state.channelId?' selected':''}>${esc(c.channel_name)}</option>`).join('')}</select>`:''}
        <span id="kl-admin"></span></div><div id="kr-ledgers-body"></div>`;
      content.onclick=onClick;
      content.onchange=e=>{const k=e.target?.dataset?.klFilter;if(!k)return;if(k==='month'){state.month=e.target.value;load();}else{state.channelId=e.target.value;paint();}};
      load();
    }
    function hide(){state.active=false;state.editing=null;}

    function paint(){
      if(!state.active)return;
      const body=document.getElementById('kr-ledgers-body');if(!body)return;
      const adm=document.getElementById('kl-admin');
      if(adm)adm.innerHTML=state.admin?`<button class="btn btn-sm" type="button" data-kl="create">이 달 빈 장부 만들기</button>`:'';
      if(state.loading){body.innerHTML='<div class="empty">불러오는 중…</div>';return;}
      if(state.error){body.innerHTML=`<div class="empty">${esc(state.error)}</div>`;return;}
      body.innerHTML=state.view==='board'?boardHtml():ledgerHtml();
    }

    function boardHtml(){
      const b=M.board(state.month,channels(),state.ledgers,state.lines,state.types,state.invoices);
      const kpi=(label,v)=>`<div class="kpi"><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${v}</div></div>`;
      const row=r=>`<tr data-kl="open" data-id="${esc(r.channel.id)}" style="cursor:pointer">
        <td>${esc(r.channel.channel_name)}</td><td style="text-align:right">${won(r.sales)}</td>
        <td style="text-align:right">${r.feeRate!==null?r.feeRate+'%':r.settleRate!==null?r.settleRate+'%':'-'}</td>
        <td style="text-align:right">${won(r.ledger.settle_amount)}</td>
        <td>${badge(r.stage.sales,STAGE_CLS[r.stage.sales])} ${badge(r.stage.settle,STAGE_CLS[r.stage.settle])} ${badge(r.stage.invoice,STAGE_CLS[r.stage.invoice])}</td>
        <td>${r.ledger.closed_at?badge('마감','bg-green'):badge('열림','bg-gray')}</td></tr>`;
      const group=g=>{const rows=b.rows.filter(r=>r.group===g);return rows.length?`<tr><th colspan="6">${esc(g)}</th></tr>${rows.map(row).join('')}`:'';};
      return `<div class="kpis">${kpi('마감 완료',`${b.closed} / ${b.target}${b.excluded?` (제외 ${b.excluded})`:''}`)}
        ${kpi('판매액 위탁',won(b.salesConsign))}${kpi('판매액 매입·사입',won(b.salesBuy))}${kpi('정산 확인 합계',won(b.settledTotal))}
        ${kpi('남은 채널',`판매 ${b.remaining.sales} · 정산 ${b.remaining.settle} · 계산서 ${b.remaining.invoice}`)}${kpi('넘길 항목',b.handover.length)}</div>
        <table class="tbl"><thead><tr><th>채널</th><th>판매액</th><th>수수료율·정산율</th><th>정산액</th><th>판매·정산·계산서</th><th>마감</th></tr></thead>
        <tbody>${group('위탁')}${group('매입·사입')}</tbody></table>
        ${b.rows.length?'':'<div class="empty">이 달 장부가 없습니다.</div>'}
        <h4>경영지원에 넘길 항목</h4>${b.handover.length?`<ul>${b.handover.map(h=>`<li>${esc(h.channel.channel_name)}: ${esc(h.note)}</li>`).join('')}</ul>`:'<div class="empty">없음</div>'}
        <p style="font-size:11px;color:var(--text3)">입금 칸과 계산서·입금 확인할 곳은 4단계에서 더합니다.</p>`;
    }

    function ledgerHtml(){
      const ch=channels().find(c=>c.id===state.channelId);
      if(!ch)return '<div class="empty">채널을 고르세요.</div>';
      const g=state.ledgers.find(x=>x.channel_id===ch.id);
      if(!g)return `<div class="empty">${esc(state.month)} 장부가 없습니다.${state.admin?' 위의 [이 달 빈 장부 만들기]로 만들 수 있습니다.':''}</div>`;
      const lines=state.lines.filter(l=>l.ledger_id===g.id),inv=state.invoices.filter(i=>i.ledger_id===g.id);
      const c=M.calc(lines,state.types,g),problems=M.closeProblems(g,c,inv);
      const typeOf=l=>state.types.find(t=>t.settle_model===l.settle_model&&t.line_code===l.line_code);
      const locked=!!g.closed_at;
      return `<div class="card">
        <div><b>${esc(ch.channel_name)}</b> ${esc(state.month)} ${locked?badge('마감 '+String(g.closed_at).slice(0,10),'bg-green'):badge('열림','bg-gray')}</div>
        <table class="tbl"><thead><tr><th>항목</th><th>세부 이름</th><th>금액</th><th>메모</th><th></th></tr></thead><tbody>
        ${lines.map(l=>`<tr><td>${esc(typeOf(l)?.label||l.line_code)}</td><td>${esc(l.item_name)}</td><td style="text-align:right">${won(l.amount)}</td><td>${esc(l.note)}</td>
          <td>${locked?'':`<button class="btn btn-sm" type="button" data-kl="edit-line" data-id="${esc(l.id)}">고치기</button>`}</td></tr>`).join('')}
        </tbody></table>
        ${locked?'':'<button class="btn btn-sm" type="button" data-kl="add-line">항목 추가</button>'}
        <div class="kpis">
          <div class="kpi"><div class="kpi-l">계산 정산액</div><div class="kpi-v">${won(c.settle)}</div></div>
          <div class="kpi"><div class="kpi-l">정산서 정산액</div><div class="kpi-v">${won(g.settle_amount)}</div></div>
          <div class="kpi"><div class="kpi-l">검산 차이</div><div class="kpi-v">${c.unknown?'미확인 항목 있음':c.diff===null?'-':won(c.diff)}</div></div>
          <div class="kpi"><div class="kpi-l">예상 계산서</div><div class="kpi-v">${won(c.invoice)}</div></div>
          <div class="kpi"><div class="kpi-l">입금 예정</div><div class="kpi-v">${won(c.pay)}</div></div></div>
        <div>정산 상태 ${badge(g.settle_status,g.settle_status==='확인'?'bg-green':'bg-amber')} · 계산서 ${inv.map(i=>badge(i.direction+' '+i.status,i.status==='완료'?'bg-green':'bg-amber')).join(' ')||(g.invoice_required?badge('없음','bg-red'):badge('계산서 없음: '+g.invoice_exempt_note,'bg-gray'))}</div>
        ${locked?'':'<button class="btn btn-sm" type="button" data-kl="edit-ledger">장부 칸 고치기</button> <button class="btn btn-sm" type="button" data-kl="add-invoice">계산서 확인 추가</button>'}
        <button class="btn btn-sm" type="button" data-kl="add-file">근거 파일 추가</button>
        ${state.admin?(locked?'<button class="btn btn-sm" type="button" data-kl="reopen">마감 해제</button>'
          :`<button class="btn btn-sm btn-p" type="button" data-kl="close"${problems.length?' disabled':''}>마감</button>${problems.length?`<ul style="font-size:11px;color:var(--text3)">${problems.map(p=>`<li>${esc(p)}</li>`).join('')}</ul>`:''}`):''}
        <h4>근거 파일</h4>${state.files.filter(f=>f.ledger_id===g.id).map(f=>`<div><a href="${esc(f.file_url)}" target="_blank" rel="noopener">${esc(f.file_name)}</a> (${esc(f.step)})</div>`).join('')||'<div class="empty">없음</div>'}
        <h4>마감 기록</h4>${state.logs.filter(x=>x.ledger_id===g.id).map(x=>`<div style="font-size:11px">${esc(String(x.acted_at).slice(0,16))} ${esc(x.action)} ${esc(x.actor)} ${esc(x.reason)}</div>`).join('')||'<div class="empty">없음</div>'}
      </div>`;
    }

    // 입력 창: 하나의 모달에 필드 목록을 그리고, 확인하면 변경 요청 1건으로 올린다.
    function modal(){let el=document.getElementById('m-kr-ledgers');if(!el){el=document.createElement('div');el.className='modal-bg';el.id='m-kr-ledgers';document.body.appendChild(el);}return el;}
    function openForm(title,fields,values,onSave){
      state.editing={onSave};
      const el=modal();
      el.innerHTML=`<div class="modal"><h3>${esc(title)}</h3>${fields.map(f=>`<label class="fl">${esc(f.label)}${
        f.options?`<select data-kl-field="${f.key}">${f.options.map(o=>`<option value="${esc(o.value??o)}"${String(values[f.key]??'')===String(o.value??o)?' selected':''}>${esc(o.label??o)}</option>`).join('')}</select>`
        :f.area?`<textarea data-kl-field="${f.key}">${esc(values[f.key]??'')}</textarea>`
        :`<input data-kl-field="${f.key}" value="${esc(values[f.key]??'')}"/>`}</label>`).join('')}
        <div id="kr-ledgers-errors" style="color:var(--red)"></div>
        <div class="mf"><button class="btn" type="button" data-kl="cancel">취소</button> <button class="btn btn-p" type="button" data-kl="save">변경 요청 제출</button></div></div>`;
      el.onclick=onClick;el.classList.add('open');
    }
    function formValues(){const out={};document.querySelectorAll('#m-kr-ledgers [data-kl-field]').forEach(x=>{out[x.dataset.klField]=x.value;});return out;}
    function closeForm(){const el=document.getElementById('m-kr-ledgers');if(el)el.classList.remove('open');state.editing=null;}
    async function send(changes){
      try{await submit(changes);closeForm();onMessage('변경 요청을 올렸습니다. 승인 후 반영됩니다.');}
      catch(e){const box=document.getElementById('kr-ledgers-errors');if(box)box.textContent=M.errorText(e);}
    }
    const current=()=>{const ch=channels().find(c=>c.id===state.channelId);return {ch,g:ch&&state.ledgers.find(x=>x.channel_id===ch.id)};};
    const nul=v=>v===''?null:Number(String(v).replace(/,/g,''));

    async function onClick(e){
      const t=e.target.closest('[data-kl]');if(!t)return;const a=t.dataset.kl;const {ch,g}=current();
      if(a==='reload')return load();
      if(a==='cancel')return closeForm();
      if(a==='save')return state.editing?.onSave(formValues());
      if(a==='open'){state.channelId=t.dataset.id;return (root.go||(()=>{}))('kr-ledgers');}
      if(a==='create'){
        const {data,error}=await sb.rpc('create_kr_ledgers',{p_month:state.month});
        onMessage(error?M.errorText(error):`${data}개 장부를 만들었습니다.`);return load();
      }
      if(a==='close'||a==='reopen'){
        let reason='';
        if(a==='reopen'){reason=root.prompt?root.prompt('마감 해제 사유'):'';if(!reason)return;}
        const {error}=a==='close'?await sb.rpc('close_kr_ledger',{p_id:g.id}):await sb.rpc('reopen_kr_ledger',{p_id:g.id,p_reason:reason});
        onMessage(error?M.errorText(error):a==='close'?'마감했습니다.':'마감을 해제했습니다.');return load();
      }
      if(!g)return;
      const codes=state.types.filter(x=>x.settle_model===ch.settle_model).sort((x,y)=>x.sort_order-y.sort_order).map(x=>({value:x.line_code,label:x.label}));
      if(a==='add-line'||a==='edit-line'){
        const before=a==='edit-line'?state.lines.find(l=>l.id===t.dataset.id):null;
        return openForm(before?'항목 고치기':'항목 추가',[{key:'line_code',label:'항목',options:codes},{key:'item_name',label:'세부 이름'},{key:'amount',label:'금액(모르면 비움)'},{key:'note',label:'메모',area:true}],
          before||{line_code:codes[0]?.value},v=>send([M.lineChange(g,{...v,id:before?.id,_before:before},ch.settle_model)]));
      }
      if(a==='edit-ledger'){
        const keys=[['sales_basis','금액 기준·기간'],['sales_note','판매액 메모',1],['deduct_note','수수료·공제 메모',1],['invoice_basis','계산서 발행 기준'],['settle_amount','정산서 정산액'],['settle_status','정산 상태',0,['미확인','확인']],['settle_note','정산 메모',1],['ref_sales_amount','결산 참고액'],['ref_diff_note','결산과 다른 이유'],['diff_note','검산 차이 사유'],['invoice_required','계산서 대상',0,[{value:'true',label:'대상'},{value:'false',label:'계산서 없음'}]],['invoice_exempt_note','계산서 없는 이유'],['handover_needed','경영지원에 넘길 항목',0,[{value:'false',label:'없음'},{value:'true',label:'있음'}]],['handover_note','넘길 내용',1],['close_scope','이 달 마감',0,['대상','제외']],['scope_note','제외 사유']];
        return openForm('장부 칸 고치기',keys.map(([key,label,area,options])=>({key,label,area,options})),Object.fromEntries(keys.map(([k])=>[k,g[k]===null||g[k]===undefined?'':String(g[k])])),v=>{
          const values={};
          for(const [k] of keys){let x=v[k];if(['settle_amount','ref_sales_amount'].includes(k))x=nul(x);else if(['invoice_required','handover_needed'].includes(k))x=x==='true';else x=String(x).trim();
            if(x!==(g[k]??(typeof x==='string'?'':null)))values[k]=x;}
          if(!Object.keys(values).length)return closeForm();
          return send([['kr_ledgers','update',{id:g.id},values,g]]);
        });
      }
      if(a==='add-invoice')return openForm('계산서 확인 추가',[{key:'direction',label:'구분',options:['매출','매입']},{key:'status',label:'상태',options:['예정','기안중','완료']},{key:'planned_amount',label:'예정 금액'},{key:'due_date',label:'기한(YYYY-MM-DD)'},{key:'no_approval_reason',label:'완료인데 승인번호가 없는 이유(4단계 전까지 필수)'},{key:'note',label:'메모',area:true}],
        {direction:ch.settle_model==='위탁'?'매입':'매출',status:'예정'},v=>send([['kr_ledger_invoices','insert',null,{ledger_id:g.id,direction:v.direction,status:v.status,planned_amount:nul(v.planned_amount),due_date:v.due_date||null,no_approval_reason:v.no_approval_reason.trim(),note:v.note.trim()},null]]));
      if(a==='add-file')return openForm('근거 파일 추가',[{key:'step',label:'단계',options:['판매','정산','계산서','입금','기타']},{key:'file_name',label:'파일명'},{key:'file_url',label:'드라이브 링크'},{key:'captured_on',label:'자료 받은 날(YYYY-MM-DD)'}],
        {step:'정산'},v=>send([['kr_ledger_files','insert',null,{ledger_id:g.id,step:v.step,file_name:v.file_name.trim(),file_url:v.file_url.trim(),captured_on:v.captured_on||null},null]]));
    }
    return {show,hide};
  }
  root.KrLedgersPage={mount};
})(typeof globalThis!=='undefined'?globalThis:this);
```

- [ ] **Step 4: index.html·app.js·package.json·admin-approvals.js 연결**

`index.html` 117행(`nav-kr-terms`) 바로 아래:

```html
    <div class="ni" data-region="kr" onclick="go('kr-ledgers')" id="nav-kr-ledgers"><i class="ti ti-notebook"></i>월 장부</div>
    <div class="ni" data-region="kr" onclick="go('kr-close-board')" id="nav-kr-close-board"><i class="ti ti-layout-dashboard"></i>마감 현황판</div>
```

`index.html` 742행(`kr-terms.js`) 바로 아래:

```html
<script src="kr-ledgers-model.js?v=20261222-kr-ledgers"></script>
<script src="kr-ledgers.js?v=20261222-kr-ledgers"></script>
```

`app.js` 311행 아래:

```js
  if(page!=='kr-ledgers'&&page!=='kr-close-board')globalThis.krLedgers?.hide();
```

`app.js` 335행(`kr-terms` 라우트) 아래:

```js
  if(page==='kr-ledgers'){document.getElementById('page-title').textContent='국내 영업관리 · 월 장부';globalThis.krLedgers?.show('ledger');return;}
  if(page==='kr-close-board'){document.getElementById('page-title').textContent='국내 영업관리 · 마감 현황판';globalThis.krLedgers?.show('board');return;}
```

`app.js`의 `globalThis.krTerms=...` 블록 아래:

```js
// 국내 영업관리 > 월 장부·마감 현황판 (kr-ledgers.js)
globalThis.go=go;
globalThis.krLedgers=globalThis.KrLedgersPage?.mount({document,sb,
  getData:()=>({channels:_krChannels,stores:_krStores}),
  submit:async changes=>queueChanges(Promise.all(changes.map(change=>rowChange(...change)))),
  onMessage:message=>toast(message)});
```

(`go`가 이미 전역이면 `globalThis.go=go;` 줄은 빼고, `kr-ledgers.js`의 `root.go` 호출은 그대로 둔다. 확인: `grep -n "^function go(" app.js`.)

`package.json` check: `node --check kr-terms.js` 뒤에 ` && node --check kr-ledgers-model.js && node --check kr-ledgers.js`.

`admin-approvals.js` labels 객체 맨 앞에 추가:

```js
kr_line_types:'장부 항목 기준표',kr_ledgers:'국내 월 장부',kr_ledger_lines:'장부 세부 항목',kr_ledger_invoices:'장부 계산서 확인',kr_offsets:'상계·보증금',kr_ledger_files:'장부 근거 파일',ledger_id:'장부 식별번호',line_code:'항목 코드',settle_model:'거래 방식',item_name:'세부 이름',settle_amount:'정산서 정산액',settle_status:'정산 상태',settle_note:'정산 메모',sales_note:'판매액 메모',deduct_note:'수수료·공제 메모',invoice_basis:'계산서 발행 기준',ref_sales_amount:'결산 참고액',ref_diff_note:'결산과 다른 이유',diff_note:'검산 차이 사유',invoice_required:'계산서 대상',deposit_required:'입금 확인 대상',invoice_exempt_note:'계산서 없는 이유',deposit_exempt_note:'입금 없는 이유',handover_needed:'넘길 항목',handover_note:'넘길 내용',close_scope:'마감 대상',scope_note:'제외 사유',direction:'구분',planned_amount:'예정 금액',due_date:'기한',allocated_amount:'배분 금액',no_approval_reason:'승인번호 없는 이유',step:'마감 단계',file_url:'드라이브 링크',captured_on:'자료 받은 날',offset_type:'상계 종류',occurred_on:'발생일',original_amount:'처음 금액',source_ledger_id:'음수 정산 장부',agreed_note:'합의 내용',closed_on:'정리 완료일',settle_sign:'정산 방향',invoice_sign:'계산서 방향',pay_sign:'입금 방향',label:'화면 이름',sort_order:'표시 순서',
```

이미 같은 키(`sales_basis`, `owner` 등)가 있으면 그 키는 넣지 않는다(`grep -o "settle_model:" admin-approvals.js`로 중복 확인).

`app.js`를 고쳤으므로 `index.html`의 `app.js?v=` 값을 갱신한다:

```bash
h=$(sha256sum app.js | cut -c1-12); sed -i "s/app\.js?v=[0-9a-f]\{12\}/app.js?v=$h/" index.html
```

- [ ] **Step 5: 시험 통과 확인**

Run: `node --test tests/kr-ledgers.test.cjs && npm run check` → PASS.

- [ ] **Step 6: Commit**

```bash
git add kr-ledgers.js index.html app.js package.json admin-approvals.js tests/kr-ledgers.test.cjs
git commit -m "월 장부·마감 현황판 화면과 메뉴 연결"
```

---

### Task 6: 문서·전체 검사·PR

**Files:**
- Modify: `KR-SALES.md` (단계 표 3행 '이 문서', 설계 근거에 3단계 설계 문서 추가, `## 3단계: 월 장부` 절)

- [ ] **Step 1: KR-SALES.md 3단계 절 쓰기**

추가 내용(실제 금액 없이):

```markdown
## 3단계: 월 장부

### 구조
- `kr_line_types`: 거래 방식별 장부 항목과 정산·계산서·입금 방향(+, −, 영향 없음). 초기값 23줄. 고칠 때도 변경 요청.
- `kr_ledgers`: 채널 한 달에 하나. 금액 기준, 메모, 정산서 정산액·정산 상태, 결산 참고액, 계산서·입금 대상 여부, 넘길 항목, 마감 여부.
- `kr_ledger_lines`: 장부 세부 항목. 금액을 모르면 비워 두고 '미확인'으로 보인다. 항목은 채널 거래 방식의 기준표 항목만.
- `kr_ledger_invoices`: 계산서 확인(상태 예정·기안중·완료). 완료인데 승인번호가 없으면 이유를 적는다. 승인번호 연결은 4단계.
- `kr_offsets`, `kr_ledger_files`(드라이브 링크), `kr_ledger_logs`(생성·마감·해제와 당시 장부 전체).

### 계산
- 계산 정산액 = 항목 금액 × 정산 방향의 합. 예상 계산서, 입금 예정도 같은 방식.
- 검산 차이 = 계산 정산액 − 정산서 정산액. 빈 금액 항목이 있으면 '미확인 항목 있음'.

### 입력과 마감
- 장부 칸·항목·계산서 확인·상계·근거 파일은 변경 요청으로 올리고 본부장이 승인한다.
- 매월 1일(한국 0시 10분, 매일 같은 시각에 다시 확인) 운영·마감 대상 채널의 전월 빈 장부를 만든다. 본부장은 화면에서 [이 달 빈 장부 만들기]로 빠진 달을 채운다.
- 마감·해제는 본부장 버튼(바로 처리). 마감 조건: 정산 상태 확인, 검산 차이가 있으면 사유, 미확인 항목이 있으면 정산 메모, 계산서 확인이 모두 완료(또는 계산서 없음과 이유).
- 마감된 장부의 장부 칸·항목·계산서 확인은 바뀌지 않는다. 근거 파일은 더할 수 있다. 해제는 사유 필수.

### 과거 마감표 이관
- 3단계 운영 반영 뒤 본부장 지시로 한 번 일괄 적재한다(변경 요청 없음, 2026-12-22 결정). 이관한 줄에는 이관 번호(`migration_batch`)가 붙고 `rollback_kr_ledger_migration(이관 번호)`로 한 번에 지운다.
- 적재 스크립트와 마감표 원본은 이 레포에 넣지 않는다.

### 적용 순서
1. 운영 DB에 `sql/kr-ledgers.sql` 적용(본부장 지시 후). 허용 목록 표시가 바뀌어 있으면 멈춘다.
2. PR 병합(정적 파일 배포).
3. 채널·거래조건 입력이 끝난 뒤 과거 마감표 이관(본부장 지시 후).
```

- [ ] **Step 2: 전체 검사**

Run: `npm run check && npm test`
Expected: 모두 통과(기존 + 새 시험). 실패하면 줄바꿈(CRLF)과 `app.js?v=` 값부터 확인한다.

- [ ] **Step 3: Commit, push, PR**

```bash
git add KR-SALES.md docs/superpowers/plans/2026-12-22-kr-ledgers.md
git commit -m "국내 영업관리 3단계 문서"
git push -u origin claude/kr-ledgers
gh pr create --title "국내 영업관리 3단계: 월 장부·마감 현황판" --body "..."
```

PR 본문: 바뀐 점(표 7개, 화면 2개, 자동 생성, 마감·해제, 이관 되돌리기), 적용 순서(SQL 먼저), 시험 결과. 실제 금액·거래처 조건 없이. 끝에 `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

PR을 만든 뒤 운영 DB 적용과 병합은 본부장 지시를 기다린다.

---

### Task 7: 과거 마감표 이관 (운영 반영 뒤, 본부장 지시 후, 레포 밖)

**선행 조건:** `sql/kr-ledgers.sql` 운영 적용 완료, 마감표의 18개 채널이 `kr_channels`에 모두 있음(채널명으로 대조), 본부장이 "이관해"라고 지시.

**Files (레포 밖):**
- `C:\Users\sylee\AppData\Local\Temp\claude\s\665325442873\scratchpad\kr-ledger-load\build_load.py` — 마감표 xlsx → 적재 SQL
- 같은 폴더 `load.sql`, `reconcile.xlsx`

- [ ] **Step 1: 채널 대조** — 운영 DB `select id,channel_name,settle_model from kr_channels`와 마감표 '채널' 18개 이름을 맞춘 표를 만든다. 하나라도 없으면 멈추고 본부장에게 빠진 채널을 알린다.

- [ ] **Step 2: 적재 SQL 만들기** (`build_load.py`, `python -I`로 실행, 원본은 별도 폴더)

규칙(설계 문서 '과거 마감표 이관'):
- 이관 번호 `M20261222`(실행일로).
- 마감표 행 1개 → `kr_ledgers` 1행: 월, 채널, `close_scope`(대상/제외), `scope_note`(메모 시트 '마감 대상 외 이유'), `sales_basis`, `sales_note`, `deduct_note`, `ref_diff_note`, `settle_note`, `invoice_basis`(메모 시트), `settle_amount`(정산액, 빈칸은 null), `settle_status`, `ref_sales_amount`(관리 실적), 넘길 항목 시트에 있으면 `handover_needed=true`,`handover_note`.
- 위탁 금액 칸 → 항목: 판매액 SALE, 우리 부담 할인 DISCOUNT, 판매 수수료 FEE, 수수료 차감 FEE_CUT, 기타 공제 DEDUCT, 가산 ADD, 정산 밖 별도 청구 EXTRA. 원본에 값이 빈칸인 칸은 그 장부의 다른 칸에 값이 있을 때만 금액 null 줄로 넣는다(미확인 표시). 모든 칸이 빈 장부는 줄을 넣지 않는다.
- 사입·매장 → 채널 거래 방식의 NET 한 줄(판매액 칸 값, 판매분매입은 SALE). 특약매입·판매분매입·사입 구분은 운영 DB 채널 값을 따른다.
- 계산서 상태: 미확인→예정, 진행 중→기안중, 완료→완료 + `no_approval_reason='마감표 이관'`, 해당 없음→`invoice_required=false` + `invoice_exempt_note`(계산서 메모, 없으면 '마감표 해당 없음'). 금액은 계산서 금액 칸(`planned_amount`). 방향은 위탁=매입, 그 외=매출.
- 마감: 정산 '확인' 그리고 계산서 '완료' 또는 '해당 없음'이면 `closed_at=now()`, `closed_by='마감표 이관'`, `kr_ledger_logs`에 '마감' 기록(사유 '마감표 이관').
- 모든 줄 `migration_batch='M20261222'`, 항목 `source='마감표 이관'`.
- 파일 머리: `begin; insert into approval_private.kr_ledger_system_tx values(txid_current());`, 끝: `delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current(); commit;`

- [ ] **Step 3: 운영 DB 용량 확인 후 적재** — `select pg_size_pretty(pg_database_size(current_database()))`를 보고 `load.sql`을 실행한다.

- [ ] **Step 4: 대조표** — 원본 407행과 운영 DB를 줄마다 비교: 장부 수, 금액 칸 7개, 정산액, 정산 상태, 계산서 상태, 마감 여부. 위탁 정산 검산(계산 정산액 = 정산액) 일치 수와 수수료 계산서 검산(예상 계산서 = 계산서 금액) 일치 수가 요청서 4장 시험 결과와 같은지 본다. 결과를 `reconcile.xlsx`로 만들어 본부장에게 전체 경로를 알린다.

- [ ] **Step 5: 문제가 있으면** `select public.rollback_kr_ledger_migration('M20261222')`(소유자 권한으로)로 되돌리고 원인을 보고한다.

- [ ] **Step 6: 진행현황 파일 갱신** — 적재 결과·이관 번호·대조 결과 위치를 `진행현황/국내영업관리_개발요청_20261217.md`에 적는다. 입금 64건은 4단계에서 같은 이관 번호로 넣는다고 남긴다.
