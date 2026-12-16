# 세금계산서·구매확인서 발급내역 반영 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 클로브 전자세금계산서(매출)와 uTradeHub 구매확인서를 해외영업 대시보드 DB에 승인 요청으로 넣고, 세금계산서 메뉴의 거래처·월 줄마다 실제 발급 건을 보여 준다.

**Architecture:** 계산서는 기존 `tax_invoice_amounts` 표, 구매확인서는 새 `purchase_confirmations` 표에 둔다. 운영 승인 함수(`approval_private.apply_operations`)를 문자열 패치로 확장해 두 표 insert를 사업자번호 일치 조건으로 허용한다. 가져오기는 순수 함수 모듈 + 파일 입출력 CLI, 화면은 순수 함수 모듈(`tax-issuance.js`)이 기존 `summarizeTax` 결과에 발급 건을 붙이고 `app.js`가 그린다.

**Tech Stack:** 바닐라 JS(UMD 모듈, 빌드 없음), Supabase(Postgres, plpgsql), node:test, @electric-sql/pglite 0.5.8.

**Spec:** `docs/superpowers/specs/2026-11-27-tax-issuance-ledger-design.md`

## Global Constraints

- 공개 저장소: 실제 거래처명·사업자번호·금액·승인번호를 코드·테스트·문서에 넣지 않는다. 테스트는 가짜 값만(`tests/public-repo-guard.test.cjs` 통과).
- 비밀키를 쓰거나 저장하지 않는다. CLI는 파일만 읽고 쓴다. DB 반영은 대시보드 로그인 세션의 `submit_change_request` 승인 요청으로만.
- 기존 `tax_records`(손으로 고른 상태)는 지우거나 덮어쓰지 않는다.
- `tax_invoice_amounts` delete 금지, update는 `customer_id`만(기존 규칙 유지).
- 모든 화면 문구는 한국어. 데이터 값은 `esc()`로 출력.
- 커밋 작성자: `git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit`. 메시지 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 테스트 실행: `node --test tests/<file>.test.cjs`. 전체: `npm test`, 문법: `npm run check`.

## File Structure

| 파일 | 역할 |
|---|---|
| `sql/tax-issuance.sql` (생성) | `purchase_confirmations` 표·RLS·승인 트리거 + 승인 함수 패치 |
| `sql/tax-issuance-rollback.sql` (생성) | 승인 함수를 패치 전으로 되돌림 (표는 남김) |
| `tests/tax-issuance-db.test.cjs` (생성) | pglite로 패치·롤백·승인 흐름 검증 |
| `tools/tax-issuance-import-core.cjs` (생성) | 순수 함수 `buildImport` |
| `tools/tax-issuance-import.cjs` (생성) | CLI: 입력 JSON 파일 → ops JSON + 보고 |
| `tests/tax-issuance-import.test.cjs` (생성) | core·CLI 테스트 |
| `tax-issuance.js` (생성) | 순수 함수 `TaxIssuance.attach` (브라우저·node) |
| `tests/tax-issuance.test.cjs` (생성) | attach 테스트 |
| `app.js` (수정) | 구매확인서 로드, 세금계산서 화면·Excel에 발급 건 표시 |
| `index.html` (수정) | `tax-issuance.js` 스크립트 추가 |
| `package.json` (수정) | `check`에 새 파일 추가 |
| `docs/tax-issuance-import.md` (생성) | 가져오기 절차 |

---

### Task 1: DB — 구매확인서 표와 승인 함수 확장

**Files:**
- Create: `sql/tax-issuance.sql`, `sql/tax-issuance-rollback.sql`
- Test: `tests/tax-issuance-db.test.cjs`

**Interfaces:**
- Produces: 표 `public.purchase_confirmations(doc_number text pk, customer_id uuid not null, buyer_business_number text not null, issued_date date not null, amount_krw numeric not null, qty_text text not null default '', tax_invoice_approval_number text null references tax_invoice_amounts(approval_number), evidence jsonb not null default '{}', created_at timestamptz not null default now())`.
- Produces: 승인 op 형식
  - 계산서: `{table:'tax_invoice_amounts',action:'insert',values:{approval_number,supplier_business_number,buyer_business_number,customer_id,written_date,issued_date,record_kind,currency:'KRW',supply_amount,vat_amount,gross_amount,evidence}}`
  - 구매확인서: `{table:'purchase_confirmations',action:'insert',values:{doc_number,customer_id,buyer_business_number,issued_date,amount_krw,qty_text,tax_invoice_approval_number,evidence}}`
- 오류 문자열: `TAX_INVOICE_AMOUNT_INSERT_INVALID`, `TAX_INVOICE_AMOUNT_BUYER_MISMATCH`, `TAX_INVOICE_AMOUNT_CUSTOMER_ONLY`, `PURCHASE_CONFIRMATION_INVALID`, `PURCHASE_CONFIRMATION_BUYER_MISMATCH`, `PURCHASE_CONFIRMATION_LINK_ONLY`.

설치된 운영 함수의 `tax_invoice_amounts` 블록(정확한 원문, 패치 대상):

```
  if t='tax_invoice_amounts' then
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
  end if;
```

허용 목록 원문: `'contracts','contacts','tax_invoice_amounts','customer_retail_prices') or a is null`

- [ ] **Step 1: 실패하는 DB 테스트 작성**

`tests/tax-invoice-amount-customer-db.test.cjs`의 준비 코드(롤·auth·storage·업무 표 생성, `change-approvals.sql`·`contracts.sql`·`contacts.sql`·`tax-invoice-amount-customer.sql` 순서 실행, `login`/`submit`/`review` 함수)를 그대로 가져온다. 다음을 추가로 만든다.
- `tax_invoice_amounts` 표는 운영과 같은 칸 전체: `approval_number text primary key, supplier_business_number text, buyer_business_number text not null, customer_id uuid references customers(id), written_date date not null, issued_date date not null, record_kind text not null, currency text not null, supply_amount numeric not null, vat_amount numeric not null, gross_amount numeric not null, evidence jsonb not null default '{}', created_at timestamptz default now()`.
- `customer_retail_prices(id uuid primary key default gen_random_uuid(), customer_id uuid, barcode text, retail_price numeric)` 표를 만든 뒤 `sql/customer-retail-prices.sql`의 승인 함수 패치 부분이 실행되도록 그 파일도 실행한다(허용 목록 원문이 운영과 같아지도록). 실행이 다른 의존성으로 실패하면, 그 파일의 `do $patch$ … end $patch$` 블록만 잘라 실행하는 헬퍼를 쓴다.

```js
// tests/tax-issuance-db.test.cjs (준비 코드 아래 본문)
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
```

- [ ] **Step 2: 테스트가 실패하는지 확인**

Run: `node --test tests/tax-issuance-db.test.cjs`
Expected: FAIL — `ENOENT ... sql/tax-issuance.sql`

- [ ] **Step 3: `sql/tax-issuance.sql` 작성**

```sql
-- 세금계산서(클로브 매출)·구매확인서(uTradeHub) 발급내역을 승인 요청으로 넣을 수 있게 한다.
-- 설치된 승인 함수가 예상과 다르면 아무것도 바꾸지 않고 멈춘다.
begin;
create table if not exists public.purchase_confirmations(
 doc_number text primary key check (length(btrim(doc_number)) between 1 and 60),
 customer_id uuid not null references public.customers(id),
 buyer_business_number text not null,
 issued_date date not null,
 amount_krw numeric not null,
 qty_text text not null default '' check (length(qty_text)<=60),
 tax_invoice_approval_number text references public.tax_invoice_amounts(approval_number),
 evidence jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now());
alter table public.purchase_confirmations enable row level security;
revoke all on public.purchase_confirmations from public,anon,authenticated;
grant select on public.purchase_confirmations to authenticated;
drop policy if exists purchase_confirmations_read on public.purchase_confirmations;
create policy purchase_confirmations_read on public.purchase_confirmations for select to authenticated using (true);
drop trigger if exists require_change_approval on public.purchase_confirmations;
create trigger require_change_approval before insert or update or delete on public.purchase_confirmations for each row execute function approval_private.require_approval();
drop trigger if exists require_approval_truncate on public.purchase_confirmations;
create trigger require_approval_truncate before truncate on public.purchase_confirmations for each statement execute function approval_private.require_approval();
do $patch$
declare definition text;
 allow_marker text := $m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices') or a is null$m$;
 old_block text := $m$  if t='tax_invoice_amounts' then
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
  end if;$m$;
 new_block text := $m$  if t='tax_invoice_amounts' then
   if a='insert' then
    if jsonb_typeof(op->'values') is distinct from 'object'
     or coalesce(op->'values'->>'approval_number','')='' or coalesce(op->'values'->>'written_date','')='' or coalesce(op->'values'->>'issued_date','')=''
     or coalesce(op->'values'->>'record_kind','') not in ('original','correction') or op->'values'->>'currency' is distinct from 'KRW'
     or jsonb_typeof(op->'values'->'supply_amount')<>'number' or jsonb_typeof(op->'values'->'vat_amount')<>'number' or jsonb_typeof(op->'values'->'gross_amount')<>'number'
     or (op->'values'->>'supply_amount')::numeric+(op->'values'->>'vat_amount')::numeric<>(op->'values'->>'gross_amount')::numeric then
     raise exception 'TAX_INVOICE_AMOUNT_INSERT_INVALID: 계산서 승인번호·날짜·구분·금액을 확인해야 합니다.';end if;
    if not exists(select 1 from public.customers c where c.id=(nullif(op->'values'->>'customer_id',''))::uuid
      and pg_catalog.regexp_replace(coalesce(op->'values'->>'buyer_business_number',''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(op->'values'->>'buyer_business_number','[^0-9]','','g')) then
     raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
   else
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
   end if;
  end if;
  if t='purchase_confirmations' then
   if a='insert' then
    if jsonb_typeof(op->'values') is distinct from 'object' or coalesce(op->'values'->>'doc_number','')='' or coalesce(op->'values'->>'issued_date','')=''
     or jsonb_typeof(op->'values'->'amount_krw')<>'number' then
     raise exception 'PURCHASE_CONFIRMATION_INVALID: 구매확인서 번호·발급일·금액을 확인해야 합니다.';end if;
    if not exists(select 1 from public.customers c where c.id=(nullif(op->'values'->>'customer_id',''))::uuid
      and pg_catalog.regexp_replace(coalesce(op->'values'->>'buyer_business_number',''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(op->'values'->>'buyer_business_number','[^0-9]','','g')) then
     raise exception 'PURCHASE_CONFIRMATION_BUYER_MISMATCH: 거래처 사업자번호가 구매확인서 사업자번호와 다릅니다.';end if;
   elsif a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k not in ('customer_id','tax_invoice_approval_number')) then
    raise exception 'PURCHASE_CONFIRMATION_LINK_ONLY: 구매확인서는 거래처·계산서 연결만 바꿀 수 있습니다.';
   end if;
  end if;$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(allow_marker in definition)=0 or length(definition)-length(replace(definition,allow_marker,''))<>length(allow_marker)
  or position(old_block in definition)=0 or length(definition)-length(replace(definition,old_block,''))<>length(old_block)
  or position('purchase_confirmations' in definition)>0 then
  raise exception 'Approval allowlist changed; review installed definition before applying tax issuance edits.';
 end if;
 definition:=replace(definition,allow_marker,$m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices','purchase_confirmations') or a is null$m$);
 definition:=replace(definition,old_block,new_block);
 execute definition;
end $patch$;
notify pgrst,'reload schema';
commit;
```

- [ ] **Step 4: `sql/tax-issuance-rollback.sql` 작성**

같은 `old_block`/`new_block`/허용 목록 문자열을 반대로 바꾼다. 확인 조건: 새 허용 목록 원문과 `new_block`이 각각 정확히 한 번 있어야 하고, 아니면 `'Approval allowlist changed; review installed definition before rolling back tax issuance edits.'`로 멈춘다. 표 `purchase_confirmations`는 지우지 않는다(자료 보존). 파일 첫 줄 주석: `-- tax-issuance.sql의 승인 함수 변경만 되돌린다. purchase_confirmations 표와 자료는 남긴다.`

- [ ] **Step 5: 테스트 통과 확인**

Run: `node --test tests/tax-issuance-db.test.cjs tests/tax-invoice-amount-customer-db.test.cjs tests/customer-retail-prices-db.test.cjs`
Expected: PASS (기존 두 테스트도 통과)

- [ ] **Step 6: 커밋**

```bash
git add sql/tax-issuance.sql sql/tax-issuance-rollback.sql tests/tax-issuance-db.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서·구매확인서 발급내역 승인 요청 허용 (SQL)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 가져오기 core — `buildImport`

**Files:**
- Create: `tools/tax-issuance-import-core.cjs`
- Test: `tests/tax-issuance-import.test.cjs`

**Interfaces:**
- Consumes: Task 1의 op 형식.
- Produces: `buildImport({invoices, confirmations, customers, existing, supplierBizNo, now}) → {operations, report}`
  - `invoices`: 클로브 행 배열 `{id,type,issueDate,writeDate,partner,partnerRegNo,item,supply,tax,total,kind,reason,note}`
  - `confirmations`: uTradeHub 행 배열 `{number,date,buyer,buyerRegNo,amount,qty,invoice,side}`
  - `customers`: `{id,code,name,biz}` 배열 (`biz`는 하이픈 있을 수 있음)
  - `existing`: `{approvalNumbers:string[], docNumbers:string[]}`
  - `report`: `{added:{invoices:n,confirmations:n}, byCustomer:{[code]:n}, skippedNotCustomer:n, skippedExisting:n, invalid:[{id,reason}], ambiguous:[{id,bizNo}], linkedConfirmations:n}`
- 상수 `SHARED_BIZ_RULES = {STC:{default:'STC', when:[{codes:'STCR', keywords:['에이엘케이','리셀','STCR']}]}}` 형태가 아니라 아래 함수로 고정:
  `pickSharedCustomer(matches, item)` — `matches`의 code 집합이 정확히 `{STC,STCR}`이면 `item`에 '에이엘케이'·'리셀'·'STCR' 중 하나가 있으면 STCR, 아니면 STC. 그 외 2곳 이상이면 `null`.

- [ ] **Step 1: 실패하는 테스트 작성**

```js
const {test}=require('node:test');const assert=require('node:assert/strict');
const {buildImport,pickSharedCustomer}=require('../tools/tax-issuance-import-core.cjs');
const customers=[{id:'c-a',code:'AA',name:'가짜거래처A',biz:'100-00-00001'},{id:'c-s',code:'STC',name:'가짜S',biz:'2222222222'},{id:'c-r',code:'STCR',name:'가짜S(리셀러)',biz:'2222222222'},{id:'c-x',code:'XX',name:'가짜X',biz:'3333333333'},{id:'c-y',code:'YY',name:'가짜Y',biz:'3333333333'}];
const row=(o)=>({id:'20260131-1',type:'매출',issueDate:'2026-02-01',writeDate:'2026-01-31',partner:'p',partnerRegNo:'1000000001',item:'가짜_1월',supply:1000,tax:0,total:1000,kind:'영세율',reason:'',note:'',...o});
const base={customers,existing:{approvalNumbers:[],docNumbers:[]},supplierBizNo:'9990000000',now:'2026-11-27T00:00:00Z',confirmations:[]};
test('매출만, 거래처 사업자번호로 연결', ()=>{
 const r=buildImport({...base,invoices:[row(),row({id:'b',type:'매입'}),row({id:'c',partnerRegNo:'4444444444'})]});
 assert.equal(r.operations.length,1);
 const v=r.operations[0].values;
 assert.deepEqual([r.operations[0].table,r.operations[0].action,v.approval_number,v.customer_id,v.buyer_business_number,v.record_kind,v.currency,v.supply_amount,v.vat_amount,v.gross_amount,v.written_date,v.issued_date,v.supplier_business_number],
  ['tax_invoice_amounts','insert','20260131-1','c-a','1000000001','original','KRW',1000,0,1000,'2026-01-31','2026-02-01','9990000000']);
 assert.deepEqual(v.evidence,{source:'clobe',tax_kind:'영세율',item:'가짜_1월',reason:'',note:'',imported_at:'2026-11-27T00:00:00Z'});
 assert.equal(r.report.skippedNotCustomer,1);assert.deepEqual(r.report.byCustomer,{AA:1});
});
test('수정 계산서는 correction, 일반(수정)은 tax_kind 일반', ()=>{
 const r=buildImport({...base,invoices:[row({kind:'일반(수정)',supply:-100,tax:-10,total:-110})]});
 assert.equal(r.operations[0].values.record_kind,'correction');assert.equal(r.operations[0].values.evidence.tax_kind,'일반');
});
test('같은 사업자번호 STC/STCR는 품목명으로', ()=>{
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜 에이엘케이_4월').code,'STCR');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜 리셀 3월').code,'STCR');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜_10월 발주').code,'STC');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='3333333333'),'아무거나'),null);
 const r=buildImport({...base,invoices:[row({id:'s',partnerRegNo:'2222222222'}),row({id:'y',partnerRegNo:'3333333333'})]});
 assert.deepEqual(r.operations.map(o=>o.values.customer_id),['c-s']);assert.deepEqual(r.report.ambiguous,[{id:'y',bizNo:'3333333333'}]);
});
test('이미 있는 승인번호 제외, 금액 합 불일치는 invalid', ()=>{
 const r=buildImport({...base,existing:{approvalNumbers:['20260131-1'],docNumbers:[]},invoices:[row(),row({id:'z',total:999})]});
 assert.equal(r.operations.length,0);assert.equal(r.report.skippedExisting,1);assert.deepEqual(r.report.invalid,[{id:'z',reason:'공급가액+세액≠합계'}]);
});
test('구매확인서: 거래처 연결, 금액이 유일하게 같은 계산서에 연결', ()=>{
 const pc={number:'PKT-1',date:'2026-01-20',buyer:'b',buyerRegNo:'1000000001',amount:1000,qty:'10 EA',invoice:'매출 2026-02-01 발급 1,000원',side:'수신(공급자)'};
 const r=buildImport({...base,invoices:[row()],confirmations:[pc,{...pc,number:'PKT-2',buyerRegNo:'4444444444'}]});
 const p=r.operations.find(o=>o.table==='purchase_confirmations').values;
 assert.deepEqual([p.doc_number,p.customer_id,p.buyer_business_number,p.issued_date,p.amount_krw,p.qty_text,p.tax_invoice_approval_number],['PKT-1','c-a','1000000001','2026-01-20',1000,'10 EA','20260131-1']);
 assert.deepEqual(p.evidence,{source:'utradehub',invoice_text:'매출 2026-02-01 발급 1,000원',imported_at:'2026-11-27T00:00:00Z'});
 assert.equal(r.report.linkedConfirmations,1);assert.equal(r.report.added.confirmations,1);
 // 같은 금액 계산서가 둘이면 연결하지 않음
 const r2=buildImport({...base,invoices:[row(),row({id:'20260131-2'})],confirmations:[pc]});
 assert.equal(r2.operations.find(o=>o.table==='purchase_confirmations').values.tax_invoice_approval_number,null);
 // 계산서가 DB에 이미 있어도 연결 후보로 쓴다
 const r3=buildImport({...base,existing:{approvalNumbers:['20260131-1'],docNumbers:[]},existingInvoices:[{approval_number:'20260131-1',customer_id:'c-a',gross_amount:1000}],invoices:[row()],confirmations:[pc]});
 assert.equal(r3.operations[0].values.tax_invoice_approval_number,'20260131-1');
});
test('계산서 op가 구매확인서 op보다 먼저', ()=>{
 const pc={number:'PKT-1',date:'2026-01-20',buyer:'b',buyerRegNo:'1000000001',amount:1000,qty:'',invoice:'',side:''};
 const r=buildImport({...base,invoices:[row()],confirmations:[pc]});
 assert.deepEqual(r.operations.map(o=>o.table),['tax_invoice_amounts','purchase_confirmations']);
});
```

(`existingInvoices`: 선택 입력 `{approval_number,customer_id,gross_amount}[]` — Interfaces에 추가.)

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/tax-issuance-import.test.cjs`
Expected: FAIL — `Cannot find module '../tools/tax-issuance-import-core.cjs'`

- [ ] **Step 3: 구현**

```js
// tools/tax-issuance-import-core.cjs
'use strict';
const digits=v=>String(v??'').replace(/\D/g,'');
const RESELLER_WORDS=['에이엘케이','리셀','STCR'];
function pickSharedCustomer(matches,item){
  const codes=matches.map(c=>c.code).sort().join(',');
  if(codes!=='STC,STCR')return null;
  const reseller=RESELLER_WORDS.some(w=>String(item||'').includes(w));
  return matches.find(c=>c.code===(reseller?'STCR':'STC'))||null;
}
function customerFor(customers,bizNo,item){
  const m=customers.filter(c=>digits(c.biz)&&digits(c.biz)===bizNo);
  if(m.length===1)return {customer:m[0]};
  if(m.length>1){const c=pickSharedCustomer(m,item);return c?{customer:c}:{ambiguous:true};}
  return {};
}
function buildImport({invoices=[],confirmations=[],customers=[],existing={},existingInvoices=[],supplierBizNo,now}){
  const haveInv=new Set(existing.approvalNumbers||[]),haveDoc=new Set(existing.docNumbers||[]);
  const report={added:{invoices:0,confirmations:0},byCustomer:{},skippedNotCustomer:0,skippedExisting:0,invalid:[],ambiguous:[],linkedConfirmations:0};
  const invOps=[],pcOps=[],known=[...existingInvoices];
  for(const r of invoices){
    if(r.type!=='매출')continue;
    const bizNo=digits(r.partnerRegNo),found=customerFor(customers,bizNo,r.item);
    if(found.ambiguous){report.ambiguous.push({id:r.id,bizNo});continue;}
    if(!found.customer){report.skippedNotCustomer++;continue;}
    const supply=Number(r.supply),tax=Number(r.tax),total=Number(r.total);
    if(![supply,tax,total].every(Number.isFinite)||supply+tax!==total){report.invalid.push({id:r.id,reason:'공급가액+세액≠합계'});continue;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(r.writeDate||'')||!/^\d{4}-\d{2}-\d{2}$/.test(r.issueDate||'')){report.invalid.push({id:r.id,reason:'날짜 형식'});continue;}
    if(haveInv.has(r.id)){report.skippedExisting++;continue;}
    const kind=String(r.kind||'');
    invOps.push({table:'tax_invoice_amounts',action:'insert',values:{approval_number:r.id,supplier_business_number:digits(supplierBizNo),buyer_business_number:bizNo,customer_id:found.customer.id,written_date:r.writeDate,issued_date:r.issueDate,record_kind:kind.includes('수정')?'correction':'original',currency:'KRW',supply_amount:supply,vat_amount:tax,gross_amount:total,
      evidence:{source:'clobe',tax_kind:kind.startsWith('영세')?'영세율':'일반',item:r.item||'',reason:r.reason||'',note:r.note||'',imported_at:now}}});
    known.push({approval_number:r.id,customer_id:found.customer.id,gross_amount:total});
    report.added.invoices++;report.byCustomer[found.customer.code]=(report.byCustomer[found.customer.code]||0)+1;
  }
  for(const p of confirmations){
    if(haveDoc.has(p.number)){report.skippedExisting++;continue;}
    const bizNo=digits(p.buyerRegNo),found=customerFor(customers,bizNo,'');
    if(found.ambiguous){report.ambiguous.push({id:p.number,bizNo});continue;}
    if(!found.customer){report.skippedNotCustomer++;continue;}
    const amount=Number(p.amount);
    if(!Number.isFinite(amount)||!/^\d{4}-\d{2}-\d{2}$/.test(p.date||'')){report.invalid.push({id:p.number,reason:'금액·날짜 형식'});continue;}
    const cands=known.filter(k=>k.customer_id===found.customer.id&&Number(k.gross_amount)===amount);
    const link=cands.length===1?cands[0].approval_number:null;
    if(link)report.linkedConfirmations++;
    pcOps.push({table:'purchase_confirmations',action:'insert',values:{doc_number:p.number,customer_id:found.customer.id,buyer_business_number:bizNo,issued_date:p.date,amount_krw:amount,qty_text:String(p.qty||''),tax_invoice_approval_number:link,
      evidence:{source:'utradehub',invoice_text:p.invoice||'',imported_at:now}}});
    report.added.confirmations++;
  }
  return {operations:[...invOps,...pcOps],report};
}
module.exports={buildImport,pickSharedCustomer,digits};
```

Note: STC/STCR 구매확인서는 품목명이 없어 `customerFor(..., '')` → STC로 붙는다. 구매확인서는 영세 거래(스타일앤코 본사)에만 나오므로 의도된 동작.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/tax-issuance-import.test.cjs`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add tools/tax-issuance-import-core.cjs tests/tax-issuance-import.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서·구매확인서 가져오기 변환 로직

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 가져오기 CLI

**Files:**
- Create: `tools/tax-issuance-import.cjs`
- Modify: `tests/tax-issuance-import.test.cjs` (CLI 테스트 추가)

**Interfaces:**
- Consumes: `buildImport`.
- Produces: 명령
  `node tools/tax-issuance-import.cjs --invoices <a.json>[,<b.json>] --confirmations <pc.json> --customers <customers.json> --existing <existing.json> --supplier <사업자번호> --out <ops.json>`
  - `existing.json`: `{approvalNumbers:[], docNumbers:[], invoices:[{approval_number,customer_id,gross_amount}]}`
  - `--confirmations`는 선택. 입력이 `{rows:[...]}`이면 `rows`를 쓴다(아티팩트 문서 묶음 대비).
  - 표준 출력: 보고 JSON(사람이 읽는 줄 + JSON). `--out`에 `{operations, report}` 저장. 종료 코드 0, 입력 오류면 1.

- [ ] **Step 1: 실패하는 테스트 추가**

```js
const {execFileSync}=require('node:child_process');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
test('CLI: 파일을 읽어 ops 파일과 보고를 쓴다', ()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tii-'));
 const w=(n,v)=>{const p=path.join(dir,n);fs.writeFileSync(p,JSON.stringify(v));return p;};
 const inv=w('inv.json',[row()]),inv2=w('inv2.json',[row({id:'20251231-1',writeDate:'2025-12-31',issueDate:'2026-01-02'})]);
 const cus=w('cus.json',customers),ex=w('ex.json',{approvalNumbers:[],docNumbers:[],invoices:[]}),out=path.join(dir,'ops.json');
 const stdout=execFileSync(process.execPath,[path.join(__dirname,'../tools/tax-issuance-import.cjs'),'--invoices',inv+','+inv2,'--customers',cus,'--existing',ex,'--supplier','000-00-00000','--out',out],{encoding:'utf8'});
 const saved=JSON.parse(fs.readFileSync(out,'utf8'));
 assert.equal(saved.operations.length,2);assert.equal(saved.operations[0].values.supplier_business_number,'0000000000');
 assert.match(stdout,/새 계산서 2건/);
});
test('CLI: 필수 인자가 없으면 종료 코드 1', ()=>{
 assert.throws(()=>execFileSync(process.execPath,[path.join(__dirname,'../tools/tax-issuance-import.cjs')],{stdio:'pipe'}),e=>e.status===1);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/tax-issuance-import.test.cjs`
Expected: FAIL — CLI 파일 없음

- [ ] **Step 3: 구현**

```js
#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const {buildImport}=require('./tax-issuance-import-core.cjs');
function arg(name){const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:undefined;}
function readJson(p){const v=JSON.parse(fs.readFileSync(p,'utf8'));return Array.isArray(v)?v:(Array.isArray(v?.rows)?v.rows:v);}
function main(){
  const invoicesArg=arg('invoices'),customersArg=arg('customers'),existingArg=arg('existing'),supplier=arg('supplier'),out=arg('out');
  if(!invoicesArg||!customersArg||!existingArg||!supplier||!out){
    console.error('사용법: --invoices a.json[,b.json] --customers c.json --existing e.json --supplier 사업자번호 --out ops.json [--confirmations pc.json]');
    process.exit(1);
  }
  const invoices=invoicesArg.split(',').flatMap(p=>readJson(p));
  const confirmations=arg('confirmations')?readJson(arg('confirmations')):[];
  const existing=JSON.parse(fs.readFileSync(existingArg,'utf8'));
  const result=buildImport({invoices,confirmations,customers:readJson(customersArg),existing:{approvalNumbers:existing.approvalNumbers||[],docNumbers:existing.docNumbers||[]},existingInvoices:existing.invoices||[],supplierBizNo:supplier,now:new Date().toISOString()});
  fs.writeFileSync(out,JSON.stringify(result,null,1));
  const r=result.report;
  console.log(`새 계산서 ${r.added.invoices}건 · 새 구매확인서 ${r.added.confirmations}건(계산서 연결 ${r.linkedConfirmations}) · 이미 있음 ${r.skippedExisting} · 해외영업 거래처 아님 ${r.skippedNotCustomer} · 연결 보류 ${r.ambiguous.length} · 오류 ${r.invalid.length}`);
  console.log(JSON.stringify(r,null,1));
}
try{main();}catch(e){console.error('입력 파일을 확인해야 합니다: '+e.message);process.exit(1);}
```

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/tax-issuance-import.test.cjs`
Expected: PASS

- [ ] **Step 5: `package.json` `check`에 `&& node --check tools/tax-issuance-import-core.cjs && node --check tools/tax-issuance-import.cjs` 추가 후 `npm run check` 통과 확인, 커밋**

```bash
git add tools/tax-issuance-import.cjs tests/tax-issuance-import.test.cjs package.json
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서·구매확인서 가져오기 CLI

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 화면 모델 — `TaxIssuance.attach`

**Files:**
- Create: `tax-issuance.js`
- Test: `tests/tax-issuance.test.cjs`

**Interfaces:**
- Consumes: `summarizeTax(...).taxRows` 행 `{month, customer, custId, supplyAmt, ...}`; 계산서 행(`TaxLedger.load`가 읽는 칸 `approval_number,customer_id,written_date,issued_date,record_kind,supply_amount,vat_amount,gross_amount,evidence`); 구매확인서 행(Task 1 칸).
- Produces: `TaxIssuance.attach(taxRows, issued, confirmations) → {rows, unmatched, totals}`
  - `rows`: 입력 행 각각에 `issued:{list:[{approval_number,written_date,issued_date,kind,taxKind,supply,vat,gross,confirmations:[doc_number]}], supply, gross, count, diff}` 추가 (`diff = supplyAmt - supply`, 계산서가 없으면 `issued.count=0`, `diff=null`).
  - `unmatched`: 어느 줄(거래처 id+작성월)에도 붙지 않은 계산서 `{approval_number,customer_id,month,gross,taxKind,confirmations}` 배열, 작성일 내림차순.
  - `totals`: `{count, gross}` — 붙은 계산서 기준.

- [ ] **Step 1: 실패하는 테스트**

```js
const {test}=require('node:test');const assert=require('node:assert/strict');
const TaxIssuance=require('../tax-issuance.js');
const rows=[{month:'2026-01',customer:'가짜A',custId:'c-a',supplyAmt:1000},{month:'2026-02',customer:'가짜A',custId:'c-a',supplyAmt:500},{month:'2026-01',customer:'미연결',custId:null,supplyAmt:9}];
const inv=(o)=>({approval_number:'T1',customer_id:'c-a',written_date:'2026-01-31',issued_date:'2026-02-01',record_kind:'original',supply_amount:1000,vat_amount:0,gross_amount:1000,evidence:{tax_kind:'영세율'},...o});
test('작성월·거래처로 줄에 붙이고 차이 계산', ()=>{
 const r=TaxIssuance.attach(rows,[inv(),inv({approval_number:'T2',written_date:'2026-01-15',supply_amount:-100,vat_amount:0,gross_amount:-100,record_kind:'correction'})],[{doc_number:'P1',tax_invoice_approval_number:'T1'}]);
 const jan=r.rows[0].issued;
 assert.equal(jan.count,2);assert.equal(jan.supply,900);assert.equal(jan.diff,100);
 assert.deepEqual(jan.list.map(x=>[x.approval_number,x.kind,x.taxKind,x.confirmations]),[['T1','original','영세율',['P1']],['T2','correction','영세율',[]]]);
 assert.equal(r.rows[1].issued.count,0);assert.equal(r.rows[1].issued.diff,null);
 assert.equal(r.rows[2].issued.count,0);
 assert.deepEqual(r.totals,{count:2,gross:900});
});
test('줄이 없는 계산서는 unmatched', ()=>{
 const r=TaxIssuance.attach(rows,[inv({approval_number:'T3',written_date:'2026-03-31'}),inv({approval_number:'T4',customer_id:'c-z'})],[]);
 assert.deepEqual(r.unmatched.map(u=>[u.approval_number,u.month]),[['T3','2026-03'],['T4','2026-01']]);
 assert.deepEqual(r.totals,{count:0,gross:0});
});
test('입력이 비어도 동작', ()=>{
 const r=TaxIssuance.attach(rows,null,null);assert.equal(r.rows.length,3);assert.deepEqual(r.unmatched,[]);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/tax-issuance.test.cjs`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: 구현**

```js
// tax-issuance.js
(function(root){
  'use strict';
  const num=v=>Number(v)||0;
  function attach(taxRows,issued,confirmations){
    const pcBy=new Map();
    for(const p of confirmations||[]){if(!p?.tax_invoice_approval_number)continue;const k=p.tax_invoice_approval_number;if(!pcBy.has(k))pcBy.set(k,[]);pcBy.get(k).push(p.doc_number);}
    const byKey=new Map();
    for(const t of issued||[]){
      if(!t?.customer_id||typeof t.written_date!=='string')continue;
      const key=t.customer_id+'|'+t.written_date.slice(0,7);
      if(!byKey.has(key))byKey.set(key,[]);
      byKey.get(key).push({approval_number:t.approval_number,written_date:t.written_date,issued_date:t.issued_date,kind:t.record_kind,taxKind:t.evidence?.tax_kind||'',
        supply:num(t.supply_amount),vat:num(t.vat_amount),gross:num(t.gross_amount),confirmations:pcBy.get(t.approval_number)||[]});
    }
    const used=new Set(),totals={count:0,gross:0};
    const rows=(taxRows||[]).map(r=>{
      const key=r.custId?r.custId+'|'+r.month:null,list=key&&byKey.get(key)||[];
      if(key&&list.length)used.add(key);
      const supply=list.reduce((a,x)=>a+x.supply,0),gross=list.reduce((a,x)=>a+x.gross,0);
      totals.count+=list.length;totals.gross+=gross;
      return {...r,issued:{list:[...list].sort((a,b)=>b.written_date.localeCompare(a.written_date)||String(a.approval_number).localeCompare(String(b.approval_number))),supply,gross,count:list.length,diff:list.length?num(r.supplyAmt)-supply:null}};
    });
    const unmatched=[];
    for(const [key,list] of byKey){if(used.has(key))continue;const [customer_id,month]=key.split('|');for(const x of list)unmatched.push({approval_number:x.approval_number,customer_id,month,written_date:x.written_date,gross:x.gross,taxKind:x.taxKind,confirmations:x.confirmations});}
    unmatched.sort((a,b)=>b.written_date.localeCompare(a.written_date)||String(a.approval_number).localeCompare(String(b.approval_number)));
    return {rows,unmatched,totals};
  }
  const api={attach};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TaxIssuance=api;
})(typeof globalThis!=='undefined'?globalThis:this);
```

테스트의 정렬 기대(`T1`(01-31) 다음 `T2`(01-15))는 작성일 내림차순과 일치한다.

- [ ] **Step 4: 통과 확인** — Run: `node --test tests/tax-issuance.test.cjs` Expected: PASS

- [ ] **Step 5: `package.json` `check`에 `&& node --check tax-issuance.js` 추가, 커밋**

```bash
git add tax-issuance.js tests/tax-issuance.test.cjs package.json
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서 화면용 발급내역 붙이기 모델

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 세금계산서 화면에 표시

**Files:**
- Modify: `index.html:686` 다음 줄에 `<script src="tax-issuance.js?v=20261127-tax-issuance-1"></script>`
- Modify: `app.js` — `_loadAllInner` 병렬 조회(약 205~218행), `renderTax`/`filterTax`/`taxRowHtml`/`exportTax`(약 2985~3080행)
- Test: `tests/dashboard-tax.test.cjs` (기존 파일에 추가 — 먼저 파일을 읽고 그 하네스 방식을 따른다)

**Interfaces:**
- Consumes: `TaxIssuance.attach`, `_taxLedgerState`(이미 `loadDashboardTaxLedger()`가 `tax_invoice_amounts` 전체를 읽어 둠 — `dashboard-ui.js` 확인: 상태 객체의 행 배열 이름을 읽어서 쓴다), 새 전역 `_purchaseConfirmations`.
- Produces: 화면 요소 id `tax-issued-kpi`, `tax-unmatched`.

- [ ] **Step 1: 실패하는 테스트**

`tests/dashboard-tax.test.cjs`를 읽고, 그 파일이 `renderTax`/`filterTax`를 실행하는 방식(가짜 DOM·전역 주입)을 그대로 써서 다음을 검증하는 테스트를 추가한다.
1. `_taxLedgerState`에 가짜 계산서 1건(거래처 c-a, 작성월 = 가짜 주문 발주월, 공급가액이 주문 공급가액보다 100 작음), `_purchaseConfirmations`에 그 계산서에 연결된 구매확인서 1건을 넣고 `renderTax()` 호출.
2. `tax-content` HTML에 승인번호, '발행 확인(계산서 1건)', '차이' 와 `100`, 구매확인서 번호가 들어 있다.
3. `tax-issued-kpi` 텍스트에 '계산서 확인 1건'.
4. 다른 월 작성 계산서는 `tax-unmatched` 안에 나온다.
5. `_purchaseConfirmations=null`(읽기 실패)이면 화면이 그대로 그려지고 '발급내역을 읽지 못했어요' 문구가 나온다.

- [ ] **Step 2: 실패 확인** — Run: `node --test tests/dashboard-tax.test.cjs` Expected: 새 테스트 FAIL

- [ ] **Step 3: 데이터 읽기**

`_loadAllInner`의 `Promise.all` 배열 끝에 `sb.from('purchase_confirmations').select('doc_number,customer_id,issued_date,amount_krw,qty_text,tax_invoice_approval_number')` 를 추가하고 구조분해에 `pcs`를 추가한다. 결과 대입 부분에:

```js
_purchaseConfirmations=pcs&&!pcs.error?(pcs.data||[]):null;
```

파일 상단 전역 선언부(다른 `let _taxRecords` 근처)에 `let _purchaseConfirmations=[];` 추가.

- [ ] **Step 4: 화면 반영**

`renderTax()`에서 `summary` 계산 직후:

```js
const ledgerRows=(window._taxLedgerState&&Array.isArray(_taxLedgerState.rows))?_taxLedgerState.rows:[];
window._taxIssued=TaxIssuance.attach(summary.taxRows,ledgerRows,_purchaseConfirmations||[]);
summary.taxRows=window._taxIssued.rows;
```

(`_taxLedgerState`의 실제 행 배열 이름은 `dashboard-ui.js`의 `loadDashboardTaxLedger`/`TaxLedger.load` 반환값을 보고 맞춘다.)

HTML 템플릿에서 `<div id="tax-reconciliation" ...>` 앞에 `<div id="tax-issued-kpi" class="dash-basis"></div>`, `<div id="tax-content"></div>` 뒤에 `<div id="tax-unmatched"></div>` 추가. `_purchaseConfirmations===null`이면 `tax-issued-kpi`에 `발급내역을 읽지 못했어요. 새로고침해 주세요.` 를 넣는다.

`taxRowHtml(r,m)`의 상태 칸 끝에:

```js
const iss=r.issued&&r.issued.count?`<div style="margin-top:4px"><span class="badge bg-green">발행 확인(계산서 ${r.issued.count}건)</span>${r.issued.diff?` <span class="badge bg-amber">차이 ${fmt(r.issued.diff)}</span>`:''}<div style="font-size:11px;color:var(--text2)">${r.issued.list.map(x=>`${esc(x.approval_number)} · ${esc(x.taxKind)}${x.kind==='correction'?'(수정)':''} · ${fmt(x.gross)}${x.confirmations.length?` · 구매확인서 ${x.confirmations.map(esc).join(', ')}`:''}`).join('<br>')}</div></div>`:'';
```

를 `status` 뒤에 붙인다(`<td>${status}${iss}</td>`).

`filterTax()` 끝에:

```js
const kpi=document.getElementById('tax-issued-kpi');
if(kpi&&_purchaseConfirmations!==null){const shown=rows.filter(r=>r.issued?.count);kpi.textContent=`계산서 확인 ${shown.reduce((a,r)=>a+r.issued.count,0)}건 · 합계 ${fmt(shown.reduce((a,r)=>a+r.issued.gross,0))} (클로브 매출 계산서, 작성월 기준. 줄의 월은 발주월이라 출고월이 다르면 어긋날 수 있음)`;}
const um=document.getElementById('tax-unmatched'),list=(window._taxIssued?.unmatched||[]).filter(u=>{const y=document.getElementById('ft-y')?.value,m=document.getElementById('ft-m')?.value;return (!y||u.month.slice(0,4)===y)&&(!m||u.month===m);});
if(um)um.innerHTML=list.length?`<div class="card"><div class="card-hd"><h3>주문 줄에 연결되지 않은 계산서 ${list.length}건</h3></div><div class="tw"><table><thead><tr><th>작성월</th><th>거래처</th><th>승인번호</th><th>구분</th><th>합계</th><th>구매확인서</th></tr></thead><tbody>${list.map(u=>`<tr><td>${esc(u.month)}</td><td>${esc(_customers.find(c=>c.id===u.customer_id)?.name||'-')}</td><td>${esc(u.approval_number)}</td><td>${esc(u.taxKind)}</td><td style="text-align:right">${fmt(u.gross)}</td><td>${u.confirmations.map(esc).join(', ')}</td></tr>`).join('')}</tbody></table></div></div>`:'';
```

`exportTax()` 헤더에 `'계산서 승인번호','계산서 합계','계산서 차이','구매확인서'`를 추가하고 각 행에 `r.issued?.list.map(x=>x.approval_number).join(', ')||''`, `r.issued?.count?r.issued.gross:''`, `r.issued?.diff??''`, `r.issued?.list.flatMap(x=>x.confirmations).join(', ')||''` 를 넣는다.

- [ ] **Step 5: 통과 확인**

Run: `node --test tests/dashboard-tax.test.cjs && npm run check && npm test`
Expected: 전부 PASS

- [ ] **Step 6: 커밋**

```bash
git add app.js index.html tests/dashboard-tax.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서 화면에 실제 발급 계산서·구매확인서 표시

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 절차 문서·PR

**Files:**
- Create: `docs/tax-issuance-import.md`

- [ ] **Step 1: 문서 작성** — 내용:
  1. 설치: `sql/tax-issuance.sql`을 Supabase SQL 편집기에서 1회 실행(되돌리기는 `sql/tax-issuance-rollback.sql`).
  2. 입력 준비(Claude가 수행):
     - 현황 페이지 아티팩트에서 `inv`·`inv_prev` 데이터셋 파일과 `data/trade/purchase_confirmations` 문서를 scratchpad로 받는다(`ArtifactData list … out_dir`, `Artifact read path=<asset id>`).
     - Supabase MCP로 `select id,code,name,biz from customers` → `customers.json`, `select approval_number,customer_id,gross_amount from tax_invoice_amounts` 와 `select doc_number from purchase_confirmations` → `existing.json`.
  3. `node tools/tax-issuance-import.cjs ... --out ops.json` 실행, 보고를 사용자에게 보여 준다(연결 보류·오류 건 포함).
  4. 대시보드 페이지(로그인 세션)에서 `sb.rpc('submit_change_request',{p_operations:ops,p_reason:'클로브 매출 계산서 n건·구매확인서 m건 반영 (YYYY-MM-DD 조회분)',p_client_id:crypto.randomUUID()})`. 한 요청에 너무 많으면(200건 초과) 100건씩 나눈다.
  5. 사용자 승인 후 세금계산서 메뉴에서 확인.
  6. 매월 3일 '세금 점검' 루틴과 현황 페이지 갱신 직후 이 절차를 실행.
  - 실제 사업자번호·금액은 문서에 쓰지 않는다.

- [ ] **Step 2: 공개 레포 검사·전체 테스트**

Run: `node --test tests/public-repo-guard.test.cjs && npm test && npm run check`
Expected: PASS

- [ ] **Step 3: 커밋·푸시·PR**

```bash
git add docs/tax-issuance-import.md
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "세금계산서·구매확인서 가져오기 절차 문서

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -u origin claude/tax-issuance-ledger
gh pr create --title "세금계산서·구매확인서 발급내역을 세금계산서 메뉴에 반영" --body "<요약·SQL 실행 안내·테스트 결과>

🤖 Generated with [Claude Code](https://claude.com/claude-code)"
```

(푸시·PR은 사용자 확인 후.)

---

## 반영 후 (코드 밖, 사용자 확인 필요)

1. PR 머지 → 사용자가 `sql/tax-issuance.sql` 실행.
2. Claude가 문서 절차로 첫 가져오기(dry-run 보고 → 승인 요청 제출) → 사용자 승인.
3. '세금 점검' 루틴 SKILL.md에 가져오기 단계 추가(사용자 확인 후).
