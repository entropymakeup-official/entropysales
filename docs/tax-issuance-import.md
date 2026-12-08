# 세금계산서·구매확인서 가져오기 절차

발급내역을 세금계산서 메뉴에 반영하는 운영 절차입니다. 실제 사업자번호·금액·승인번호는 이 문서에 적지 않고, 아래 예시는 자리표시자를 씁니다.

1. 설치 (최초 1회)
   - `sql/tax-issuance.sql`을 Supabase SQL 편집기에서 한 번 실행합니다.
   - 되돌릴 때는 `sql/tax-issuance-rollback.sql`을 실행합니다. 승인 함수 변경만 되돌리며 테이블은 유지됩니다.

2. 입력 준비 (Claude가 수행)
   - 현황 페이지 아티팩트에서 `inv`·`inv_prev` 데이터셋 파일과 `data/trade/purchase_confirmations` 문서를 scratchpad로 내려받습니다.
   - Supabase MCP로 거래처를 `customers.json`에, 기존 발급 계산서를 `existing.json`에 저장합니다.
     - `select id,code,name,biz from customers` → `customers.json`
     - `select approval_number,customer_id,gross_amount from tax_invoice_amounts` → `existing.json`의 `invoices`
     - `select doc_number from purchase_confirmations` → `existing.json`의 `docNumbers`
   - `existing.json` 형식: `{"approvalNumbers":[],"docNumbers":[],"invoices":[{"approval_number","customer_id","gross_amount"}]}`
   - 입력 배열은 `[...]`이나 `{"rows":[...]}` 형태 모두 가능합니다.

3. 가져오기 실행 및 보고
   ```
   node tools/tax-issuance-import.cjs --invoices a.json[,b.json] --customers customers.json --existing existing.json --supplier <회사 사업자번호> --out ops.json [--confirmations pc.json]
   ```
   - 첫 줄 요약(새 계산서·구매확인서 건수, 이미 있음, 해외영업 거래처 아님, 연결 보류, 오류)을 사용자에게 보여 줍니다.
   - 연결 보류와 오류 건은 그대로 함께 보고하고, 임의로 반영하지 않습니다.
   - 구매확인서 중 상태가 '취소통보'인 건은 넣지 않고 '취소 제외'로 셉니다. 통화가 원화가 아닌 건은 `amount_krw`에 넣을 수 없어 오류('원화 아님(USD)' 등)로 보고합니다. 통화 칸이 없는 입력은 원화로 봅니다.

4. 승인 요청 제출
   - 대시보드 페이지에 로그인한 세션에서 다음을 실행합니다.
     ```js
     sb.rpc('submit_change_request', {
       p_operations: ops,
       p_reason: '<거래처 표기> 매출 계산서 n건·구매확인서 m건 반영 (YYYY-MM-DD 조회분)',
       p_client_id: crypto.randomUUID()
     })
     ```
   - 한 요청으로 제출합니다(서버 한도: 요청당 작업 1000건·5MB). 한도를 넘으면 계산서 작업을 먼저 제출하고, 그 요청이 승인된 뒤에 구매확인서 작업을 제출합니다(구매확인서가 계산서를 외래키로 참조하기 때문).

5. 승인 후 확인
   - 사용자가 승인한 뒤 세금계산서 메뉴에서 반영 결과를 확인합니다.

6. 정기 실행
   - 매월 3일 '세금 점검' 루틴과 현황 페이지 갱신 직후 이 절차를 실행합니다.

주의
- 이 문서와 공개 레포에는 실제 사업자번호, 거래처명, 금액, 승인번호, 비공개 아티팩트 URL, 이메일, 전화번호를 쓰지 않습니다.
- 가져오기 결과 파일(`ops.json`, `existing.json`, `customers.json`)은 scratchpad에만 두고 레포에 커밋하지 않습니다.
