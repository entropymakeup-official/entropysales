# 국내 영업관리 1단계(거래처·채널) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 국내 거래처 아래에 채널·점포를 등록하고 B2C 판매처와 연결하는 표와 화면을 만든다.

**Architecture:** 새 표 3개는 기존 변경 요청 승인 구조(`approval_private.require_approval` 트리거 + `apply_operations` 허용 목록)에 얹는다. 화면 로직은 순수 함수 모듈 `kr-channels-model.js`에 두고, 화면은 `kr-channels.js`(목록·채널 입력 창)와 기존 거래처 창(`app.js`)에 붙인다. 저장은 거래처 창의 [변경 요청 제출] 한 번 = 변경 요청 1건.

**Tech Stack:** 바닐라 JS(브라우저 전역 + CommonJS 겸용 IIFE), Supabase(Postgres), node:test, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-17-kr-channels-design.md`

## Global Constraints

- 공개 레포: 실제 수수료율·금액·사업자번호·연락처를 코드·테스트·문서·커밋에 넣지 않는다. 테스트는 가짜 값만.
- 운영 DB 적용과 PR 병합은 본부장이 직접 말할 때만.
- 기존 표·기존 자료·대기 중인 변경 요청을 바꾸지 않는다(추가만).
- 허용 목록 패치는 운영 정의와 정확히 일치하는 marker로만: `'customer_retail_prices','purchase_confirmations') or a is null`.
- 화면 문구는 한국어.
- 끝나면 `npm run check`와 `npm test` 모두 통과.

---

### Task 1: DB 표·승인 연결 (`sql/kr-channels.sql`)

**Files:**
- Create: `sql/kr-channels.sql`
- Test: `tests/kr-channels-db.test.cjs`

**Interfaces:**
- Produces: 표 `public.kr_channels`, `public.kr_stores`, `public.kr_channel_sellers`(열은 spec 표 그대로), 함수 `public.get_kr_sales_sellers()` → `setof (seller_code text, seller_name text, type_code text)`. 허용 목록 끝이 `...,'purchase_confirmations','kr_channels','kr_stores','kr_channel_sellers') or a is null`.

- [ ] Step 1: DB 테스트 작성. 준비는 `tests/tax-issuance-db.test.cjs`와 같게(change-approvals → contracts → contacts → tax-invoice-amount-customer → customer-retail-prices → tax-issuance 순서 설치) + `create schema erp; create table erp.kr_b2c_sellers(seller_code text primary key, seller_name text, type_code text)`. 확인할 것:
  - 설치 후 허용 목록이 위 문자열로 바뀜, 대기 중 요청 그대로, 두 번 설치하면 `allowlist changed`로 전체 롤백
  - anon 읽기 거부, 회사 밖 계정 제출 `UNAUTHORIZED`, 직접 insert/update/delete/truncate 거부
  - 새 거래처 + 채널 + 점포 + 판매처 연결을 한 요청으로 제출(화면이 만든 uuid 사용) → 승인 후 반영
  - 채널 코드 형식(대문자·공백·1자·41자) 거부, 중복 거부
  - 거래 방식·상태·브랜드·마감 대상 허용값 밖 거부, `제외`인데 사유 빈칸 거부, 시작일 > 종료일 거부
  - admin_url이 http(s) 아니면 거부, 이메일 형식 거부
  - 같은 채널에 같은 점포명 거부, 점포 있는 채널 삭제 거부
  - 같은 판매처 코드 두 채널 연결 거부, 없는 판매처 코드 거부
  - `get_kr_sales_sellers()`: 회사 계정 OK, 회사 밖 `UNAUTHORIZED`, anon 거부
- [ ] Step 2: `node --test tests/kr-channels-db.test.cjs` → 파일 없음으로 FAIL
- [ ] Step 3: SQL 작성. `customer-retail-prices.sql` 패턴(표 → RLS → 읽기 함수·정책 → 승인 트리거 → 정리 트리거 → 허용 목록 패치 → `notify pgrst`), 한 트랜잭션.
- [ ] Step 4: 테스트 통과 확인
- [ ] Step 5: 커밋 `국내 채널 표 3개와 승인 연결 SQL`

### Task 2: 채널 모델 (`kr-channels-model.js`)

**Files:**
- Create: `kr-channels-model.js`
- Test: `tests/kr-channels-model.test.cjs`
- Modify: `package.json`(check에 `node --check kr-channels-model.js` 추가)

**Interfaces (전역 `KrChannels`, CommonJS도 같은 객체):**
- `SETTLE_MODELS=['위탁','판매분매입','특약매입','사입']`, `BRANDS=['엔트로피','모란디파크']`, `CHANNEL_STATUS=['준비','운영','휴점','종료']`, `STORE_STATUS=['준비','운영','종료']`, `SCOPES=['대상','제외']`
- `isDomestic(country:string):boolean` — South Korea/Korea/KR/대한민국/한국(대소문자·공백 무시)
- `bizDigits(biz):string`, `findBizDuplicate(customers, biz, exceptId):customer|null` — 숫자 10자리일 때만 비교
- `emptyChannel():object`, `validateChannel(draft, {allChannels, sellers}):string[]`
- `planChanges({customerId, before:{channels,stores,links}, draft:[{...channel, stores:[], sellerCodes:[]}], newId}):{errors:string[], changes:[table,action,key,values,before][]}` — 순서: 삭제(판매처 연결 → 점포 → 채널) 먼저, 그다음 채널 insert/update → 점포 → 판매처 연결. 새 행은 `newId()`로 uuid.
- `draftFor(customerId, {channels,stores,links}):draft[]`
- `groupForList({customers, channels, stores, links, sellers}, filters):{groups, excluded, unlinkedSellers}`

- [ ] Step 1: 단위 테스트 작성(국내 판정, 사업자번호 중복, 검사 메시지, 추가·수정·삭제 작업 순서, 점포·판매처 변경, 새 거래처 uuid, 목록 묶기·제외·미연결 판매처 수)
- [ ] Step 2: FAIL 확인
- [ ] Step 3: 구현
- [ ] Step 4: PASS 확인
- [ ] Step 5: 커밋 `국내 채널 입력 검사·변경 요청 모델`

### Task 3: 화면 (`kr-channels.js`, `app.js`, `index.html`)

**Files:**
- Create: `kr-channels.js`, `tests/kr-channels-ui.test.cjs`
- Modify: `app.js`(자료 불러오기, 거래처 창 채널 칸, `saveCust` 묶기, 사업자번호 중복, 거래처 마스터 국내·해외 필터, `go('kr-channels')`), `index.html`(메뉴·창·스크립트), `package.json`(check)

**Interfaces:**
- Consumes: Task 2의 `KrChannels.*`, Task 1의 표·함수
- Produces: 전역 `krChannelsPage.show()/hide()`, `openKrChannelEditor(index)`

- [ ] Step 1: 정적 UI 테스트(메뉴 `nav-kr-channels`가 `data-region="kr"`, 스크립트 순서 model → page → app, 거래처 창에 `c-kr-channels`, 거래처 마스터에 `fc-region`)
- [ ] Step 2: FAIL 확인
- [ ] Step 3: 구현
- [ ] Step 4: `npm run check`, 관련 테스트 PASS
- [ ] Step 5: 커밋 `국내 영업관리 거래처·채널 화면`

### Task 4: 안내 문서·전체 점검·PR

**Files:**
- Create: `KR-SALES.md`

- [ ] Step 1: `KR-SALES.md`(무엇을, 입력 순서, 승인, 운영 적용 순서) 작성
- [ ] Step 2: `npm run check` && `npm test` 전체 통과
- [ ] Step 3: 로컬 화면 확인(가능하면 브라우저로 메뉴·창 열림만)
- [ ] Step 4: 커밋, push, PR(실제 값 없는 설명). 운영 적용·병합은 하지 않음.
