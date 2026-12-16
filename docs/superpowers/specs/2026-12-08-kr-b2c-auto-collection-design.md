# 국내 B2C 자동 수집 설계 (2단계-1)

- 작성: 2026-12-08 (사용자 승인: 범위·접근안·설계 3개 절, 2026-12-08)
- 상위 설계: `docs/superpowers/specs/2026-12-03-domestic-b2c-revenue-recognition-design.md` (이하 '매출 인식 스펙')
- 이 레포는 공개 상태다. 수수료율·거래 조건·외부 업체 연락처·키 값은 이 문서와 코드에 넣지 않는다.

## 1. 목적과 범위

매출 인식 스펙 2단계(결산 매출·정산 대사·월 마감)는 세 덩어리로 나눠 차례로 만든다.

1. **자동 수집 (이 문서)**: 결산 계산에 필요한 원자료를 매일 운영 DB에 쌓는다.
2. 결산 매출 계산 + 월 마감표 화면 + 정산 엑셀·수기 채널 금액 입력 (별도 스펙).
3. 정산 대사·차이 사유 입력·마감 보류/완료 (별도 스펙).

자동 수집을 먼저 하는 이유:
- 카페24 리프레시 토큰은 2주 만료다(현재 토큰 2026-12-17 만료). 매일 실행이 토큰을 갱신하면 재발급이 필요 없다.
- 12월분 원자료가 12월 중에 DB에 쌓여 있어야 1월 초 12월 마감에 2번 덩어리를 바로 쓸 수 있다.

매출 인식 스펙 8절의 '2027년 1월 구현' 일정은 2026-12-08 사용자 결정("12월에도 새 기능 계속")으로 앞당긴다.

### 1.1 출처별로 얻는 것 (2026-12-08 확인)

11월 이지어드민 적재 행(`erp.kr_b2c_order_lines`, 유형 A·B)으로 확인한 이지어드민의 한계:

| 항목 | 지그재그·무신사·W컨셉·29CM | 쿠팡 | 스마트스토어·자사몰 |
|---|---|---|---|
| 주문 상품행·판매금액 | 있음 | 있음 | 있음 |
| 출고 상태·배송일 | 일부('접수'로 남는 행 많음, 무신사 524행 중 165행) | 일부 | 일부 |
| 출고 전 취소 | 있음 | 있음 | 있음 |
| 정산금액 | 판매금액 복사(차이 0행) | 0원 | 정산 예정 금액 |
| 출고 후 반품·환불 | 0건 | 0건 | 0건 |

그래서 출처를 이렇게 나눈다.

| 출처 | 채우는 것 | 방법 |
|---|---|---|
| 이지어드민 | 모든 채널의 주문 상품행·상태·출고 전 취소 | 브라우저 예약 작업으로 매일 파일 다운로드 → 1단계 적재기 |
| 파스토 OpenAPI | 이지어드민에 '접수'로 남은 출고의 실제 출고일(2026-11-23 이후) | API 수집기 |
| 스마트스토어 2개(엔트로피, 모란디파크) | 발송일, 정산대상금액, 배송비 정산, 반품·취소 완료일 | API 수집기 |
| 카페24 자사몰 2개(엔트로피, 모란디파크) | 출고일, 금액·할인, 환불·반품 확정일 | API 수집기 |

범위 밖(2번 덩어리 또는 이후):
- 공개 판매자 API가 없거나 키 권한이 넓은 채널(지그재그·무신사·W컨셉·29CM·쿠팡·토스페이먼츠)의 정산금액·반품: 월 1회 엑셀 업로드.
- 수기 채널(다이소·시코르·카카오선물하기·공구·무신사 오프라인·올리브영(에이원)) 금액 입력.
- 결산 매출 계산, 화면.
- 쿠팡 API, 키 신규 발급, 이지어드민·파스토 FMS 설정 변경.

## 2. 구조

### 2.1 A. API 수집기

- 파일: `tools/kr-b2c-sync.cjs`(실행·설정·DB 호출), `tools/kr-b2c-sync-core.cjs`(응답 → 표 행 변환, 기간 계산, 순수 함수).
- 실행: 이 PC(파스토 등록 고정 IP 회선) 작업 스케줄러 `Entropy KR B2C Sync`, 매일 08:00, `conhost --headless`. 놓친 실행은 PC가 켜진 뒤 한 번 실행한다. 09:00 이지어드민 예약 작업이 이 실행 결과까지 확인해 알림을 한 번에 보낸다(4절).
- 파스토 API 호출(인증·출고 목록·상세)은 `tools/fassto-sync-core.cjs`의 것을 재사용한다.

출처별 요청과 다시 받는 범위:

| 출처 | 요청 | 다시 받는 범위 |
|---|---|---|
| 스마트스토어 상품주문 | `GET /v1/pay-order/seller/product-orders/last-changed-statuses`로 바뀐 상품주문번호를 모은 뒤 `POST /v1/pay-order/seller/product-orders/query`로 상세 조회 | 마지막 반영 시각 −3일 ~ 지금 |
| 스마트스토어 정산 | `GET /v1/pay-settle/settle/case` (기간 유형 `SETTLE_CASEBYCASE_SETTLE_BASIS_DATE`, 하루씩) | 마지막 반영일 −7일 ~ 어제 |
| 카페24 주문 품목 | `GET /api/v2/admin/orders?embed=items` (주문일 기준, 500건씩) | 주문일 최근 60일 |
| 파스토 출고 | `GET /api/v1/delivery/{cstCd}/{start}/{end}/ALL/{outDiv}` (택배·차량), 품목은 `GET /api/v1/delivery/detail/{cstCd}/{slipNo}` | 최근 14일 |

- 처음 실행은 2026-11-01부터 채운다. 빈 기간은 한 번에 최대 90일까지 채운다.
- 네이버 API는 한 번에 조회할 수 있는 시간 범위가 24시간이므로 하루씩 나눠 부른다.

### 2.2 B. 이지어드민 다운로드 예약 작업

- 방식: 파스토 FMS 재고 갱신(`tools/fassto-sync-routine.txt`)과 같은 브라우저 예약 작업. 절차 파일 `tools/kr-b2c-ezadmin-routine.txt`.
- 시각: 평일 09:00, 실패 시 11:30·14:30 재시도. 그날 성공 기록(`kr_b2c_sync_runs`의 `EZADMIN`)이 있으면 바로 끝낸다.
- 절차: 확장주문검색2 → 기간 기준 '발주일' → 최근 45일(매월 1~3일에는 지난달 1일부터) → 상태·판매처 전체, 상품 단위, 다운로드항목6(33열) → 다운로드관리자에서 받기 → `node tools/kr-b2c-import.cjs <파일> --basis collected --start … --end … --dry-run` → 이상이 없으면 같은 명령을 `--dry-run` 없이 실행.
- 발주일 기준 45일 재수집으로 '접수→배송', '취소' 같은 상태 변경이 반영된다. 같은 행은 다시 쓰지 않고 바뀐 행만 `erp.kr_b2c_order_line_changes`에 남는다(1단계 그대로). 매월 1~3일 지난달 재수집은 매출 인식 스펙 4절 ①을 대신한다.
- 금지: 비밀번호·인증번호 입력, 로그인 버튼 누르기, 이지어드민 설정 변경. 로그인이 풀려 있거나 다운로드가 시간 초과(11/17)·DB 연결 오류(11/24)로 실패하면 아무것도 바꾸지 않고 끝낸다.
- 적재기가 기간 밖 행·읽지 못한 행·이상값으로 거부하면 적재하지 않고 알린다(`--skip-abnormal`은 사람이 판단할 때만 쓴다).
- 받은 파일은 `%USERPROFILE%\.entropy-kr-b2c-sync\ezadmin\`에 날짜별로 보관한다(매출 인식 스펙 6.1 원본 보관). 수령자 정보가 없는 33열 양식만 받는다.
- 적재가 끝나면 `node tools/kr-b2c-sync.cjs --report EZADMIN ok|error --start … --end … --message …`로 실행 기록을 남기고, `node tools/kr-b2c-sync.cjs --status`로 08:00 API 수집 결과를 확인해 알림(4절)에 함께 넣는다.

### 2.3 설정과 비밀값

- 키는 이미 저장된 것을 그대로 쓴다. 새로 발급하거나 다른 위치로 옮기지 않는다.
  - 네이버: `%LOCALAPPDATA%\BG-ERP\NaverCommerce\<스토어>.dpapi.xml`
  - 카페24: 앱 정보 `%LOCALAPPDATA%\BG-ERP\Cafe24\` 저장본, 토큰 `%LOCALAPPDATA%\BG-ERP\Cafe24\<몰>.token.dpapi`. 수집기가 갱신한 토큰을 같은 형식(현재 Windows 사용자 DPAPI)으로 다시 쓴다. 11월에 쓴 파이썬 도구와 같은 파일을 같이 쓸 수 있어야 한다.
  - 파스토: 기존 파스토 동기화 설정.
- DB 주소·anon 키와 DB 전용 열쇠(`SYNC_KEY`)는 1단계 이지어드민 적재기처럼 글로벌 B2C 자동 업데이트 설정(`%USERPROFILE%\.entropy-b2c-sync`, DPAPI)을 같이 쓴다. 열쇠 검사도 같은 `erp.b2c_sync_key_ok`다.
- 수집기 작업 폴더: `%USERPROFILE%\.entropy-kr-b2c-sync\` (`logs\`, 실행 잠금, 파스토 출고 상세 캐시 `fassto-state.json`, `ezadmin\` 원본 파일).
- 저장소·로그·DB에는 키·토큰을 남기지 않는다. 로그에는 출처·기간·건수·오류 메시지만 쓴다.

## 3. 데이터

모두 운영 DB `erp` 스키마. 개인정보(주문자·수령자 이름, 주소, 연락처, 이메일, 계좌, 개인통관부호)는 저장하지 않는다. API 응답 원본 JSON을 통째로 저장하지 않고 출처별로 정한 칸만 넣는다.

### 3.1 원본 행 표와 칸 목록

다섯 출처를 표 하나(`erp.kr_b2c_source_rows`)에 담고, 출처마다 허용 칸·형식을 `erp.kr_b2c_source_fields`에 둔다. 2번 덩어리는 출처별 보기(view)로 형식이 있는 칸을 읽는다. 출처마다 표·함수를 따로 만드는 것보다 검사·이력·재수집 처리가 한 곳에 모인다(2026-12-08 계획 단계 변경).

`erp.kr_b2c_source_rows`: `source_code`, `account_code`(스토어·몰, 파스토는 `fassto`), `row_key`, `data`(jsonb, 허용 칸만), `revision`, `first_seen_at`, `updated_at`. 키는 (`source_code`, `account_code`, `row_key`).

| 출처(`source_code`) | 보기 | `row_key` | 칸(형식) |
|---|---|---|---|
| `NAVER_ORDER` | `erp.kr_b2c_naver_product_orders` | 상품주문번호 | `product_order_id`, `order_id`, `product_order_status`, `claim_type`, `claim_status`, `product_id`, `seller_product_code`, `option_code`(text) · `ordered_at`, `paid_at`, `dispatched_at`(발송일), `delivered_at`, `decided_at`(구매확정), `cancel_completed_at`, `return_completed_at`(ts) · `quantity`, `unit_price`, `product_discount_amount`, `total_payment_amount`, `expected_settlement_amount`, `delivery_fee_amount`(int) |
| `NAVER_SETTLE` | `erp.kr_b2c_naver_settlements` | 상품주문번호·정산 구분·상품주문 구분·정산기준일 | `product_order_id`, `order_id`, `product_order_type`(상품·배송비), `settle_type`(text) · `settle_basis_date`, `settle_expect_date`, `settle_complete_date`(date) · `pay_settle_amount`(정산대상금액), `commission_amount`(수수료 합), `benefit_settle_amount`, `settle_amount`(정산 예정·완료 금액)(int) |
| `CAFE24_ITEM` | `erp.kr_b2c_cafe24_order_items` | 품목코드 | `order_item_code`, `order_id`, `order_status`, `claim_code`, `product_no`, `product_code`, `variant_code`, `payment_method`, `market_id`, `order_place_name`(text) · `order_date`, `payment_date`, `shipped_date`, `delivered_date`, `purchase_confirmation_date`, `cancel_date`, `refund_date`, `return_confirmed_date`(ts) · `paid`, `canceled`(bool) · `quantity`, `product_price`, `option_price`, `additional_discount_price`, `coupon_discount_price`, `app_item_discount_amount`, `payment_amount`(int) |
| `FASSTO_OUT` | `erp.kr_b2c_fassto_outbounds` | 출고요청번호 | `slip_no`, `ord_no`(주문번호), `shop_name`, `sales_channel`, `out_div`(parcel·car), `work_status`(ORDER·WORKING·DONE·CANCEL·SHORTAGE), `parcel_name`(text) · `ord_date`, `out_date`(date, 출고완료 상태일 때 `outDt` = FMS 출고일자) · `done_at`(ts, 출고완료 상태일 때 `updTime`, 참고용) · `has_invoice`(bool) |
| `FASSTO_ITEM` | `erp.kr_b2c_fassto_outbound_items` | 출고요청번호·상품코드 | `slip_no`, `product_code`(text) · `quantity`(int, 같은 상품코드는 합산) |

- 금액은 원 단위 정수, 시각은 KST를 붙인 ISO 문자열(`2026-11-03T10:00:00+09:00`)로 넣고 보기에서 `timestamptz`로 바꾼다.
- 같은 키가 한 응답에 두 번 나오면 수집기가 금액을 합쳐 한 행으로 보낸다(네이버 정산 조정 행, 파스토 같은 상품 다른 유통기한).
- 이지어드민 행과의 연결: 네이버 `product_order_id` = 이지어드민 주문상세번호, 카페24 `order_id`·파스토 `ord_no` = 이지어드민 주문번호. 이 문서 범위에서는 저장만 하고, 연결은 2번 덩어리 결산 계산에서 한다.
- 파스토 출고일은 목록·상세 응답의 `outDt`를 `out_date`로 쓴다. 2026-12-08 11월 대조에서 FMS 엑셀 출고일자와 2,290건 모두 같았다. `updTime`(`done_at`)은 마지막 변경 시각이라 285건이 하루 달라 출고일로 쓰지 않는다.

### 3.2 운영 표

| 표 | 내용 |
|---|---|
| `erp.kr_b2c_source_changes` | 원본 행이 바뀔 때 `source_code`, `account_code`, `row_key`, 이전·이후 `data`, 시각 |
| `erp.kr_b2c_sync_runs` | 실행마다 출처(`NAVER_ORDER`·`NAVER_SETTLE`·`CAFE24_ITEM`·`FASSTO`·`EZADMIN`), 계정, 결과(ok·error), 기간, 메시지(키·토큰 제외, 300자), 시각. 출처·계정별 최근 200건만 남긴다 |

다음 실행이 어디서부터 받을지는 `kr_b2c_sync_runs`의 출처·계정별 마지막 성공 기간 끝으로 정한다(따로 상태 표를 두지 않는다).

### 3.3 함수와 권한

- 쓰기(anon + `SYNC_KEY`, `erp.b2c_sync_key_ok`로 검사):
  - `public.kr_b2c_sync_ingest(p_key text, p_source text, p_account text, p_rows jsonb)`: 최대 3,000행. 행마다 `row_key`와 `data`를 받는다. `data`에 칸 목록에 없는 칸이 있거나 형식이 틀리면 묶음 전체를 거부한다(개인정보가 실수로 들어오지 않게). 같은 키·같은 내용이면 그대로 두고, 다르면 갱신하고 `revision`+1, 이전 값을 `kr_b2c_source_changes`에 남긴다. 결과 `{new, changed, same}`.
  - `public.kr_b2c_sync_report(p_key, p_source, p_account, p_status, p_start, p_end, p_message)`: 실행 기록.
  - `public.kr_b2c_sync_last(p_key)`: 출처·계정별 마지막 실행(결과·메시지·시각)과 마지막 성공 기간 끝. 수집기 기간 계산과 `--status`에 쓴다.
- 읽기: 원본·이력 표는 회사 계정이 직접 읽지 못한다(RLS 켜고 정책 없음, 권한 회수). 화면용 읽기 함수는 2번 덩어리에서 만든다. 이번에는 회사 계정(`@entropymakeup.com`, 관리자 내부 계정)이 출처별 최근 실행 상태만 보는 `public.get_kr_b2c_sync_status()`를 둔다(비밀값·원본 행 없음).
- Supabase 서비스 역할 키는 PC에 두지 않는다.
- 규모: 월 네이버 약 1,500행, 카페24 약 1,000행, 파스토 약 3,000행(품목 포함). 무료 요금제 용량 안이다.

## 4. 오류 처리와 알림

| 상황 | 처리 |
|---|---|
| 출처 하나 실패(토큰 만료, 401·403, 시간 초과) | 그 출처·계정만 건너뛰고 나머지는 계속. `kr_b2c_sync_runs`에 실패로 기록하므로 마지막 성공 기간 끝이 그대로여서 다음 실행이 빠진 기간부터 다시 받는다 |
| 카페24 리프레시 실패 | 그 몰만 멈추고 '카페24 재연결 필요'를 알린다. 재연결(OAuth 승인)은 사용자가 한다 |
| 파스토 `INVALID_ACCESS`(등록 IP가 아님) | 파스토만 건너뛴다 |
| 허용하지 않은 칸·이상값 | 그 묶음은 넣지 않고 오류 기록 |
| 같은 기간 재수집 | 같은 내용은 변화 없음(멱등) |
| PC가 꺼져 있었음 | 다음 실행이 최대 90일까지 빈 기간을 채운다 |
| 이지어드민 로그인 풀림·다운로드 실패 | 아무것도 바꾸지 않고 끝냄, 재시도 시각에 다시 |

알림: 수집기(Node)에는 슬랙 권한을 두지 않는다. 09:00 이지어드민 예약 작업이 `--status`로 08:00 API 수집 결과를 보고, 이지어드민·API 중 실패가 있을 때만 이상윤 본인 슬랙 DM 한 통으로 묶어 보낸다. 성공하면 보내지 않는다. 이지어드민 로그인이 풀려 있으면 첫 시도 때 한 통, 14:30 마지막 시도까지 실패하면 한 통 더.

## 5. 시험

### 5.1 단위 시험 (`tests/kr-b2c-sync.test.cjs`)
- 네이버·카페24·파스토 응답 견본 → 표 행 변환: 개인정보 칸이 빠지는지, 금액·날짜(KST)·상태 변환이 맞는지.
- 다시 받을 기간 계산(마지막 반영 시점, 최초 2026-11-01, 최대 90일, 네이버 24시간 분할).
- 카페24 토큰 만료 임박 시 갱신, 갱신 실패 시 그 몰만 실패 처리.
- 견본에는 실제 개인정보를 넣지 않는다(가짜 값).

### 5.2 DB 시험 (`tests/kr-b2c-sync-db.test.cjs`, 기존 DB 시험 방식)
- 열쇠 없이·틀린 열쇠로 쓰기 거부, 모르는 칸·틀린 형식 거부.
- 같은 입력 재전송 시 변화 없음, 바뀐 행은 `revision`과 이력이 남음.
- 회사 계정이 원본 표를 직접 읽을 수 없음.

### 5.3 실데이터 대조 (적재 전 확인 단계)
2026-11분을 `--dry-run`으로 받아 11월 수작업 마감 자료와 비교하고 결과를 사용자에게 보고한 뒤 실제 적재한다.
- 스마트스토어: `202611_스마트스토어_*_네이버상태.csv`(발송일·상태), `*_건별정산_*.csv`(정산대상금액), `*_클레임완료_11월.csv`(반품·취소 완료).
- 카페24: `202611_카페24_*_주문품목_*.csv`, `202611_자사몰_카페24대조.csv`.
- 파스토: `202611_파스토출고_정규화.csv`의 출고 건수·출고일자.

## 6. 적용 순서 (기능 1PR)

1. 이 스펙 → 구현 계획(`docs/superpowers/plans/`).
2. SQL(`sql/kr-b2c-sync.sql`), 수집기, 이지어드민 절차 파일, 시험, 운영 문서(`KR-B2C.md`에 '자동 수집' 절). 새 의존성: `bcryptjs`(네이버 토큰 서명, 순수 JS).
3. 11월 dry-run 대조 보고 → 사용자 확인.
4. 운영 DB 적용, 실제 적재, 작업 스케줄러·브라우저 예약 작업 등록.
5. 2026-12-17 전에 카페24 토큰이 매일 갱신되는지 `kr_b2c_sync_runs`로 확인.

## 7. 확인되지 않은 것

- 파스토 `updTime`이 FMS 엑셀 출고일자와 같은지(5.3에서 확인).
- 네이버 `last-changed-statuses`가 반품 완료·구매확정 변경까지 빠짐없이 돌려주는지(11월 클레임 완료 목록과 대조).
- 이지어드민 다운로드관리자의 시간 초과(11/17)·DB 연결 오류(11/24)가 다시 나는지. 반복되면 기간을 나눠 받는다.
- 카페24 자사몰에 토스페이먼츠 외 결제수단(네이버페이 주문형 등)이 있는지 — 결제수단 칸으로 확인 가능, 정산은 2번 덩어리.
