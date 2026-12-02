# 경영지원 요청 종류 9개 + 종류별 상세 칸 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 경영지원 요청을 9종+기타로 넓히고, 종류마다 담당자가 필요한 정보를 신청 때 받으며, Flex 기록이 필요한 종류는 Flex 링크를 필수로 한다.

**Architecture:** DB(`sql/support.sql`)에 종류·Flex·완료 규칙과 비공개 상세 표(`support_request_details`)를 더하고, 요청+상세를 한 번에 만드는 함수 `support_create_request`를 둔다. 칸 정의는 `support-model.js`의 `FIELDS` 한 곳에 두고 화면(`support.js`)·검사·공개 요약·Flex 복사 글이 모두 이것을 읽는다. 슬랙(`sql/support-slack.sql`)은 공개 요약·Flex 링크·종류별 함께 알릴 사람을 더한다.

**Tech Stack:** 정적 HTML/JS(빌드 없음), Supabase Postgres(RLS·트리거·pg_cron·pg_net), 시험은 `node:test` + PGlite(`@electric-sql/pglite`).

**Spec:** `docs/superpowers/specs/2026-12-01-support-request-details-design.md`

## Global Constraints

- 저장소는 공개. 실제 거래처 이름·금액·사람 이메일·슬랙 ID를 코드·시험·문서에 넣지 않는다. 시험 값은 `데모거래처`, `req@entropymakeup.com` 같은 가짜만.
- SQL 파일은 다시 실행해도 안전해야 한다(`if not exists`, `create or replace`, 제약은 `drop constraint if exists` 후 추가).
- 화면 글은 한국어, 쉬운 말. 오류 코드는 `SUPPORT_*` 대문자.
- Flex 링크 형식: 빈 값 또는 `^https://flex\.team/`, 500자 이하.
- 상세(`details`)는 JSON 객체, 16KB(`octet_length(details::text) <= 16384`) 이하.
- 공개 요약 `summary_text` 200자 이하, 금액·사업자번호·계좌 끝자리·명의·이메일·검토자는 넣지 않는다.
- Flex 필수 종류: `tax_invoice, purchase_confirm, seal, payment` (+ 화면에서 `etc`의 세부 구분 `purchase_trip`).
- 결과 파일 종류: `tax_invoice, purchase_confirm, certificate, business_doc, seal, payment`. 나머지는 `result_text` 필수.
- 시험 실행: 저장소 루트에서 `npm test`(전체), 개별은 `node --test tests/<파일>`.
- 커밋: 작업마다 한 번. 작성자 설정을 바꾸지 말고 `git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit ...`. 메시지 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. 푸시는 하지 않는다.
- 운영 DB 적용·PR·머지는 이 계획 밖(사용자 승인 후 따로).

## 파일 구조

| 파일 | 할 일 |
|---|---|
| `sql/support.sql` | 종류 목록·새 칸(`flex_url`,`summary_text`)·이력 종류 확장, 상세 표·함께 알릴 사람 표, Flex·완료 규칙, 상세 트리거, `support_create_request` |
| `sql/support-slack.sql` | 종류 이름표, 새 요청 글에 요약·Flex·함께 알릴 사람, 완료 문구 종류별 |
| `support-model.js` | `TYPES`/`TYPE_LABELS`, `FIELDS`, 상세 검사, 공개 요약, 부가세 나누기, 주문 합계, Flex 복사 글, 비밀번호 감지, 완료 조건 |
| `support.js` | API(`create`는 함수 호출, 상세 읽기·저장, 주문 금액 읽기), 입력 창(종류별 칸), 상세 화면(상세 칸·Flex 미기록), 목록 표시, 화면 연결 |
| `support.html`, `index.html` | 스크립트 버전 꼬리표 `20261201-details-1` |
| `SUPPORT.md` | 종류·Flex·완료 규칙·설치 순서 갱신 |
| `tests/support-db.test.cjs` | DB 시험 갱신·추가 |
| `tests/support-ui.test.cjs` | 모델·화면 시험 갱신·추가 |

---

### Task 1: DB — 종류·Flex·완료 규칙·상세 표·만들기 함수

**Files:**
- Modify: `sql/support.sql`
- Test: `tests/support-db.test.cjs`

**Interfaces:**
- Produces:
  - 표 `public.support_requests` 새 칸 `flex_url text not null default ''`, `summary_text text not null default ''`
  - 표 `public.support_request_details(request_id uuid pk, details jsonb, updated_at timestamptz, updated_by_text text)`
  - 표 `public.support_type_watchers(type_code text, email text, primary key(type_code,email))`
  - 함수 `public.support_create_request(p_request jsonb, p_details jsonb) returns public.support_requests`
  - 함수 `approval_private.support_needs_flex(text) returns boolean`, `approval_private.support_needs_result_file(text) returns boolean`
  - 오류 코드 `SUPPORT_FLEX_REQUIRED`, `SUPPORT_RESULT_TEXT_REQUIRED`, `SUPPORT_DETAILS_INVALID`
  - 이력 `field_code`에 `details`, `flex` 추가
  - 슬랙 대기열 payload에 `summary_text`, `flex_url` 추가

- [ ] **Step 1: 시험 도우미를 새 규칙에 맞게 바꾸기**

`tests/support-db.test.cjs`의 `setup()` 안 `create` 도우미를 아래로 바꾼다(세금계산서 기본값이 Flex 필수가 되므로 링크를 넣는다).

```js
 const create=async(o={})=>(await db.query(`insert into support_requests(type_code,title_text,counterparty_text,due_date,amount_text,flex_url)
  values ($1,$2,'데모거래처','2026-11-30','공급가 1,000,000원',$3) returning *`,[o.type||'tax_invoice',o.title||'데모 11월 계산서',o.flex??'https://flex.team/workflow/demo'])).rows[0];
```

- [ ] **Step 2: 실패하는 시험 쓰기**

`tests/support-db.test.cjs` 끝에 붙인다.

```js
test('Flex 필수 종류는 링크 없이 못 만들고, 형식이 틀리면 막히며, 종류를 바꿀 때도 검사한다',async()=>{
 const {db,login,create}=await setup();
 try{
  await login(1);
  await assert.rejects(()=>create({flex:''}),/SUPPORT_FLEX_REQUIRED/);
  await assert.rejects(()=>create({flex:'https://example.com/x'}),/violates check constraint|SUPPORT_FLEX_REQUIRED/);
  const c=await create({type:'certificate',flex:''});
  assert.equal(c.flex_url,'');
  await assert.rejects(()=>db.query(`update support_requests set type_code='seal' where id=$1`,[c.id]),/SUPPORT_FLEX_REQUIRED/);
  await db.query(`update support_requests set type_code='seal',flex_url='https://flex.team/w/1' where id=$1`,[c.id]);
  // 이 변경 전에 만든 요청(링크 없음)은 종류를 안 바꾸면 고칠 수 있다
  await db.exec('reset role');
  await db.exec(`alter table support_requests disable trigger support_requests_stamp`);
  const old=(await db.query(`insert into support_requests(type_code,title_text,counterparty_text,requester_email) values ('tax_invoice','옛 요청','데모','req@entropymakeup.com') returning id`)).rows[0];
  await db.exec(`alter table support_requests enable trigger support_requests_stamp`);
  await login(1);
  await db.query(`update support_requests set title_text='옛 요청 수정' where id=$1`,[old.id]);
  await assert.rejects(()=>create({type:'business_doc_x',flex:''}),/violates check constraint/);
 }finally{await db.close();}
});

test('완료 조건: 결과 파일 종류는 파일, 나머지는 처리 결과 글',async()=>{
 const {db,login,create,file,setStatus}=await setup();
 try{
  await login(1);const card=await create({type:'card',flex:''});const tax=await create();
  await login(3);
  await assert.rejects(()=>setStatus(card.id,'done'),/SUPPORT_RESULT_TEXT_REQUIRED/);
  assert.equal((await setStatus(card.id,'done',`,result_text='등록 완료'`)).rows[0].status_code,'done');
  await assert.rejects(()=>setStatus(tax.id,'done',`,result_text='글만'`),/SUPPORT_RESULT_FILE_REQUIRED/);
  await file(tax.id,1,'result');
  assert.equal((await setStatus(tax.id,'done')).rows[0].status_code,'done');
  // 글 종류는 완료 중에도 마지막 결과 파일을 지울 수 있다
  await file(card.id,2,'result');
  await db.query(`delete from support_request_files where request_id=$1`,[card.id]);
 }finally{await db.close();}
});

test('만들기 함수: 요청과 상세를 한 번에, 상세가 틀리면 둘 다 없음',async()=>{
 const {db,login}=await setup();
 try{
  await login(1);
  const req={type_code:'certificate',title_text:'사업자등록증',counterparty_text:'데모은행',due_date:'2026-12-20',note_text:'',flex_url:'',summary_text:'사업자등록증 · 국문'};
  const r=(await db.query(`select * from support_create_request($1::jsonb,$2::jsonb)`,[JSON.stringify(req),JSON.stringify({doc_kind:'biz_reg',language:'ko'})])).rows[0];
  assert.equal(r.requester_email,'req@entropymakeup.com');
  assert.equal(r.summary_text,'사업자등록증 · 국문');
  assert.deepEqual((await db.query(`select details from support_request_details where request_id=$1`,[r.id])).rows[0].details,{doc_kind:'biz_reg',language:'ko'});
  const before=(await db.query(`select count(*)::int n from support_requests`)).rows[0].n;
  await assert.rejects(()=>db.query(`select * from support_create_request($1::jsonb,'[1,2]'::jsonb)`,[JSON.stringify(req)]),/SUPPORT_DETAILS_INVALID/);
  await assert.rejects(()=>db.query(`select * from support_create_request($1::jsonb,$2::jsonb)`,[JSON.stringify(req),JSON.stringify({big:'x'.repeat(17000)})]),/SUPPORT_DETAILS_INVALID/);
  assert.equal((await db.query(`select count(*)::int n from support_requests`)).rows[0].n,before);
  await db.exec('set role anon');
  await assert.rejects(()=>db.query(`select * from support_create_request('{}'::jsonb,'{}'::jsonb)`),/permission denied/);
 }finally{await db.close();}
});

test('상세: 요청자·담당자만 읽고, 요청자는 요청 상태에서만 고치며, 이력엔 값이 없다',async()=>{
 const {db,login,setStatus}=await setup();
 try{
  await login(1);
  const req={type_code:'payment',title_text:'용역비 지급',counterparty_text:'데모업체',flex_url:'https://flex.team/w/2',summary_text:''};
  const r=(await db.query(`select * from support_create_request($1::jsonb,$2::jsonb)`,[JSON.stringify(req),JSON.stringify({total_amount:1100000})])).rows[0];
  await db.query(`update support_request_details set details='{"total_amount":2200000}' where request_id=$1`,[r.id]);
  await login(4);
  assert.equal((await db.query(`select * from support_request_details`)).rows.length,0);
  await db.query(`update support_request_details set details='{}' where request_id=$1`,[r.id]); // RLS로 0행
  await login(3);
  assert.equal((await db.query(`select details from support_request_details where request_id=$1`,[r.id])).rows[0].details.total_amount,2200000);
  await setStatus(r.id,'in_progress');
  await login(1);
  const upd=await db.query(`update support_request_details set details='{"total_amount":1}' where request_id=$1 returning *`,[r.id]);
  assert.equal(upd.rows.length,0);
  await login(3);
  const hist=(await db.query(`select field_code,from_text,to_text from support_request_history where request_id=$1 and field_code='details'`,[r.id])).rows;
  assert.ok(hist.length>=1);
  assert.ok(hist.every(h=>!/2200000|1100000/.test(h.from_text+h.to_text)));
 }finally{await db.close();}
});

test('대기열 payload에 공개 요약과 Flex 링크, Flex 링크 변경은 이력에 남는다',async()=>{
 const {db,login,create}=await setup();
 try{
  await login(1);const r=await create();
  await db.query(`update support_requests set flex_url='https://flex.team/w/9' where id=$1`,[r.id]);
  await db.exec('reset role');
  const p=(await db.query(`select payload from support_slack_outbox where request_id=$1 and event_code='created'`,[r.id])).rows[0].payload;
  assert.equal(p.flex_url,'https://flex.team/workflow/demo');
  assert.equal(p.summary_text,'');
  assert.equal((await db.query(`select count(*)::int n from support_request_history where request_id=$1 and field_code='flex'`,[r.id])).rows[0].n,1);
 }finally{await db.close();}
});
```

- [ ] **Step 3: 실패 확인**

Run: `node --test tests/support-db.test.cjs`
Expected: 새 시험 5개 FAIL(`column "flex_url" does not exist` 등). 기존 시험도 `create` 도우미 때문에 FAIL.

- [ ] **Step 4: `sql/support.sql` 고치기**

(a) `create table if not exists public.support_requests` 안 `type_code` 줄을 새 목록으로, `updated_by_text` 줄 뒤에 두 칸을 더한다(새로 설치할 때용).

```sql
 type_code text not null check (type_code in ('tax_invoice','purchase_confirm','certificate','business_doc','seal','payment','card','banking','deposit_check','account','etc')),
```
```sql
 updated_by_text text not null default '',
 flex_url text not null default '' check (length(flex_url) <= 500 and (flex_url = '' or flex_url ~ '^https://flex\.team/')),
 summary_text text not null default '' check (length(summary_text) <= 200)
```

(b) `support_request_history` 정의의 `field_code` 목록에 `'details','flex'`를 더한다.

(c) `create index if not exists support_requests_requester_idx ...` 줄 바로 뒤에 이미 있는 DB를 위한 변경을 넣는다.

```sql
-- 이미 설치된 DB: 새 칸·종류·이력 종류를 더한다(다시 실행해도 안전).
alter table public.support_requests add column if not exists flex_url text not null default '';
alter table public.support_requests add column if not exists summary_text text not null default '';
alter table public.support_requests drop constraint if exists support_requests_type_code_check;
alter table public.support_requests add constraint support_requests_type_code_check
 check (type_code in ('tax_invoice','purchase_confirm','certificate','business_doc','seal','payment','card','banking','deposit_check','account','etc'));
alter table public.support_requests drop constraint if exists support_requests_flex_url_check;
alter table public.support_requests add constraint support_requests_flex_url_check
 check (length(flex_url) <= 500 and (flex_url = '' or flex_url ~ '^https://flex\.team/'));
alter table public.support_requests drop constraint if exists support_requests_summary_text_check;
alter table public.support_requests add constraint support_requests_summary_text_check check (length(summary_text) <= 200);
```

`support_request_history` 정의 뒤에:

```sql
alter table public.support_request_history drop constraint if exists support_request_history_field_code_check;
alter table public.support_request_history add constraint support_request_history_field_code_check
 check (field_code in ('created','status','due_date','result','invoice','details','flex'));

-- 종류별 상세(비공개: 요청자·담당자만). 키·값 검사는 화면(support-model.js FIELDS)이 한다.
create table if not exists public.support_request_details (
 request_id uuid primary key references public.support_requests(id) on delete cascade,
 details jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now(),
 updated_by_text text not null default ''
);

-- 종류별로 새 요청 때 함께 멘션할 사람(예: 날인·지출·결제카드 → 대표). 실제 값은 운영 SQL로만 넣는다.
create table if not exists public.support_type_watchers (
 type_code text not null,
 email text not null check (email ~ '^[a-z0-9._%+-]+@entropymakeup\.com$'),
 primary key (type_code, email)
);
```

(d) `support_transition_ok` 함수 뒤에 종류 규칙 함수 두 개:

```sql
create or replace function approval_private.support_needs_flex(p_type text) returns boolean
language sql immutable set search_path='' as $$ select p_type in ('tax_invoice','purchase_confirm','seal','payment'); $$;
create or replace function approval_private.support_needs_result_file(p_type text) returns boolean
language sql immutable set search_path='' as $$ select p_type in ('tax_invoice','purchase_confirm','certificate','business_doc','seal','payment'); $$;
```

(e) `support_requests_stamp()`를 고친다.
- 맨 위 정리 줄에 `new.flex_url := btrim(coalesce(new.flex_url,'')); new.summary_text := btrim(coalesce(new.summary_text,''));` 추가
- INSERT 분기 `return new;` 바로 앞에:
```sql
  if approval_private.support_needs_flex(new.type_code) and new.flex_url = '' then raise exception 'SUPPORT_FLEX_REQUIRED'; end if;
```
- `summary_changed := ...` 두 줄을 아래로 바꾼다(Flex·요약도 요약 수정으로 본다):
```sql
 summary_changed := (new.type_code,new.title_text,new.counterparty_text,new.due_date,new.amount_text,new.issue_date,new.note_text,new.invoice_id,new.flex_url,new.summary_text)
  is distinct from (old.type_code,old.title_text,old.counterparty_text,old.due_date,old.amount_text,old.issue_date,old.note_text,old.invoice_id,old.flex_url,old.summary_text);
```
- `if old.status_code = 'done' and summary_changed ...` 줄 뒤에:
```sql
 if new.type_code is distinct from old.type_code and approval_private.support_needs_flex(new.type_code) and new.flex_url = '' then
  raise exception 'SUPPORT_FLEX_REQUIRED';
 end if;
```
- `if new.status_code = 'done' then` 안의 파일 검사를 종류별로 바꾼다:
```sql
  if new.status_code = 'done' then
   if approval_private.support_needs_result_file(new.type_code) then
    if not exists(select 1 from public.support_request_files f where f.request_id=new.id and f.kind_code='result') then
     raise exception 'SUPPORT_RESULT_FILE_REQUIRED';
    end if;
   elsif new.result_text = '' then
    raise exception 'SUPPORT_RESULT_TEXT_REQUIRED';
   end if;
   new.done_at := now();
```

(f) `support_requests_log()`를 고친다.
- UPDATE 분기 `invoice_id` 이력 뒤에:
```sql
  if new.flex_url is distinct from old.flex_url then
   insert into public.support_request_history(request_id,field_code,from_text,to_text,changed_by_text) values (new.id,'flex',old.flex_url,new.flex_url,actor);
  end if;
```
- 대기열 payload `jsonb_build_object(...)`에 `'summary_text',new.summary_text,'flex_url',new.flex_url` 추가.

(g) `support_files_guard()`의 조건을 결과 파일 종류일 때만으로:
```sql
 if old.kind_code = 'result' and exists(select 1 from public.support_requests r where r.id=old.request_id and r.status_code='done'
      and approval_private.support_needs_result_file(r.type_code))
```

(h) `support_comments_stamp` 트리거 정의 뒤에 상세 트리거와 만들기 함수:

```sql
-- 상세: 객체·크기 검사, 수정자 기록, 이력은 값 없이 "상세 수정"만(이력은 전사 공개).
create or replace function approval_private.support_details_stamp() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor text := coalesce((select approval_private.current_email()), 'system'); st text;
begin
 if jsonb_typeof(new.details) is distinct from 'object' or octet_length(new.details::text) > 16384 then
  raise exception 'SUPPORT_DETAILS_INVALID';
 end if;
 select status_code into st from public.support_requests where id=new.request_id;
 if st in ('done','canceled') and (select auth.uid()) is not null then raise exception 'SUPPORT_CLOSED'; end if;
 new.updated_at := now();
 new.updated_by_text := actor;
 if tg_op = 'UPDATE' then
  new.request_id := old.request_id;
  if new.details is distinct from old.details then
   insert into public.support_request_history(request_id,field_code,to_text,changed_by_text) values (new.request_id,'details','상세 수정',actor);
  end if;
 end if;
 return new;
end $$;
drop trigger if exists support_details_stamp on public.support_request_details;
create trigger support_details_stamp before insert or update on public.support_request_details for each row execute function approval_private.support_details_stamp();

-- 요청과 상세를 한 트랜잭션에. 호출자 권한(RLS)으로 실행한다.
create or replace function public.support_create_request(p_request jsonb, p_details jsonb) returns public.support_requests
language plpgsql security invoker set search_path='' as $$
declare r public.support_requests;
begin
 if jsonb_typeof(p_details) is distinct from 'object' or octet_length(p_details::text) > 16384 then
  raise exception 'SUPPORT_DETAILS_INVALID';
 end if;
 insert into public.support_requests(type_code,title_text,counterparty_text,due_date,amount_text,issue_date,note_text,invoice_id,flex_url,summary_text)
 values (p_request->>'type_code', coalesce(p_request->>'title_text',''), coalesce(p_request->>'counterparty_text',''),
  nullif(p_request->>'due_date','')::date, coalesce(p_request->>'amount_text',''), nullif(p_request->>'issue_date','')::date,
  coalesce(p_request->>'note_text',''), nullif(p_request->>'invoice_id','')::uuid, coalesce(p_request->>'flex_url',''), coalesce(p_request->>'summary_text',''))
 returning * into r;
 insert into public.support_request_details(request_id,details) values (r.id,p_details);
 return r;
end $$;
```

(i) 권한 부분.
- `revoke all on function approval_private.support_is_handler(),...` 줄 뒤에:
```sql
revoke all on function approval_private.support_details_stamp() from public,anon,authenticated;
revoke all on function approval_private.support_needs_flex(text),approval_private.support_needs_result_file(text) from public,anon;
grant execute on function approval_private.support_needs_flex(text),approval_private.support_needs_result_file(text) to authenticated;
revoke all on function public.support_create_request(jsonb,jsonb) from public,anon;
grant execute on function public.support_create_request(jsonb,jsonb) to authenticated;
```
- RLS 켜기·권한 목록에 새 표 두 개를 더한다:
```sql
alter table public.support_request_details enable row level security;
alter table public.support_type_watchers enable row level security;
revoke all on public.support_request_details,public.support_type_watchers from public,anon,authenticated;
grant select,insert,update on public.support_request_details to authenticated;
grant select on public.support_type_watchers to authenticated;
```
- 정책(`commit;` 바로 앞):
```sql
drop policy if exists support_details_read on public.support_request_details;
create policy support_details_read on public.support_request_details for select to authenticated using ((select approval_private.support_can_see_files(request_id)));
-- 넣기·고치기: 담당자는 완료·취소 전, 요청자는 "요청" 상태일 때만
drop policy if exists support_details_insert on public.support_request_details;
create policy support_details_insert on public.support_request_details for insert to authenticated with check (exists(
 select 1 from public.support_requests q where q.id=request_id and (select approval_private.is_company_member()) and (
  ((select approval_private.support_is_handler()) and q.status_code not in ('done','canceled'))
  or (q.requester_email=(select approval_private.current_email()) and q.status_code='requested'))));
drop policy if exists support_details_update on public.support_request_details;
create policy support_details_update on public.support_request_details for update to authenticated
 using (exists(select 1 from public.support_requests q where q.id=request_id and (select approval_private.is_company_member()) and (
  ((select approval_private.support_is_handler()) and q.status_code not in ('done','canceled'))
  or (q.requester_email=(select approval_private.current_email()) and q.status_code='requested'))))
 with check ((select approval_private.support_can_see_files(request_id)));
drop policy if exists support_watchers_read on public.support_type_watchers;
create policy support_watchers_read on public.support_type_watchers for select to authenticated using ((select approval_private.is_company_member()));
```

- [ ] **Step 5: 시험 통과 확인**

Run: `node --test tests/support-db.test.cjs`
Expected: 전부 PASS. 실패하면 오류 문구로 위 (a)~(i) 중 빠진 곳을 찾는다. 기존 시험 `이력과 슬랙 대기열은 트리거가 남긴다`가 payload를 `deepEqual`로 비교하면 `summary_text:''`,`flex_url:'https://flex.team/workflow/demo'`를 기대값에 더한다.

- [ ] **Step 6: 커밋**

```bash
git add sql/support.sql tests/support-db.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 DB: 종류 9개·Flex 필수·종류별 완료 조건·비공개 상세 표·만들기 함수

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: 슬랙 — 종류 이름표, 요약·Flex·함께 알릴 사람, 완료 문구

**Files:**
- Modify: `sql/support-slack.sql`
- Test: `tests/support-db.test.cjs` (슬랙 시험 추가)

**Interfaces:**
- Consumes: Task 1의 payload 키 `summary_text`, `flex_url`, 표 `support_type_watchers`, 함수 `approval_private.support_needs_result_file(text)`
- Produces: `approval_private.support_slack_text(uuid,text,jsonb)` 새 문구

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/support-db.test.cjs` 끝)

```js
test('슬랙: 새 종류 이름, 요약·Flex 줄, 종류별 함께 알릴 사람, 글 종류 완료 문구',async()=>{
 const {db,login,create,setStatus}=await setup({slack:true});
 try{
  await db.exec(`insert into vault.decrypted_secrets values ('support_slack_channel','CSUP0001');
   insert into logistics_people(email,display_name,slack_user_id) values ('boss@entropymakeup.com','가짜 대표','UBOS0001');
   insert into support_type_watchers values ('seal','boss@entropymakeup.com');`);
  await login(1);
  const s=(await db.query(`select * from support_create_request($1::jsonb,'{}'::jsonb)`,[JSON.stringify({type_code:'seal',title_text:'데모 계약 날인',counterparty_text:'데모사',flex_url:'https://flex.team/w/7',summary_text:'데모 계약서 · 전자서명'})])).rows[0];
  const c=await create({type:'card',flex:''});
  await db.exec('reset role');
  await db.query('select approval_private.support_slack_flush()');
  const texts=(await db.query(`select body->>'text' t from net.calls order by id`)).rows.map(r=>r.t);
  const seal=texts.find(t=>t.includes('데모 계약 날인'));
  assert.match(seal,/^\*\[계약서·위임장 날인\]/);
  assert.match(seal,/데모 계약서 · 전자서명/);
  assert.match(seal,/<https:\/\/flex\.team\/w\/7\|Flex 문서>/);
  assert.match(seal,/<@UHND0001> <@UBOS0001>/);
  const card=texts.find(t=>t.includes('데모 11월 계산서'));
  assert.match(card,/^\*\[결제카드·구독\]/);
  assert.doesNotMatch(card,/UBOS0001/);
  // 원글 보냄 처리 후 완료 글
  await db.exec(`insert into net._http_response(id,status_code,content) select id,200,'{"ok":true,"ts":"1.'||id||'"}' from net.calls`);
  await db.query('select approval_private.support_slack_flush()');
  await login(3);await setStatus(c.id,'done',`,result_text='등록 완료'`);
  await db.exec('reset role');
  await db.query('select approval_private.support_slack_flush()');
  const last=(await db.query(`select body->>'text' t from net.calls order by id desc limit 1`)).rows[0].t;
  assert.match(last,/^완료 · 등록 완료/);
  assert.doesNotMatch(last,/발급본/);
 }finally{await db.close();}
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/support-db.test.cjs`
Expected: 새 시험 FAIL(`[기타]` 표시, Flex 줄 없음).

- [ ] **Step 3: `sql/support-slack.sql`의 `support_slack_text` 바꾸기**

`create or replace function approval_private.support_slack_text ... end $$;` 전체를 아래로 바꾼다.

```sql
create or replace function approval_private.support_slack_text(p_request uuid, p_event text, p_payload jsonb) returns text
language plpgsql stable security definer set search_path='' as $$
declare
 v_code text := p_payload->>'type_code';
 v_type text := case v_code when 'tax_invoice' then '세금계산서' when 'purchase_confirm' then '구매확인서'
  when 'certificate' then '증명서·회사 서류' when 'business_doc' then '사업자 서류' when 'seal' then '계약서·위임장 날인'
  when 'payment' then '지출·대금 지급' when 'card' then '결제카드·구독' when 'banking' then '계좌·해외송금·외담대'
  when 'deposit_check' then '입금·정산 확인' when 'account' then '계정·도메인·권한' else '기타' end;
 v_due text := coalesce(to_char((p_payload->>'due_date')::date,'FMMM/FMDD'),'미정');
 v_title text := approval_private.logistics_slack_escape(p_payload->>'title_text');
 v_cp text := approval_private.logistics_slack_escape(p_payload->>'counterparty_text');
 v_sum text := approval_private.logistics_slack_escape(coalesce(p_payload->>'summary_text',''));
 v_flex text := coalesce(p_payload->>'flex_url','');
 v_req text := approval_private.support_slack_who(p_payload->>'requester_email');
 v_link text := '<https://entropymakeup-official.github.io/entropysales/support.html?id='||p_request::text||'|요청 상세 보기>';
 v_handlers text; v_watchers text; v_res text := coalesce(p_payload->>'result_text','');
begin
 if p_event = 'created' then
  select string_agg(approval_private.support_slack_who(h.email), ' ' order by h.email) into v_handlers from public.support_handlers h where h.is_active and h.mention_on_new;
  select string_agg(approval_private.support_slack_who(w.email), ' ' order by w.email) into v_watchers from public.support_type_watchers w
   where w.type_code=v_code and not exists(select 1 from public.support_handlers h where h.email=w.email and h.is_active and h.mention_on_new);
  return format(E'*[%s] %s*\n%s · 기한 %s%s%s\n요청 %s → %s\n%s', v_type, v_title, v_cp, v_due,
   case when v_sum<>'' then E'\n'||v_sum else '' end,
   case when v_flex ~ '^https://flex\.team/' then E'\n<'||v_flex||'|Flex 문서>' else '' end,
   v_req, concat_ws(' ', coalesce(v_handlers,'경영지원 담당'), v_watchers), v_link);
 elsif p_event = 'done' then
  if approval_private.support_needs_result_file(v_code) then
   return format(E'완료%s · 발급본은 상세에서 확인해 주세요\n%s\n%s',
    case when v_res<>'' then ' · '||approval_private.logistics_slack_escape(v_res) else '' end, v_req, v_link);
  end if;
  return format(E'완료 · %s\n%s\n%s', approval_private.logistics_slack_escape(v_res), v_req, v_link);
 elsif p_event = 'on_hold' then
  return format(E'보류: %s\n%s', approval_private.logistics_slack_escape(p_payload->>'status_note_text'), v_req);
 elsif p_event = 'canceled' then
  return format(E'취소: *[%s] %s*%s\n%s', v_type, v_title,
   case when coalesce(p_payload->>'status_note_text','')<>'' then ' · '||approval_private.logistics_slack_escape(p_payload->>'status_note_text') else '' end, v_req);
 else
  return format(E'완료를 되돌려 처리중으로 바꿈: %s\n%s', approval_private.logistics_slack_escape(p_payload->>'status_note_text'), v_req);
 end if;
end $$;
```

Flex 링크는 형식 검사(`^https://flex\.team/`)를 통과한 값만 쓰고, 테이블 제약이 `|`·`>` 같은 슬랙 특수문자를 막지는 않으므로 추가로 `v_flex !~ '[<>|\s]'` 조건을 위 `case`에 함께 둔다:

```sql
   case when v_flex ~ '^https://flex\.team/' and v_flex !~ '[<>|[:space:]]' then E'\n<'||v_flex||'|Flex 문서>' else '' end,
```

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/support-db.test.cjs`
Expected: 전부 PASS. 기존 슬랙 시험이 `*[세금계산서 발행]`을 기대하면 `*[세금계산서]`로 바꾼다.

- [ ] **Step 5: 커밋**

```bash
git add sql/support-slack.sql tests/support-db.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 슬랙: 새 종류 이름, 공개 요약·Flex 링크, 종류별 함께 알릴 사람, 글 종류 완료 문구

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: 모델 — 종류·칸 정의·검사·요약·계산

**Files:**
- Modify: `support-model.js`
- Test: `tests/support-ui.test.cjs`

**Interfaces:**
- Produces (모두 `SupportModel`에서 내보냄):
  - `TYPES` (새 요청 창에서 고를 종류 10개, `business_doc` 없음), `TYPE_LABELS` (`TYPES` + `business_doc:'사업자 서류'`)
  - `FLEX_TYPES: string[]`, `RESULT_FILE_TYPES: string[]`
  - `FIELDS: {[type]: Field[]}`, `COMMON_FIELDS: Field[]`; `Field={key,label,kind,options?,req?,show?,public?,max?,hint?}` — `kind`는 `'text'|'textarea'|'date'|'select'|'money'|'check'|'orders'|'email'`, `req`/`show`는 `true` 또는 `(details,draft)=>boolean`
  - `needsFlex(type, details) → boolean`
  - `visibleFields(type, details, draft) → Field[]` (공통 + 종류별, `show` 반영)
  - `validateDetails(type, details, draft, {nowMs, fileCount}) → string[]`
  - `validateDraft(d, opts?) → string[]` — `opts.create`이면 Flex·상세·급한 이유까지 검사
  - `summaryFor(type, details) → string`
  - `splitVat(total) → {supply, vat}`
  - `paidTotal(items) → number`
  - `flexCopyText(details, invoices) → string`
  - `passwordHit(texts: string[]) → boolean`
  - `needsResultFile(type) → boolean`
  - `checkTransition({...,type, resultFiles})` — 글 종류는 `result_text` 검사
  - `toInsertRow(d)` — `flex_url`,`summary_text` 포함
  - 오류 문구 `ERRORS.SUPPORT_FLEX_REQUIRED`, `SUPPORT_RESULT_TEXT_REQUIRED`, `SUPPORT_DETAILS_INVALID`

- [ ] **Step 1: 실패하는 시험 쓰기**

`tests/support-ui.test.cjs`의 `draft`·`base` 아래에 붙이고, 새 시험을 더한다.

```js
const taxDetails={issue_kind:'normal',tax_kind:'zero',partner_kind:'existing',sales_kind:'delivery',biz_no:'000-00-00000',written_date:'2026-11-30',
 supply_amount:1000000,vat_amount:0,total_amount:1000000,pc_pending:true};

test('모델: 종류 목록과 Flex·완료 규칙',()=>{
 assert.equal(Object.keys(M.TYPES).length,10);
 assert.equal('business_doc' in M.TYPES,false);
 assert.equal(M.TYPE_LABELS.business_doc,'사업자 서류');
 assert.equal(M.needsFlex('tax_invoice',{}),true);
 assert.equal(M.needsFlex('card',{}),false);
 assert.equal(M.needsFlex('etc',{sub_kind:'purchase_trip'}),true);
 assert.equal(M.needsFlex('etc',{sub_kind:'grant'}),false);
 assert.equal(M.needsResultFile('card'),false);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'card',fields:{result_text:''}}).reason,M.errorMessage('SUPPORT_RESULT_TEXT_REQUIRED'));
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'card',fields:{result_text:'등록함'}}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'tax_invoice',resultFiles:0}).ok,false);
});

test('모델: 새 요청 검사 — Flex, 종류별 필수, 조건부 필수, 급한 이유',()=>{
 const NOWMS=Date.UTC(2026,11,1,1);
 const ok={type_code:'tax_invoice',title_text:'데모 11월',counterparty_text:'데모거래처',due_date:'2026-12-10',flex_url:'https://flex.team/w/1',details:taxDetails};
 assert.deepEqual(M.validateDraft(ok,{create:true,nowMs:NOWMS}),[]);
 assert.match(M.validateDraft({...ok,flex_url:''},{create:true,nowMs:NOWMS}).join(),/Flex/);
 assert.match(M.validateDraft({...ok,flex_url:'https://example.com'},{create:true,nowMs:NOWMS}).join(),/flex\.team/);
 assert.match(M.validateDraft({...ok,details:{...taxDetails,pc_pending:false}},{create:true,nowMs:NOWMS}).join(),/구매확인서 번호/);
 assert.match(M.validateDraft({...ok,details:{...taxDetails,issue_kind:'amend'}},{create:true,nowMs:NOWMS}).join(),/원본 승인번호/);
 assert.match(M.validateDraft({...ok,due_date:'2026-12-03'},{create:true,nowMs:NOWMS}).join(),/급한 이유/);
 assert.deepEqual(M.validateDraft({...ok,due_date:'2026-12-03',details:{...taxDetails,urgent_reason:'거래처 마감'}},{create:true,nowMs:NOWMS}),[]);
 const seal={type_code:'seal',title_text:'데모 날인',counterparty_text:'데모사',flex_url:'https://flex.team/w/2',
  details:{doc_name:'데모 계약서',seal_method:'physical',reviewed:true,reviewer:'데모 검토자'}};
 assert.match(M.validateDraft(seal,{create:true,nowMs:NOWMS,fileCount:0}).join(),/계약서 파일/);
 assert.deepEqual(M.validateDraft(seal,{create:true,nowMs:NOWMS,fileCount:1}),[]);
 assert.match(M.validateDraft({...seal,details:{...seal.details,reviewed:false}},{create:true,nowMs:NOWMS,fileCount:1}).join(),/내부 검토/);
 // 수정(create 아님)은 상세 필수 검사를 하지 않는다(이전 요청 보호)
 assert.deepEqual(M.validateDraft({type_code:'tax_invoice',title_text:'옛 요청',counterparty_text:'데모'}),[]);
 for(const t of Object.keys(M.TYPES))for(const f of M.visibleFields(t,{},{}))assert.ok(f.key&&f.label&&f.kind,`${t}.${f.key}`);
});

test('모델: 공개 요약은 금액·사업자번호를 빼고, 부가세 나누기·주문 합계·Flex 복사 글',()=>{
 const s=M.summaryFor('tax_invoice',taxDetails);
 assert.match(s,/정발행 · 영세 · 작성 11\/30/);
 assert.doesNotMatch(s,/1,000,000|1000000|000-00/);
 assert.ok(M.summaryFor('payment',{payee:'데모업체',total_amount:5000000}).length<=200);
 assert.doesNotMatch(M.summaryFor('payment',{payee:'데모업체',total_amount:5000000}),/5,000,000|5000000/);
 assert.deepEqual(M.splitVat(2200000),{supply:2000000,vat:200000});
 assert.deepEqual(M.splitVat(657475),{supply:597704,vat:59771});
 assert.equal(M.paidTotal([{sales_type:'Paid',qty:2,price:100},{sales_type:'Lost',qty:1,price:999},{sales_type:'Paid',qty:1,price:5,amount_override:50}]),250);
 const copy=M.flexCopyText({...taxDetails,invoice_ids:['i1']},[{id:'i1',no:'DM_1'}]);
 const order=['작성일자','발행일자','거래처 구분','매출 구분','과세 구분','공급가액','세액','합계','포함 주문'].map(k=>copy.indexOf(k));
 assert.ok(order.every(i=>i>=0)&&order.every((v,i,a)=>!i||a[i-1]<v),copy);
 assert.match(copy,/익월 10일까지/);
 assert.equal(M.passwordHit(['로그인 비번 1234']),true);
 assert.equal(M.passwordHit(['pw: abc']),true);
 assert.equal(M.passwordHit(['Password=abc']),true);
 assert.equal(M.passwordHit(['보관 위치: 1Password 금고']),false);
});
```

`1Password`는 서비스 이름이라 걸리면 안 된다(`passwordHit`는 `password` 뒤에 `:`/`=` 또는 공백+값이 올 때만, 그리고 `비번`·`비밀번호` 단어).

기존 시험 `'모델: 전환·완료 조건·...'`의 `M.checkTransition({isHandler:true,from:'in_progress',to:'done',resultFiles:0})`는 `type` 없이 부르므로 기본을 결과 파일 종류로 본다(아래 구현).

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: 새 시험 FAIL(`M.TYPE_LABELS` 없음 등).

- [ ] **Step 3: `support-model.js` 구현**

(a) 상수 바꾸기 — 5번째 줄 `const TYPES=...`를 아래로:

```js
const TYPES={tax_invoice:'세금계산서',purchase_confirm:'구매확인서',certificate:'증명서·회사 서류',seal:'계약서·위임장 날인',payment:'지출·대금 지급',
 card:'결제카드·구독',banking:'계좌·해외송금·외담대',deposit_check:'입금·정산 확인',account:'계정·도메인·권한',etc:'기타'};
// 화면 표시용. 사업자 서류는 증명서로 합쳤지만 옛 요청 이름은 남긴다.
const TYPE_LABELS={...TYPES,business_doc:'사업자 서류'};
const FLEX_TYPES=['tax_invoice','purchase_confirm','seal','payment'];
const RESULT_FILE_TYPES=['tax_invoice','purchase_confirm','certificate','business_doc','seal','payment'];
const FLEX_RE=/^https:\/\/flex\.team\//;
```

`LIMITS`에 `flex:500,summary:200,details:16384` 추가. `ERRORS`에:

```js
 SUPPORT_FLEX_REQUIRED:'이 종류는 Flex 문서 링크가 있어야 올릴 수 있어요. Flex에 먼저 상신해 주세요.',
 SUPPORT_RESULT_TEXT_REQUIRED:'완료하려면 처리 결과를 적어 주세요.',
 SUPPORT_DETAILS_INVALID:'상세 내용을 저장할 수 없어요. 너무 길거나 형식이 맞지 않아요.',
```

`SUPPORT_RESULT_FILE_REQUIRED` 문구는 그대로.

(b) 칸 정의 — `TRANSITIONS` 줄 아래에:

```js
const yes=()=>true;
const o=(...pairs)=>Object.fromEntries(pairs);
const COMMON_FIELDS=[
 {key:'purpose',label:'용도·제출처',kind:'text',max:200,req:(d,dr)=>dr.type_code==='certificate'},
 {key:'urgent_reason',label:'급한 이유',kind:'text',max:200,hint:'기한이 3일 이내면 필수',req:(d,dr,ctx)=>isUrgent(dr.due_date,ctx?.nowMs)}
];
const ORDERS={key:'invoice_ids',label:'관련 주문',kind:'orders'};
const FIELDS={
 tax_invoice:[
  {key:'issue_kind',label:'발행 구분',kind:'select',options:o(['normal','정발행'],['amend','수정'],['reverse','역발행']),req:yes,public:true},
  {key:'tax_kind',label:'과세 구분',kind:'select',options:o(['taxable','과세'],['zero','영세']),req:yes,public:true},
  {key:'partner_kind',label:'거래처 구분',kind:'select',options:o(['new','신규'],['existing','기존']),req:yes},
  {key:'sales_kind',label:'매출 구분',kind:'select',options:o(['delivery','납품'],['groupbuy','공동구매']),req:yes},
  {key:'biz_no',label:'사업자번호',kind:'text',max:20,req:yes},
  {key:'written_date',label:'작성일자',kind:'date',req:yes,public:true,hint:'공급한 날 또는 공급한 달의 말일'},
  {key:'issue_date',label:'발행일자',kind:'date',hint:'비우면 익월 10일까지'},
  {...ORDERS,label:'포함 주문'},
  {key:'supply_amount',label:'공급가액',kind:'money',req:yes},
  {key:'vat_amount',label:'세액',kind:'money',req:yes},
  {key:'total_amount',label:'합계',kind:'money',req:yes},
  {key:'amount_basis',label:'금액 근거',kind:'text',max:200,hint:'자동 계산과 다르면 적어 주세요(예: 거래처 마감내역 줄별 합계)'},
  {key:'pc_no',label:'구매확인서 번호',kind:'text',max:100,show:d=>d.tax_kind==='zero'},
  {key:'pc_pending',label:'구매확인서 발급 예정',kind:'check',show:d=>d.tax_kind==='zero'},
  {key:'orig_approval_no',label:'원본 승인번호',kind:'text',max:40,show:d=>d.issue_kind==='amend',req:d=>d.issue_kind==='amend'},
  {key:'amend_reason',label:'수정 사유',kind:'text',max:200,show:d=>d.issue_kind==='amend',req:d=>d.issue_kind==='amend'},
  {key:'recv_email',label:'받는 이메일',kind:'email',max:120}],
 purchase_confirm:[
  {key:'direction',label:'방향',kind:'select',options:o(['receive','거래처에게 받기'],['issue','우리가 공급사에 발급']),req:yes,public:true},
  {key:'items_text',label:'품목·수량',kind:'textarea',max:1000,req:yes},
  {key:'amount',label:'금액',kind:'money',req:yes},
  {key:'currency',label:'통화',kind:'select',options:o(['KRW','KRW'],['USD','USD'],['JPY','JPY'],['CNY','CNY'],['EUR','EUR']),req:yes},
  {key:'supply_date',label:'공급일',kind:'date',req:yes,public:true},
  {key:'basis_doc',label:'근거 서류(PO·오퍼)',kind:'text',max:200},
  ORDERS],
 certificate:[
  {key:'doc_kind',label:'서류 종류',kind:'select',options:o(['biz_reg','사업자등록증'],['corp_reg','법인등기부'],['seal_cert','인감증명'],['sme_cert','중소기업확인서'],['bank_stmt','은행 잔액·거래내역'],['export_record','수출실적·UNI-PASS'],['other','기타']),req:yes,public:true},
  {key:'language',label:'언어',kind:'select',options:o(['ko','국문'],['en','영문']),req:yes,public:true},
  {key:'original',label:'원본·사본',kind:'select',options:o(['copy','사본(PDF)'],['original','원본']),req:yes},
  {key:'copies',label:'부수',kind:'text',max:20},
  {key:'validity',label:'유효기간 조건',kind:'text',max:100,hint:'예: 3개월 이내 발급본'},
  {key:'period',label:'조회 기간',kind:'text',max:100,hint:'거래내역·수출실적일 때'}],
 seal:[
  {key:'doc_name',label:'문서명',kind:'text',max:120,req:yes,public:true},
  {key:'seal_method',label:'날인 방식',kind:'select',options:o(['e_sign','전자서명'],['physical','실물 날인'],['seal_cert','인감증명 첨부']),req:yes,public:true},
  {key:'sign_account',label:'전자계약이 온 메일 계정',kind:'text',max:120},
  {key:'reviewed',label:'내부 검토 완료',kind:'check',req:yes},
  {key:'reviewer',label:'검토자',kind:'text',max:40,req:yes},
  {key:'sign_due',label:'서명 기한',kind:'date'}],
 payment:[
  {key:'payee',label:'지급처',kind:'text',max:120,req:yes},
  {key:'supply_amount',label:'공급가',kind:'money',req:yes},
  {key:'vat_amount',label:'VAT',kind:'money',req:yes},
  {key:'total_amount',label:'합계',kind:'money',req:yes},
  {key:'pay_date',label:'지급 희망일',kind:'date',req:yes},
  {key:'reason',label:'사유',kind:'textarea',max:500,req:yes},
  {key:'proof_kind',label:'증빙 종류',kind:'select',options:o(['tax_invoice','세금계산서'],['bill','청구서'],['statement','명세서']),req:yes,hint:'계좌는 증빙 파일로 첨부해 주세요'}],
 card:[
  {key:'service',label:'서비스명',kind:'text',max:80,req:yes,public:true},
  {key:'action',label:'작업',kind:'select',options:o(['register','신규 등록'],['change','변경'],['cancel','해지'],['error','결제 오류']),req:yes,public:true},
  {key:'service_url',label:'서비스 주소',kind:'text',max:300},
  {key:'accounts',label:'등록할 계정 전부',kind:'textarea',max:500,req:yes,hint:'나중에 추가 요청이 생기지 않게 모두 적어 주세요'},
  {key:'limit_text',label:'월 예상 금액·한도',kind:'text',max:100},
  {key:'start_date',label:'사용 시작일',kind:'date'}],
 banking:[
  {key:'action',label:'작업',kind:'select',options:o(['account_info','계좌정보 요청'],['remit','해외송금'],['factoring','외담대 설정'],['change','계좌 변경']),req:yes,public:true},
  {key:'currency',label:'통화',kind:'select',options:o(['KRW','KRW'],['USD','USD'],['JPY','JPY'],['CNY','CNY'],['EUR','EUR']),req:yes,public:true},
  {key:'amount',label:'금액',kind:'money',show:d=>d.action==='remit',req:d=>d.action==='remit'},
  {key:'bank',label:'은행 지정',kind:'text',max:60},
  {key:'linked_biz_no',label:'연결 사업자번호',kind:'text',max:20,show:d=>d.action==='factoring',req:d=>d.action==='factoring'}],
 deposit_check:[
  {key:'deposit_date',label:'입금일',kind:'date',req:yes,public:true},
  {key:'amount',label:'금액',kind:'money',req:yes},
  {key:'account_hint',label:'입금 계좌(은행·끝 4자리)',kind:'text',max:40},
  {key:'check_point',label:'확인할 내용',kind:'select',options:o(['nature','입금 성격'],['account_class','계정 분류'],['receivable','미수']),req:yes},
  ORDERS],
 account:[
  {key:'service',label:'서비스',kind:'text',max:80,req:yes,public:true},
  {key:'action',label:'작업',kind:'select',options:o(['create','계정 생성'],['transfer','권한 이관'],['domain','도메인'],['phone','전화번호 개통']),req:yes,public:true},
  {key:'target',label:'대상 계정·명의',kind:'text',max:120,req:yes},
  {key:'admin_account',label:'관리자 계정',kind:'text',max:120},
  {key:'reason',label:'사유',kind:'textarea',max:500,req:yes}],
 etc:[
  {key:'sub_kind',label:'세부 구분',kind:'select',options:o(['purchase_trip','구매·출장'],['grant','지원사업'],['other','기타']),req:yes,public:true},
  {key:'content',label:'내용',kind:'textarea',max:1000,req:yes}]
};
FIELDS.business_doc=FIELDS.certificate;
```

(c) 함수들 — `needsNote` 줄 아래에:

```js
function isUrgent(due,nowMs){
 if(!isDate(due)||!Number.isFinite(nowMs))return false;
 const today=kstToday(nowMs),[y,m,d]=today.split('-').map(Number);
 const limit=new Date(Date.UTC(y,m-1,d+3)).toISOString().slice(0,10);
 return due<=limit;
}
const needsFlex=(type,details)=>FLEX_TYPES.includes(type)||(type==='etc'&&details?.sub_kind==='purchase_trip');
const needsResultFile=type=>type==null||RESULT_FILE_TYPES.includes(type);
const call=(v,...a)=>typeof v==='function'?Boolean(v(...a)):Boolean(v);
function visibleFields(type,details,draft){
 const d=details||{},dr={...(draft||{}),type_code:type};
 return [...COMMON_FIELDS,...(FIELDS[type]||[])].filter(f=>!f.show||call(f.show,d,dr));
}
const money=v=>{const n=Number(String(v??'').replace(/[,\s원]/g,''));return String(v??'').trim()!==''&&Number.isFinite(n)?n:null;};
const blank=(f,v)=>f.kind==='check'?v!==true:f.kind==='orders'?!(Array.isArray(v)&&v.length):f.kind==='money'?money(v)==null:!trim(v);
function validateDetails(type,details,draft,{nowMs,fileCount=0}={}){
 const d=details||{},dr={...(draft||{}),type_code:type},e=[];
 for(const f of visibleFields(type,d,dr)){
  const v=d[f.key];
  if(call(f.req,d,dr,{nowMs})&&blank(f,v)){
   e.push(f.key==='reviewed'?'날인 전에 내부 검토를 마쳐 주세요(내부 검토 완료 체크).':f.key==='urgent_reason'?'기한이 3일 이내예요. 급한 이유를 적어 주세요.':`${f.label}을(를) 입력해 주세요.`);
   continue;
  }
  if(f.kind==='money'&&trim(v)!==''&&(money(v)==null||money(v)<0))e.push(`${f.label}은(는) 0 이상 숫자로 적어 주세요.`);
  if(f.kind==='date'&&trim(v)&&!isDate(v))e.push(`${f.label}이(가) 올바른 날짜가 아니에요.`);
  if(f.kind==='email'&&trim(v)&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trim(v)))e.push(`${f.label} 형식이 맞지 않아요.`);
  if(f.max&&String(v??'').length>f.max)e.push(`${f.label}은(는) ${f.max}자 이하로 적어 주세요.`);
 }
 if(type==='tax_invoice'&&d.tax_kind==='zero'&&!trim(d.pc_no)&&d.pc_pending!==true)e.push('영세는 구매확인서 번호를 적거나 "발급 예정"을 체크해 주세요.');
 if(type==='seal'&&d.seal_method==='physical'&&!fileCount)e.push('실물 날인은 계약서 파일을 첨부해 주세요.');
 if(JSON.stringify(d).length>LIMITS.details)e.push(ERRORS.SUPPORT_DETAILS_INVALID);
 return e;
}
const fmtMoney=n=>Number(n||0).toLocaleString('ko-KR');
function summaryFor(type,details){
 const d=details||{},parts=[];
 for(const f of FIELDS[type]||[]){
  if(!f.public)continue;const v=d[f.key];if(v==null||v==='')continue;
  if(f.kind==='select')parts.push(f.options[v]||String(v));
  else if(f.kind==='date')parts.push((f.key==='written_date'?'작성 ':f.key==='supply_date'?'공급 ':f.key==='deposit_date'?'입금 ':'')+String(v).slice(5).replace('-','/'));
  else parts.push(trim(v));
 }
 return parts.join(' · ').slice(0,LIMITS.summary);
}
function splitVat(total){const t=Math.round(Number(total)||0),supply=Math.floor(t/1.1);return {supply,vat:t-supply};}
// invoice-amounts.js amount()와 같은 규칙: amount_override가 숫자면 그 값, 아니면 qty*price. Paid 품목만 더한다.
function paidTotal(items){
 const num=v=>Number.isFinite(Number(v))?Number(v):0;
 const amt=it=>{const v=it?.amount_override;return (typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))?Number(v):num(it?.qty)*num(it?.price);};
 return (items||[]).filter(it=>it?.sales_type==='Paid').reduce((s,it)=>s+amt(it),0);
}
function flexCopyText(details,invoices){
 const d=details||{},F=Object.fromEntries(FIELDS.tax_invoice.map(f=>[f.key,f]));
 const sel=k=>F[k].options[d[k]]||'';
 const nos=(d.invoice_ids||[]).map(id=>(invoices||[]).find(i=>i.id===id)?.no||id).join(', ');
 return [`작성일자: ${d.written_date||''}`,`발행일자: ${d.issue_date||'비움(익월 10일까지)'}`,`거래처 구분: ${sel('partner_kind')}`,`매출 구분: ${sel('sales_kind')}`,
  `과세 구분: ${sel('tax_kind')}`,`공급가액: ${fmtMoney(money(d.supply_amount))}`,`세액: ${fmtMoney(money(d.vat_amount))}`,`합계: ${fmtMoney(money(d.total_amount))}`,
  `포함 주문: ${nos||'-'}`,d.amount_basis?`금액 근거: ${d.amount_basis}`:'',d.issue_kind==='amend'?`수정: 원본 ${d.orig_approval_no||''} / ${d.amend_reason||''}`:'',
  d.tax_kind==='zero'?`구매확인서: ${d.pc_no||(d.pc_pending?'발급 예정':'')}`:''].filter(Boolean).join('\n');
}
const PW_RE=/(비밀번호|비번|패스워드)|\b(password|passwd|pwd|pw)\s*[:=]/i;
const passwordHit=texts=>(texts||[]).some(t=>PW_RE.test(String(t??'')));
```

`1Password`는 `password` 뒤에 `:`/`=`가 없으므로 걸리지 않는다.

(d) `checkTransition`의 완료 줄을 바꾼다:

```js
 if(to==='done'){
  if(needsResultFile(type)){if(!resultFiles)return {ok:false,reason:ERRORS.SUPPORT_RESULT_FILE_REQUIRED};}
  else if(!trim(f.result_text))return {ok:false,reason:ERRORS.SUPPORT_RESULT_TEXT_REQUIRED};
 }
```
그리고 인자에 `type`을 더한다: `function checkTransition({isHandler:h,isOwner,from,to,fields,resultFiles=0,type}){`.

(e) `validateDraft`·`toInsertRow` 바꾸기:

```js
function validateDraft(d,opts={}){
 const e=[];
 if(!TYPE_LABELS[d.type_code]||(opts.create&&!TYPES[d.type_code]))e.push('요청 종류를 골라 주세요.');
 const title=trim(d.title_text);if(!title||title.length>LIMITS.title)e.push('제목을 1~80자로 적어 주세요.');
 const cp=trim(d.counterparty_text);if(!cp||cp.length>LIMITS.counterparty)e.push('거래처·제출처를 1~120자로 적어 주세요.');
 if(d.due_date&&!isDate(d.due_date))e.push('필요 기한이 올바른 날짜가 아니에요.');
 if(d.issue_date&&!isDate(d.issue_date))e.push('작성일·기준일이 올바른 날짜가 아니에요.');
 if(trim(d.amount_text).length>LIMITS.amount)e.push('금액은 100자 이하로 적어 주세요.');
 if(trim(d.note_text).length>LIMITS.note)e.push('요청 내용은 1000자 이하로 적어 주세요.');
 const flex=trim(d.flex_url);
 if(flex&&(!FLEX_RE.test(flex)||flex.length>LIMITS.flex||/[<>|\s]/.test(flex)))e.push('Flex 링크는 https://flex.team/ 으로 시작하는 주소여야 해요.');
 if(opts.create){
  if(needsFlex(d.type_code,d.details)&&!flex)e.push(ERRORS.SUPPORT_FLEX_REQUIRED);
  e.push(...validateDetails(d.type_code,d.details,d,opts));
 }else if(opts.typeChanged&&needsFlex(d.type_code,d.details)&&!flex)e.push(ERRORS.SUPPORT_FLEX_REQUIRED);
 return e;
}
function toInsertRow(d){
 const det=d.details||{};
 return {type_code:d.type_code,title_text:trim(d.title_text),counterparty_text:trim(d.counterparty_text),due_date:d.due_date||null,
  amount_text:trim(d.amount_text),issue_date:(d.type_code==='tax_invoice'&&isDate(det.written_date)?det.written_date:d.issue_date)||null,note_text:trim(d.note_text),
  invoice_id:(Array.isArray(det.invoice_ids)&&det.invoice_ids[0])||d.invoice_id||null,flex_url:trim(d.flex_url),
  summary_text:d.details?summaryFor(d.type_code,det):trim(d.summary_text)};
}
```

`search`에서 `TYPES[r.type_code]`를 `TYPE_LABELS[r.type_code]`로 바꾸고 `r.summary_text`도 검색 대상에 더한다.

(f) 내보내기 줄을 바꾼다:

```js
return {TYPES,TYPE_LABELS,FLEX_TYPES,RESULT_FILE_TYPES,FIELDS,COMMON_FIELDS,STATUSES,FILE_KINDS,OPEN,CLOSED,LIMITS,esc,kstToday,isDate,isHandler,transitionAllowed,needsNote,
 checkTransition,allowedNext,fileKindsFor,needsFlex,needsResultFile,isUrgent,visibleFields,validateDetails,validateDraft,toInsertRow,summaryFor,splitVat,paidTotal,
 flexCopyText,passwordHit,money,isLate,sortRequests,filterTab,search,safeFileName,errorMessage};
```

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: 모델 시험 PASS. (화면 시험 중 `M.TYPES` 글자를 기대하는 것이 있으면 `세금계산서 발행`→`세금계산서`로 고친다.)

- [ ] **Step 5: 커밋**

```bash
git add support-model.js tests/support-ui.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 모델: 종류 10개·종류별 칸 정의·검사·공개 요약·부가세·Flex 복사·비밀번호 감지

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: 데이터 계층 — 함수로 만들기, 상세 읽기·저장, 주문 금액

**Files:**
- Modify: `support.js` (`createApi`)
- Test: `tests/support-ui.test.cjs`

**Interfaces:**
- Consumes: Task 1 `support_create_request`, 표 `support_request_details`; Task 3 `validateDraft(d,{create:true,...})`, `toInsertRow`
- Produces (`createApi`가 돌려주는 객체):
  - `create(draft, {nowMs, fileCount}) → row` — `client.rpc('support_create_request',{p_request, p_details})`
  - `loadDetail(id) → {comments, history, details}` — `details`는 객체 또는 `null`(못 보거나 없음)
  - `saveDetails(id, details) → void` — upsert(`onConflict:'request_id'`)
  - `loadOrderInfo(invoiceIds) → {items, customers}` — `invoice_items`(invoice_id,sales_type,qty,price,amount_override), `customers`(name,biz,tax)
  - `loadAll()`의 `invoices` select에 `customer`는 그대로, 바뀌지 않음

- [ ] **Step 1: 실패하는 시험 쓰기**

`fakeClient`에 `rpc`를 더한다(파일 위쪽 `fakeClient` 안 `return` 직전):

```js
 const rpc=(name,args)=>{const q={table:'rpc:'+name,ops:[['rpc',args]]};calls.push(q);return Promise.resolve(handler(q));};
 return {client:{from:builder,storage,rpc},calls};
```
(기존 `return {client:{from:builder,storage},calls};` 줄을 대신한다.) `builder`의 메서드 목록에 `'upsert'`는 이미 있다.

새 시험:

```js
test('데이터 계층: 함수로 만들기, 상세 읽기·저장, 주문 금액 읽기',async()=>{
 const NOWMS=Date.UTC(2026,11,1,1);
 const d={type_code:'certificate',title_text:'사업자등록증',counterparty_text:'데모은행',due_date:'2026-12-20',flex_url:'',details:{doc_kind:'biz_reg',language:'ko',original:'copy',purpose:'계좌 개설'}};
 const {client,calls}=fakeClient(q=>q.table==='rpc:support_create_request'?{data:{id:'r9'},error:null}
  :q.table==='support_request_details'?{data:[{details:{doc_kind:'biz_reg'}}],error:null}:{data:[],error:null});
 const api=P.createApi(client);
 assert.equal((await api.create(d,{nowMs:NOWMS})).id,'r9');
 const args=calls[0].ops[0][1];
 assert.equal(args.p_request.summary_text,'사업자등록증 · 국문');
 assert.equal(args.p_request.amount_text,'');
 assert.deepEqual(args.p_details,d.details);
 await assert.rejects(()=>api.create({...d,details:{}},{nowMs:NOWMS}),/서류 종류/);
 const det=await api.loadDetail('r9');
 assert.deepEqual(det.details,{doc_kind:'biz_reg'});
 await api.saveDetails('r9',{doc_kind:'sme_cert'});
 const up=calls.find(c=>c.table==='support_request_details'&&c.ops[0][0]==='upsert');
 assert.deepEqual(up.ops[0][1],{request_id:'r9',details:{doc_kind:'sme_cert'}});
 assert.deepEqual(up.ops[0][2],{onConflict:'request_id'});
 const none=fakeClient(()=>({data:[],error:null}));
 assert.equal((await P.createApi(none.client).loadDetail('r1')).details,null);
 const info=fakeClient(q=>q.table==='invoice_items'?{data:[{invoice_id:'i1',sales_type:'Paid',qty:1,price:10}],error:null}:q.table==='customers'?{data:[{name:'데모',biz:'000-00-00000',tax:'영세'}],error:null}:{data:[],error:null});
 const oi=await P.createApi(info.client).loadOrderInfo(['i1'],['데모']);
 assert.equal(oi.items.length,1);
 assert.equal(oi.customers[0].biz,'000-00-00000');
 assert.deepEqual(info.calls.find(c=>c.table==='invoice_items').ops.find(o=>o[0]==='in'),['in','invoice_id',['i1']]);
});
```

기존 시험 `'데이터 계층: 등록 검증, ...'`의 `api.create(draft)` 부분은 RPC 경로로 바뀌므로 아래처럼 고친다:
- `fakeClient` 처리기: `q=>q.table==='rpc:support_create_request'||q.table==='support_requests'?{data:{id:'r1'},error:null}:{data:null,error:null}`
- `assert.equal((await api.create(draft)).id,'r1');` → `assert.equal((await api.create({...draft,type_code:'card',details:{service:'데모',action:'register',accounts:'데모 계정',urgent_reason:'데모 마감'}},{nowMs:NOW})).id,'r1');` (`draft.due_date`가 `NOW`부터 3일 이내라 급한 이유가 필요하다)

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: 새 시험 FAIL(`api.saveDetails is not a function` 등).

- [ ] **Step 3: `createApi` 고치기**

`create`를 바꾸고, `loadDetail`·새 함수 두 개를 고친다.

```js
  async loadDetail(id){
   const [comments,history,details]=await Promise.all([
    need(client.from('support_request_comments').select('*').eq('request_id',id).order('created_at')),
    need(client.from('support_request_history').select('*').eq('request_id',id).order('changed_at')),
    need(client.from('support_request_details').select('details').eq('request_id',id).limit(1))]);
   return {comments:comments||[],history:history||[],details:(details&&details[0]?.details)||null};
  },
  async create(draft,{nowMs=now(),fileCount=0}={}){
   const errors=M.validateDraft(draft,{create:true,nowMs,fileCount});if(errors.length)throw new Error(errors.join(' '));
   const row=await need(client.rpc('support_create_request',{p_request:M.toInsertRow({...draft,amount_text:''}),p_details:draft.details||{}}));
   const r=Array.isArray(row)?row[0]:row;
   if(!r?.id)throw new Error('UNCONFIRMED');return r;
  },
  async saveDetails(id,details){
   await need(client.from('support_request_details').upsert({request_id:id,details},{onConflict:'request_id'}).select());
  },
  async loadOrderInfo(invoiceIds,customerNames=[]){
   const ids=[...new Set(invoiceIds||[])].filter(Boolean),names=[...new Set(customerNames||[])].filter(Boolean);
   const [items,customers]=await Promise.all([
    ids.length?need(client.from('invoice_items').select('invoice_id,sales_type,qty,price,amount_override').in('invoice_id',ids)):[],
    names.length?need(client.from('customers').select('name,biz,tax').in('name',names)):[]]);
   return {items:items||[],customers:customers||[]};
  },
```

`fakeClient` 체인의 `upsert`는 `(row,opts)`를 그대로 기록하므로 `ops[0]`이 `['upsert',row,opts]`가 된다.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add support.js tests/support-ui.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 데이터 계층: 만들기 함수 호출, 상세 읽기·저장, 주문 금액 읽기

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: 화면 그리기 — 종류별 입력 칸, 상세 칸, Flex 미기록

**Files:**
- Modify: `support.js` (`renderForm`, `renderDetail`, `renderList`, `renderPending`)
- Test: `tests/support-ui.test.cjs`

**Interfaces:**
- Consumes: Task 3 `visibleFields`, `TYPE_LABELS`, `needsFlex`, `needsResultFile`, `money`
- Produces:
  - `renderForm(d, ctx)` — `d.details` 객체를 읽어 `name="d.<key>"` 칸을 그린다. `ctx.mode`('create'|'edit'), `ctx.invoices`, `ctx.legacy`(true면 옛 공개 칸 `amount_text`·`issue_date`도 보여 줌)
  - 입력 이름 규칙: 상세 칸은 `d.<key>`, 주문은 `<select multiple name="d.invoice_ids">`, 체크는 `<input type="checkbox" name="d.<key>" value="1">`
  - 버튼 `data-act="fill-orders"`(세금계산서·주문 칸이 있을 때), `data-act="copy-flex"`(세금계산서)
  - `renderDetail(r, ctx)` — `ctx.details`(객체|null), `ctx.canSeeDetails`로 상세 영역, `data-flex-missing` 표시
  - `renderList` — Flex 미기록 배지

- [ ] **Step 1: 실패하는 시험 쓰기**

```js
test('입력 창: 종류별 칸과 조건부 칸, Flex·복사 버튼, 옛 칸은 옛 요청에서만',()=>{
 const inv=[{id:'i1',no:'DM_1',customer:'데모'}];
 const blank=P.renderForm({},{mode:'create',invoices:inv});
 assert.match(blank,/종류를 고르면/);
 const tax=P.renderForm({type_code:'tax_invoice',details:{tax_kind:'zero',issue_kind:'normal'}},{mode:'create',invoices:inv});
 for(const k of ['d.issue_kind','d.tax_kind','d.written_date','d.supply_amount','d.pc_no','d.pc_pending','flex_url'])assert.match(tax,new RegExp(`name="${k.replace('.','\\.')}"`));
 assert.doesNotMatch(tax,/name="d\.orig_approval_no"/);
 assert.match(tax,/data-act="fill-orders"/);
 assert.match(tax,/data-act="copy-flex"/);
 assert.match(tax,/<select[^>]*name="d\.invoice_ids"[^>]*multiple/);
 assert.match(tax,/Flex 문서 링크 <small>필수/);
 assert.doesNotMatch(tax,/name="amount_text"/);
 const amend=P.renderForm({type_code:'tax_invoice',details:{issue_kind:'amend'}},{mode:'create',invoices:inv});
 assert.match(amend,/name="d\.orig_approval_no"/);
 const card=P.renderForm({type_code:'card',details:{}},{mode:'create',invoices:inv});
 assert.match(card,/name="d\.accounts"/);
 assert.match(card,/Flex 문서 링크 <small>선택/);
 assert.match(card,/로그인 정보는 적지 말고/);
 const legacy=P.renderForm({type_code:'business_doc',amount_text:'1원'},{mode:'edit',invoices:inv,legacy:true});
 assert.match(legacy,/name="amount_text"/);
 assert.match(legacy,/사업자 서류/);
 const esc=P.renderForm({type_code:'card',details:{service:'<b>x</b>'}},{mode:'create',invoices:inv});
 assert.match(esc,/&lt;b&gt;x&lt;\/b&gt;/);
});

test('상세 화면: 상세는 요청자·담당자만, 옛 요청은 상세 없음, Flex 미기록·처리 결과 안내',()=>{
 const common={nowMs:NOW,files:[],people:[],handlers:[{email:'h@entropymakeup.com',display_name:'가짜 경영지원'}],invoices:[]};
 const r={...base,type_code:'tax_invoice',flex_url:'',summary_text:'정발행 · 과세 · 작성 11/30'};
 const other=P.renderDetail(r,{...common,email:'other@entropymakeup.com',isHandler:false,details:null});
 assert.match(other,/상세는 요청자와 경영지원 담당자만/);
 assert.match(other,/정발행 · 과세/);
 assert.match(other,/Flex 미기록/);
 const owner=P.renderDetail({...r,status_code:'requested'},{...common,email:'req@entropymakeup.com',isHandler:false,details:{biz_no:'000-00-00000',tax_kind:'taxable'}});
 assert.match(owner,/000-00-00000/);
 assert.match(owner,/과세/);
 const legacy=P.renderDetail(r,{...common,email:'h@entropymakeup.com',isHandler:true,details:null});
 assert.match(legacy,/상세 없음\(이전 요청\)/);
 const card=P.renderDetail({...base,type_code:'card',flex_url:''},{...common,email:'h@entropymakeup.com',isHandler:true,details:{}});
 assert.doesNotMatch(card,/Flex 미기록/);
 assert.match(card,/처리 결과를 적으면 완료/);
 const linked=P.renderDetail({...r,flex_url:'https://flex.team/w/1'},{...common,email:'h@entropymakeup.com',isHandler:true,details:{}});
 assert.match(linked,/href="https:\/\/flex\.team\/w\/1"/);
 assert.match(linked,/rel="noopener noreferrer"/);
 const list=P.renderList([r],{nowMs:NOW,files:[],people:[],handlers:[],tab:'todo'});
 assert.match(list,/Flex 미기록/);
});
```

기존 시험 `'목록·입력 창: ...'`의 새 요청 창 칸 검사 줄을 바꾼다:

```js
 const form=P.renderForm({type_code:'tax_invoice',details:{}},{mode:'create',invoices:[{id:'i1',no:'RE_1',customer:'데모'}]});
 for(const n of ['type_code','due_date','title_text','counterparty_text','note_text','flex_url','d.invoice_ids','sp-f-files'])assert.match(form,new RegExp(n.replace('.','\\.')));
 assert.doesNotMatch(P.renderForm({},{mode:'edit'}),/sp-f-files/);
```

기존 시험 `'상세: 첨부는 ...'`의 `"발급본"으로 골라` 기대는 결과 파일 종류(`base`는 `tax_invoice`)이므로 그대로 둔다.

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: 새 시험 FAIL.

- [ ] **Step 3: 구현**

(a) 파일 위쪽 도우미(`fmtDay` 아래)에:

```js
const flexOk=u=>/^https:\/\/flex\.team\//.test(String(u||''))&&!/[<>|"'\s]/.test(String(u||''));
const flexMissing=r=>M.needsFlex(r.type_code,{})&&!String(r.flex_url||'').trim();
function fieldInput(f,val,ctx){
 const nm=`d.${f.key}`,idn=`sp-f-d-${f.key}`;
 if(f.kind==='select')return `<select id="${idn}" name="${nm}">${opt({'':'선택',...f.options},val==null?'':String(val))}</select>`;
 if(f.kind==='check')return `<input type="checkbox" id="${idn}" name="${nm}" value="1"${val===true?' checked':''}>`;
 if(f.kind==='textarea')return `<textarea id="${idn}" name="${nm}" maxlength="${f.max||1000}">${esc(val??'')}</textarea>`;
 if(f.kind==='date')return `<input type="date" id="${idn}" name="${nm}" value="${esc(val??'')}">`;
 if(f.kind==='orders'){const sel=new Set(Array.isArray(val)?val:[]);return `<select id="${idn}" name="${nm}" multiple size="5">${(ctx.invoices||[]).map(i=>`<option value="${esc(i.id)}"${sel.has(i.id)?' selected':''}>${esc(i.no)} ${esc(i.customer||'')}</option>`).join('')}</select>`;}
 const type=f.kind==='email'?'email':'text',mode=f.kind==='money'?' inputmode="numeric"':'';
 return `<input type="${type}" id="${idn}" name="${nm}"${mode} maxlength="${f.max||40}" value="${esc(val??'')}">`;
}
function fieldText(f,v,invoices){
 if(v==null||v===''||(Array.isArray(v)&&!v.length))return '';
 if(f.kind==='select')return f.options[v]||String(v);
 if(f.kind==='check')return v===true?'예':'';
 if(f.kind==='money')return M.money(v)==null?String(v):M.money(v).toLocaleString('ko-KR');
 if(f.kind==='orders')return v.map(id=>(invoices||[]).find(i=>i.id===id)?.no||'목록에 없는 주문').join(', ');
 return String(v);
}
```

(b) `renderForm`을 아래로 바꾼다.

```js
function renderForm(d,ctx){
 const edit=ctx.mode==='edit',det=d.details||{},type=d.type_code||'';
 const fg=(name,label,input,wide)=>`<div class="fg${wide?' lg-wide':''}"><label for="sp-f-${name}">${label}</label>${input}</div>`;
 const id=n=>`id="sp-f-${n}" name="${n}"`;
 const types=edit&&!M.TYPES[type]&&M.TYPE_LABELS[type]?{...M.TYPES,[type]:M.TYPE_LABELS[type]}:M.TYPES;
 const flexReq=type&&M.needsFlex(type,det);
 const fields=type?M.visibleFields(type,det,d):[];
 const detailHtml=fields.map(f=>fg(`d-${f.key}`,`${esc(f.label)}${f.hint?` <small>${esc(f.hint)}</small>`:''}`,fieldInput(f,det[f.key],ctx),f.kind==='textarea'||f.kind==='orders')).join('');
 const taxTools=type==='tax_invoice'?`<div class="lg-wide lg-row-btns"><button type="button" class="btn" data-act="fill-orders">주문으로 금액 채우기</button><button type="button" class="btn" data-act="copy-flex">Flex에 붙여넣을 내용 복사</button></div>`:'';
 return `<form class="lg-form" data-form="${edit?'edit':'create'}" novalidate><header class="lg-dh"><h2>${edit?'요약 수정':'새 경영지원 요청'}</h2><button type="button" class="btn" data-act="close-form">닫기</button></header>`
 +`<div class="lg-form-grid">${fg('type_code','요청 종류',`<select ${id('type_code')} data-act="type">${opt({'':'선택',...types},type)}</select>`)}`
 +fg('due_date','필요 기한 <small>비워 두면 미정</small>',`<input type="date" ${id('due_date')} value="${esc(d.due_date||'')}">`)
 +fg('title_text','제목',`<input ${id('title_text')} maxlength="${M.LIMITS.title}" value="${esc(d.title_text||'')}" placeholder="예: 데모거래처 11월 세금계산서">`,true)
 +fg('counterparty_text','상대 거래처·기관',`<input ${id('counterparty_text')} maxlength="${M.LIMITS.counterparty}" value="${esc(d.counterparty_text||'')}">`,true)
 +(type?'':'<p class="lg-hint lg-wide">종류를 고르면 그 종류에 필요한 칸이 나와요.</p>')
 +detailHtml+taxTools
 +(type?fg('flex_url',`Flex 문서 링크 <small>${flexReq?'필수 · Flex에 먼저 상신한 뒤 링크를 붙여 주세요':'선택'}</small>`,`<input ${id('flex_url')} maxlength="${M.LIMITS.flex}" value="${esc(d.flex_url||'')}" placeholder="https://flex.team/...">`,true):'')
 +(ctx.legacy?fg('amount_text','금액 <small>이전 요청</small>',`<input ${id('amount_text')} maxlength="${M.LIMITS.amount}" value="${esc(d.amount_text||'')}">`)
   +fg('issue_date','작성일·기준일 <small>이전 요청</small>',`<input type="date" ${id('issue_date')} value="${esc(d.issue_date||'')}">`):'')
 +fg('note_text','메모',`<textarea ${id('note_text')} maxlength="${M.LIMITS.note}">${esc(d.note_text||'')}</textarea>`,true)
 +`<p class="lg-hint lg-wide">로그인 정보는 적지 말고 보관 위치만 적어 주세요. 계좌번호는 증빙 파일로 첨부해 주세요.</p>`
 +`</div>`
 +(edit?'':fg('files','첨부 <small>근거 서류 · 요청자와 담당자만 봐요 · 파일당 20MB</small>','<input type="file" id="sp-f-files" name="files" multiple>',true))
 +`<p class="lg-error" id="sp-form-error" role="alert"></p>`
 +`<footer class="lg-row-btns"><button type="button" class="btn" data-act="close-form">취소</button><button type="submit" class="btn btn-primary">${edit?'수정 저장':'요청 올리기'}</button></footer></form>`;
}
```

`invoice_id` 단일 선택 칸은 없앤다(주문은 상세 `invoice_ids`가 맡고 `toInsertRow`가 첫 주문을 `invoice_id`로 넣는다).

(c) `renderDetail` 고치기.
- `M.TYPES[r.type_code]` 두 곳을 `M.TYPE_LABELS[r.type_code]`로.
- `const needResult=...` 줄을 바꾼다:
```js
 const fileType=M.needsResultFile(r.type_code);
 const needResult=ctx.isHandler&&next.includes('done')&&fileType&&!resultCount(files,r.id);
```
- `(needResult?'<p class="lg-hint">완료하려면 ...':'')` 뒤에 글 종류 안내를 더한다:
```js
  +(ctx.isHandler&&next.includes('done')&&!fileType?'<p class="lg-hint">이 종류는 완료할 때 처리 결과를 적으면 완료돼요.</p>':'')
```
- 상태 배지 줄(`<div class="lg-status">`) 끝에 `${flexMissing(r)?' <span class="badge bg-amber" data-flex-missing>Flex 미기록</span>':''}`.
- `<dl class="lg-fields">` 칸 목록에서 `field('금액',r.amount_text)`와 `field('작성일·기준일',r.issue_date)`는 값이 있을 때만(`r.amount_text?field(...):''`, `r.issue_date?field(...):''`) 보이게, `field('연결 주문',...)`는 그대로, 그리고 `field('요약',r.summary_text,' lg-wide')`와 Flex 링크를 더한다:
```js
 +`${field('요약',r.summary_text,' lg-wide')}<div class="lg-f lg-wide"><dt>Flex</dt><dd>${flexOk(r.flex_url)?`<a href="${esc(r.flex_url)}" target="_blank" rel="noopener noreferrer">Flex 문서 열기</a>`:'-'}</dd></div>`
```
- `</dl>` 바로 뒤에 상세 영역:
```js
 +`<section class="lg-sec"><h3>상세</h3>${!(ctx.isHandler||owner)?'<p class="lg-muted">상세는 요청자와 경영지원 담당자만 볼 수 있어요.</p>'
   :ctx.details==null?'<p class="lg-muted">상세 없음(이전 요청)</p>'
   :`<dl class="lg-fields">${M.visibleFields(r.type_code,ctx.details,r).map(f=>{const t=fieldText(f,ctx.details[f.key],ctx.invoices);return t?field(f.label,t,f.kind==='textarea'?' lg-wide':''):'';}).join('')||'<p class="lg-muted">적힌 상세가 없어요.</p>'}</dl>`}</section>`
```
- `renderPending`의 완료 칸 라벨: `to==='done'`일 때 `M.needsResultFile(r.type_code)`가 거짓이면 `'처리 결과 <small>필수 · 슬랙에 보여요</small>'`에 `required`, 참이면 지금 문구.

(d) `renderList`의 종류 칸 `M.TYPES[...]`를 `M.TYPE_LABELS[...]`로, 제목 칸 끝(알림 실패 배지 뒤)에 `${flexMissing(r)?' <span class="badge bg-amber">Flex 미기록</span>':''}`.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add support.js tests/support-ui.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 화면: 종류별 입력 칸, 비공개 상세 영역, Flex 미기록·처리 결과 안내

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: 화면 연결 — 종류 바꾸기, 주문으로 채우기, Flex 복사, 비밀번호 확인, 상세 저장

**Files:**
- Modify: `support.js` (`mountTab`)
- Test: `tests/support-ui.test.cjs`

**Interfaces:**
- Consumes: Task 4 API(`create(draft,{nowMs,fileCount})`, `loadDetail`, `saveDetails`, `loadOrderInfo`), Task 5 `renderForm`, Task 3 `paidTotal`, `splitVat`, `flexCopyText`, `passwordHit`
- Produces: `mountTab(...)`의 새 인자 `clipboard`(기본 `root.navigator?.clipboard`)

- [ ] **Step 1: 실패하는 시험 쓰기**

`readForm` 규칙을 직접 시험하려고 `support.js`가 `readDraft`를 내보내게 한다(아래 Step 3).

```js
test('입력 읽기: 상세 칸·체크·여러 주문·숫자, 비밀번호 확인 후 저장',async()=>{
 const el=(name,value,extra={})=>({name,value,type:extra.type||'text',checked:extra.checked,multiple:extra.multiple,selectedOptions:extra.sel});
 const form={querySelectorAll:()=>[el('type_code','tax_invoice'),el('title_text','데모'),el('d.tax_kind','zero'),el('d.pc_pending','1',{type:'checkbox',checked:true}),
  el('d.reviewed','1',{type:'checkbox',checked:false}),el('d.invoice_ids','',{multiple:true,sel:[{value:'i1'},{value:'i2'}]}),el('d.total_amount','1,100,000'),el('files','',{type:'file'})]};
 const d=P.readDraft(form);
 assert.equal(d.type_code,'tax_invoice');
 assert.equal(d.details.pc_pending,true);
 assert.equal(d.details.reviewed,false);
 assert.deepEqual(d.details.invoice_ids,['i1','i2']);
 assert.equal(d.details.total_amount,1100000);
 assert.equal('files' in d,false);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: FAIL(`P.readDraft is not a function`).

- [ ] **Step 3: 구현**

(a) `renderForm` 위(렌더링 영역)에 순수 함수 `readDraft`를 두고 내보낸다.

```js
const MONEY_KEYS=new Set(Object.values(M.FIELDS).flat().filter(f=>f.kind==='money').map(f=>f.key));
function readDraft(form){
 const d={details:{}};
 for(const el of form.querySelectorAll('[name]')){
  if(el.type==='file')continue;
  if(!String(el.name).startsWith('d.')){d[el.name]=el.value;continue;}
  const k=el.name.slice(2);
  if(el.type==='checkbox')d.details[k]=Boolean(el.checked);
  else if(el.multiple)d.details[k]=Array.from(el.selectedOptions||[]).map(o=>o.value);
  else if(MONEY_KEYS.has(k)){const n=M.money(el.value);d.details[k]=n==null?String(el.value||'').trim():n;}
  else d.details[k]=String(el.value??'').trim();
 }
 for(const [k,v] of Object.entries(d.details))if(v===''||(Array.isArray(v)&&!v.length))delete d.details[k];
 return d;
}
```
마지막 줄 `return {createApi,renderTabs,renderList,renderDetail,renderForm,mountTab};`에 `readDraft`를 더한다.

(b) `mountTab` 인자에 `clipboard=root.navigator?.clipboard`를 더하고, 안의 `readForm`은 상태 변경·결과 칸 전용으로 그대로 둔다. `state`에 `formDraft:null`.

(c) `openForm(mode,draft)`를 바꿔 초안을 기억하고 `legacy`를 넘긴다:

```js
 function openForm(mode,draft){
  const f=$('sp-form');if(!state.active||!f)return;
  state.form={mode,legacy:mode==='edit'&&Boolean(draft.amount_text||draft.issue_date)&&draft.details==null};
  state.formDraft=draft;
  f.innerHTML=renderForm(draft,{invoices:state.data.invoices,mode,legacy:state.form.legacy});dlgOpen(f);
  try{f.querySelector?.('select,input')?.focus?.();}catch(_){}
 }
 function redrawForm(){
  const f=$('sp-form'),form=f?.querySelector?.('form');if(!form||!state.form)return;
  const d=readDraft(form);state.formDraft={...state.formDraft,...d,details:{...d.details}};
  f.innerHTML=renderForm(state.formDraft,{invoices:state.data.invoices,mode:state.form.mode,legacy:state.form.legacy});
 }
```

`openEdit`는 상세를 붙여 연다(담당자·요청자만 상세를 받음, 없으면 `null`):

```js
 function openEdit(){const r=current();if(!r)return;state.editTarget={id:r.id,status_code:r.status_code,type_code:r.type_code};openForm('edit',{...r,details:state.detail.details??null});}
```

(d) 종류·조건 칸이 바뀌면 다시 그리기 — `onChange`를 바꾼다:

```js
 function onChange(e){
  if(e.target?.dataset?.act==='file')return uploadFile(e.target);
  const n=String(e.target?.name||'');
  if(n==='type_code'||['d.tax_kind','d.issue_kind','d.action','d.seal_method','d.sub_kind'].includes(n)||n==='due_date')return redrawForm();
 }
```

(e) 주문으로 채우기·Flex 복사 — `onClick`의 `act` 분기에 더한다:

```js
   if(act==='fill-orders')return fillOrders();
   if(act==='copy-flex')return copyFlex();
```

```js
 async function fillOrders(){
  const form=$('sp-form')?.querySelector?.('form');if(!form||state.busy)return;
  const d=readDraft(form),ids=d.details.invoice_ids||[];
  if(!ids.length)return formError('포함 주문을 먼저 골라 주세요.');
  const invs=ids.map(id=>state.data.invoices.find(i=>i.id===id)).filter(Boolean);
  setBusy(true);
  try{
   const info=await api.loadOrderInfo(ids,invs.map(i=>i.customer));
   const total=M.paidTotal(info.items);
   const cust=info.customers.find(c=>c.name===invs[0]?.customer);
   const det={...d.details,total_amount:total};
   const taxable=(det.tax_kind||(cust?.tax==='과세'?'taxable':cust?.tax==='영세'?'zero':''))==='taxable';
   if(!det.tax_kind&&cust?.tax)det.tax_kind=cust.tax==='과세'?'taxable':'zero';
   if(taxable){const s=M.splitVat(total);det.supply_amount=s.supply;det.vat_amount=s.vat;}else{det.supply_amount=total;det.vat_amount=0;}
   if(!det.biz_no&&cust?.biz)det.biz_no=cust.biz;
   state.formDraft={...state.formDraft,...d,counterparty_text:d.counterparty_text||invs[0]?.customer||'',details:det};
   $('sp-form').innerHTML=renderForm(state.formDraft,{invoices:state.data.invoices,mode:state.form.mode,legacy:state.form.legacy});
   formError(taxable?'유상 품목 합계로 채웠어요. 공급가·세액은 합계÷1.1로 나눈 값이라, 거래처 마감내역과 다르면 고치고 금액 근거를 적어 주세요.':'유상 품목 합계로 채웠어요.');
  }catch(e){formError(M.errorMessage(e));}
  finally{setBusy(false);}
 }
 async function copyFlex(){
  const form=$('sp-form')?.querySelector?.('form');if(!form)return;
  const text=M.flexCopyText(readDraft(form).details,state.data.invoices);
  try{await clipboard.writeText(text);formError('Flex에 붙여넣을 내용을 복사했어요.');}
  catch(_){formError('복사하지 못했어요. 아래 내용을 직접 복사해 주세요:\n'+text);}
 }
```

(f) 비밀번호 확인과 새 만들기 — `submitCreate`를 바꾼다:

```js
 async function submitCreate(form){
  if(state.busy)return;
  const draft=readDraft(form),picked=Array.from($('sp-f-files')?.files||[]);
  const errors=M.validateDraft(draft,{create:true,nowMs:now(),fileCount:picked.length});
  if(errors.length)return formError(errors.join(' '));
  if(M.passwordHit([draft.title_text,draft.note_text,...Object.values(draft.details).map(v=>Array.isArray(v)?'':String(v))])
     &&!confirm('비밀번호처럼 보이는 내용이 있어요. 로그인 정보는 적지 말고 보관 위치만 적어 주세요. 그래도 올릴까요?'))return;
  setBusy(true);formError('');
  let row=null;
  try{
   row=await api.create(draft,{nowMs:now(),fileCount:picked.length});const failed=[];
   for(const f of picked){try{await api.uploadFile(row.id,f,'request');}catch(e){failed.push(f.name);}}
   closeForm();state.tab='mine';state.selected=row.id;state.pending=null;state.detailError='';
   state.detailNote=failed.length?`요청은 올라갔고, ${failed.join(', ')} 파일은 올리지 못했어요. 아래 첨부에서 다시 올려 주세요.`:'요청을 올렸어요. 슬랙에도 곧 알림이 가요.';
   say(state.detailNote);
   await reload();
  }catch(e){if(row)say('요청은 올라갔어요. 목록을 새로고침해 주세요. ('+M.errorMessage(e)+')');else formError(M.errorMessage(e));}
  finally{setBusy(false);}
 }
```

(g) 수정 저장 — `submitEdit`를 바꾼다(요약 먼저, 상세는 받을 수 있는 사람일 때만):

```js
 async function submitEdit(form){
  if(state.busy)return;const t=state.editTarget;if(!t)return;
  const draft=readDraft(form),hasDetails=state.formDraft?.details!=null||Object.keys(draft.details).length>0;
  const errors=M.validateDraft(draft,{typeChanged:draft.type_code!==t.type_code});
  if(errors.length)return formError(errors.join(' '));
  if(M.passwordHit([draft.title_text,draft.note_text,...Object.values(draft.details).map(v=>Array.isArray(v)?'':String(v))])
     &&!confirm('비밀번호처럼 보이는 내용이 있어요. 로그인 정보는 적지 말고 보관 위치만 적어 주세요. 그래도 저장할까요?'))return;
  setBusy(true);formError('');
  try{
   const row=M.toInsertRow(hasDetails?draft:{...draft,details:undefined});
   await api.update(t.id,t.status_code,row);
   if(hasDetails){
    try{await api.saveDetails(t.id,draft.details);}
    catch(e){formError('요약은 저장했지만 상세는 저장하지 못했어요: '+M.errorMessage(e));await reload();return;}
   }
   closeForm();state.detailNote='요약을 저장했어요.';say(state.detailNote);await reload();
  }catch(e){
   if(!isStale(e)){formError(M.errorMessage(e));return;}
   formError(STALE_TEXT);await reload();
   const fresh=state.data.requests.find(x=>x.id===t.id);
   if(fresh&&state.editTarget===t)t.status_code=fresh.status_code;else if(!fresh)formError('요청을 찾지 못했어요. 창을 닫고 목록을 확인해 주세요.');
  }
  finally{setBusy(false);}
 }
```

`toInsertRow`는 `details`가 없으면 `summary_text`를 그대로 두므로(Task 3 (e)) 옛 요청 요약이 지워지지 않는다.

(h) 상태 바꾸기에 종류를 넘긴다 — `chooseStatus`와 `saveStatus`:
- `chooseStatus`: `if(to==='done'&&!resultCount(...))` 조건 앞에 `M.needsResultFile(r.type_code)&&`를 붙인다.
- `saveStatus`의 `M.checkTransition({...})` 인자에 `type:r.type_code`를 더한다.

(i) 상세 화면에 상세를 넘긴다 — `drawDetail`의 `renderDetail(r,{...})`에 `details:state.detail.details??null`를 더하고, `closeDetail`·`openDetail`의 `state.detail={comments:[],history:[]}`를 `{comments:[],history:[],details:null}`로.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/support-ui.test.cjs`
Expected: PASS.

- [ ] **Step 5: 브라우저로 직접 확인(가짜 데이터)**

`support.html`을 정적 서버로 열 수 없으므로(로그인 필요) 저장소 밖 임시 HTML로 확인한다. 스크래치패드에 `preview.html`을 만들고 `support-model.js`·`support.js`·`logistics.css`·`styles.css`(있으면)를 상대 경로로 불러 `SupportPage.renderForm({type_code:'tax_invoice',details:{tax_kind:'zero'}},{mode:'create',invoices:[{id:'i1',no:'DM_1',customer:'데모'}]})` 결과를 `document.body.innerHTML`에 넣는다. 확인할 것: 칸 배치가 깨지지 않음, 영세 선택 시 구매확인서 칸, 휴대폰 폭(375px)에서 가로 스크롤 없음. 확인 뒤 임시 파일은 지운다(저장소에 넣지 않음).

- [ ] **Step 6: 커밋**

```bash
git add support.js tests/support-ui.test.cjs
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원 화면 연결: 종류별 다시 그리기, 주문으로 금액 채우기, Flex 복사, 비밀번호 확인, 상세 저장

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: 문서·버전 꼬리표·전체 시험

**Files:**
- Modify: `support.html`, `index.html`, `SUPPORT.md`
- Test: 전체(`npm test`, `npm run check`)

- [ ] **Step 1: 버전 꼬리표 바꾸기**

`support.html`과 `index.html`에서 `support-model.js?v=20261127-support-1`, `support.js?v=20261127-support-1`만 `?v=20261201-details-1`로 바꾼다. `logistics-standalone.js`·`logistics*.js` 꼬리표는 그대로 둔다(물류 시험이 그 값을 비교한다).

```bash
sed -i 's/support-model\.js?v=20261127-support-1/support-model.js?v=20261201-details-1/; s/support\.js?v=20261127-support-1/support.js?v=20261201-details-1/' support.html index.html
grep -n "support-model.js?v\|support.js?v\|logistics-standalone.js?v" support.html index.html
```
Expected: support 두 개는 `20261201-details-1`, logistics-standalone은 그대로.

- [ ] **Step 2: `SUPPORT.md` 갱신**

종류 표(Task 3의 10종과 Flex 필수·완료 조건), "Flex 링크는 신청 시 필수(세금계산서·구매확인서·날인·지출, 기타 중 구매·출장)", "상세는 요청자·담당자만", "함께 알릴 사람 `support_type_watchers`" 등록 SQL 예시(이메일은 `boss@entropymakeup.com` 같은 가짜), 설치 순서(운영 DB에 `sql/support.sql` → `sql/support-slack.sql` 다시 적용 → 함께 알릴 사람 등록 → 바로 머지)를 적는다. 실제 이메일·슬랙 ID는 넣지 않는다.

- [ ] **Step 3: 전체 시험**

Run: `npm run check && npm test`
Expected: 모두 PASS(기존 760개 + 새 시험). 실패가 있으면 그 시험 파일만 다시 돌려 원인을 고친다.

- [ ] **Step 4: 설계 문서 상태 표시**

`docs/superpowers/specs/2026-12-01-support-request-details-design.md` 맨 위 제목 아래에 `상태: 구현 완료(운영 DB 적용·머지 전)` 한 줄을 더한다.

- [ ] **Step 5: 커밋**

```bash
git add support.html index.html SUPPORT.md docs/superpowers/specs/2026-12-01-support-request-details-design.md
git -c user.name=sylee -c user.email=sylee@entropymakeup.com commit -m "경영지원: 운영 문서·버전 꼬리표 갱신

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## 계획 밖(사용자 승인 후 따로)

1. 푸시·PR 만들기
2. 운영 DB(SAM entropy's Project)에 `sql/support.sql`, `sql/support-slack.sql` 마이그레이션 적용 → 확인 쿼리(새 칸·표·정책·함수 권한, 기존 16건 그대로)
3. `support_type_watchers`에 대표 등록(날인·지출·결제카드), `logistics_people`에 대표 슬랙 ID 있는지 확인
4. 바로 머지(Pages 배포) → 시험 요청 1건으로 슬랙 확인 후 취소
