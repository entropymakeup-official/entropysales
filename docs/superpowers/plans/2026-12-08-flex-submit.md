# 경영지원 요청 Flex 상신 대행 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flex 링크가 빈 경영지원 요청을 Claude가 Flex에 임시저장(첨부·결재선 포함)하고 슬랙 DM으로 알린 뒤, 사용자가 "상신해"라고 하면 상신하고 링크를 요청에 붙이게 한다.

**Architecture:** 코드가 아니라 절차가 핵심이다. 레포에는 대상 조회문(`sql/flex-submit-candidates.sql`, PGlite 시험), 규칙표 검사 도구(`tools/flex-rules-check.cjs`, 예시 표로 시험), 절차 문서(`FLEX-SUBMIT.md`)를 둔다. 실명이 든 실제 규칙표는 레포 밖 로컬 폴더에 둔다. 평일 10·14시 로컬 예약 작업이 Chrome의 Claude로 절차를 실행한다.

**Tech Stack:** PostgreSQL(Supabase 운영 DB, 시험은 PGlite), Node `node:test`, Claude 데스크톱 예약 작업(`mcp__scheduled-tasks__*`), Claude in Chrome(`mcp__claude-in-chrome__*`), Supabase·Slack·Drive 커넥터.

**Spec:** `docs/superpowers/specs/2026-12-08-flex-submit-design.md`

## Global Constraints

- 대상 종류: `tax_invoice`, `purchase_confirm`, `seal`, `payment`. 대상 상태: `requested`, `on_hold`. 조건: `flex_url = ''`, `created_at >= approval_private.support_flex_since()`(2026-12-07 00:00 KST).
- 예약 작업은 DB에 쓰지 않는다. DB 쓰기는 "상신해" 뒤 `support_requests.flex_url` 한 칸만.
- 상신 버튼은 사용자가 그 건에 대해 "상신해"라고 한 뒤에만 누른다. 예약 작업은 임시저장까지만.
- 피네스트는 어떤 결재선·참조에도 넣지 않는다.
- Flex 문서 제목 끝 표시: `[경영지원 xxxxxxxx]`(요청 id 앞 8자리). 중복 판단은 이 표시로만.
- 레포는 공개다. 실명·메일 주소·슬랙 ID·비밀값을 레포에 넣지 않는다. 실제 규칙표: `C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json`.
- 확정된 결재선은 세금계산서뿐이다(실명은 로컬 표에만). `confirmed: false` 종류는 임시저장하지 않는다.
- 사용자에게 보이는 글은 한국어.
- 화면 파일(`*.html`, `*.js` 화면 코드)은 바꾸지 않는다. 그래서 버전 쿼리 올림이 없다.

---

## File Structure

| 파일 | 책임 |
|---|---|
| `sql/flex-submit-candidates.sql` (새로) | 대상 요청 + 상세 + 근거 첨부 목록을 읽는 SELECT 하나 |
| `tests/flex-submit-candidates.test.cjs` (새로) | 위 조회문의 범위 조건을 PGlite로 시험 |
| `tools/flex-rules-check.cjs` (새로) | 규칙표 검사(`validateRules`), CLI로 실제 로컬 표 검사 |
| `flex-rules.example.json` (새로) | 가짜 이름 예시 규칙표(모양 안내·시험용) |
| `tests/flex-rules.test.cjs` (새로) | 검사 도구 시험 |
| `FLEX-SUBMIT.md` (새로) | 예약 작업과 "상신해" 세션이 따르는 절차 |
| `tests/flex-submit-doc.test.cjs` (새로) | 절차 문서가 조회문·검사 도구를 가리키고 개인정보가 없는지 |
| `SUPPORT.md` (수정) | Flex 링크 설명 끝에 `FLEX-SUBMIT.md` 안내 한 줄 |
| `package.json` (수정) | `check`에 `node --check tools/flex-rules-check.cjs` 추가 |
| 로컬 `C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json` | 실제 규칙표(git 밖) |

---

### Task 1: 대상 조회문

**Files:**
- Create: `sql/flex-submit-candidates.sql`
- Test: `tests/flex-submit-candidates.test.cjs`

**Interfaces:**
- Produces: `sql/flex-submit-candidates.sql` — 인자 없는 SELECT 하나. 열: `id uuid, short_id text, type_code, status_code, title_text, counterparty_text, amount_text, issue_date, due_date, note_text, invoice_id, requester_email, created_at, details jsonb, files jsonb`. `files`는 `[{name, kind, path}]`이고 `kind`는 `request`·`etc`만. 정렬: `due_date` 오름차순(빈 값 마지막), 그다음 `created_at`.

- [ ] **Step 1: 실패하는 시험 쓰기**

`tests/flex-submit-candidates.test.cjs`:

```js
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(path.join(__dirname,'../sql',f),'utf8');
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema approval_private;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql security definer as $$select jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true),'email',(select email from auth.users where id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid))$$;
 grant usage on schema public,auth,approval_private to anon,authenticated;
 create table public.invoices(id uuid primary key default gen_random_uuid(),no text);grant select,delete on public.invoices to authenticated;`);
 await db.exec(read('team-tasks.sql'));
 await db.exec(read('logistics.sql'));
 await db.exec(read('support.sql'));
 return db;
}

// 시험용 행은 트리거를 끄고 넣는다(상태·생성 시각을 직접 정하려고). 검사 제약은 그대로 동작한다.
async function seed(db,rows){
 await db.exec('set session_replication_role = replica');
 for(const r of rows){
  await db.query(`insert into support_requests(id,type_code,title_text,requester_email,counterparty_text,status_code,flex_url,due_date,created_at)
   values ($1,$2,'데모 요청','req@entropymakeup.com','데모거래처',$3,$4,$5,$6)`,[id(r.n),r.type,r.status,r.flex||'',r.due||null,r.created]);
 }
 await db.exec('set session_replication_role = origin');
}

test('Flex 링크가 빈 4종의 요청·보류 건만, 12/7 이후 것만, 기한 순으로 고른다',async()=>{
 const db=await setup();
 try{
  await seed(db,[
   {n:1,type:'tax_invoice',status:'requested',due:'2026-12-10',created:'2026-12-08 10:00+09'},
   {n:2,type:'payment',status:'on_hold',created:'2026-12-08 11:00+09'},
   {n:3,type:'seal',status:'requested',flex:'https://flex.team/x',created:'2026-12-08 10:00+09'},
   {n:4,type:'tax_invoice',status:'canceled',created:'2026-12-08 10:00+09'},
   {n:5,type:'tax_invoice',status:'done',created:'2026-12-08 10:00+09'},
   {n:6,type:'card',status:'requested',created:'2026-12-08 10:00+09'},
   {n:7,type:'purchase_confirm',status:'requested',created:'2026-12-06 09:00+09'},
   {n:8,type:'purchase_confirm',status:'requested',due:'2026-12-09',created:'2026-12-07 00:00+09'},
   {n:9,type:'etc',status:'requested',created:'2026-12-08 10:00+09'},
  ]);
  const rows=(await db.query(read('flex-submit-candidates.sql'))).rows;
  assert.deepEqual(rows.map(r=>r.id),[id(8),id(1),id(2)]);
  assert.equal(rows[1].short_id,id(1).slice(0,8));
 }finally{await db.close();}
});

test('상세와 근거 첨부(request·etc)만 함께 싣고, 발급본(result)은 빼며, 없으면 빈 값',async()=>{
 const db=await setup();
 try{
  await seed(db,[
   {n:1,type:'tax_invoice',status:'requested',created:'2026-12-08 10:00+09'},
   {n:2,type:'seal',status:'requested',created:'2026-12-08 11:00+09'},
  ]);
  await db.exec('set session_replication_role = replica');
  await db.query(`insert into support_request_details(request_id,details) values ($1,'{"tax_kind":"zero"}')`,[id(1)]);
  const p=n=>`${id(1)}/11111111-0000-0000-0000-00000000000${n}-f.pdf`;
  await db.query(`insert into support_request_files(request_id,kind_code,storage_path,name_text,size_bytes) values
   ($1,'request',$2,'req.pdf',10),($1,'etc',$3,'etc.pdf',10),($1,'result',$4,'out.pdf',10)`,[id(1),p(1),p(2),p(3)]);
  await db.exec('set session_replication_role = origin');
  const rows=(await db.query(read('flex-submit-candidates.sql'))).rows;
  const one=rows.find(r=>r.id===id(1)),two=rows.find(r=>r.id===id(2));
  assert.equal(one.details.tax_kind,'zero');
  assert.deepEqual(one.files.map(f=>[f.name,f.kind]).sort(),[['etc.pdf','etc'],['req.pdf','request']]);
  assert.deepEqual(two.details,{});
  assert.deepEqual(two.files,[]);
 }finally{await db.close();}
});

test('조회문은 읽기만 한다',()=>{
 const sql=read('flex-submit-candidates.sql').replace(/--.*$/gm,'');
 assert.match(sql.trim(),/^select\b/i);
 assert.doesNotMatch(sql,/\b(insert|update|delete|alter|drop|create|grant|truncate)\b/i);
});
```

- [ ] **Step 2: 시험이 실패하는지 확인**

Run: `node --test tests/flex-submit-candidates.test.cjs`
Expected: FAIL — `ENOENT ... flex-submit-candidates.sql`

- [ ] **Step 3: 조회문 쓰기**

`sql/flex-submit-candidates.sql`:

```sql
-- Flex 상신 대행 대상(FLEX-SUBMIT.md). 읽기 전용. 운영에서는 Supabase 커넥터 execute_sql로 그대로 실행한다.
-- 대상: Flex 링크가 처리 전 필수인 4종 중 링크가 빈 요청·보류 건, 2026-12-07(support_flex_since) 이후 등록분.
select r.id,
       left(r.id::text, 8) as short_id,
       r.type_code, r.status_code, r.title_text, r.counterparty_text, r.amount_text,
       r.issue_date, r.due_date, r.note_text, r.invoice_id, r.requester_email, r.created_at,
       coalesce(d.details, '{}'::jsonb) as details,
       coalesce((select jsonb_agg(jsonb_build_object('name', f.name_text, 'kind', f.kind_code, 'path', f.storage_path) order by f.created_at)
                   from public.support_request_files f
                  where f.request_id = r.id and f.kind_code in ('request', 'etc')), '[]'::jsonb) as files
  from public.support_requests r
  left join public.support_request_details d on d.request_id = r.id
 where approval_private.support_needs_flex(r.type_code)
   and r.flex_url = ''
   and r.status_code in ('requested', 'on_hold')
   and r.created_at >= approval_private.support_flex_since()
 order by r.due_date asc nulls last, r.created_at asc
```

- [ ] **Step 4: 시험 통과 확인**

Run: `node --test tests/flex-submit-candidates.test.cjs`
Expected: PASS 3/3

- [ ] **Step 5: 커밋**

```bash
git add sql/flex-submit-candidates.sql tests/flex-submit-candidates.test.cjs
git commit -m "Flex 상신 대행: 대상 요청 조회문과 시험"
```

---

### Task 2: 규칙표 검사 도구와 예시 표

**Files:**
- Create: `tools/flex-rules-check.cjs`, `flex-rules.example.json`
- Modify: `package.json` (`check` 끝에 추가)
- Test: `tests/flex-rules.test.cjs`

**Interfaces:**
- Produces: `require('./tools/flex-rules-check.cjs').validateRules(obj) → string[]` (빈 배열이면 통과). `TYPES = ['tax_invoice','purchase_confirm','seal','payment']`. CLI: `node tools/flex-rules-check.cjs <경로>` → 통과 시 `OK (확정: tax_invoice, …)` 출력·종료 코드 0, 실패 시 오류 줄마다 출력·종료 코드 1.
- 규칙표 항목 모양: `{form: string, approvers: string[], cc: string[], required_files: string[], confirmed: boolean}`.

- [ ] **Step 1: 실패하는 시험 쓰기**

`tests/flex-rules.test.cjs`:

```js
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');
const tool=path.join(__dirname,'../tools/flex-rules-check.cjs');
const {validateRules,TYPES}=require(tool);
const example=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../flex-rules.example.json'),'utf8'));

test('예시 표는 통과한다',()=>{
 assert.deepEqual(validateRules(example()),[]);
 assert.deepEqual(TYPES,['tax_invoice','purchase_confirm','seal','payment']);
});

test('4종이 모두 있어야 하고 모르는 종류는 안 된다',()=>{
 const r=example();delete r.seal;r.card={form:'',approvers:[],cc:[],required_files:[],confirmed:false};
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('seal')&&x.includes('없음')));
 assert.ok(e.some(x=>x.includes('card')&&x.includes('모르는 종류')));
});

test('확정 종류는 양식 이름과 결재자가 있어야 한다',()=>{
 const r=example();r.tax_invoice.form='';r.tax_invoice.approvers=[];
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('tax_invoice')&&x.includes('양식')));
 assert.ok(e.some(x=>x.includes('tax_invoice')&&x.includes('결재자')));
});

test('피네스트는 결재·참조 어디에도 넣을 수 없다',()=>{
 for(const name of ['피네스트','(주)피네스트 담당','Fineest']){
  const r=example();r.tax_invoice.cc=[...r.tax_invoice.cc,name];
  assert.ok(validateRules(r).some(x=>x.includes('피네스트')),name);
 }
});

test('같은 사람이 결재와 참조에 같이 있으면 안 된다',()=>{
 const r=example();r.tax_invoice.cc=[...r.tax_invoice.cc,r.tax_invoice.approvers[0]];
 assert.ok(validateRules(r).some(x=>x.includes('중복')));
});

test('칸 모양이 틀리면 알려준다',()=>{
 const r=example();r.payment.confirmed='yes';r.payment.cc='대표';
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('payment')&&x.includes('confirmed')));
 assert.ok(e.some(x=>x.includes('payment')&&x.includes('cc')));
});

test('CLI는 통과 시 0, 실패 시 1로 끝난다',()=>{
 const out=execFileSync(process.execPath,[tool,path.join(__dirname,'../flex-rules.example.json')],{encoding:'utf8'});
 assert.match(out,/^OK \(확정: tax_invoice\)/);
 const bad=path.join(require('node:os').tmpdir(),'flex-rules-bad-'+process.pid+'.json');
 fs.writeFileSync(bad,'{}');
 try{assert.throws(()=>execFileSync(process.execPath,[tool,bad],{stdio:'pipe'}),e=>e.status===1);}
 finally{fs.unlinkSync(bad);}
});
```

- [ ] **Step 2: 시험이 실패하는지 확인**

Run: `node --test tests/flex-rules.test.cjs`
Expected: FAIL — `Cannot find module ... flex-rules-check.cjs`

- [ ] **Step 3: 예시 표 쓰기**

`flex-rules.example.json` (가짜 이름만):

```json
{
  "tax_invoice": {
    "form": "세금계산서 발행 요청의 건",
    "approvers": ["가짜 경영지원"],
    "cc": ["가짜 물류", "가짜 본부장", "가짜 마케팅", "가짜 대표"],
    "required_files": ["사업자등록증", "구매확인서(영세일 때)"],
    "confirmed": true
  },
  "purchase_confirm": { "form": "", "approvers": [], "cc": [], "required_files": [], "confirmed": false },
  "seal": { "form": "", "approvers": [], "cc": [], "required_files": [], "confirmed": false },
  "payment": { "form": "", "approvers": [], "cc": [], "required_files": [], "confirmed": false }
}
```

- [ ] **Step 4: 검사 도구 쓰기**

`tools/flex-rules-check.cjs`:

```js
'use strict';
// Flex 상신 대행 규칙표 검사(FLEX-SUBMIT.md). 실제 표는 레포 밖에 있다.
const TYPES=['tax_invoice','purchase_confirm','seal','payment'];
const BANNED=/피네스트|fineest/i;
const isStrArr=v=>Array.isArray(v)&&v.every(x=>typeof x==='string');

function validateRules(rules){
 const e=[];
 if(!rules||typeof rules!=='object'||Array.isArray(rules))return ['규칙표가 객체가 아님'];
 for(const t of TYPES)if(!(t in rules))e.push(`${t}: 항목 없음`);
 for(const [t,r] of Object.entries(rules)){
  if(!TYPES.includes(t)){e.push(`${t}: 모르는 종류`);continue;}
  if(!r||typeof r!=='object'){e.push(`${t}: 항목이 객체가 아님`);continue;}
  if(typeof r.form!=='string')e.push(`${t}: form은 글자여야 함`);
  for(const k of ['approvers','cc','required_files'])if(!isStrArr(r[k]))e.push(`${t}: ${k}는 글자 목록이어야 함`);
  if(typeof r.confirmed!=='boolean')e.push(`${t}: confirmed는 true/false여야 함`);
  const people=[...(isStrArr(r.approvers)?r.approvers:[]),...(isStrArr(r.cc)?r.cc:[])];
  if(people.some(p=>BANNED.test(p)))e.push(`${t}: 피네스트는 결재선·참조에 넣지 않음`);
  if(new Set(people.map(p=>p.trim())).size!==people.length)e.push(`${t}: 결재·참조에 같은 사람 중복`);
  if(r.confirmed===true){
   if(typeof r.form!=='string'||!r.form.trim())e.push(`${t}: 확정인데 양식 이름이 비어 있음`);
   if(!isStrArr(r.approvers)||r.approvers.length===0)e.push(`${t}: 확정인데 결재자가 없음`);
  }
 }
 return e;
}

module.exports={validateRules,TYPES};

if(require.main===module){
 const file=process.argv[2];
 if(!file){console.error('사용법: node tools/flex-rules-check.cjs <규칙표 경로>');process.exit(2);}
 let rules;
 try{rules=JSON.parse(require('node:fs').readFileSync(file,'utf8'));}
 catch(err){console.error('읽기 실패: '+err.message);process.exit(1);}
 const errors=validateRules(rules);
 if(errors.length){for(const x of errors)console.error(x);process.exit(1);}
 console.log(`OK (확정: ${TYPES.filter(t=>rules[t].confirmed).join(', ')||'없음'})`);
}
```

- [ ] **Step 5: `package.json` `check` 끝에 추가**

`"check"` 값 끝의 `node --check tools/kr-b2c-import.cjs"` 를 `node --check tools/kr-b2c-import.cjs && node --check tools/flex-rules-check.cjs"` 로 바꾼다.

- [ ] **Step 6: 시험 통과 확인**

Run: `node --test tests/flex-rules.test.cjs` → Expected: PASS 7/7
Run: `npm run check` → Expected: 오류 없음

- [ ] **Step 7: 커밋**

```bash
git add tools/flex-rules-check.cjs flex-rules.example.json tests/flex-rules.test.cjs package.json
git commit -m "Flex 상신 대행: 규칙표 검사 도구와 예시 표"
```

---

### Task 3: 실제 규칙표·Flex 양식 조사·첨부 옮기기 확인 (사용자 확인 단계)

코드 변경 없음. Chrome에서는 **읽기만** 한다(임시저장·상신 금지). 결과는 Task 4 절차 문서에 들어간다.

**Files:**
- Create (git 밖): `C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json`

**Interfaces:**
- Consumes: `tools/flex-rules-check.cjs` CLI (Task 2)
- Produces: 확정 종류가 적힌 로컬 규칙표, 그리고 "첨부 옮기기 방법" 확인 결과(아래 Step 5)를 진행현황에 기록

- [ ] **Step 1: 로컬 규칙표 만들기**

폴더 `C:/Users/sylee/Desktop/클로드/경영지원_Flex/`를 만들고 `flex-rules.json`을 예시와 같은 모양으로 쓴다. `tax_invoice`만 확정한다. 모양은 `flex-rules.example.json`을 복사하고, `tax_invoice`의 가짜 이름을 실제 이름으로 바꾼다: 결재자 = 경영지원 담당 1명, 참조 = 물류 담당·해외영업 본부장·마케팅 담당·대표(12/7 세금계산서 상신 때와 같은 사람들. 실명은 진행현황 `orders-pay-ship-evidence-20261125.md`의 "12/7 에이원 마이너스 계산서 flex 상신" 항목에 있다). 나머지 3종은 예시 그대로 `confirmed: false`.

Run: `node tools/flex-rules-check.cjs "C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json"`
Expected: `OK (확정: tax_invoice)`

- [ ] **Step 2: Chrome 준비**

`anthropic-skills:chrome-browser` 스킬을 읽고, ToolSearch 한 번으로 `tabs_context_mcp, tabs_create_mcp, navigate, computer, read_page, find, get_page_text, file_upload, form_input`을 불러온다. 새 탭에서 `https://flex.team` 을 연다. 로그인 화면이면 멈추고 사용자에게 로그인 요청.

- [ ] **Step 3: 양식 조사 (읽기만)**

Flex 결재(워크플로우) 새 문서 만들기 화면에서 양식 목록을 읽는다. 구매확인서·날인(계약서·위임장)·지출(대금 지급) 각각에 맞는 양식을 찾아 다음을 기록한다: 양식 이름, 기본 결재선(단계·사람), 기본 참조, 필수 첨부·필수 칸. 양식을 열어 보기만 하고 **임시저장·상신하지 않으며, 열어 둔 새 문서는 저장하지 않고 닫는다.** 세금계산서 양식의 필수 첨부도 다시 확인한다.

- [ ] **Step 4: 사용자 확인 (체크포인트)**

표로 보여준다: 종류 | 양식 | 기본 결재선 | 기본 참조 | 필수 첨부 | 제안(피네스트 제외 반영). 사용자가 종류별 결재자·참조자를 정하면 로컬 `flex-rules.json`을 고치고 `confirmed: true`로 바꾼 뒤 Step 1의 검사를 다시 돌려 `OK (확정: …)`를 확인한다. 사용자가 정하지 않은 종류는 `confirmed: false`로 둔다.

- [ ] **Step 5: 첨부 옮기기 방법 확인**

`file_upload` 도구 설명을 읽고, 로컬 파일 경로를 Flex 첨부 칸에 올릴 수 있는지 확인한다. 다음 두 출처에서 로컬 파일을 얻는 방법을 정한다:
- 요청 첨부: 대시보드 `https://entropymakeup-official.github.io/entropysales/support.html?id=<요청 id>`의 첨부 링크(Chrome에서 회사 계정 로그인 상태). 실제 파일을 처음 내려받기 전에 사용자에게 파일명·출처·크기를 말하고 허락을 받는다. 이때 "예약 작업이 앞으로 요청 첨부와 Drive 서류를 내려받아 Flex에 올리는 것"도 함께 허락받는다.
- Drive: Drive 커넥터 `download_file_content`.
업로드는 **이 단계에서 하지 않는다**(Flex 문서를 저장하지 않으므로). 업로드 가능 여부는 도구 설명과 첨부 칸 모양으로 판단하고, 실제 업로드 확인은 Task 6 첫 실행에서 한다. 정한 방법(내려받는 위치: `C:/Users/sylee/Desktop/클로드/경영지원_Flex/첨부작업/<short_id>/`)을 진행현황에 적는다.

- [ ] **Step 6: 기록**

진행현황 `management-support-requests-20261127.md`에 양식 이름·확정 종류·첨부 방법을 적는다(실명은 로컬 표에 있으므로 진행현황에는 써도 된다. 비밀값은 쓰지 않는다).

---

### Task 4: 절차 문서

**Files:**
- Create: `FLEX-SUBMIT.md`
- Modify: `SUPPORT.md` (Flex 링크 설명 문단 끝)
- Test: `tests/flex-submit-doc.test.cjs`

**Interfaces:**
- Consumes: `sql/flex-submit-candidates.sql`(Task 1), `tools/flex-rules-check.cjs`(Task 2), Task 3의 양식 이름·첨부 방법
- Produces: 예약 작업 프롬프트와 "상신해" 세션이 참조할 절 제목 `## 임시저장 절차`, `## 상신 절차`

- [ ] **Step 1: 실패하는 시험 쓰기**

`tests/flex-submit-doc.test.cjs`:

```js
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const doc=()=>fs.readFileSync(path.join(__dirname,'../FLEX-SUBMIT.md'),'utf8');

test('절차 문서는 조회문·검사 도구·두 절차를 가리킨다',()=>{
 const d=doc();
 for(const s of ['sql/flex-submit-candidates.sql','tools/flex-rules-check.cjs','## 임시저장 절차','## 상신 절차','[경영지원 ','flex_url'])
  assert.ok(d.includes(s),s);
});

test('절차 문서에 개인정보·비밀값이 없다',()=>{
 const d=doc();
 assert.doesNotMatch(d,/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/,'메일 주소');
 assert.doesNotMatch(d,/\bU[A-Z0-9]{8,}\b/,'슬랙 ID');
 assert.doesNotMatch(d,/xox[abp]-|sk-[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}/,'토큰');
});

// 실명은 레포에 적지 않는다. 이 PC에 로컬 규칙표가 있으면 그 이름들이 문서에 없는지 본다(CI에는 파일이 없어 건너뜀).
const LOCAL_RULES='C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json';
test('로컬 규칙표의 실명이 절차 문서에 없다',{skip:!fs.existsSync(LOCAL_RULES)},()=>{
 const d=doc();const rules=JSON.parse(fs.readFileSync(LOCAL_RULES,'utf8'));
 const names=Object.values(rules).flatMap(r=>[...r.approvers,...r.cc]).filter(n=>n.trim().length>=2);
 for(const n of names)assert.ok(!d.includes(n),'실명 포함');
});

test('SUPPORT.md가 절차 문서를 안내한다',()=>{
 assert.ok(fs.readFileSync(path.join(__dirname,'../SUPPORT.md'),'utf8').includes('FLEX-SUBMIT.md'));
});
```

- [ ] **Step 2: 시험 실패 확인**

Run: `node --test tests/flex-submit-doc.test.cjs`
Expected: FAIL — `ENOENT ... FLEX-SUBMIT.md`

- [ ] **Step 3: `FLEX-SUBMIT.md` 쓰기**

Task 3에서 확인한 양식 이름·첨부 방법이 아래 문구와 다르면 해당 줄만 실제에 맞게 고친다(실명은 넣지 않는다).

````markdown
# 경영지원 요청 Flex 상신 대행

경영지원 요청(SUPPORT.md) 중 Flex 결재가 필요한 건을 Claude가 Flex에 임시저장하고, 사용자가 "상신해"라고 하면 상신해 링크를 요청에 붙입니다. 화면·DB 구조는 바꾸지 않습니다.

설계: `docs/superpowers/specs/2026-12-08-flex-submit-design.md`

## 준비물

- **규칙표**: 레포 밖 로컬 파일 `C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json` (실명이 있어 레포에 넣지 않음). 모양은 `flex-rules.example.json`. 쓰기 전에 항상 검사합니다:
  `node tools/flex-rules-check.cjs "C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json"` → `OK`가 아니면 멈추고 알림.
- **대상 조회문**: `sql/flex-submit-candidates.sql`을 Supabase 커넥터 `execute_sql`로 그대로 실행(읽기 전용, 운영 프로젝트).
- **Chrome의 Claude**: Flex와 대시보드에 로그인된 사용자 Chrome. 새 탭에서 작업하고 끝나면 닫습니다.
- **첨부 작업 폴더**: `C:/Users/sylee/Desktop/클로드/경영지원_Flex/첨부작업/<short_id>/`. 상신이 끝난 건의 폴더는 지웁니다.

## 지키는 것

- 예약 작업은 **임시저장까지만** 합니다. 상신 버튼은 사용자가 그 건에 "상신해"라고 한 뒤에만 누릅니다.
- 예약 작업은 DB에 쓰지 않습니다. DB 쓰기는 상신 뒤 `support_requests.flex_url` 한 칸뿐입니다.
- 피네스트는 결재선·참조에 넣지 않습니다. 양식 기본 결재선에 있으면 지웁니다.
- 규칙표에서 `confirmed: false`인 종류는 임시저장하지 않습니다.
- 첨부는 이름·내용이 그 거래처·그 건과 맞는 것만 씁니다. 이름이 비슷한 다른 회사 파일을 넣지 않습니다. 추정으로 채우지 않습니다.
- 비밀번호·토큰은 어디에도 적지 않습니다.

## 임시저장 절차

예약 작업(평일 10:00·14:00)이 이 순서로 합니다.

1. 규칙표 검사(위 명령). 실패하면 DM "Flex 규칙표 오류: <오류>" 후 종료.
2. `sql/flex-submit-candidates.sql` 실행. 실패하면 DM "경영지원 요청을 읽지 못함" 후 종료. 0건이면 DM 없이 종료.
3. Chrome에서 Flex를 엽니다. 로그인 화면이면 DM "Flex 로그인 필요" 후 종료(아무것도 저장하지 않음).
4. 건마다:
   1. 규칙표에서 `type_code` 항목을 찾습니다. `confirmed: false`면 '결재선 미확정으로 건너뜀'으로 기록하고 다음 건.
   2. **중복 확인**: Flex 임시보관함과 내 문서함(진행중)에서 `[경영지원 <short_id>]`를 찾습니다. 있으면 '이미 임시저장됨'(문서 주소 포함)으로 기록하고 다음 건.
   3. 규칙표의 `form` 양식으로 새 문서를 엽니다. 제목은 `[<거래처>] <요청 제목> [경영지원 <short_id>]`.
   4. 칸 채우기: 요청의 `counterparty_text`·`amount_text`·`issue_date`·`note_text`와 `details`를 양식 칸에 옮깁니다. 칸 대응은 대시보드 "Flex에 붙여넣을 내용 복사" 문구(`support-model.js`의 `FIELDS`)와 같게 합니다. 값이 없는 필수 칸은 비우고 '정보 부족: <칸>'으로 기록합니다.
   5. 첨부:
      - 요청 첨부(`files`)를 대시보드 `support.html?id=<id>`에서 내려받아 첨부 작업 폴더에 둔 뒤 Flex 첨부 칸에 올립니다.
      - 규칙표 `required_files` 중 빠진 것은 Drive에서 찾습니다(연결 주문 `invoice_id`의 `invoice_drive_documents`, 거래처 Drive 폴더). 맞는 것만 Drive 커넥터로 내려받아 올립니다.
      - 그래도 없으면 '첨부 부족: <이름>'으로 기록하고 계속합니다.
      - 내려받기·올리기에 실패하면 '첨부 부족'으로 기록하고 계속합니다.
   6. 결재선: 양식 기본 결재선을 지우고 규칙표 `approvers`를 순서대로, `cc`를 참조로 넣습니다. 사람을 찾지 못하면 **임시저장하지 않고** '결재선 사람 못 찾음: <이름>'으로 기록하고 문서를 저장하지 않고 닫습니다.
   7. **임시저장**합니다. 저장된 문서 주소를 기록합니다.
   8. 양식이나 칸을 못 찾으면 그 건은 저장하지 않고 '화면 바뀜: <무엇>'으로 기록합니다(이 문서 갱신 필요).
5. 기록할 건이 하나라도 있으면 사용자에게 슬랙 DM 1통(받는 사람은 예약 작업 프롬프트에 있음). 건마다 한 줄:
   `<종류> | <거래처> | <금액> | 결재 <결재자> | 첨부 부족 <목록 또는 없음> | 정보 부족 <목록 또는 없음> | Flex <임시저장 주소> | 요청 support.html?id=<id>`
   끝에 "상신하려면 Claude에게 '경영지원 Flex 상신해 <short_id 또는 거래처>'라고 말해 주세요."
6. Chrome 탭을 닫습니다.

## 상신 절차

사용자가 Claude 세션에서 "경영지원 Flex 상신해 <short_id 또는 거래처>"라고 하면 그 세션이 합니다. 여러 건이면 건마다 반복합니다.

1. Flex 임시보관함에서 `[경영지원 <short_id>]` 문서를 엽니다(거래처로 말했으면 대상 조회문 결과에서 short_id를 찾고, 여러 건이면 사용자에게 고르게 합니다).
2. 제목·금액·첨부 목록·결재선·참조를 사용자에게 보여줍니다. 임시저장 뒤 요청 내용이 바뀌었으면(`sql/flex-submit-candidates.sql` 다시 실행해 비교) 차이를 같이 보여줍니다.
3. 사용자가 그 건에 "상신해"라고 이미 말했으므로 상신합니다. 상신 뒤 문서 주소(`https://flex.team/...`)와 문서번호를 확인합니다.
4. 운영 DB에 링크를 넣습니다(이 한 칸만):
   `update public.support_requests set flex_url = '<문서 주소>' where id = '<요청 id>' and flex_url = '';`
   1행이 바뀌었는지 확인합니다. 0행이면 누군가 이미 링크를 넣은 것이니 그 값을 보여주고 멈춥니다. 이력·슬랙 알림은 기존 트리거가 처리합니다.
5. 첨부 작업 폴더 `<short_id>`를 지웁니다.
6. 진행현황에 거래처·종류·문서번호를 남깁니다.

실패하면: 상신은 됐는데 링크를 못 넣었으면 사용자에게 문서 주소와 오류를 알려 대시보드 '요약 수정'에서 직접 붙이게 합니다.

## 바꿀 때

- 결재선이 바뀌면 로컬 규칙표만 고치고 검사 명령을 돌립니다.
- 대상 종류·상태를 바꾸면 `sql/flex-submit-candidates.sql`과 `tests/flex-submit-candidates.test.cjs`를 함께 고칩니다.
- Flex 화면이 바뀌면 이 문서의 해당 단계를 고칩니다.
````

- [ ] **Step 4: `SUPPORT.md` 안내 추가**

`SUPPORT.md`의 "**Flex 링크는 처리 전 필수**입니다" 문단 바로 다음 줄에 추가:

```markdown
- Flex 상신은 Claude가 대신 임시저장·상신할 수 있습니다(평일 10시·14시 점검, 상신은 사용자가 "상신해"라고 한 뒤). 절차는 `FLEX-SUBMIT.md`.
```

- [ ] **Step 5: 시험 통과 확인**

Run: `node --test tests/flex-submit-doc.test.cjs` → Expected: PASS 3/3
Run: `npm test` → Expected: 전체 통과(기존 수 + 14, 로컬 규칙표가 없는 PC에서는 1개 건너뜀)
Run: `npm run check` → Expected: 오류 없음

- [ ] **Step 6: 커밋**

```bash
git add FLEX-SUBMIT.md SUPPORT.md tests/flex-submit-doc.test.cjs
git commit -m "Flex 상신 대행: 절차 문서와 경영지원 안내"
```

---

### Task 5: PR·머지 (사용자 승인 필요)

화면 파일을 바꾸지 않으므로 배포 영향은 문서·SQL·도구뿐이다. DB 적용 없음.

- [ ] **Step 1: 전체 확인**

Run: `npm test` → 전체 통과. Run: `npm run check` → 오류 없음.
실명 점검: 로컬 규칙표의 이름이 이번 브랜치 변경분(`git diff origin/main`)에 하나도 없어야 한다.

Run:
```bash
node -e "const r=require('C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json');const n=[...new Set(Object.values(r).flatMap(x=>[...x.approvers,...x.cc]))];const out=require('child_process').execSync('git diff origin/main',{encoding:'utf8'});const hit=n.filter(x=>out.includes(x));console.log(hit.length?'실명 있음: '+hit.length+'개':'실명 없음')"
```
Expected: `실명 없음`. 있으면 그 줄을 역할 이름으로 바꾸고 다시 확인한다. 메일 주소도 `git diff origin/main | grep -E "[A-Za-z0-9._-]+@entropymakeup\.com"`로 0줄인지 본다.

- [ ] **Step 2: 사용자에게 푸시·PR 승인 받기**

- [ ] **Step 3: 푸시·PR**

```bash
git push -u origin claude/admin-tab-flex-approval-002d75
gh pr create --repo entropymakeup-official/entropysales --title "경영지원 요청 Flex 상신 대행: 조회문·규칙표 검사·절차 문서" --body "<요약 + 시험 결과 + 🤖 Generated with [Claude Code](https://claude.com/claude-code)>"
```

PR을 만든 뒤 `mcp__ccd_pr__get_status`로 확인하고 필요하면 `bind_pr`.

- [ ] **Step 4: CI 통과 후 사용자 승인 받고 머지**

---

### Task 6: 예약 작업과 첫 실행 확인

머지 뒤(절차 문서가 main 체크아웃 `C:/Users/sylee/Desktop/클로드/entropysales-dashboard`에 있어야 함). main 체크아웃을 `git pull`로 최신화하고 시작.

**Interfaces:**
- Consumes: main 체크아웃의 `FLEX-SUBMIT.md` `## 임시저장 절차`, 로컬 규칙표

- [ ] **Step 1: 사용자 슬랙 ID 찾기**

Slack 커넥터 `slack_search_users`로 사용자 본인을 찾는다. ID는 예약 작업 프롬프트에만 넣고 레포·진행현황에 적지 않는다.

- [ ] **Step 2: 예약 작업 만들기**

`mcp__scheduled-tasks__create_scheduled_task`: 이름 `flex-submit-draft`, 일정 평일 10:00·14:00(cron `0 10,14 * * 1-5`, 로컬 시간), 작업 폴더 `C:/Users/sylee/Desktop/클로드/entropysales-dashboard`. 프롬프트:

```
C:/Users/sylee/Desktop/클로드/entropysales-dashboard/FLEX-SUBMIT.md 의 "## 임시저장 절차"를 그대로 따른다.
- 상신 버튼은 절대 누르지 않는다. DB에 쓰지 않는다.
- 슬랙 DM 받는 사람: <Step 1의 사용자 슬랙 ID>
- 끝나면 C:/Users/sylee/Desktop/클로드/Codex_계정전환_인수인계_20260908/진행현황/flex-submit-run-<YYYYMMDD-HHMM>.md 에 결과(건수·건별 상태·DM 여부)를 적는다. 비밀값·메일 주소는 적지 않는다.
```

- [ ] **Step 3: 첫 수동 실행**

`run_scheduled_task`로 한 번 돌린다. 확인: (1) 대상 건이 Flex 임시보관함에 `[경영지원 <short_id>]` 제목으로 있음 (2) 결재선·참조가 규칙표와 같고 피네스트 없음 (3) 첨부가 올라갔거나 '첨부 부족'으로 기록됨 (4) DM 1통 (5) 운영 DB `flex_url` 변화 없음(`select count(*) from support_requests where flex_url <> ''` 실행 전후 같음). 대상이 0건이면 DM이 없어야 하고, 그 사실을 사용자에게 알린다(시험 요청은 만들지 않는다 — 사용자 방침).

- [ ] **Step 4: 두 번째 수동 실행(중복 확인)**

다시 돌려 임시보관함에 같은 short_id 문서가 하나뿐인지, DM이 '이미 임시저장됨'으로만 나오는지 확인한다.

- [ ] **Step 5: 결과 보고**

사용자에게 건별 임시저장 주소와 상태를 보여주고, 상신은 "상신해"를 기다린다.

---

### Task 7: 기록

- [ ] **Step 1:** 진행현황 `management-support-requests-20261127.md`에 PR 번호·머지 커밋·예약 작업 이름·첫 실행 결과·남은 일(미확정 종류) 기록.
- [ ] **Step 2:** 메모리 `flex-submit-proxy.md` 추가(운영 방식: 예약 임시저장 + "상신해" 후 상신, 규칙표 로컬 위치) 후 `MEMORY.md`에 한 줄.
