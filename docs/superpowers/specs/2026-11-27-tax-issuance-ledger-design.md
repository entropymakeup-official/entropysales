# 세금계산서·구매확인서 발급내역 반영 설계 (2026-11-27)

## 목적

해외영업 대시보드 '세금계산서' 메뉴는 거래처·월별 발행 상태를 사람이 고르는 화면이라, 실제로 발급된 계산서가 무엇인지 알 수 없다.
클로브에서 받은 실제 전자세금계산서와 uTradeHub 구매확인서를 대시보드 DB에 넣고, 거래처·월 줄마다 실제 발급 건을 붙여 **월별 발행 확인**을 할 수 있게 한다.

사용자 결정(2026-11-27):
- 용도: 월별 발행 확인 (주문별 증빙 배분은 하지 않는다).
- 갱신: 세금계산서·구매확인서 현황 페이지(Claude 아티팩트)를 갱신할 때 함께 가져온다. 가져온 내용은 변경 승인 요청 1건으로 올린다.

## 범위 밖

- 주문(인보이스) 단위로 계산서를 나눠 연결하는 일.
- 매입 계산서, 해외영업 거래처가 아닌 매출 계산서.
- 클로브·uTradeHub에 직접 접속하는 자동화. 스크립트는 이미 받아 둔 파일만 읽는다.
- 기존 손으로 고르는 상태(`tax_records`)를 지우거나 덮어쓰는 일.

## 1. 데이터

### 1-1. 세금계산서: 기존 `public.tax_invoice_amounts` 재사용

이미 있는 칸: `approval_number`(PK), `supplier_business_number`, `buyer_business_number`, `customer_id`, `written_date`, `issued_date`, `record_kind`(original/correction), `currency`(KRW), `supply_amount`, `vat_amount`, `gross_amount`, `evidence`(jsonb), `created_at`. 지금 1건.

클로브 행 → 표 칸:

| 클로브 | 표 |
|---|---|
| `id` (승인번호) | `approval_number` |
| `writeDate` / `issueDate` | `written_date` / `issued_date` |
| `partnerRegNo` | `buyer_business_number` |
| 회사 사업자번호(고정) | `supplier_business_number` |
| `supply` / `tax` / `total` | `supply_amount` / `vat_amount` / `gross_amount` |
| `kind`에 '수정' 포함 | `record_kind`='correction', 아니면 'original' |
| `kind`, `item`, `reason`, `note` | `evidence`: `{source:'clobe', tax_kind:'영세율'|'일반', item, reason, note, imported_at}` |

새 표를 만들지 않는 이유: 같은 내용(홈택스 계산서 원본 금액)을 담도록 이미 설계된 표이고, 거래처 연결을 승인 요청으로 고치는 규칙(사업자번호 일치)도 이미 있다.

### 1-2. 구매확인서: 새 표 `public.purchase_confirmations`

| 칸 | 내용 |
|---|---|
| `doc_number` text PK | 문서번호 (예: PKT2026…) |
| `customer_id` uuid not null → customers | 구매자(신청인) 거래처 |
| `buyer_business_number` text not null | 구매자 사업자번호 |
| `issued_date` date not null | 발급일 |
| `amount_krw` numeric not null | 금액 |
| `qty_text` text not null default '' | 수량 원문 (예: "12,552 EA") |
| `tax_invoice_approval_number` text null → tax_invoice_amounts | 연결된 계산서(알 때만) |
| `evidence` jsonb not null default '{}' | `{source:'utradehub', invoice_text, imported_at}` |
| `created_at` timestamptz default now() | |

RLS: 로그인한 사용자 읽기, 쓰기는 승인 함수만(기존 표들과 같은 방식).

### 1-3. 승인 함수 규칙 확장

운영의 `approval_private.apply_operations`는 `tax_invoice_amounts`에 대해 update(customer_id만)만 허용한다. 기존 패치들처럼 설치된 정의에서 정확한 문자열을 찾아 바꾸는 SQL 한 파일로 확장한다. 문자열이 예상과 다르면 아무것도 바꾸지 않고 멈춘다.

- `tax_invoice_amounts` **insert** 허용 조건: 승인번호·날짜·금액·구분이 모두 있고, `supply+vat=gross`, `currency='KRW'`, `customer_id` 거래처의 사업자번호(숫자만)가 `buyer_business_number`와 같아야 한다. 같은 승인번호가 이미 있으면 실패(PK).
- `tax_invoice_amounts` update는 지금처럼 customer_id만. delete는 계속 금지.
- `purchase_confirmations`를 허용 목록에 추가: insert는 사업자번호 일치 조건, update는 `customer_id`·`tax_invoice_approval_number`만, delete 금지.
- 롤백 SQL을 같이 둔다.

## 2. 가져오기 스크립트 `tools/tax-issuance-import.cjs`

입력(로컬 파일, 저장소에 두지 않음):
- 클로브 계산서 JSON (현황 페이지 `inv`·`inv_prev` 데이터셋 파일과 같은 형식: 배열, 칸 `id,type,issueDate,writeDate,partner,partnerRegNo,item,supply,tax,total,kind,reason,note`).
- 구매확인서 JSON 배열 (현황 페이지 `data/trade/purchase_confirmations` 문서 형식: `number,date,buyer,buyerRegNo,amount,qty,invoice,side`).

처리 (순수 함수 `buildImport(input, dashboard)` + 얇은 실행부):
1. `type==='매출'`만 남긴다.
2. 사업자번호(숫자만)로 대시보드 거래처와 맞춘다. 맞는 거래처가 하나면 연결.
3. 사업자번호가 같은 거래처가 여러 개면(스타일앤코·스타일앤코(리셀러)) 품목명으로 고른다: `item`에 '에이엘케이'·'리셀'·'STCR' 중 하나가 있으면 코드 STCR, 아니면 STC (2026 실제 품목명 확인: 리셀러 매출은 '스타일앤코 에이엘케이_N월'·'스타일앤코 리셀 N월'). 이 규칙은 거래처 코드 표 하나로 두고, 표에 없는 중복 사업자번호는 '연결 보류'로 보고만 한다.
4. 맞는 거래처가 없으면 버린다(해외영업 거래처가 아님). 개수만 보고.
5. DB에 이미 있는 승인번호·문서번호는 뺀다.
6. 구매확인서의 `invoice` 문구에서 날짜·금액을 읽어, 같은 거래처의 같은 금액 계산서가 하나뿐일 때만 `tax_invoice_approval_number`를 채운다.
7. 결과: 승인 요청 operations 배열 + 보고(새로 넣을 건수, 거래처별 건수, 연결 보류, 제외).

실행부: 입력 파일들(계산서, 구매확인서, 거래처 목록, DB에 이미 있는 번호)을 읽어 보고를 출력하고 `--out` 파일에 operations를 쓴다. 제출은 Claude가 대시보드 페이지(사용자 로그인 세션)에서 `submit_change_request`로 한다. 스크립트는 DB에 접속하지 않고 비밀키를 쓰지 않는다.

## 3. 세금계산서 화면

`DashboardModel.summarizeTax`는 그대로 두고, 새 순수 함수 `TaxIssuance.attach(taxRows, issued, confirmations, customers)`를 둔다 (`tax-issuance.js`, 브라우저·node 양쪽).

- 거래처·월 줄마다: 같은 거래처의 **작성월=그 줄의 월**인 계산서 목록, 합계, 영세/일반, 그 계산서에 연결된 구매확인서.
- 계산서가 있으면 상태 칸 옆에 '발행 확인(계산서 n건)' 배지. 손으로 고른 상태값은 그대로 두고 지우지 않는다.
- 차이: 줄의 공급가액 집계분과 계산서 공급가액 합계의 차이를 보여 준다(0이면 표시 안 함).
- 줄의 월은 발주월이고 계산서는 작성월이라, 출고월이 다른 주문이 있는 줄은 기존 노란 배지 옆에 '출고월 계산서' 안내를 붙인다.
- 그 거래처·작성월에 주문 줄이 없는 계산서는 화면 아래 '주문 줄에 연결되지 않은 계산서' 표로 모은다.
- KPI에 '계산서 확인 n건 / 합계'를 추가한다.
- Excel 다운로드에 승인번호·계산서 합계·차이·구매확인서 칸을 추가한다.
- 데이터 읽기: `app.js` 초기 병렬 조회에 두 표를 추가. 읽기 실패 시 화면은 기존대로 보이고 "발급내역을 읽지 못했어요" 안내만 띄운다.

## 4. 오류 처리

- 가져오기: 입력 형식이 다르면 아무것도 만들지 않고 어느 행이 왜 틀렸는지 보고. 금액 합이 안 맞는 행은 제외하고 보고.
- 승인: 같은 승인번호가 그 사이 들어왔으면 PK 오류로 요청 전체가 실패한다 → 다시 dry-run해서 새로 만든다.
- 화면: 거래처 연결이 없는 계산서는 표시하지 않는다(가져오기 단계에서 걸러짐).

## 5. 테스트

- `tests/tax-issuance-import.test.cjs`: 매출만 남김, 사업자번호 대조, STC/STCR 품목명 분기, 미등록 중복 사업자번호 보류, 기존 승인번호 제외, 수정 계산서 구분, 구매확인서 연결(유일할 때만).
- `tests/tax-issuance.test.cjs`: 작성월 기준 묶기, 차이 계산, 연결 안 된 계산서 목록.
- `tests/tax-issuance-db.test.cjs` (pglite): 승인 함수 insert 허용·사업자번호 불일치 거부·delete 거부·purchase_confirmations update 칸 제한.
- 테스트 자료는 가짜 거래처·가짜 금액만 쓴다(공개 레포 검사 통과).

## 6. 반영 순서

1. PR 머지 (사이트 반영).
2. 사용자가 SQL 편집기에서 `sql/tax-issuance.sql` 실행.
3. Claude가 현황 페이지 파일로 dry-run → 보고 → `--submit` 파일로 승인 요청 1건 제출 → 사용자 승인.
4. '세금 점검' 루틴(매월 3일)과 현황 페이지 갱신 절차에 "가져오기 dry-run → 승인 요청" 단계를 추가.
