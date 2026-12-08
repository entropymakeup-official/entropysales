# 국내 B2C 자동 수집 (2단계-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 스마트스토어 2개·카페24 자사몰 2개·파스토 출고를 매일 API로 받아 운영 DB에 원본 행으로 쌓고, 이지어드민 파일을 매일 브라우저 예약 작업으로 받아 기존 적재기로 넣는다.

**Architecture:** 순수 변환 함수(`tools/kr-b2c-sync-core.cjs`) + 네트워크·DPAPI·실행(`tools/kr-b2c-sync.cjs`)로 나눈다. DB는 원본 행 표 하나(`erp.kr_b2c_source_rows`)와 출처별 허용 칸 목록(`erp.kr_b2c_source_fields`)으로 검사·이력을 한 곳에서 하고, 출처별 보기로 형식 있는 칸을 노출한다. 쓰기는 anon 키 + 글로벌 B2C와 같은 전용 열쇠(`SYNC_KEY`, `erp.b2c_sync_key_ok`)로만 한다.

**Tech Stack:** Node 20+ CommonJS(`node:test`), PostgreSQL(Supabase, 시험은 `@electric-sql/pglite`), PowerShell DPAPI(`Import-Clixml`, `System.Security.Cryptography.ProtectedData`), `bcryptjs`(네이버 토큰 서명).

**Spec:** `docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md` (상위: `docs/superpowers/specs/2026-12-03-domestic-b2c-revenue-recognition-design.md`)

## Global Constraints

- 이 레포는 공개 상태다. 수수료율·거래 조건·외부 업체 연락처·키·토큰·쇼핑몰 ID·스토어 키 파일 이름을 코드·문서·시험에 넣지 않는다. 계정 이름은 실행 시 키 파일 이름에서 읽는다.
- 개인정보(주문자·수령자 이름, 주소, 연락처, 이메일, 계좌, 개인통관부호)는 어떤 칸·로그·dry-run 파일에도 쓰지 않는다. 출처별 허용 칸만 보낸다.
- 키는 이미 저장된 것만 쓴다: 네이버 `%LOCALAPPDATA%\BG-ERP\NaverCommerce\<스토어>.dpapi.xml`(PSCredential), 카페24 앱 `%LOCALAPPDATA%\BG-ERP\Cafe24\app.dpapi.xml`(PSCredential), 카페24 토큰 `%LOCALAPPDATA%\BG-ERP\Cafe24\<몰>.token.dpapi`(현재 사용자 DPAPI 원시 블롭, JSON), 파스토는 `tools/fassto-sync.cjs` 설정, DB 주소·anon 키·`SYNC_KEY`는 `%USERPROFILE%\.entropy-b2c-sync`(글로벌 B2C 설정). 새 키 발급·이동 금지.
- 수집기 작업 폴더: `%USERPROFILE%\.entropy-kr-b2c-sync\` (`logs\`, `sync.lock`, `fassto-state.json`, `dry-run\`, `ezadmin\`).
- 처음 채우는 날짜 `2026-11-01`. 빈 기간은 한 번에 최대 90일.
- 다시 받는 범위: 네이버 상품주문 = 마지막 성공 끝 −3일 ~ 오늘(지금), 네이버 정산 = 마지막 성공 끝 −7일 ~ 어제, 카페24 = 주문일 최근 60일, 파스토 = 최근 14일.
- `kr_b2c_sync_ingest` 한 번에 1~3,000행, 수집기는 500행씩 보낸다.
- 시각은 KST ISO 문자열(`2026-11-03T10:00:00+09:00`), 날짜는 `YYYY-MM-DD`, 금액은 원 단위 정수.
- 이지어드민·파스토 FMS 설정 변경 금지. 이지어드민 비밀번호·인증번호 입력·로그인 버튼 누르기 금지.
- 슬랙 알림은 이상윤 본인 DM 한 통, 실패가 있을 때만. 수집기(Node)는 슬랙을 부르지 않는다.
- 커밋은 사용자가 요청할 때만 한다(각 Task의 Commit 단계는 사용자 승인 후 실행).

## File Structure

| 파일 | 책임 |
|---|---|
| Create `sql/kr-b2c-sync.sql` | 표·칸 목록·보기·`kr_b2c_sync_ingest`·`kr_b2c_sync_report`·`kr_b2c_sync_last`·`get_kr_b2c_sync_status` |
| Create `tools/kr-b2c-sync-core.cjs` | 순수 함수: 시각·날짜 정규화, 네이버·카페24·파스토 응답 → 행, 기간 계산, 묶음 나누기 |
| Create `tools/kr-b2c-sync.cjs` | DPAPI 읽기/쓰기, 네이버·카페24 클라이언트, 출처별 작업, 실행·`--status`·`--report`·`--dry-run` |
| Modify `tools/b2c-sync.cjs` (exports 한 줄) | `http` 내보내기 |
| Modify `tools/fassto-sync.cjs` (exports 한 줄) | `fasstoClient` 내보내기 |
| Create `tools/kr-b2c-ezadmin-routine.txt` | 이지어드민 브라우저 예약 작업 절차(알림 포함) |
| Create `tools/kr-b2c-nov-compare.cjs` | 11월 dry-run 결과와 수작업 CSV 대조(1회성 검증 도구) |
| Create `tests/kr-b2c-sync-db.test.cjs` | DB 함수 시험(pglite) |
| Create `tests/kr-b2c-sync.test.cjs` | core·클라이언트·실행 시험(가짜 fetch·DPAPI) |
| Modify `package.json` | `bcryptjs` 추가, `check`에 새 파일 |
| Modify `KR-B2C.md` | '자동 수집' 절 |

---

### Task 1: DB 표·함수 (`sql/kr-b2c-sync.sql`)

**Files:**
- Create: `sql/kr-b2c-sync.sql`
- Test: `tests/kr-b2c-sync-db.test.cjs`

**Interfaces:**
- Consumes: `erp.b2c_sync_key_ok(text) → boolean` (기존 `sql/b2c-sync.sql`)
- Produces:
  - `public.kr_b2c_sync_ingest(p_key text, p_source text, p_account text, p_rows jsonb) → jsonb {new,changed,same}`; `p_rows` = `[{row_key:text, data:object}]`
  - `public.kr_b2c_sync_report(p_key text, p_source text, p_account text, p_status text, p_start date default null, p_end date default null, p_message text default '') → void`
  - `public.kr_b2c_sync_last(p_key text) → jsonb [{source,account,status,message,at,last_ok_end}]`
  - `public.get_kr_b2c_sync_status() → jsonb` (같은 모양, 회사 계정)
  - 출처 코드: ingest `NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO_OUT|FASSTO_ITEM`, 실행 기록 `NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO|EZADMIN`
  - 계정 코드 형식 `^[a-z0-9][a-z0-9-]{0,39}$`

- [ ] **Step 1: Write the failing test** — `tests/kr-b2c-sync-db.test.cjs`

```js
const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');

async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 await d.exec(fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-sync.sql'),'utf8'));
 await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[crypto.createHash('sha256').update(KEY).digest('hex')]);
 return d;
}
const KEY='k'.repeat(48);
const order=(o={})=>({row_key:'P1',data:{product_order_id:'P1',order_id:'O1',product_order_status:'DELIVERED',claim_type:null,claim_status:null,product_id:'9',seller_product_code:null,option_code:null,
 ordered_at:'2026-11-02T09:00:00+09:00',paid_at:'2026-11-02T09:01:00+09:00',dispatched_at:'2026-11-03T15:00:00+09:00',delivered_at:null,decided_at:null,cancel_completed_at:null,return_completed_at:null,
 quantity:1,unit_price:21000,product_discount_amount:0,total_payment_amount:21000,expected_settlement_amount:20000,delivery_fee_amount:0,...o}});

test('kr_b2c_sync_ingest: 열쇠·칸·형식 검사, 같은 내용은 그대로, 바뀐 행은 이력',async()=>{
 const d=await db();
 try{
  const ingest=(src,acc,rows,key=KEY)=>d.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb) r',[key,src,acc,JSON.stringify(rows)]).then(x=>x.rows[0].r);
  await d.exec('set role anon');
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order()],'x'.repeat(48)),/열쇠/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({receiver_name:'홍길동'})]),/허용하지 않은 칸: receiver_name/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({quantity:'1'})]),/칸 형식 오류: quantity/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({dispatched_at:'2026-11-03 15:00:00'})]),/칸 형식 오류: dispatched_at/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[order({ordered_at:'2026-13-40T09:00:00+09:00'})]),/칸 형식 오류: ordered_at/);
  await assert.rejects(()=>ingest('NOPE','store-a',[order()]),/출처/);
  await assert.rejects(()=>ingest('NAVER_ORDER','Store A',[order()]),/계정/);
  await assert.rejects(()=>ingest('NAVER_ORDER','store-a',[]),/1개부터 3000개/);
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order(),{...order(),row_key:'P2',data:{...order().data,product_order_id:'P2'}}]),{new:2,changed:0,same:0});
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order()]),{new:0,changed:0,same:1});
  assert.deepEqual(await ingest('NAVER_ORDER','store-a',[order({product_order_status:'PURCHASE_DECIDED',decided_at:'2026-11-10T00:00:00+09:00'})]),{new:0,changed:1,same:0});
  assert.deepEqual(await ingest('NAVER_ORDER','store-b',[order()]),{new:1,changed:0,same:0},'다른 스토어는 다른 행');
  await assert.rejects(()=>d.query('select * from erp.kr_b2c_source_rows'),/permission denied/);
  await d.exec('reset role');
  const rows=(await d.query(`select account_code,row_key,revision,data->>'product_order_status' st from erp.kr_b2c_source_rows order by 1,2`)).rows;
  assert.deepEqual(rows,[{account_code:'store-a',row_key:'P1',revision:2,st:'PURCHASE_DECIDED'},{account_code:'store-a',row_key:'P2',revision:1,st:'DELIVERED'},{account_code:'store-b',row_key:'P1',revision:1,st:'DELIVERED'}]);
  const ch=(await d.query(`select before_data->>'product_order_status' b,after_data->>'product_order_status' a from erp.kr_b2c_source_changes`)).rows;
  assert.deepEqual(ch,[{b:'DELIVERED',a:'PURCHASE_DECIDED'}]);
  const v=(await d.query(`select store_code,product_order_id,dispatched_at,quantity,expected_settlement_amount::int esa from erp.kr_b2c_naver_product_orders where store_code='store-a' and product_order_id='P1'`)).rows[0];
  assert.equal(v.dispatched_at.toISOString(),'2026-11-03T06:00:00.000Z');assert.equal(v.quantity,1);assert.equal(v.esa,20000);
 }finally{await d.close();}
});

test('kr_b2c_sync_ingest: 다른 출처 칸 목록과 보기',async()=>{
 const d=await db();
 try{
  const ingest=(src,acc,rows)=>d.query('select public.kr_b2c_sync_ingest($1,$2,$3,$4::jsonb) r',[KEY,src,acc,JSON.stringify(rows)]).then(x=>x.rows[0].r);
  await d.exec('set role anon');
  await ingest('NAVER_SETTLE','store-a',[{row_key:'P1|PROD_ORDER|NORMAL_SETTLE_ORIGINAL|2026-11-05',data:{product_order_id:'P1',order_id:'O1',product_order_type:'PROD_ORDER',settle_type:'NORMAL_SETTLE_ORIGINAL',settle_basis_date:'2026-11-05',settle_expect_date:'2026-11-06',settle_complete_date:null,pay_settle_amount:21000,commission_amount:-800,benefit_settle_amount:0,settle_amount:20200}}]);
  await ingest('CAFE24_ITEM','mall-a',[{row_key:'X-01',data:{order_item_code:'X-01',order_id:'X',order_status:'N40',claim_code:null,product_no:'1',product_code:'P0',variant_code:'P0V',payment_method:'card',market_id:'self',order_place_name:'PC쇼핑몰',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',shipped_date:'2026-11-03T12:00:00+09:00',delivered_date:null,purchase_confirmation_date:null,cancel_date:null,refund_date:null,return_confirmed_date:null,paid:true,canceled:false,quantity:2,product_price:21000,option_price:0,additional_discount_price:0,coupon_discount_price:1000,app_item_discount_amount:0,payment_amount:41000}}]);
  await ingest('FASSTO_OUT','fassto',[{row_key:'S1',data:{slip_no:'S1',ord_no:'O1',shop_name:'스마트스토어',sales_channel:'NAVER',out_div:'parcel',work_status:'DONE',parcel_name:'CJ',ord_date:'2026-11-02',done_at:'2026-11-03T17:00:00+09:00',has_invoice:true}}]);
  await ingest('FASSTO_ITEM','fassto',[{row_key:'S1|P0',data:{slip_no:'S1',product_code:'P0',quantity:2}}]);
  await assert.rejects(()=>ingest('FASSTO_OUT','fassto',[{row_key:'S2',data:{slip_no:'S2',paid:true}}]),/허용하지 않은 칸: paid/);
  await d.exec('reset role');
  assert.deepEqual((await d.query('select pay_settle_amount::int p,settle_basis_date::text b from erp.kr_b2c_naver_settlements')).rows,[{p:21000,b:'2026-11-05'}]);
  assert.deepEqual((await d.query('select mall_id,quantity,paid,coupon_discount_price::int c from erp.kr_b2c_cafe24_order_items')).rows,[{mall_id:'mall-a',quantity:2,paid:true,c:1000}]);
  assert.deepEqual((await d.query(`select ord_no,work_status,to_char(done_at at time zone 'Asia/Seoul','YYYY-MM-DD') d from erp.kr_b2c_fassto_outbounds`)).rows,[{ord_no:'O1',work_status:'DONE',d:'2026-11-03'}]);
  assert.deepEqual((await d.query('select slip_no,product_code,quantity from erp.kr_b2c_fassto_outbound_items')).rows,[{slip_no:'S1',product_code:'P0',quantity:2}]);
 }finally{await d.close();}
});

test('실행 기록: report·last·get_kr_b2c_sync_status, 최근 200건만',async()=>{
 const d=await db();
 try{
  const report=(...a)=>d.query('select public.kr_b2c_sync_report($1,$2,$3,$4,$5,$6,$7)',[KEY,...a]);
  await d.exec('set role anon');
  await assert.rejects(()=>d.query('select public.kr_b2c_sync_last($1)',['x'.repeat(48)]),/열쇠/);
  await report('NAVER_SETTLE','store-a','ok','2026-11-01','2026-11-30','정산 651행');
  await report('NAVER_SETTLE','store-a','error',null,null,'HTTP 401');
  await report('EZADMIN','ezadmin','ok','2026-10-25','2026-12-07','2,973행');
  await assert.rejects(()=>report('NAVER_SETTLE','store-a','maybe',null,null,''),/check|결과/);
  const last=(await d.query('select public.kr_b2c_sync_last($1) r',[KEY])).rows[0].r;
  const ns=last.find(x=>x.source==='NAVER_SETTLE');
  assert.deepEqual([ns.account,ns.status,ns.message,ns.last_ok_end],['store-a','error','HTTP 401','2026-11-30'],'최근 실행은 실패, 마지막 성공 끝은 유지');
  assert.equal(last.find(x=>x.source==='EZADMIN').last_ok_end,'2026-12-07');
  for(let i=0;i<205;i++)await report('FASSTO','fassto','ok','2026-11-01','2026-11-14','');
  await d.exec('reset role');
  assert.equal((await d.query(`select count(*)::int n from erp.kr_b2c_sync_runs where source_code='FASSTO'`)).rows[0].n,200);
  const call=()=>d.query('select public.get_kr_b2c_sync_status() r').then(x=>x.rows[0].r);
  await d.exec('set role anon');await assert.rejects(call,/permission denied/);await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'someone@example.com'})]);
  await d.exec('set role authenticated');await assert.rejects(call,/Unauthorized/);await d.exec('reset role');
  await d.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({email:'member@entropymakeup.com'})]);
  await d.exec('set role authenticated');
  const st=await call();assert.equal(st.length,3);assert.equal(st.find(x=>x.source==='NAVER_SETTLE').status,'error');
 }finally{await d.close();}
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/kr-b2c-sync-db.test.cjs`
Expected: FAIL with `ENOENT ... sql/kr-b2c-sync.sql`

- [ ] **Step 3: Write `sql/kr-b2c-sync.sql`**

```sql
-- 국내 B2C 자동 수집(2단계-1): 스마트스토어·카페24·파스토 API 원본 행과 실행 기록.
-- 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
-- 쓰기는 anon 키 + 글로벌 B2C와 같은 전용 열쇠(erp.b2c_sync_key_ok)로 아래 함수만. 회사 계정은 원본 행을 직접 읽지 못한다.
-- 개인정보 칸은 칸 목록(kr_b2c_source_fields)에 없으므로 들어오면 묶음 전체가 거부된다.
begin;

create table if not exists erp.kr_b2c_source_fields (
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO_OUT','FASSTO_ITEM')),
 field_name text not null check (field_name ~ '^[a-z][a-z0-9_]{0,40}$'),
 field_type text not null check (field_type in ('text','int','date','ts','bool')),
 primary key (source_code, field_name)
);
create table if not exists erp.kr_b2c_source_rows (
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO_OUT','FASSTO_ITEM')),
 account_code text not null check (account_code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
 row_key text not null check (length(row_key) between 1 and 200),
 data jsonb not null check (jsonb_typeof(data) = 'object'),
 revision integer not null default 1,
 first_seen_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (source_code, account_code, row_key)
);
create table if not exists erp.kr_b2c_source_changes (
 change_id bigint generated always as identity primary key,
 source_code text not null,
 account_code text not null,
 row_key text not null,
 before_data jsonb not null,
 after_data jsonb not null,
 created_at timestamptz not null default now()
);
create index if not exists kr_b2c_source_changes_key_idx on erp.kr_b2c_source_changes(source_code, account_code, row_key);
create table if not exists erp.kr_b2c_sync_runs (
 run_id bigint generated always as identity primary key,
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO','EZADMIN')),
 account_code text not null check (account_code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
 status_code text not null check (status_code in ('ok','error')),
 coverage_start_on date,
 coverage_end_on date,
 message_text text not null default '' check (length(message_text) <= 300),
 created_at timestamptz not null default now()
);
create index if not exists kr_b2c_sync_runs_idx on erp.kr_b2c_sync_runs(source_code, account_code, run_id desc);

alter table erp.kr_b2c_source_fields enable row level security;
alter table erp.kr_b2c_source_rows enable row level security;
alter table erp.kr_b2c_source_changes enable row level security;
alter table erp.kr_b2c_sync_runs enable row level security;
revoke all on erp.kr_b2c_source_fields, erp.kr_b2c_source_rows, erp.kr_b2c_source_changes, erp.kr_b2c_sync_runs from public, anon, authenticated;

insert into erp.kr_b2c_source_fields(source_code, field_name, field_type) values
 ('NAVER_ORDER','product_order_id','text'),('NAVER_ORDER','order_id','text'),('NAVER_ORDER','product_order_status','text'),
 ('NAVER_ORDER','claim_type','text'),('NAVER_ORDER','claim_status','text'),('NAVER_ORDER','product_id','text'),
 ('NAVER_ORDER','seller_product_code','text'),('NAVER_ORDER','option_code','text'),
 ('NAVER_ORDER','ordered_at','ts'),('NAVER_ORDER','paid_at','ts'),('NAVER_ORDER','dispatched_at','ts'),('NAVER_ORDER','delivered_at','ts'),
 ('NAVER_ORDER','decided_at','ts'),('NAVER_ORDER','cancel_completed_at','ts'),('NAVER_ORDER','return_completed_at','ts'),
 ('NAVER_ORDER','quantity','int'),('NAVER_ORDER','unit_price','int'),('NAVER_ORDER','product_discount_amount','int'),
 ('NAVER_ORDER','total_payment_amount','int'),('NAVER_ORDER','expected_settlement_amount','int'),('NAVER_ORDER','delivery_fee_amount','int'),
 ('NAVER_SETTLE','product_order_id','text'),('NAVER_SETTLE','order_id','text'),('NAVER_SETTLE','product_order_type','text'),('NAVER_SETTLE','settle_type','text'),
 ('NAVER_SETTLE','settle_basis_date','date'),('NAVER_SETTLE','settle_expect_date','date'),('NAVER_SETTLE','settle_complete_date','date'),
 ('NAVER_SETTLE','pay_settle_amount','int'),('NAVER_SETTLE','commission_amount','int'),('NAVER_SETTLE','benefit_settle_amount','int'),('NAVER_SETTLE','settle_amount','int'),
 ('CAFE24_ITEM','order_item_code','text'),('CAFE24_ITEM','order_id','text'),('CAFE24_ITEM','order_status','text'),('CAFE24_ITEM','claim_code','text'),
 ('CAFE24_ITEM','product_no','text'),('CAFE24_ITEM','product_code','text'),('CAFE24_ITEM','variant_code','text'),('CAFE24_ITEM','payment_method','text'),
 ('CAFE24_ITEM','market_id','text'),('CAFE24_ITEM','order_place_name','text'),
 ('CAFE24_ITEM','order_date','ts'),('CAFE24_ITEM','payment_date','ts'),('CAFE24_ITEM','shipped_date','ts'),('CAFE24_ITEM','delivered_date','ts'),
 ('CAFE24_ITEM','purchase_confirmation_date','ts'),('CAFE24_ITEM','cancel_date','ts'),('CAFE24_ITEM','refund_date','ts'),('CAFE24_ITEM','return_confirmed_date','ts'),
 ('CAFE24_ITEM','paid','bool'),('CAFE24_ITEM','canceled','bool'),
 ('CAFE24_ITEM','quantity','int'),('CAFE24_ITEM','product_price','int'),('CAFE24_ITEM','option_price','int'),('CAFE24_ITEM','additional_discount_price','int'),
 ('CAFE24_ITEM','coupon_discount_price','int'),('CAFE24_ITEM','app_item_discount_amount','int'),('CAFE24_ITEM','payment_amount','int'),
 ('FASSTO_OUT','slip_no','text'),('FASSTO_OUT','ord_no','text'),('FASSTO_OUT','shop_name','text'),('FASSTO_OUT','sales_channel','text'),
 ('FASSTO_OUT','out_div','text'),('FASSTO_OUT','work_status','text'),('FASSTO_OUT','parcel_name','text'),
 ('FASSTO_OUT','ord_date','date'),('FASSTO_OUT','done_at','ts'),('FASSTO_OUT','has_invoice','bool'),
 ('FASSTO_ITEM','slip_no','text'),('FASSTO_ITEM','product_code','text'),('FASSTO_ITEM','quantity','int')
on conflict (source_code, field_name) do update set field_type = excluded.field_type;

-- 값 하나가 칸 형식에 맞는지. null은 모든 형식에서 허용.
create or replace function erp.kr_b2c_value_ok(p_type text, p_value jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare v text;
begin
 if p_value is null or jsonb_typeof(p_value) = 'null' then return true; end if;
 v := p_value #>> '{}';
 if p_type = 'text' then return jsonb_typeof(p_value) = 'string' and length(v) <= 300; end if;
 if p_type = 'int' then return jsonb_typeof(p_value) = 'number' and v ~ '^-?[0-9]{1,12}$'; end if;
 if p_type = 'bool' then return jsonb_typeof(p_value) = 'boolean'; end if;
 if p_type = 'date' then
  if jsonb_typeof(p_value) <> 'string' or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  return to_char(v::date, 'YYYY-MM-DD') = v;
 end if;
 if p_type = 'ts' then
  if jsonb_typeof(p_value) <> 'string' or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\+09:00$' then return false; end if;
  return to_char(left(v, 19)::timestamp, 'YYYY-MM-DD"T"HH24:MI:SS') = left(v, 19);
 end if;
 return false;
exception when others then return false;
end; $$;

-- 묶음 하나를 한 트랜잭션으로 반영. 한 행이라도 칸·형식이 틀리면 묶음 전체 거부(롤백).
create or replace function public.kr_b2c_sync_ingest(p_key text, p_source text, p_account text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare types jsonb; r jsonb; k text; d jsonb; f record; t text; cur erp.kr_b2c_source_rows%rowtype;
 n_new integer := 0; n_changed integer := 0; n_same integer := 0;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 select jsonb_object_agg(field_name, field_type) into types from erp.kr_b2c_source_fields where source_code = p_source;
 if types is null then raise exception '출처를 확인해 주세요.'; end if;
 if coalesce(p_account, '') !~ '^[a-z0-9][a-z0-9-]{0,39}$' then raise exception '계정을 확인해 주세요.'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 3000 then raise exception '행은 1개부터 3000개까지여야 합니다.'; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  k := r->>'row_key'; d := r->'data';
  if jsonb_typeof(r->'row_key') is distinct from 'string' or length(k) not between 1 and 200 or jsonb_typeof(d) is distinct from 'object' then
   raise exception '행 형식을 확인해 주세요.';
  end if;
  for f in select key, value from jsonb_each(d) loop
   t := types->>f.key;
   if t is null then raise exception '허용하지 않은 칸: %', left(f.key, 40); end if;
   if not erp.kr_b2c_value_ok(t, f.value) then raise exception '칸 형식 오류: %', f.key; end if;
  end loop;
  select * into cur from erp.kr_b2c_source_rows where source_code = p_source and account_code = p_account and row_key = k for update;
  if not found then
   insert into erp.kr_b2c_source_rows(source_code, account_code, row_key, data) values (p_source, p_account, k, d);
   n_new := n_new + 1;
  elsif cur.data = d then
   n_same := n_same + 1;
  else
   insert into erp.kr_b2c_source_changes(source_code, account_code, row_key, before_data, after_data) values (p_source, p_account, k, cur.data, d);
   update erp.kr_b2c_source_rows set data = d, revision = revision + 1, updated_at = now()
    where source_code = p_source and account_code = p_account and row_key = k;
   n_changed := n_changed + 1;
  end if;
 end loop;
 return jsonb_build_object('new', n_new, 'changed', n_changed, 'same', n_same);
end; $$;

create or replace function public.kr_b2c_sync_report(p_key text, p_source text, p_account text, p_status text,
 p_start date default null, p_end date default null, p_message text default '') returns void
language plpgsql security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 insert into erp.kr_b2c_sync_runs(source_code, account_code, status_code, coverage_start_on, coverage_end_on, message_text)
  values (p_source, p_account, p_status, p_start, p_end, left(coalesce(p_message, ''), 300));
 delete from erp.kr_b2c_sync_runs where source_code = p_source and account_code = p_account and run_id not in (
  select run_id from erp.kr_b2c_sync_runs where source_code = p_source and account_code = p_account order by run_id desc limit 200);
end; $$;

-- 출처·계정별 최근 실행과 마지막 성공 기간 끝.
create or replace function erp.kr_b2c_sync_summary() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('source', x.source_code, 'account', x.account_code, 'status', x.status_code,
  'message', x.message_text, 'at', x.created_at,
  'last_ok_end', (select max(o.coverage_end_on)::text from erp.kr_b2c_sync_runs o
    where o.source_code = x.source_code and o.account_code = x.account_code and o.status_code = 'ok'))
  order by x.source_code, x.account_code), '[]'::jsonb)
 from (select distinct on (source_code, account_code) * from erp.kr_b2c_sync_runs order by source_code, account_code, run_id desc) x;
$$;

create or replace function public.kr_b2c_sync_last(p_key text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 return erp.kr_b2c_sync_summary();
end; $$;

create or replace function public.get_kr_b2c_sync_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email', '@', 2) = 'entropymakeup.com'
  or auth.jwt()->>'email' = 'entropyadmin@entropy.internal', false
 ) then raise exception 'Unauthorized dashboard user' using errcode = '42501'; end if;
 return erp.kr_b2c_sync_summary();
end; $$;

-- 출처별 보기(2번 덩어리 결산 계산용). 회사 계정에는 열지 않는다.
create or replace view erp.kr_b2c_naver_product_orders as
 select account_code as store_code, row_key as product_order_id, data->>'order_id' as order_id,
  data->>'product_order_status' as product_order_status, data->>'claim_type' as claim_type, data->>'claim_status' as claim_status,
  data->>'product_id' as product_id, data->>'seller_product_code' as seller_product_code, data->>'option_code' as option_code,
  (data->>'ordered_at')::timestamptz as ordered_at, (data->>'paid_at')::timestamptz as paid_at,
  (data->>'dispatched_at')::timestamptz as dispatched_at, (data->>'delivered_at')::timestamptz as delivered_at,
  (data->>'decided_at')::timestamptz as decided_at, (data->>'cancel_completed_at')::timestamptz as cancel_completed_at,
  (data->>'return_completed_at')::timestamptz as return_completed_at,
  (data->>'quantity')::integer as quantity, (data->>'unit_price')::bigint as unit_price,
  (data->>'product_discount_amount')::bigint as product_discount_amount, (data->>'total_payment_amount')::bigint as total_payment_amount,
  (data->>'expected_settlement_amount')::bigint as expected_settlement_amount, (data->>'delivery_fee_amount')::bigint as delivery_fee_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'NAVER_ORDER';

create or replace view erp.kr_b2c_naver_settlements as
 select account_code as store_code, row_key, data->>'product_order_id' as product_order_id, data->>'order_id' as order_id,
  data->>'product_order_type' as product_order_type, data->>'settle_type' as settle_type,
  (data->>'settle_basis_date')::date as settle_basis_date, (data->>'settle_expect_date')::date as settle_expect_date,
  (data->>'settle_complete_date')::date as settle_complete_date,
  (data->>'pay_settle_amount')::bigint as pay_settle_amount, (data->>'commission_amount')::bigint as commission_amount,
  (data->>'benefit_settle_amount')::bigint as benefit_settle_amount, (data->>'settle_amount')::bigint as settle_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'NAVER_SETTLE';

create or replace view erp.kr_b2c_cafe24_order_items as
 select account_code as mall_id, row_key as order_item_code, data->>'order_id' as order_id, data->>'order_status' as order_status,
  data->>'claim_code' as claim_code, data->>'product_no' as product_no, data->>'product_code' as product_code,
  data->>'variant_code' as variant_code, data->>'payment_method' as payment_method, data->>'market_id' as market_id,
  data->>'order_place_name' as order_place_name,
  (data->>'order_date')::timestamptz as order_date, (data->>'payment_date')::timestamptz as payment_date,
  (data->>'shipped_date')::timestamptz as shipped_date, (data->>'delivered_date')::timestamptz as delivered_date,
  (data->>'purchase_confirmation_date')::timestamptz as purchase_confirmation_date, (data->>'cancel_date')::timestamptz as cancel_date,
  (data->>'refund_date')::timestamptz as refund_date, (data->>'return_confirmed_date')::timestamptz as return_confirmed_date,
  (data->>'paid')::boolean as paid, (data->>'canceled')::boolean as canceled,
  (data->>'quantity')::integer as quantity, (data->>'product_price')::bigint as product_price, (data->>'option_price')::bigint as option_price,
  (data->>'additional_discount_price')::bigint as additional_discount_price, (data->>'coupon_discount_price')::bigint as coupon_discount_price,
  (data->>'app_item_discount_amount')::bigint as app_item_discount_amount, (data->>'payment_amount')::bigint as payment_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'CAFE24_ITEM';

create or replace view erp.kr_b2c_fassto_outbounds as
 select row_key as slip_no, data->>'ord_no' as ord_no, data->>'shop_name' as shop_name, data->>'sales_channel' as sales_channel,
  data->>'out_div' as out_div, data->>'work_status' as work_status, data->>'parcel_name' as parcel_name,
  (data->>'ord_date')::date as ord_date, (data->>'done_at')::timestamptz as done_at, (data->>'has_invoice')::boolean as has_invoice,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'FASSTO_OUT';

create or replace view erp.kr_b2c_fassto_outbound_items as
 select data->>'slip_no' as slip_no, data->>'product_code' as product_code, (data->>'quantity')::integer as quantity, revision, updated_at
 from erp.kr_b2c_source_rows where source_code = 'FASSTO_ITEM';

revoke all on erp.kr_b2c_naver_product_orders, erp.kr_b2c_naver_settlements, erp.kr_b2c_cafe24_order_items,
 erp.kr_b2c_fassto_outbounds, erp.kr_b2c_fassto_outbound_items from public, anon, authenticated;
revoke all on function erp.kr_b2c_value_ok(text, jsonb), erp.kr_b2c_sync_summary() from public, anon, authenticated;
revoke all on function public.kr_b2c_sync_ingest(text, text, text, jsonb), public.kr_b2c_sync_report(text, text, text, text, date, date, text),
 public.kr_b2c_sync_last(text), public.get_kr_b2c_sync_status() from public, anon, authenticated;
grant execute on function public.kr_b2c_sync_ingest(text, text, text, jsonb), public.kr_b2c_sync_report(text, text, text, text, date, date, text),
 public.kr_b2c_sync_last(text) to anon;
grant execute on function public.get_kr_b2c_sync_status() to authenticated;

commit;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/kr-b2c-sync-db.test.cjs`
Expected: PASS (3 tests). 실패하면 메시지를 보고 SQL을 고친다(시험을 느슨하게 바꾸지 않는다). `report(...,'maybe',...)` 거부 메시지는 체크 제약 위반(`check`)으로 나온다.

- [ ] **Step 5: Commit** (사용자 승인 후)

```bash
git add sql/kr-b2c-sync.sql tests/kr-b2c-sync-db.test.cjs
git commit -m "국내 B2C 자동 수집: 원본 행 표·칸 목록·적재/실행 기록 함수"
```

---

### Task 2: 변환 함수 (`tools/kr-b2c-sync-core.cjs`)

**Files:**
- Create: `tools/kr-b2c-sync-core.cjs`
- Test: `tests/kr-b2c-sync.test.cjs` (이 Task에서 파일을 만들고 core 시험만 넣는다)

**Interfaces:**
- Consumes: `tools/fassto-sync-core.cjs`의 `statusOf(x) → 'ORDER'|'WORKING'|'DONE'|'CANCEL'|'SHORTAGE'|null`, `toItems(detail) → [{product_code,product_name,expires_on,qty}]`
- Produces (모두 순수 함수, `module.exports`):
  - `FIRST_DAY = '2026-11-01'`
  - `kstDay(ms) → 'YYYY-MM-DD'`, `addDays(day, n) → day`
  - `kstTs(v) → string|null` (KST ISO `YYYY-MM-DDTHH:MM:SS+09:00`; 입력: ISO+시간대, 소수초, 시간대 없는 `YYYY-MM-DD HH:MM:SS`(KST로 봄), 14자리 `YYYYMMDDHHMMSS`; 형식이 틀리면 throw)
  - `day(v) → 'YYYY-MM-DD'|null` (`YYYY-MM-DD...` 또는 `YYYYMMDD`; 틀리면 throw)
  - `naverOrderRow(d) → {row_key, data}`
  - `naverSettleRows(elements) → [{row_key, data}]` (같은 키는 금액 합산)
  - `cafe24Rows(orders) → [{row_key, data}]`
  - `fasstoOutRow(x) → {row_key, data}`
  - `fasstoItemRows(slipNo, detail) → [{row_key, data}]`
  - `window({last, today, backDays, endDay, first=FIRST_DAY, maxDays=90}) → {start, end}`
  - `daySlices(start, endDay, nowMs) → [{from, to}]` (네이버 24시간 조각, KST ISO 밀리초 `.000+09:00`)
  - `chunk(arr, n) → arr[]`
  - `FIELDS`: 출처별 칸 이름 배열(`NAVER_ORDER`, `NAVER_SETTLE`, `CAFE24_ITEM`, `FASSTO_OUT`, `FASSTO_ITEM`) — Task 1 SQL 칸 목록과 같아야 한다.

- [ ] **Step 1: Write the failing test** — `tests/kr-b2c-sync.test.cjs`

```js
const {test}=require('node:test');const assert=require('node:assert/strict');
const C=require('../tools/kr-b2c-sync-core.cjs');
const fs=require('node:fs'),path=require('node:path');

// 가짜 값만 쓴다(실제 주문·개인정보 없음).
const naverDetail={order:{orderId:'O1',orderDate:'2026-11-02T09:00:00.0+09:00',paymentDate:'2026-11-02T09:01:00.0+09:00',ordererName:'가짜',ordererTel:'010-0000-0000'},
 productOrder:{productOrderId:'P1',productOrderStatus:'DELIVERED',claimType:null,claimStatus:null,productId:9,sellerProductCode:'S-1',optionCode:'',quantity:1,unitPrice:21000,
  productDiscountAmount:0,totalPaymentAmount:21000,expectedSettlementAmount:20000,deliveryFeeAmount:3000,decisionDate:null,shippingAddress:{name:'가짜',tel1:'010',baseAddress:'서울'}},
 delivery:{sendDate:'2026-11-03T15:00:00.0+09:00',deliveredDate:'2026-11-04T11:00:00.0+09:00',trackingNumber:'1'},
 return:{returnCompletedDate:null,collectCompletedDate:'2026-11-09T10:00:00.0+09:00'},cancel:{}};

test('kstTs·day: 형식 정규화',()=>{
 assert.equal(C.kstTs('2026-11-03T15:00:00.0+09:00'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs('2026-11-03T06:00:00Z'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs('2026-11-03 15:00:00'),'2026-11-03T15:00:00+09:00','시간대 없으면 KST');
 assert.equal(C.kstTs('20261103150000'),'2026-11-03T15:00:00+09:00');
 assert.equal(C.kstTs(''),null);assert.equal(C.kstTs(null),null);
 assert.throws(()=>C.kstTs('3일 지연'),/시각 형식/);
 assert.equal(C.day('2026-11-02 10:00'),'2026-11-02');assert.equal(C.day('20261102'),'2026-11-02');assert.equal(C.day(''),null);
 assert.throws(()=>C.day('2026-02-30'),/날짜 형식/);
});

test('naverOrderRow: 허용 칸만, 개인정보 없음, 반품 완료는 수거완료로 대신',()=>{
 const r=C.naverOrderRow(naverDetail);
 assert.equal(r.row_key,'P1');
 assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.NAVER_ORDER].sort());
 assert.equal(r.data.dispatched_at,'2026-11-03T15:00:00+09:00');assert.equal(r.data.return_completed_at,'2026-11-09T10:00:00+09:00');
 assert.equal(r.data.product_id,'9');assert.equal(r.data.option_code,null,'빈 글자는 null');assert.equal(r.data.delivery_fee_amount,3000);
 assert.doesNotMatch(JSON.stringify(r),/가짜|010|서울/);
 assert.throws(()=>C.naverOrderRow({productOrder:{}}),/상품주문번호/);
});

test('naverSettleRows: 키 = 상품주문번호|상품주문구분|정산구분|정산기준일, 같은 키는 합산',()=>{
 const e=(o={})=>({productOrderId:'P1',orderId:'O1',productOrderType:'PROD_ORDER',settleType:'NORMAL_SETTLE_ORIGINAL',settleBasisDate:'2026-11-05',settleExpectDate:'2026-11-06',settleCompleteDate:'',
  paySettleAmount:21000,totalPayCommissionAmount:-600,sellingInterlockCommissionAmount:-200,freeInstallmentCommissionAmount:null,benefitSettleAmount:0,settleExpectAmount:20200,merchantName:'가짜',...o});
 const rows=C.naverSettleRows([e(),e({productOrderType:'DELIVERY',paySettleAmount:3000,totalPayCommissionAmount:-100,sellingInterlockCommissionAmount:0,settleExpectAmount:2900}),e({paySettleAmount:-1000,totalPayCommissionAmount:30,sellingInterlockCommissionAmount:0,settleExpectAmount:-970})]);
 assert.deepEqual(rows.map(r=>r.row_key),['P1|PROD_ORDER|NORMAL_SETTLE_ORIGINAL|2026-11-05','P1|DELIVERY|NORMAL_SETTLE_ORIGINAL|2026-11-05']);
 assert.deepEqual([rows[0].data.pay_settle_amount,rows[0].data.commission_amount,rows[0].data.settle_amount],[20000,-770,19230]);
 assert.equal(rows[0].data.settle_complete_date,null);
 assert.deepEqual(Object.keys(rows[0].data).sort(),[...C.FIELDS.NAVER_SETTLE].sort());
});

test('cafe24Rows: 품목마다 한 행, 결제수단 배열은 쉼표로',()=>{
 const o={order_id:'X',order_date:'2026-11-02T10:00:00+09:00',payment_date:'2026-11-02T10:01:00+09:00',paid:'T',canceled:'F',payment_method:['card','point'],market_id:'self',order_place_name:'PC쇼핑몰',
  billing_name:'가짜',buyer_email:'a@b.c',
  items:[{order_item_code:'X-01',order_status:'N40',claim_code:null,product_no:1,product_code:'P0',variant_code:'P0V',quantity:2,product_price:'21000.00',option_price:'0.00',
   additional_discount_price:'0.00',coupon_discount_price:'1000.00',app_item_discount_amount:'0.00',payment_amount:'41000.00',shipped_date:'2026-11-03T12:00:00+09:00',delivered_date:'',
   purchaseconfirmation_date:null,cancel_date:null,refund_date:null,return_confirmed_date:null,tracking_no:'1'}]};
 const [r]=C.cafe24Rows([o]);
 assert.equal(r.row_key,'X-01');assert.deepEqual(Object.keys(r.data).sort(),[...C.FIELDS.CAFE24_ITEM].sort());
 assert.deepEqual([r.data.paid,r.data.canceled,r.data.payment_method,r.data.product_price,r.data.coupon_discount_price,r.data.delivered_date],[true,false,'card,point',21000,1000,null]);
 assert.doesNotMatch(JSON.stringify(r),/가짜|a@b\.c/);
});

test('fasstoOutRow·fasstoItemRows: 출고완료만 done_at, 같은 상품코드 합산',()=>{
 const x={slipNo:'S1',ordNo:'O1',shopNm:'스마트스토어',salChanel:'NAVER',outDiv:'1',wrkStat:'3',parcelNm:'CJ',ordDt:'20261102',updTime:'2026-11-03 17:00:00',invoiceNo:'123',remark:'가짜 주소'};
 const r=C.fasstoOutRow(x);
 assert.deepEqual(r.data,{slip_no:'S1',ord_no:'O1',shop_name:'스마트스토어',sales_channel:'NAVER',out_div:'parcel',work_status:'DONE',parcel_name:'CJ',ord_date:'2026-11-02',done_at:'2026-11-03T17:00:00+09:00',has_invoice:true});
 assert.equal(C.fasstoOutRow({...x,wrkStat:'2'}).data.done_at,null);
 const items=C.fasstoItemRows('S1',[{goods:[{cstGodCd:'P0',godNm:'a',distTermDt:'20271201',ordQty:2},{cstGodCd:'P0',godNm:'a',distTermDt:'20280101',ordQty:1},{cstGodCd:'P9',godNm:'b',ordQty:1}]}]);
 assert.deepEqual(items.map(i=>[i.row_key,i.data.quantity]),[['S1|P0',3],['S1|P9',1]]);
});

test('window·daySlices·chunk',()=>{
 assert.deepEqual(C.window({last:null,today:'2026-12-08',backDays:3,endDay:'2026-12-08'}),{start:'2026-11-01',end:'2026-12-08'});
 assert.deepEqual(C.window({last:'2026-12-07',today:'2026-12-08',backDays:3,endDay:'2026-12-08'}),{start:'2026-12-04',end:'2026-12-08'});
 assert.deepEqual(C.window({last:'2026-12-07',today:'2026-12-08',backDays:7,endDay:'2026-12-07'}),{start:'2026-11-30',end:'2026-12-07'});
 assert.deepEqual(C.window({last:null,today:'2027-03-15',backDays:3,endDay:'2027-03-15'}),{start:'2026-11-01',end:'2027-01-29'},'90일까지만, 나머지는 다음 실행');
 const now=Date.parse('2026-12-08T10:30:00+09:00');
 assert.deepEqual(C.daySlices('2026-12-07','2026-12-08',now),[
  {from:'2026-12-07T00:00:00.000+09:00',to:'2026-12-08T00:00:00.000+09:00'},
  {from:'2026-12-08T00:00:00.000+09:00',to:'2026-12-08T10:30:00.000+09:00'}]);
 assert.deepEqual(C.chunk([1,2,3,4,5],2),[[1,2],[3,4],[5]]);
});

test('FIELDS가 SQL 칸 목록과 같다',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-sync.sql'),'utf8');
 const got={};for(const m of sql.matchAll(/\('(NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO_OUT|FASSTO_ITEM)','([a-z_]+)','(text|int|date|ts|bool)'\)/g))(got[m[1]]??=[]).push(m[2]);
 for(const k of Object.keys(C.FIELDS))assert.deepEqual([...C.FIELDS[k]].sort(),got[k].sort(),k);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/kr-b2c-sync.test.cjs`
Expected: FAIL with `Cannot find module '../tools/kr-b2c-sync-core.cjs'`

- [ ] **Step 3: Write `tools/kr-b2c-sync-core.cjs`**

```js
'use strict';
// 국내 B2C 자동 수집: 채널 API 응답 → kr_b2c_sync_ingest 행. 순수 함수만(네트워크·파일은 kr-b2c-sync.cjs).
// 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
// 개인정보(이름·주소·연락처·이메일·계좌)는 읽어도 행에 옮기지 않는다. 칸 목록은 sql/kr-b2c-sync.sql과 같아야 한다.
const F=require('./fassto-sync-core.cjs');
const KST=9*3600000,FIRST_DAY='2026-11-01';

const FIELDS={
 NAVER_ORDER:['product_order_id','order_id','product_order_status','claim_type','claim_status','product_id','seller_product_code','option_code',
  'ordered_at','paid_at','dispatched_at','delivered_at','decided_at','cancel_completed_at','return_completed_at',
  'quantity','unit_price','product_discount_amount','total_payment_amount','expected_settlement_amount','delivery_fee_amount'],
 NAVER_SETTLE:['product_order_id','order_id','product_order_type','settle_type','settle_basis_date','settle_expect_date','settle_complete_date',
  'pay_settle_amount','commission_amount','benefit_settle_amount','settle_amount'],
 CAFE24_ITEM:['order_item_code','order_id','order_status','claim_code','product_no','product_code','variant_code','payment_method','market_id','order_place_name',
  'order_date','payment_date','shipped_date','delivered_date','purchase_confirmation_date','cancel_date','refund_date','return_confirmed_date',
  'paid','canceled','quantity','product_price','option_price','additional_discount_price','coupon_discount_price','app_item_discount_amount','payment_amount'],
 FASSTO_OUT:['slip_no','ord_no','shop_name','sales_channel','out_div','work_status','parcel_name','ord_date','done_at','has_invoice'],
 FASSTO_ITEM:['slip_no','product_code','quantity'],
};

const s=v=>{if(v==null)return null;const t=String(v).trim();return t||null;};
function int(v){if(v==null||String(v).trim()==='')return null;const n=Number(v);if(!Number.isFinite(n))throw new Error('숫자 형식: '+v);return Math.round(n);}
const bool=v=>v===true||v==='T'?true:v===false||v==='F'?false:null;
const kstDay=ms=>new Date(ms+KST).toISOString().slice(0,10);
function addDays(day,n){const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);}
function validYmd(y,m,d){const iso=`${y}-${m}-${d}`;const dt=new Date(iso+'T00:00:00Z');return !Number.isNaN(dt.getTime())&&dt.toISOString().slice(0,10)===iso?iso:null;}

// 시각 → KST ISO(초 단위). 시간대가 있으면 변환, 없으면 KST로 본다.
function kstTs(v){
 const t=s(v);if(!t)return null;
 let m=/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(t);
 if(m){if(!validYmd(m[1],m[2],m[3]))throw new Error('시각 형식: '+t);return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;}
 m=/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
 if(!m||!validYmd(m[1],m[2],m[3]))throw new Error('시각 형식: '+t);
 if(!m[8])return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`;
 const ms=Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[8].length===5?m[8].slice(0,3)+':'+m[8].slice(3):m[8]}`);
 if(!Number.isFinite(ms))throw new Error('시각 형식: '+t);
 return new Date(ms+KST).toISOString().slice(0,19)+'+09:00';
}
function day(v){
 const t=s(v);if(!t)return null;
 const m=/^(\d{4})-?(\d{2})-?(\d{2})/.exec(t);const iso=m&&validYmd(m[1],m[2],m[3]);
 if(!iso)throw new Error('날짜 형식: '+t);return iso;
}

function naverOrderRow(d){
 const po=d.productOrder||{},o=d.order||{},dl=d.delivery||{},rt=d.return||{},cc=d.cancel||{};
 const id=s(po.productOrderId);if(!id)throw new Error('상품주문번호가 없는 응답');
 return {row_key:id,data:{product_order_id:id,order_id:s(o.orderId),product_order_status:s(po.productOrderStatus),claim_type:s(po.claimType),claim_status:s(po.claimStatus),
  product_id:s(po.productId),seller_product_code:s(po.sellerProductCode),option_code:s(po.optionCode),
  ordered_at:kstTs(o.orderDate),paid_at:kstTs(o.paymentDate),dispatched_at:kstTs(dl.sendDate),delivered_at:kstTs(dl.deliveredDate),decided_at:kstTs(po.decisionDate),
  cancel_completed_at:kstTs(cc.cancelCompletedDate),return_completed_at:kstTs(rt.returnCompletedDate||rt.collectCompletedDate),
  quantity:int(po.quantity),unit_price:int(po.unitPrice),product_discount_amount:int(po.productDiscountAmount),total_payment_amount:int(po.totalPaymentAmount),
  expected_settlement_amount:int(po.expectedSettlementAmount),delivery_fee_amount:int(po.deliveryFeeAmount)}};
}

function naverSettleRows(elements){
 const map=new Map(),add=(a,b)=>a==null&&b==null?null:(a||0)+(b||0);
 for(const e of elements||[]){
  const id=s(e.productOrderId)||s(e.orderId),type=s(e.productOrderType),st=s(e.settleType),basis=day(e.settleBasisDate);
  if(!id||!type||!st||!basis)throw new Error('정산 행 키가 비어 있어요');
  const key=`${id}|${type}|${st}|${basis}`;
  const comm=[e.totalPayCommissionAmount,e.sellingInterlockCommissionAmount,e.freeInstallmentCommissionAmount].map(int).reduce(add,null);
  const row={product_order_id:s(e.productOrderId),order_id:s(e.orderId),product_order_type:type,settle_type:st,settle_basis_date:basis,
   settle_expect_date:day(e.settleExpectDate),settle_complete_date:day(e.settleCompleteDate),
   pay_settle_amount:int(e.paySettleAmount),commission_amount:comm,benefit_settle_amount:int(e.benefitSettleAmount),settle_amount:int(e.settleExpectAmount)};
  const prev=map.get(key);
  if(!prev){map.set(key,row);continue;}
  for(const k of ['pay_settle_amount','commission_amount','benefit_settle_amount','settle_amount'])prev[k]=add(prev[k],row[k]);
 }
 return [...map].map(([row_key,data])=>({row_key,data}));
}

function cafe24Rows(orders){
 const out=[];
 for(const o of orders||[])for(const it of o.items||[]){
  const code=s(it.order_item_code);if(!code)throw new Error('카페24 품목코드가 없는 응답');
  out.push({row_key:code,data:{order_item_code:code,order_id:s(o.order_id),order_status:s(it.order_status),claim_code:s(it.claim_code),product_no:s(it.product_no),
   product_code:s(it.product_code),variant_code:s(it.variant_code),payment_method:Array.isArray(o.payment_method)?s(o.payment_method.join(',')):s(o.payment_method),
   market_id:s(o.market_id),order_place_name:s(o.order_place_name),
   order_date:kstTs(o.order_date),payment_date:kstTs(o.payment_date),shipped_date:kstTs(it.shipped_date),delivered_date:kstTs(it.delivered_date),
   purchase_confirmation_date:kstTs(it.purchaseconfirmation_date),cancel_date:kstTs(it.cancel_date),refund_date:kstTs(it.refund_date),return_confirmed_date:kstTs(it.return_confirmed_date),
   paid:bool(o.paid),canceled:bool(o.canceled),quantity:int(it.quantity),product_price:int(it.product_price),option_price:int(it.option_price),
   additional_discount_price:int(it.additional_discount_price),coupon_discount_price:int(it.coupon_discount_price),app_item_discount_amount:int(it.app_item_discount_amount),
   payment_amount:int(it.payment_amount)}});
 }
 return out;
}

function fasstoOutRow(x){
 const slip=s(x.slipNo);if(!slip)throw new Error('파스토 출고요청번호가 없는 응답');
 const st=F.statusOf(x);
 return {row_key:slip,data:{slip_no:slip,ord_no:s(x.ordNo),shop_name:s(x.shopNm),sales_channel:s(x.salChanel),out_div:s(x.outDiv)==='2'?'car':'parcel',
  work_status:st,parcel_name:s(x.parcelNm),ord_date:day(x.ordDt),done_at:st==='DONE'?kstTs(x.updTime):null,has_invoice:!!s(x.invoiceNo)}};
}
function fasstoItemRows(slipNo,detail){
 const sum=new Map();for(const g of F.toItems(detail))sum.set(g.product_code,(sum.get(g.product_code)||0)+g.qty);
 return [...sum].map(([code,qty])=>({row_key:`${slipNo}|${code}`,data:{slip_no:slipNo,product_code:code,quantity:qty}}));
}

// 마지막 성공 기간 끝(last)에서 backDays 전부터 endDay까지. 처음이면 first부터. 한 번에 maxDays일까지(나머지는 다음 실행).
function window({last,today,backDays,endDay,first=FIRST_DAY,maxDays=90}){
 let start=last?addDays(last,-backDays):first;if(start<first)start=first;
 const cap=addDays(start,maxDays-1),end=endDay||today;
 return {start,end:cap<end?cap:end};
}
// 네이버 변경 목록은 한 번에 24시간까지: 날짜마다 0시~다음 0시, 마지막 날은 지금까지.
function daySlices(start,endDay,nowMs){
 const nowIso=new Date(nowMs+KST).toISOString().slice(0,23)+'+09:00',out=[];
 for(let d=start;d<=endDay;d=addDays(d,1)){
  const from=`${d}T00:00:00.000+09:00`,next=`${addDays(d,1)}T00:00:00.000+09:00`;
  const to=Date.parse(next)>nowMs?nowIso:next;if(Date.parse(from)>=nowMs)break;
  out.push({from,to});
 }
 return out;
}
const chunk=(a,n)=>{const o=[];for(let i=0;i<a.length;i+=n)o.push(a.slice(i,i+n));return o;};

module.exports={FIRST_DAY,FIELDS,kstDay,addDays,kstTs,day,naverOrderRow,naverSettleRows,cafe24Rows,fasstoOutRow,fasstoItemRows,window,daySlices,chunk};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/kr-b2c-sync.test.cjs`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit** (사용자 승인 후)

```bash
git add tools/kr-b2c-sync-core.cjs tests/kr-b2c-sync.test.cjs
git commit -m "국내 B2C 자동 수집: 네이버·카페24·파스토 응답 변환 함수"
```

---

### Task 3: DPAPI·네이버·카페24 클라이언트 (`tools/kr-b2c-sync.cjs` 1부)

**Files:**
- Create: `tools/kr-b2c-sync.cjs` (클라이언트 부분)
- Modify: `tools/b2c-sync.cjs` 마지막 줄 exports에 `http` 추가
- Modify: `package.json` devDependencies에 `"bcryptjs": "2.4.3"`
- Test: `tests/kr-b2c-sync.test.cjs` (추가)

**Interfaces:**
- Consumes: `require('./b2c-sync.cjs').http(fetch, url, opt) → Promise<string>` (HTTP 오류는 `err.status`가 있는 Error)
- Produces (`module.exports` 일부):
  - `readCredential(file, exec=execFileSync) → {id, secret}` (PSCredential Clixml)
  - `dpapiBlob(mode:'protect'|'unprotect', buf:Buffer, exec=execFileSync) → Buffer`
  - `cafe24TokenStore({dir, blob=dpapiBlob}) → {load(mall)→object, save(mall, obj)}` (파일 `<dir>/<mall>.token.dpapi`, 파이썬 도구와 같은 형식)
  - `naverClient({cred, fetch, wait}) → {changedIds(from,to)→string[], productOrders(ids)→object[], settleCase(day)→object[]}`
  - `cafe24Client({mall, app, tokens, fetch, nowMs=()=>Date.now(), wait}) → {orders(start,end)→object[]}`; 갱신 실패는 `카페24 재연결 필요(<mall>)`로 시작하는 Error

- [ ] **Step 1: Write the failing test** (`tests/kr-b2c-sync.test.cjs` 끝에 추가)

```js
const K=require('../tools/kr-b2c-sync.cjs');
const bcrypt=require('bcryptjs');
const jsonRes=(body,status=200)=>({ok:status<300,status,text:async()=>JSON.stringify(body)});

test('naverClient: bcrypt 서명 토큰, 변경 목록 이어받기, 300개씩 상세 조회, 정산 페이지',async()=>{
 const salt=bcrypt.genSaltSync(4),calls=[];
 const fetch=async(url,opt={})=>{calls.push({url,opt});
  if(url.endsWith('/v1/oauth2/token')){const p=new URLSearchParams(opt.body);
   assert.equal(Buffer.from(p.get('client_secret_sign'),'base64').toString(),bcrypt.hashSync(`id_${p.get('timestamp')}`,salt));
   assert.equal(p.get('type'),'SELF');return jsonRes({access_token:'T',expires_in:10800});}
  if(url.includes('last-changed-statuses')){const q=new URL(url).searchParams;
   return q.get('moreSequence')?jsonRes({data:{lastChangeStatuses:[{productOrderId:'P2'},{productOrderId:'P1'}]}})
    :jsonRes({data:{lastChangeStatuses:[{productOrderId:'P1'}],more:{moreFrom:'2026-12-07T05:00:00.000+09:00',moreSequence:'7'}}});}
  if(url.endsWith('/product-orders/query')){const ids=JSON.parse(opt.body).productOrderIds;return jsonRes({data:ids.map(i=>({productOrder:{productOrderId:i}}))});}
  if(url.includes('/settle/case')){const p=Number(new URL(url).searchParams.get('pageNumber'));return jsonRes({elements:[{productOrderId:'P'+p}],pagination:{totalPages:2}});}
  throw new Error('unexpected '+url);};
 const n=K.naverClient({cred:{id:'id',secret:salt},fetch,wait:async()=>{}});
 assert.deepEqual(await n.changedIds('2026-12-07T00:00:00.000+09:00','2026-12-08T00:00:00.000+09:00'),['P1','P2']);
 const second=calls.filter(c=>c.url.includes('last-changed'))[1];assert.equal(new URL(second.url).searchParams.get('lastChangedFrom'),'2026-12-07T05:00:00.000+09:00');
 assert.equal((await n.productOrders(Array.from({length:301},(_,i)=>'P'+i))).length,301);
 assert.equal(calls.filter(c=>c.url.endsWith('/product-orders/query')).length,2);
 assert.deepEqual((await n.settleCase('2026-11-05')).map(e=>e.productOrderId),['P1','P2']);
 assert.equal(calls.filter(c=>c.url.endsWith('/oauth2/token')).length,1,'토큰은 한 번만');
});

test('cafe24Client: 만료 10분 전이면 갱신해 바로 저장, 500건씩 페이지, 갱신 실패는 재연결 필요',async()=>{
 const saved=[],now=Date.parse('2026-12-08T10:00:00+09:00');
 const tokens={load:()=>({access_token:'OLD',refresh_token:'R1',expires_at:'2026-12-08T10:05:00.000'}),save:(m,t)=>saved.push([m,t])};
 let page=0;
 const fetch=async(url,opt={})=>{
  if(url.endsWith('/oauth/token')){assert.equal(opt.headers.Authorization,'Basic '+Buffer.from('cid:csec').toString('base64'));
   assert.equal(new URLSearchParams(opt.body).get('refresh_token'),'R1');return jsonRes({access_token:'NEW',refresh_token:'R2',expires_at:'2026-12-08T12:00:00.000'});}
  assert.equal(opt.headers.Authorization,'Bearer NEW');page++;
  return jsonRes({orders:Array.from({length:page===1?500:3},(_,i)=>({order_id:`${page}-${i}`,items:[]}))});};
 const c=K.cafe24Client({mall:'mall-a',app:{id:'cid',secret:'csec'},tokens,fetch,nowMs:()=>now,wait:async()=>{}});
 assert.equal((await c.orders('2026-10-10','2026-12-08')).length,503);
 assert.deepEqual(saved.map(x=>[x[0],x[1].refresh_token]),[['mall-a','R2']]);
 const bad=K.cafe24Client({mall:'mall-a',app:{id:'cid',secret:'csec'},tokens,nowMs:()=>now,wait:async()=>{},fetch:async()=>jsonRes({error:'invalid_grant'},400)});
 await assert.rejects(()=>bad.orders('2026-12-01','2026-12-08'),/^Error: 카페24 재연결 필요\(mall-a\)/);
});

test('DPAPI 도우미: PowerShell에 값은 표준입력·환경변수로만',()=>{
 const seen=[],file=path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'krcred-')),'app.dpapi.xml');fs.writeFileSync(file,'');
 const exec=(cmd,args,opt)=>{seen.push({cmd,args,opt});
  if(opt.env.KR_DPAPI_FILE)return JSON.stringify({id:'cid',secret:'csec'});
  return Buffer.from(opt.input,'base64').reverse().toString('base64');};
 assert.deepEqual(K.readCredential(file,exec),{id:'cid',secret:'csec'});
 assert.equal(seen[0].opt.env.KR_DPAPI_FILE,file);assert.doesNotMatch(seen[0].args.join(' '),/app\.dpapi/);
 assert.throws(()=>K.readCredential(file+'.none',exec),/암호화 저장 파일이 없어요/);
 assert.deepEqual([...K.dpapiBlob('protect',Buffer.from([1,2,3]),exec)],[3,2,1]);
 assert.equal(seen[1].opt.env.KR_DPAPI_MODE,'protect');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm install --save-dev bcryptjs@2.4.3 && node --test tests/kr-b2c-sync.test.cjs`
Expected: FAIL with `Cannot find module '../tools/kr-b2c-sync.cjs'`

- [ ] **Step 3: `tools/b2c-sync.cjs` exports 수정**

마지막 줄을 아래로 바꾼다(`http` 추가만):

```js
module.exports={run,syncChannel,amazonClient,shopifyClient,readDpapi,loadConfig,defaultDir,parseArgs,rpc,http,TEMPLATE,SHOPIFY_QUERY};
```

- [ ] **Step 4: Write `tools/kr-b2c-sync.cjs` (클라이언트 부분)**

```js
#!/usr/bin/env node
'use strict';
// 국내 B2C 자동 수집: 스마트스토어·카페24·파스토 API → 운영 DB 원본 행(erp.kr_b2c_source_rows).
// 사무실 PC 작업 스케줄러가 매일 08:00에 돌린다. 운영: KR-B2C.md '자동 수집'. 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
// 쓰는 법: node tools/kr-b2c-sync.cjs [--source NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO ...] [--dry-run] [--start YYYY-MM-DD --end YYYY-MM-DD]
//          node tools/kr-b2c-sync.cjs --status
//          node tools/kr-b2c-sync.cjs --report EZADMIN ok|error [--start … --end …] [--message …]
// 비밀값은 이미 저장된 DPAPI 파일에서 이 프로세스 메모리로만 읽는다. 키·토큰·개인정보는 로그·DB·dry-run 파일에 쓰지 않는다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const bcrypt=require('bcryptjs');
const C=require('./kr-b2c-sync-core.cjs');
const S=require('./b2c-sync.cjs');

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const PS=['-NoProfile','-NonInteractive','-Command'];

// PSCredential(Export-Clixml) → {id, secret}. 경로는 환경변수로, 값은 표준출력으로만.
function readCredential(file,exec=execFileSync){
 if(!file||!fs.existsSync(file))throw new Error('암호화 저장 파일이 없어요: '+(file?path.basename(file):'(없음)'));
 const ps="$ErrorActionPreference='Stop';$c=Import-Clixml -LiteralPath $env:KR_DPAPI_FILE;[Console]::Out.Write((@{id=$c.UserName;secret=$c.GetNetworkCredential().Password}|ConvertTo-Json -Compress))";
 return JSON.parse(exec('powershell.exe',[...PS,ps],{env:{...process.env,KR_DPAPI_FILE:file},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})||'{}');
}
// 현재 Windows 사용자 DPAPI(엔트로피 없음, 파이썬 CryptProtectData와 같은 형식). 입력·출력은 base64로 표준입출력.
function dpapiBlob(mode,buf,exec=execFileSync){
 const ps="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$i=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());$u=[Security.Cryptography.DataProtectionScope]::CurrentUser;if($env:KR_DPAPI_MODE -eq 'protect'){$o=[Security.Cryptography.ProtectedData]::Protect($i,$null,$u)}else{$o=[Security.Cryptography.ProtectedData]::Unprotect($i,$null,$u)};[Console]::Out.Write([Convert]::ToBase64String($o))";
 const out=exec('powershell.exe',[...PS,ps],{input:buf.toString('base64'),env:{...process.env,KR_DPAPI_MODE:mode},encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe']});
 return Buffer.from(String(out).trim(),'base64');
}
function cafe24TokenStore({dir,blob=dpapiBlob}){
 const p=mall=>path.join(dir,`${mall}.token.dpapi`);
 return {
  load:mall=>JSON.parse(blob('unprotect',fs.readFileSync(p(mall))).toString('utf8')),
  save:(mall,tok)=>{const t=p(mall)+'.tmp';fs.writeFileSync(t,blob('protect',Buffer.from(JSON.stringify(tok),'utf8')));fs.renameSync(t,p(mall));},
 };
}

function naverClient({cred,fetch,wait=sleep}){
 const API='https://api.commerce.naver.com/external';let tok=null;
 async function token(){
  if(tok&&tok.until>Date.now()+60000)return tok.value;
  const ts=String(Date.now()),sign=Buffer.from(bcrypt.hashSync(`${cred.id}_${ts}`,cred.secret),'utf8').toString('base64');
  const r=JSON.parse(await S.http(fetch,API+'/v1/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:cred.id,timestamp:ts,client_secret_sign:sign,grant_type:'client_credentials',type:'SELF'}).toString()}));
  if(!r.access_token)throw new Error('네이버 토큰을 받지 못했어요');
  tok={value:r.access_token,until:Date.now()+Number(r.expires_in||10800)*1000};return tok.value;
 }
 const auth=async()=>({Authorization:'Bearer '+await token()});
 async function changedIds(from,to){
  const ids=new Set();let more=null;
  for(let i=0;i<1000;i++){
   const q={lastChangedFrom:more?more.moreFrom:from,lastChangedTo:to,limitCount:'300'};if(more)q.moreSequence=more.moreSequence;
   const d=JSON.parse(await S.http(fetch,API+'/v1/pay-order/seller/product-orders/last-changed-statuses?'+new URLSearchParams(q),{headers:await auth()})).data||{};
   for(const x of d.lastChangeStatuses||[])ids.add(String(x.productOrderId));
   more=d.more||null;await wait(500);
   if(!more)return [...ids];
  }
  throw new Error('네이버 변경 목록 페이지가 너무 많아요');
 }
 async function productOrders(ids){
  const out=[];
  for(const part of C.chunk(ids,300)){
   const r=JSON.parse(await S.http(fetch,API+'/v1/pay-order/seller/product-orders/query',{method:'POST',headers:{...await auth(),'Content-Type':'application/json'},body:JSON.stringify({productOrderIds:part})}));
   out.push(...(r.data||[]));await wait(600);
  }
  return out;
 }
 async function settleCase(day){
  const out=[];
  for(let page=1;page<=200;page++){
   const q=new URLSearchParams({searchDate:day,periodType:'SETTLE_CASEBYCASE_SETTLE_BASIS_DATE',pageNumber:String(page),pageSize:'1000'});
   const j=JSON.parse(await S.http(fetch,API+'/v1/pay-settle/settle/case?'+q,{headers:await auth()}));
   out.push(...(j.elements||[]));await wait(600);
   if(page>=((j.pagination||{}).totalPages||1))return out;
  }
  throw new Error('네이버 정산 페이지가 너무 많아요');
 }
 return {changedIds,productOrders,settleCase};
}

function cafe24Client({mall,app,tokens,fetch,nowMs=()=>Date.now(),wait=sleep}){
 const base=`https://${mall}.cafe24api.com/api/v2`;let tok=null;
 async function access(){
  tok=tok||tokens.load(mall);
  const exp=Date.parse(String(tok.expires_at||'').slice(0,19)+'+09:00');
  if(!(exp-nowMs()>600000)){
   let r;
   try{r=JSON.parse(await S.http(fetch,base+'/oauth/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(`${app.id}:${app.secret}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'refresh_token',refresh_token:tok.refresh_token}).toString()}));}
   catch(e){throw new Error(`카페24 재연결 필요(${mall}): ${e.message}`);}
   if(!r.access_token||!r.refresh_token)throw new Error(`카페24 재연결 필요(${mall}): 토큰 응답이 비었어요`);
   tokens.save(mall,r);tok=r; // 리프레시 토큰은 쓰면 바뀌므로 받자마자 저장
  }
  return tok.access_token;
 }
 async function orders(start,end){
  const out=[];
  for(let offset=0;offset<=15000;offset+=500){
   const q=new URLSearchParams({start_date:start,end_date:end,date_type:'order_date',limit:'500',offset:String(offset),embed:'items'});
   const r=JSON.parse(await S.http(fetch,base+'/admin/orders?'+q,{headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/json','X-Cafe24-Api-Version':'2026-09-01'}}));
   const o=r.orders||[];out.push(...o);await wait(500);
   if(o.length<500)return out;
  }
  throw new Error('카페24 주문이 15,000건을 넘어요. 기간을 나눠 주세요');
 }
 return {orders};
}

module.exports={readCredential,dpapiBlob,cafe24TokenStore,naverClient,cafe24Client};
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/kr-b2c-sync.test.cjs`
Expected: PASS (10 tests). `node --test tests/b2c-sync.test.cjs`도 그대로 PASS.

- [ ] **Step 6: Commit** (사용자 승인 후)

```bash
git add tools/kr-b2c-sync.cjs tools/b2c-sync.cjs tests/kr-b2c-sync.test.cjs package.json package-lock.json
git commit -m "국내 B2C 자동 수집: DPAPI·네이버·카페24 클라이언트"
```

---

### Task 4: 실행기 (`tools/kr-b2c-sync.cjs` 2부)

**Files:**
- Modify: `tools/kr-b2c-sync.cjs` (실행 부분 추가, exports 확장)
- Modify: `tools/fassto-sync.cjs` 마지막 줄 exports에 `fasstoClient` 추가
- Modify: `package.json` `check`에 `&& node --check tools/kr-b2c-sync-core.cjs && node --check tools/kr-b2c-sync.cjs` 추가
- Test: `tests/kr-b2c-sync.test.cjs` (추가)

**Interfaces:**
- Consumes: Task 1 함수(`kr_b2c_sync_ingest`, `kr_b2c_sync_report`, `kr_b2c_sync_last`), Task 2 core, Task 3 클라이언트, `S.loadConfig(dir)`, `S.readDpapi(file)`, `S.rpc(config,fetch,fn,args)`, `S.defaultDir()`, `require('./fassto-sync.cjs').{loadConfig,defaultDir,fasstoClient}`
- Produces:
  - `defaultDir(env) → %USERPROFILE%\.entropy-kr-b2c-sync` (`KR_B2C_SYNC_DIR`가 있으면 그것)
  - `accounts({naverDir, cafe24Dir}) → {naver:string[], cafe24:string[]}` (키 파일 이름에서: `*.dpapi.xml` / `*.token.dpapi`)
  - `run({dir, fetch, nowMs, dryRun, sources, range, out, deps}) → {status:'ok'|'error'|'locked', results:[{source,account,status,start,end,rows,new,changed,same,error}]}`
    - `deps`: `{b2cConfig, secrets, accounts, naver(acc), cafe24(acc), fassto()}` 를 주면 그것을 쓴다(시험용). 없으면 실제 설정·DPAPI·클라이언트.
  - `status({...}) → 사람이 읽는 줄 배열` (`--status`)
  - `report({source, status, start, end, message}) → void` (`--report`)
  - `parseArgs(argv)`

- [ ] **Step 1: Write the failing test** (끝에 추가)

```js
const os=require('node:os');
function fakeDb(last=[]){
 const calls=[];
 const fetch=async(url,opt)=>{const fn=url.split('/rpc/')[1],args=JSON.parse(opt.body);calls.push({fn,args});
  if(fn==='kr_b2c_sync_last')return {ok:true,status:200,text:async()=>JSON.stringify(last)};
  if(fn==='kr_b2c_sync_ingest')return {ok:true,status:200,text:async()=>JSON.stringify({new:args.p_rows.length,changed:0,same:0})};
  if(fn==='kr_b2c_sync_report')return {ok:true,status:204,text:async()=>''};
  throw new Error('unexpected '+url);};
 return {calls,fetch};
}
const baseDeps=(o={})=>({b2cConfig:{supabase:{url:'https://db.example',anonKey:'anon'}},secrets:{SYNC_KEY:'k'.repeat(48)},accounts:{naver:['store-a'],cafe24:['mall-a']},
 naver:()=>({changedIds:async()=>['P1'],productOrders:async ids=>ids.map(i=>({...naverDetail,productOrder:{...naverDetail.productOrder,productOrderId:i}})),
  settleCase:async d=>[{productOrderId:'P1',orderId:'O1',productOrderType:'PROD_ORDER',settleType:'NORMAL_SETTLE_ORIGINAL',settleBasisDate:d,paySettleAmount:1000,settleExpectAmount:900}]}),
 cafe24:()=>({orders:async()=>[{order_id:'X',paid:'T',canceled:'F',items:[{order_item_code:'X-01',quantity:1,payment_amount:'1000.00'}]}]}),
 fassto:()=>({deliveries:async(s,e,div)=>div==='1'?[{slipNo:'S1',ordNo:'O1',outDiv:'',wrkStat:'3',updTime:'2026-12-07 17:00:00',ordDt:'20261207'}]:[],
  detail:async()=>[{goods:[{cstGodCd:'P0',ordQty:2}]}]}),...o});
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'krsync-'));

test('run: 출처·계정별 기간, 500행 묶음 적재, 성공 기록, 파스토 상세는 바뀐 출고만',async()=>{
 const dir=tmp(),db=fakeDb([{source:'NAVER_ORDER',account:'store-a',status:'ok',last_ok_end:'2026-12-07'}]);
 const now=Date.parse('2026-12-08T08:00:00+09:00');
 let details=0;const deps=baseDeps({fassto:()=>({...baseDeps().fassto(),detail:async()=>{details++;return [{goods:[{cstGodCd:'P0',ordQty:2}]}];}})});
 const r=await K.run({dir,fetch:db.fetch,nowMs:now,out:()=>{},deps});
 assert.equal(r.status,'ok');
 const rep=db.calls.filter(c=>c.fn==='kr_b2c_sync_report').map(c=>[c.args.p_source,c.args.p_account,c.args.p_status,c.args.p_start,c.args.p_end]);
 assert.deepEqual(rep,[['NAVER_ORDER','store-a','ok','2026-12-04','2026-12-08'],['NAVER_SETTLE','store-a','ok','2026-11-01','2026-12-07'],
  ['CAFE24_ITEM','mall-a','ok','2026-10-10','2026-12-08'],['FASSTO','fassto','ok','2026-11-24','2026-12-08']]);
 const ing=db.calls.filter(c=>c.fn==='kr_b2c_sync_ingest').map(c=>[c.args.p_source,c.args.p_account,c.args.p_rows.length]);
 assert.deepEqual(ing.filter(x=>x[0]==='NAVER_SETTLE'),[['NAVER_SETTLE','store-a',37]],'11/1~12/7 하루 1행씩');
 assert.deepEqual(ing.filter(x=>x[0].startsWith('FASSTO')),[['FASSTO_OUT','fassto',1],['FASSTO_ITEM','fassto',1]]);
 await K.run({dir,fetch:db.fetch,nowMs:now,out:()=>{},deps});
 assert.equal(details,1,'같은 updTime 출고는 상세를 다시 부르지 않음');
});

test('run: 한 출처 실패는 기록하고 나머지는 계속, 묶음은 500행씩',async()=>{
 const dir=tmp(),db=fakeDb();
 const deps=baseDeps({accounts:{naver:['store-a'],cafe24:['mall-a','mall-b']},
  cafe24:acc=>acc==='mall-a'?{orders:async()=>{throw new Error('카페24 재연결 필요(mall-a): HTTP 400');}}
   :{orders:async()=>[{order_id:'Y',items:Array.from({length:1201},(_,i)=>({order_item_code:'Y-'+i,quantity:1}))}]}});
 const out=[];const r=await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:l=>out.push(l),deps,sources:['CAFE24_ITEM']});
 assert.equal(r.status,'error');
 const rep=db.calls.filter(c=>c.fn==='kr_b2c_sync_report').map(c=>[c.args.p_account,c.args.p_status,c.args.p_message]);
 assert.deepEqual(rep.map(r=>[r[0],r[1]]),[['mall-a','error'],['mall-b','ok']]);
 assert.match(rep[0][2],/^카페24 재연결 필요\(mall-a\)/);assert.match(rep[1][2],/^품목 1201행 · 새 1201/);
 assert.deepEqual(db.calls.filter(c=>c.fn==='kr_b2c_sync_ingest').map(c=>c.args.p_rows.length),[500,500,201]);
 assert.ok(out.some(l=>l.includes('mall-a') && l.includes('재연결')));
});

test('run --dry-run: DB에 쓰지 않고 dry-run 폴더에 행 저장(개인정보 없음)',async()=>{
 const dir=tmp(),db=fakeDb();
 await K.run({dir,fetch:db.fetch,nowMs:Date.parse('2026-12-08T08:00:00+09:00'),out:()=>{},dryRun:true,range:{start:'2026-11-01',end:'2026-11-30'},deps:baseDeps(),sources:['NAVER_ORDER']});
 assert.equal(db.calls.length,0);
 const f=JSON.parse(fs.readFileSync(path.join(dir,'dry-run','NAVER_ORDER-store-a.json'),'utf8'));
 assert.deepEqual([f.start,f.end,f.rows.length],['2026-11-01','2026-11-30',1]);
 assert.doesNotMatch(JSON.stringify(f),/가짜|010|서울/);
});

test('accounts·parseArgs·report·status',async()=>{
 const nd=tmp(),cd=tmp();
 for(const f of ['store-a.dpapi.xml','store-b.dpapi.xml','note.txt'])fs.writeFileSync(path.join(nd,f),'');
 for(const f of ['app.dpapi.xml','mall-a.token.dpapi'])fs.writeFileSync(path.join(cd,f),'');
 assert.deepEqual(K.accounts({naverDir:nd,cafe24Dir:cd}),{naver:['store-a','store-b'],cafe24:['mall-a']});
 assert.deepEqual(K.parseArgs(['--source','fassto','--dry-run']),{mode:'run',sources:['FASSTO'],dryRun:true,range:null});
 assert.deepEqual(K.parseArgs(['--report','EZADMIN','ok','--start','2026-10-25','--end','2026-12-07','--message','2,973행']),
  {mode:'report',source:'EZADMIN',status:'ok',start:'2026-10-25',end:'2026-12-07',message:'2,973행'});
 assert.throws(()=>K.parseArgs(['--report','EZADMIN','maybe']),/ok 또는 error/);
 assert.throws(()=>K.parseArgs(['--start','2026-11-01']),/함께/);
 const db=fakeDb([{source:'CAFE24_ITEM',account:'mall-a',status:'error',message:'카페24 재연결 필요(mall-a): HTTP 400',at:'2026-12-08T08:00:03+09:00',last_ok_end:'2026-12-07'}]);
 await K.report({source:'EZADMIN',status:'ok',start:'2026-10-25',end:'2026-12-07',message:'2,973행',fetch:db.fetch,deps:baseDeps()});
 assert.deepEqual(db.calls.at(-1).args,{p_key:'k'.repeat(48),p_source:'EZADMIN',p_account:'ezadmin',p_status:'ok',p_start:'2026-10-25',p_end:'2026-12-07',p_message:'2,973행'});
 const lines=await K.status({fetch:db.fetch,deps:baseDeps()});
 assert.deepEqual(lines,['실패 CAFE24_ITEM mall-a 2026-12-08T08:00:03+09:00 카페24 재연결 필요(mall-a): HTTP 400 (마지막 성공 끝 2026-12-07)']);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/kr-b2c-sync.test.cjs`
Expected: FAIL with `K.run is not a function`

- [ ] **Step 3: `tools/fassto-sync.cjs` exports 수정**

마지막 줄을 아래로 바꾼다(`fasstoClient` 추가만):

```js
module.exports={run,newKey,loadConfig,defaultDir,fasstoClient,TEMPLATE};
```

- [ ] **Step 4: 실행 부분 추가** — `tools/kr-b2c-sync.cjs`의 `module.exports` 줄을 지우고 아래를 붙인다.

```js
// ── 실행 ────────────────────────────────────────────────
const LOCK_MS=60*60000,CHUNK=500,SOURCES=['NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO'];
const defaultDir=(env=process.env)=>env.KR_B2C_SYNC_DIR||path.join(env.USERPROFILE||os.homedir(),'.entropy-kr-b2c-sync');
const bgErp=(env=process.env)=>path.join(env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'BG-ERP');
function readJson(p,def){try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return def;throw e;}}
function writeJson(p,v){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p+'.tmp',JSON.stringify(v,null,1));fs.renameSync(p+'.tmp',p);}

// 계정 이름은 저장된 키 파일 이름에서 읽는다(쇼핑몰 ID를 저장소에 두지 않기 위해).
function accounts({naverDir=path.join(bgErp(),'NaverCommerce'),cafe24Dir=path.join(bgErp(),'Cafe24')}={}){
 const list=(d,re)=>fs.existsSync(d)?fs.readdirSync(d).map(f=>(re.exec(f)||[])[1]).filter(Boolean).sort():[];
 return {naver:list(naverDir,/^([a-z0-9][a-z0-9-]{0,39})\.dpapi\.xml$/),cafe24:list(cafe24Dir,/^([a-z0-9][a-z0-9-]{0,39})\.token\.dpapi$/)};
}

function takeLock(dir){
 const p=path.join(dir,'sync.lock');
 try{fs.writeFileSync(p,String(Date.now()),{flag:'wx'});return ()=>fs.rmSync(p,{force:true});}
 catch(e){if(e.code!=='EEXIST')throw e;if(Date.now()-fs.statSync(p).mtimeMs<LOCK_MS)return null;fs.rmSync(p,{force:true});return takeLock(dir);}
}
function logger(dir,nowMs){
 const ld=path.join(dir,'logs');fs.mkdirSync(ld,{recursive:true});
 const today=C.kstDay(nowMs),cut=C.addDays(today,-60);
 for(const f of fs.readdirSync(ld)){const m=/^(\d{4}-\d{2}-\d{2})\.log$/.exec(f);if(m&&m[1]<cut)fs.rmSync(path.join(ld,f),{force:true});}
 return line=>fs.appendFileSync(path.join(ld,today+'.log'),`${new Date(Date.now()+9*3600000).toISOString().slice(11,19)} ${line}\n`);
}

// 실제 설정·키·클라이언트. 시험에서는 deps로 바꿔 넣는다.
function realDeps({fetch,nowMs}){
 const cfg=S.loadConfig(S.defaultDir());
 if(cfg.created)throw new Error('글로벌 B2C 설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const b2cConfig=cfg.config,secrets=S.readDpapi(b2cConfig.secretsFile);
 const nd=path.join(bgErp(),'NaverCommerce'),cd=path.join(bgErp(),'Cafe24');
 let app=null;const tokens=cafe24TokenStore({dir:cd});
 return {b2cConfig,secrets,accounts:accounts({naverDir:nd,cafe24Dir:cd}),
  naver:acc=>naverClient({cred:readCredential(path.join(nd,acc+'.dpapi.xml')),fetch}),
  cafe24:acc=>cafe24Client({mall:acc,app:app||(app=readCredential(path.join(cd,'app.dpapi.xml'))),tokens,fetch}),
  fassto:()=>{const FS=require('./fassto-sync.cjs'),fdir=FS.defaultDir(),fc=FS.loadConfig(fdir);
   if(!fc.config||fc.invalid||(fc.missing&&fc.missing.length))throw new Error('파스토 동기화 설정을 읽지 못했어요');
   return FS.fasstoClient({config:fc.config,fetch,dir:fdir,nowMs});}};
}

// 출처 하나·계정 하나 → {start,end,batches:[{source,rows}],commit?}
async function collect({source,account,client,lastOk,today,nowMs,range,dir}){
 if(source==='NAVER_ORDER'){
  const {start,end}=range||C.window({last:lastOk,today,backDays:3,endDay:today});
  const ids=new Set();for(const sl of C.daySlices(start,end,nowMs))for(const id of await client.changedIds(sl.from,sl.to))ids.add(id);
  return {start,end,batches:[{source,rows:(await client.productOrders([...ids])).map(C.naverOrderRow)}]};
 }
 if(source==='NAVER_SETTLE'){
  const {start,end}=range||C.window({last:lastOk,today,backDays:7,endDay:C.addDays(today,-1)});
  const el=[];for(let d=start;d<=end;d=C.addDays(d,1))el.push(...await client.settleCase(d));
  return {start,end,batches:[{source,rows:C.naverSettleRows(el)}]};
 }
 if(source==='CAFE24_ITEM'){
  const {start,end}=range||{start:C.addDays(today,-59)<C.FIRST_DAY?C.FIRST_DAY:C.addDays(today,-59),end:today};
  return {start,end,batches:[{source,rows:C.cafe24Rows(await client.orders(start,end))}]};
 }
 if(source==='FASSTO'){
  const {start,end}=range||{start:C.addDays(today,-14),end:today};
  const statePath=path.join(dir,'fassto-state.json'),state=readJson(statePath,{slips:{}}),next={...state.slips},out=new Map(),items=[];
  for(let s=start;s<=end;s=C.addDays(s,14)){
   const e=C.addDays(s,13)<end?C.addDays(s,13):end;
   // 실제 응답(2026-11-27 확인)은 outDiv가 비어 온다. 부른 경로(1 택배, 2 차량)로 채운다.
   for(const div of ['1','2'])for(const x of await client.deliveries(s,e,div)||[]){
    const row=C.fasstoOutRow({...x,outDiv:x.outDiv==null||String(x.outDiv).trim()===''?div:x.outDiv});
    if(out.has(row.row_key))continue;out.set(row.row_key,row);
    const upd=String(x.updTime??'');
    // 품목 상세는 처음 보거나 updTime이 바뀐 출고만 부른다(취소 제외).
    if(state.slips[row.row_key]!==upd&&row.data.work_status!=='CANCEL'){items.push(...C.fasstoItemRows(row.row_key,await client.detail(row.row_key)));next[row.row_key]=upd;}
   }
  }
  return {start,end,batches:[{source:'FASSTO_OUT',rows:[...out.values()]},{source:'FASSTO_ITEM',rows:items}],commit:()=>writeJson(statePath,{slips:next})};
 }
 throw new Error('모르는 출처: '+source);
}

async function run({dir=defaultDir(),fetch=globalThis.fetch,nowMs=Date.now(),dryRun=false,sources=null,range=null,out=console.log,deps=null}={}){
 fs.mkdirSync(dir,{recursive:true});
 const release=takeLock(dir);
 if(!release){out('다른 실행이 아직 진행 중이에요.');return {status:'locked',results:[]};}
 const log=logger(dir,nowMs),results=[];
 try{
  const D=deps||realDeps({fetch,nowMs});
  const key=D.secrets.SYNC_KEY;
  if(!dryRun&&!key)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
  const rpc=(fn,args)=>S.rpc(D.b2cConfig,fetch,fn,{p_key:key,...args});
  const last=dryRun?[]:await rpc('kr_b2c_sync_last',{});
  const lastOk=(src,acc)=>((last||[]).find(x=>x.source===src&&x.account===acc)||{}).last_ok_end||null;
  const today=C.kstDay(nowMs),want=sources&&sources.length?sources:SOURCES;
  const jobs=[];
  for(const source of want){
   if(source==='NAVER_ORDER'||source==='NAVER_SETTLE')for(const a of D.accounts.naver)jobs.push({source,account:a,make:()=>D.naver(a)});
   else if(source==='CAFE24_ITEM')for(const a of D.accounts.cafe24)jobs.push({source,account:a,make:()=>D.cafe24(a)});
   else if(source==='FASSTO')jobs.push({source,account:'fassto',make:()=>D.fassto()});
   else throw new Error('모르는 출처: '+source);
  }
  const clients=new Map();
  for(const j of jobs){
   const ck=(j.source.startsWith('NAVER')?'N:':j.source+':')+j.account;
   try{
    if(!clients.has(ck))clients.set(ck,j.make());
    const got=await collect({source:j.source,account:j.account,client:clients.get(ck),lastOk:lastOk(j.source,j.account),today,nowMs,range,dir});
    const rows=got.batches.reduce((n,b)=>n+b.rows.length,0),t={new:0,changed:0,same:0};
    if(dryRun){writeJson(path.join(dir,'dry-run',`${j.source}-${j.account}.json`),{source:j.source,account:j.account,start:got.start,end:got.end,
     rows:got.batches.flatMap(b=>b.rows.map(r=>({source:b.source,...r})))});}
    else{
     for(const b of got.batches)for(const part of C.chunk(b.rows,CHUNK)){const r=await rpc('kr_b2c_sync_ingest',{p_source:b.source,p_account:j.account,p_rows:part});for(const k in t)t[k]+=Number(r[k]||0);}
     if(got.commit)got.commit();
    }
    const label=j.source==='NAVER_SETTLE'?'정산':j.source==='FASSTO'?'출고·품목':j.source==='CAFE24_ITEM'?'품목':'상품주문';
    const msg=`${label} ${rows}행`+(dryRun?' (미리보기)':` · 새 ${t.new} · 변경 ${t.changed} · 같음 ${t.same}`);
    if(!dryRun)await rpc('kr_b2c_sync_report',{p_source:j.source,p_account:j.account,p_status:'ok',p_start:got.start,p_end:got.end,p_message:msg});
    const line=`${j.source} ${j.account} ${got.start}~${got.end} ${msg}`;log(line);out(line);
    results.push({source:j.source,account:j.account,status:'ok',start:got.start,end:got.end,rows,...t});
   }catch(e){
    const msg=String(e&&e.message||e).slice(0,300),line=`${j.source} ${j.account} 실패: ${msg}`;log(line);out(line);
    results.push({source:j.source,account:j.account,status:'error',error:msg});
    if(!dryRun){try{await rpc('kr_b2c_sync_report',{p_source:j.source,p_account:j.account,p_status:'error',p_start:null,p_end:null,p_message:msg});}catch(e2){log('실패 기록 실패: '+e2.message);}}
   }
  }
  const bad=results.some(r=>r.status==='error');if(bad)process.exitCode=1;
  return {status:bad?'error':'ok',results};
 }catch(e){const msg=String(e&&e.message||e).slice(0,300);log('실패: '+msg);out('실패: '+msg);process.exitCode=1;return {status:'error',error:msg,results};}
 finally{release();}
}

async function report({source,status:st,start=null,end=null,message='',fetch=globalThis.fetch,deps=null}){
 const D=deps||realDeps({fetch,nowMs:Date.now()});
 await S.rpc(D.b2cConfig,fetch,'kr_b2c_sync_report',{p_key:D.secrets.SYNC_KEY,p_source:source,p_account:source.toLowerCase(),p_status:st,p_start:start,p_end:end,p_message:message});
}
// 예약 작업 알림용: 최근 실행이 실패인 출처만 한 줄씩. 모두 정상이면 빈 배열.
async function status({fetch=globalThis.fetch,deps=null}={}){
 const D=deps||realDeps({fetch,nowMs:Date.now()});
 const last=await S.rpc(D.b2cConfig,fetch,'kr_b2c_sync_last',{p_key:D.secrets.SYNC_KEY})||[];
 return last.filter(x=>x.status!=='ok').map(x=>`실패 ${x.source} ${x.account} ${x.at} ${x.message} (마지막 성공 끝 ${x.last_ok_end||'없음'})`);
}

function parseArgs(argv){
 const o={mode:'run',sources:[],dryRun:false,range:null};let start=null,end=null,message='';
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--source')o.sources.push(String(argv[++i]||'').toUpperCase());
  else if(a==='--start')start=argv[++i];else if(a==='--end')end=argv[++i];else if(a==='--message')message=String(argv[++i]||'');
  else if(a==='--status')o.mode='status';
  else if(a==='--report'){o.mode='report';o.source=String(argv[++i]||'').toUpperCase();o.status=String(argv[++i]||'');
   if(o.status!=='ok'&&o.status!=='error')throw new Error('--report 결과는 ok 또는 error예요');}
  else throw new Error('모르는 옵션: '+a);}
 if((start||end)&&!(start&&end))throw new Error('--start와 --end를 함께 주세요');
 if(o.mode==='report')return {mode:'report',source:o.source,status:o.status,start,end,message};
 if(start)o.range={start:C.day(start),end:C.day(end)};
 return o;
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 const go=a.mode==='status'?status().then(l=>{console.log(l.length?l.join('\n'):'모든 출처 정상');})
  :a.mode==='report'?report(a).then(()=>console.log('기록했어요'))
  :run(a);
 go.catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={readCredential,dpapiBlob,cafe24TokenStore,naverClient,cafe24Client,defaultDir,accounts,collect,run,report,status,parseArgs};
```

- [ ] **Step 5: package.json `check` 갱신**

`"check"` 값 끝에 ` && node --check tools/kr-b2c-sync-core.cjs && node --check tools/kr-b2c-sync.cjs` 를 붙인다.

- [ ] **Step 6: Run tests**

Run: `node --test tests/kr-b2c-sync.test.cjs tests/fassto-sync-run.test.cjs tests/b2c-sync.test.cjs && npm run check`
Expected: 모두 PASS. 시험 'run: 출처·계정별 기간'의 기대값 근거: NAVER_ORDER 마지막 성공 12-07 → 12-04~12-08, NAVER_SETTLE 처음 → 11-01~12-07(어제), CAFE24 → 12-08−59일 = 10-10, FASSTO → 12-08−14일 = 11-24.

- [ ] **Step 7: Commit** (사용자 승인 후)

```bash
git add tools/kr-b2c-sync.cjs tools/fassto-sync.cjs tests/kr-b2c-sync.test.cjs package.json
git commit -m "국내 B2C 자동 수집: 출처별 수집·적재·실행 기록·--status·--report"
```

---

### Task 5: 이지어드민 예약 작업 절차와 운영 문서

**Files:**
- Create: `tools/kr-b2c-ezadmin-routine.txt`
- Modify: `KR-B2C.md` ('아직 안 되는 것' 위에 '자동 수집' 절 추가, '매일 자동 수집' 항목 고침)

**Interfaces:**
- Consumes: `node tools/kr-b2c-import.cjs <파일> --basis collected --start --end [--dry-run]`(1단계), `node tools/kr-b2c-sync.cjs --report EZADMIN ok|error …`, `node tools/kr-b2c-sync.cjs --status`
- Produces: 예약 작업 프롬프트 본문(Task 7에서 등록)

- [ ] **Step 1: Write `tools/kr-b2c-ezadmin-routine.txt`**

```text
[국내 B2C 이지어드민 매일 수집 - 평일 09:00·11:30·14:30 KST 예약 작업, 하루 한 번만 성공]
작업 폴더: entropysales-dashboard 저장소(main 최신). node_modules가 없으면 먼저 npm ci.
알림은 슬랙 이상윤 본인 DM으로만, 실패가 있을 때만 보낸다. 성공하면 보내지 않는다.
금지: 이지어드민 비밀번호·인증번호 입력, 로그인 버튼 누르기, 이지어드민 설정 변경, --skip-abnormal 사용(사람이 판단할 때만).

0. %USERPROFILE%\.entropy-kr-b2c-sync\ezadmin\<오늘>.done 파일이 있으면 오늘 이미 성공한 것이므로 아무것도 하지 않고 끝낸다.
   없으면 `node tools/kr-b2c-sync.cjs --status` 를 실행해 결과를 기억한다(08:00 API 수집 실패 목록, "모든 출처 정상"이면 없음). API 실패는 그날 첫 시도의 알림에만 넣는다.
1. 기간: 끝 = 어제(KST). 시작 = 오늘−45일. 오늘이 1~3일이면 시작 = 지난달 1일(둘 중 이른 날).
2. 브라우저로 이지어드민 확장주문검색2를 연다. 로그인 화면이면 아무것도 바꾸지 말고 탭을 닫는다.
   - 11시 전(1차): 4번 알림에 "이지어드민 로그인이 풀려 있어요. 로그인해 두시면 11:30·14:30에 다시 시도할게요." 포함
   - 11시~14시 전(2차): 이지어드민 관련 알림 없음(1차에 알림)
   - 14시 이후(3차): "오늘은 이지어드민 로그인이 없어 받지 못했어요." 포함, 그리고 `node tools/kr-b2c-sync.cjs --report EZADMIN error --message "로그인 없음"`
   조건: 기간 기준 '발주일', 1번 기간, 상태·판매처 전체, 상품 단위, 다운로드항목6(수령자 정보 없는 33열). 다른 설정은 건드리지 않는다.
   다운로드관리자에서 파일이 준비되면 받는다. 10분 넘게 준비되지 않거나 오류(DB 연결 오류 등)면 멈추고 이유를 4번 알림에 넣는다.
3. 받은 파일을 %USERPROFILE%\.entropy-kr-b2c-sync\ezadmin\<오늘>_<시작>_<끝>.xls 로 옮긴다.
   `node tools/kr-b2c-import.cjs <그 파일> --basis collected --start <시작> --end <끝> --dry-run`
   오류(읽지 못한 행·기간 밖 행·이상값)가 있으면 적재하지 않고 `--report EZADMIN error --message "<오류 요약 120자>"` 후 4번 알림에 넣는다.
   문제가 없으면 같은 명령을 --dry-run 없이 실행한다. DB 시간 초과(HTTP 500 statement timeout)면 같은 명령을 한 번 더 실행한다.
   성공하면 `node tools/kr-b2c-sync.cjs --report EZADMIN ok --start <시작> --end <끝> --message "<행 수>행 · 새 <n> · 변경 <n>"` 후 빈 파일 ezadmin\<오늘>.done 을 만든다.
   새 판매처가 나왔다는 안내가 있으면 4번 알림에 "새 판매처 미분류 <n>곳"을 넣는다.
4. 알림: 0번 API 실패 줄, 2~3번 실패·새 판매처 내용이 하나라도 있으면 DM 한 통으로 묶어 보낸다. 키·토큰·개인정보는 넣지 않는다.
```

- [ ] **Step 2: `KR-B2C.md` 수정**

`## 아직 안 되는 것` 바로 위에 아래 절을 넣는다.

```markdown
## 자동 수집 (2단계-1, 2026-12-08)
설계: `docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md`.
- API 수집기 `tools/kr-b2c-sync.cjs`: 작업 스케줄러 `Entropy KR B2C Sync`가 매일 08:00에 스마트스토어(상품주문 상태·발송일·반품/취소 완료, 건별정산)·카페24(주문 품목)·파스토(출고·품목)를 받아 `erp.kr_b2c_source_rows`에 넣는다. 출처별 보기: `erp.kr_b2c_naver_product_orders`, `erp.kr_b2c_naver_settlements`, `erp.kr_b2c_cafe24_order_items`, `erp.kr_b2c_fassto_outbounds`, `erp.kr_b2c_fassto_outbound_items`.
- 키는 이미 저장된 DPAPI 파일(`%LOCALAPPDATA%\BG-ERP\NaverCommerce`, `\Cafe24`)과 파스토 동기화 설정, DB 열쇠는 글로벌 B2C 설정을 같이 쓴다. 카페24 토큰은 실행할 때마다 갱신된다(2주 안에 한 번도 안 돌면 재연결 필요: 국내B2C_매출인식 `run-cafe24.ps1 install <몰>`).
- 이지어드민: 브라우저 예약 작업(`tools/kr-b2c-ezadmin-routine.txt`)이 평일 09:00에 발주일 기준 최근 45일 파일을 받아 위 '자료 넣기'와 같은 적재기로 넣는다. 로그인이 풀려 있으면 DM만 보낸다.
- 확인: `node tools/kr-b2c-sync.cjs --status`(실패한 출처만 보여 줌). 손으로 돌리기: `node tools/kr-b2c-sync.cjs --source CAFE24_ITEM`, 미리보기: `--dry-run --start 2026-11-01 --end 2026-11-30`(결과는 `%USERPROFILE%\.entropy-kr-b2c-sync\dry-run\`).
- 실패 알림은 이지어드민 예약 작업이 API 수집 결과까지 묶어 이상윤 DM 한 통으로 보낸다.
- 작업 스케줄러 등록(일반 PowerShell 창, `<저장소 폴더>`를 실제 경로로):
  `schtasks /Create /F /TN "Entropy KR B2C Sync" /SC DAILY /ST 08:00 /IT /TR "C:\Windows\System32\conhost.exe --headless \"C:\Program Files\nodejs\node.exe\" \"<저장소 폴더>\tools\kr-b2c-sync.cjs\""`
  놓친 실행 보충: 작업 스케줄러 → 속성 → 설정 → '예약된 시작 시간을 놓친 경우 가능한 대로 빨리 작업 시작' 체크.
```

그리고 '아직 안 되는 것'의 첫 항목 `- 매일 자동 수집(이지어드민 로그인이 필요해 파일을 손으로 받아야 한다).`을 `- 이지어드민 자동 수집은 로그인이 유지될 때만 된다(풀리면 DM, 사람이 로그인).`으로 바꾼다.

- [ ] **Step 3: 확인**

Run: `npm test`
Expected: 전체 PASS(문서·절차 파일은 시험 대상 아님, 기존 시험이 깨지지 않았는지 확인).

- [ ] **Step 4: Commit** (사용자 승인 후)

```bash
git add tools/kr-b2c-ezadmin-routine.txt KR-B2C.md
git commit -m "국내 B2C 자동 수집: 이지어드민 예약 작업 절차·운영 문서"
```

---

### Task 6: 11월 dry-run 대조 (적재 전 사용자 확인)

**Files:**
- Create: `tools/kr-b2c-nov-compare.cjs`

**Interfaces:**
- Consumes: Task 4 dry-run 파일 `%USERPROFILE%\.entropy-kr-b2c-sync\dry-run\<SOURCE>-<account>.json` (`{source,account,start,end,rows:[{source,row_key,data}]}`), 11월 수작업 CSV(저장소 밖 `C:\Users\sylee\Desktop\클로드\국내B2C_매출인식\`)
- Produces: 대조 결과 표(콘솔). 저장소에는 실제 수치·계정 이름을 넣지 않는다.

- [ ] **Step 1: Write `tools/kr-b2c-nov-compare.cjs`**

```js
#!/usr/bin/env node
'use strict';
// 1회성 검증: 국내 B2C 자동 수집 dry-run 결과를 11월 수작업 마감 CSV와 대조한다(적재 전 확인용).
// 쓰는 법: node tools/kr-b2c-nov-compare.cjs <dry-run 폴더> <11월 작업 폴더>
// 출력은 건수·합계·차이 키 몇 개뿐(개인정보 없음). 저장소에는 결과를 남기지 않는다.
const fs=require('node:fs'),path=require('node:path');
function csv(file){
 const text=fs.readFileSync(file,'utf8').replace(/^﻿/,''),rows=[];let row=[],cell='',q=false;
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(q){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else q=false;}else cell+=ch;continue;}
  if(ch==='"')q=true;else if(ch===','){row.push(cell);cell='';}else if(ch==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=ch;}
 if(cell||row.length){row.push(cell);rows.push(row);}
 const [head,...body]=rows;return body.filter(r=>r.length>1).map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}
const dry=(dir,src)=>fs.readdirSync(dir).filter(f=>f.startsWith(src+'-')).flatMap(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')).rows.map(r=>({...r,account:f.slice(src.length+1,-5)})));
const sum=(a,f)=>a.reduce((n,x)=>n+(Number(f(x))||0),0);
const kday=v=>String(v||'').slice(0,10);
function diffKeys(a,b,label){const A=new Set(a),B=new Set(b),onlyA=[...A].filter(k=>!B.has(k)),onlyB=[...B].filter(k=>!A.has(k));
 console.log(`  ${label}: 자동 ${A.size} · 수작업 ${B.size} · 자동에만 ${onlyA.length}${onlyA.length?' 예 '+onlyA.slice(0,3).join(','):''} · 수작업에만 ${onlyB.length}${onlyB.length?' 예 '+onlyB.slice(0,3).join(','):''}`);}

const [dryDir,work]=process.argv.slice(2);
if(!dryDir||!work){console.error('사용: kr-b2c-nov-compare.cjs <dry-run 폴더> <11월 작업 폴더>');process.exit(2);}
const files=fs.readdirSync(work);
const pick=re=>files.filter(f=>re.test(f)).map(f=>path.join(work,f));

console.log('[스마트스토어 정산] 정산기준일 2026-11-01~2026-12-03, 상품·배송비 행');
const autoS=dry(dryDir,'NAVER_SETTLE').filter(r=>r.data.settle_basis_date<='2026-12-03');
const manS=pick(/_건별정산_정산기준일1101-1203\.csv$/).flatMap(csv);
diffKeys(autoS.map(r=>r.row_key),manS.map(m=>`${m.productOrderId||m.orderId}|${m.productOrderType}|${m.settleType}|${m.settleBasisDate}`),'행 키');
console.log(`  정산대상금액 합: 자동 ${sum(autoS,r=>r.data.pay_settle_amount)} · 수작업 ${sum(manS,m=>m.paySettleAmount)}`);

console.log('[스마트스토어 발송일] 수작업 네이버상태 CSV의 상품주문번호 기준');
const autoO=new Map(dry(dryDir,'NAVER_ORDER').map(r=>[r.row_key,r.data]));
const manO=pick(/_네이버상태\.csv$/).flatMap(csv);let same=0,diff=0,missing=0;const ex=[];
for(const m of manO){const a=autoO.get(m['상품주문번호']);if(!a){missing++;continue;}
 if(kday(a.dispatched_at)===kday(m['발송일']))same++;else{diff++;if(ex.length<3)ex.push(m['상품주문번호']);}}
console.log(`  발송일 같음 ${same} · 다름 ${diff}${ex.length?' 예 '+ex.join(','):''} · 자동 결과에 없음 ${missing}(11월 변경이 없던 주문이면 정상, --start 2026-10-01로 다시 확인)`);

console.log('[스마트스토어 반품·취소 완료 11월]');
const manC=pick(/_클레임완료_11월\.csv$/).flatMap(csv);
const autoC=[...autoO.values()].filter(d=>kday(d.return_completed_at).startsWith('2026-11')||kday(d.cancel_completed_at).startsWith('2026-11'));
diffKeys(autoC.map(d=>d.product_order_id),manC.map(m=>m['상품주문번호']),'상품주문번호');

console.log('[카페24 품목] 주문일 2026-10-01~2026-12-03');
const autoK=dry(dryDir,'CAFE24_ITEM').filter(r=>kday(r.data.order_date)>='2026-10-01'&&kday(r.data.order_date)<='2026-12-03');
const manK=pick(/_카페24_.*_주문품목_주문일1001-1203\.csv$/).flatMap(csv);
diffKeys(autoK.map(r=>r.row_key),manK.map(m=>m.i_order_item_code),'품목코드');
console.log(`  결제금액 합: 자동 ${sum(autoK,r=>r.data.payment_amount)} · 수작업 ${sum(manK,m=>m.i_payment_amount)}`);

console.log('[파스토 출고] 2026-11 출고완료');
const autoF=dry(dryDir,'FASSTO').filter(r=>r.source==='FASSTO_OUT'&&kday(r.data.done_at).startsWith('2026-11'));
const manF=pick(/^202611_파스토출고_정규화\.csv$/).flatMap(csv);
const manSlip=new Map();for(const m of manF)manSlip.set(m['출고요청번호'],kday(m['출고일자']));
diffKeys(autoF.map(r=>r.row_key),[...manSlip.keys()],'출고요청번호');
let fs1=0,fd=0;const fex=[];for(const r of autoF){const d=manSlip.get(r.row_key);if(d==null)continue;if(d===kday(r.data.done_at))fs1++;else{fd++;if(fex.length<3)fex.push(`${r.row_key}:${kday(r.data.done_at)}/${d}`);}}
console.log(`  출고일(done_at vs 출고일자) 같음 ${fs1} · 다름 ${fd}${fex.length?' 예 '+fex.join(','):''}`);
```

- [ ] **Step 2: 11월 dry-run 실행** (이 PC, 실제 API 호출·DB 쓰기 없음)

Run:
```
node tools/kr-b2c-sync.cjs --dry-run --start 2026-11-01 --end 2026-12-03
node tools/kr-b2c-sync.cjs --dry-run --source NAVER_ORDER --start 2026-10-01 --end 2026-12-03
node tools/kr-b2c-sync.cjs --dry-run --source CAFE24_ITEM --start 2026-10-01 --end 2026-12-03
```
Expected: 출처·계정마다 `… (미리보기)` 줄. 실패 줄이 있으면 멈추고 원인을 사용자에게 보고(키 재입력·재연결이 필요하면 사용자가 한다).

- [ ] **Step 3: 대조 실행**

Run: `node tools/kr-b2c-nov-compare.cjs "%USERPROFILE%\.entropy-kr-b2c-sync\dry-run" "C:\Users\sylee\Desktop\클로드\국내B2C_매출인식"`
Expected: 정산 행 키·정산대상금액 합 일치, 발송일 '다름' 0, 카페24 품목코드·결제금액 합 일치, 파스토 출고일 '다름' 0. 차이가 나면 원인(기간·필드·파스토 출고일 칸)을 찾아 보고한다.

- [ ] **Step 4: 사용자에게 대조 결과 보고 → 확인 받기**

파스토 출고일이 다르면 스펙 3.1에 따라 대체 칸을 정하는 질문을 함께 올린다. 확인 전에는 Task 7로 넘어가지 않는다.

- [ ] **Step 5: Commit** (사용자 승인 후)

```bash
git add tools/kr-b2c-nov-compare.cjs
git commit -m "국내 B2C 자동 수집: 11월 수작업 결과 대조 도구"
```

---

### Task 7: 운영 적용 (단계마다 사용자 확인)

**Files:** 없음(운영 DB·이 PC 설정). PR 생성·머지는 사용자 요청 시.

- [ ] **Step 1: 전체 시험·검사**

Run: `npm test && npm run check`
Expected: 전체 PASS.

- [ ] **Step 2: 운영 DB 적용** (사용자 확인 후)

Supabase 프로젝트 `qqmhxnwmasamkqsbnrvw`에 `sql/kr-b2c-sync.sql` 전체를 마이그레이션 `kr_b2c_auto_collection`으로 적용한다. 확인 SQL:
```sql
select count(*) from erp.kr_b2c_source_fields;  -- 73 (네이버 주문 21, 정산 11, 카페24 27, 파스토 출고 11·품목 3)
select has_function_privilege('anon','public.kr_b2c_sync_ingest(text,text,text,jsonb)','execute'); -- true
select has_table_privilege('authenticated','erp.kr_b2c_source_rows','select'); -- false
```

- [ ] **Step 3: 첫 실제 적재** (사용자 확인 후)

Run: `node tools/kr-b2c-sync.cjs` (처음이라 2026-11-01부터, 카페24는 최근 60일)
그다음 `node tools/kr-b2c-sync.cjs` 한 번 더 → 모든 출처 `새 0 · 변경 0~소수 · 같음 n`(재실행 멱등) 확인.
확인 SQL: `select source_code, account_code, count(*) from erp.kr_b2c_source_rows group by 1,2 order by 1,2;`

- [ ] **Step 4: 작업 스케줄러 등록** (사용자 확인 후 — 이 PC의 지속 설정)

`KR-B2C.md` '자동 수집'의 `schtasks` 명령을 사용자 PowerShell 창에서 실행하도록 안내하거나, 사용자가 허락하면 실행한다. 확인: `schtasks /Query /TN "Entropy KR B2C Sync" /V /FO LIST`.

- [ ] **Step 5: 이지어드민 예약 작업 등록** (사용자 확인 후 — 지속 설정)

`tools/kr-b2c-ezadmin-routine.txt` 본문으로 Claude 예약 작업(평일 09:00·11:30·14:30)을 만든다. 첫 실행은 사용자가 이지어드민에 로그인한 상태에서 수동 실행해 결과(적재 행 수·DM 여부)를 확인한다.

- [ ] **Step 6: 12/17 전 카페24 갱신 확인**

12/9~12/16 중 한 번: `node tools/kr-b2c-sync.cjs --status`가 "모든 출처 정상"이고, `select max(created_at) from erp.kr_b2c_sync_runs where source_code='CAFE24_ITEM' and status_code='ok';`가 오늘인지 확인. 진행현황에 기록한다.
