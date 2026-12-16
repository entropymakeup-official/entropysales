# 물류 요청

회사 전체의 출고·샘플·퀵·시딩·CS·회송 요청을 받는 화면입니다. 2026-11-23부터 두 곳에서 같은 화면(`logistics.js`의 `mountTab`, `logistics.css`)을 씁니다.

- **전사용 단독 페이지 `logistics.html`**: 다른 팀이 쓰는 주소입니다. 회사 구글 계정(entropymakeup.com)으로 로그인하고, 영업 데이터나 `app.js`는 불러오지 않습니다. 로그인·연결은 `logistics-standalone.js`가 맡습니다. 슬랙 알림의 "요청 상세 보기" 링크(`logistics.html?id=<요청 id>`)가 여기로 와서 그 요청을 열고 주소에서 `id`를 지웁니다. 머리띠에 해외영업 대시보드 링크가 있습니다.
- **해외영업 대시보드(`index.html`)의 "물류 요청" 탭**: 상단에 "별도 페이지로 열기" 링크(`mountTab`의 `pageUrl`)가 있습니다. 예전 주소 `index.html?logistics=<요청 id>`도 계속 이 탭과 요청을 엽니다.
- 같은 도메인이라 로그인 세션을 함께 씁니다. 구글 로그인 뒤 돌아올 주소로 `logistics.html`이 Supabase Auth 리디렉트 허용 목록에 있어야 합니다.

설계: `docs/superpowers/specs/2026-11-19-logistics-dashboard-design.md`

## 동작 기준

- 회사 계정이면 누구나 요청을 올리고 볼 수 있습니다. 상태 변경과 결과 입력은 `logistics_handlers` 명단에 있는 사람만 할 수 있습니다.
- 요청자는 자기 요청이 "요청" 상태일 때만 수정하거나 취소할 수 있고(상세의 "요약 수정"), 담당자는 출고완료·취소 전까지 요약을 고칠 수 있습니다. 첨부 삭제도 요청자는 열린 요청에서만, 담당자는 언제든 할 수 있습니다.
- 출고완료에는 송장·배차·BL과 출고일이, 보류와 출고완료 되돌리기에는 사유가 반드시 필요합니다. DB 트리거가 판정합니다.
- 승인 절차(APPROVALS.md)는 쓰지 않고 바로 저장합니다. 영업 주문의 출고 상태는 바꾸지 않고 연결만 합니다.
- 변경 이력(`logistics_request_history`)과 슬랙 대기열(`logistics_slack_outbox`)은 트리거만 씁니다.
- 결과 칸(송장·배차·BL)은 출고완료 알림에 그대로 실려 슬랙 채널에 보입니다. 송장번호·차량번호만 적고 기사 연락처나 주소는 적지 않습니다.

## 설치 순서 (운영 DB, 사용자 승인 후)

1. `sql/logistics.sql`
2. `sql/logistics-storage.sql`
3. `sql/logistics-slack.sql` (pg_net, pg_cron, Vault가 이미 설치돼 있어야 합니다. 2026-11-19 확인)
   - 설치 후 확인: anon·authenticated 역할이 net.http_request_queue와 net._http_response를 읽을 수 없는지(봇 토큰이 요청 헤더에 잠시 남음), postgres가 vault.decrypted_secrets와 cron을 쓸 수 있는지 확인합니다.
4. `sql/logistics-fassto.sql` (**브랜치를 머지하기 전에 운영에 먼저 적용합니다. 머지가 곧 GitHub Pages 배포라, 순서가 바뀌면 새 화면이 없는 표·함수를 부릅니다.** 파스토 양식: 상품 목록·받는 곳·품목·주문번호. 앞의 세 파일 다음에 설치합니다. 설치 전 요청에도 주문번호를 채웁니다)
   - 기존 요청의 주문번호를 채우면서 그 요청의 `updated_at`이 바뀌고 `updated_by_text`가 `system`이 됩니다(변경 이력 행과 슬랙 알림은 생기지 않습니다).
5. `sql/logistics-fassto-api.sql` (파스토 API 동기화. **머지 전에 운영에 먼저 적용합니다.** 앞 파일 다음에 설치합니다. 적용 후 아래 "파스토 API 동기화 (사무실 PC)"의 1~2단계로 열쇠와 기본 요청자를 넣습니다)
6. `sql/logistics-sales-channel.sql` (매출 구분: 해외 B2B·국내 B2B·해외 B2C·국내 B2C·매출 아님. **머지 전에 운영에 먼저 적용합니다.** 새 화면이 이 칸을 넣어 저장합니다)
   - 주문에 연결된 B2B출고는 해외 B2B, 샘플·시딩·CS·회송은 매출 아님으로 채웁니다. 나머지 기존 요청은 비어 있고 화면에 '미분류'로 보입니다. 담당자가 요약 수정에서 정하거나 SQL로 채웁니다. 채운 요청은 변경 이력에 '매출 구분'이 남습니다.
   - 새 요청은 매출 구분이 필수이고, 한 번 정한 값은 비울 수 없습니다. 배송요청 점검(BG-erpsystem)은 해외 B2B만 봅니다.
7. `sql/logistics-type-domestic-b2c.sql` (유형 '국내 B2C' 추가. **머지 전에 운영에 먼저 적용합니다.** 슬랙 알림 문구 함수도 같이 바꿉니다)
   - 국내 B2C 유형을 고르면 화면이 매출 구분을 '국내 B2C'로 넣습니다. 무상 건은 '매출 아님'으로 바꿀 수 있습니다. 기존 요청은 바꾸지 않습니다.
   - 쓰는 기준(2026-12-15 결정): 국내 B2C는 국내 판매 채널의 소비자 판매 출고에 씁니다. 해외 소비자에게 파는 국내 채널이 인천공항 물류센터로 입고하는 건도 유형·매출 구분 모두 국내 B2C입니다. 소비자 교환·재발송은 지금처럼 CS·교체(매출 아님)입니다.
8. 명단 넣기(실제 값은 저장소에 넣지 않습니다)

```sql
insert into public.logistics_handlers(email, display_name) values ('name@entropymakeup.com', '이름');
insert into public.logistics_people(email, display_name, slack_user_id) values ('name@entropymakeup.com', '이름', 'U0123456789');
```

새 요청 알림 멘션만 빼기(담당자 권한은 그대로):

```sql
update public.logistics_handlers set mention_on_new = false where email = 'name@entropymakeup.com';
```

퇴사·담당 변경 시에만 실행:

```sql
update public.logistics_handlers set is_active = false where email = 'name@entropymakeup.com';
```

7. 첫 파스토 목록 갱신 (사용자 승인 후): 아래 "파스토 목록 갱신" 절차. 이 첫 수동 갱신이 성공하고 결과(5단계 확인)까지 맞는 것을 보기 전에는 9번 예약 작업을 등록하지 않습니다.
8. 정적 파일 배포: index.html, app.js, logistics.js, logistics-model.js, fassto-forms.js, logistics-standalone.js, logistics.css, logistics.html(전사용 단독 페이지). 바꾼 파일은 index.html과 logistics.html 두 곳의 버전 쿼리를 함께 올립니다. (사용자 승인 후)
9. 예약 작업 등록(7번의 첫 수동 갱신이 성공·확인된 뒤에만. 평일 08:30·11:30·14:30 KST, 하루 한 번만 갱신, 지시문은 `tools/fassto-sync-routine.txt`) (사용자 승인 후)

## 파스토 양식 (2026-11-20)

설계: `docs/superpowers/specs/2026-11-20-logistics-fassto-forms-design.md`

- 운송 방식으로 양식을 정합니다: 택배 → 택배신청, 해외특송 → 해외택배신청, 직납·Air·Ocean → 차량배송신청(상품), 퀵·기타 → 양식 없음.
- 요청자가 새 요청 창에서 받는 곳과 품목을 넣습니다. 품목은 파스토 상품 목록(`logistics_fassto_stock`)에서만 고르고, 출고 가능 수량보다 많으면 노란 경고만 합니다.
- 받는 곳(`logistics_request_recipients`)은 요청자와 활성 물류 담당자만 봅니다. 운송사·Incoterms·발송인은 담당자만 "요약 수정"에서 정합니다(DB 트리거가 `LOGISTICS_HANDLER_ONLY`로 막습니다).
- 품목(`logistics_request_items`)은 회사 구성원 누구나 보고, 쓰기는 요약 수정과 같은 규칙입니다(요청자는 요청 상태에서만, 담당자는 출고완료·취소 전까지). 요청당 50줄까지이며 `public.logistics_replace_items`로 통째로 바꿉니다.
- 상세의 **파스토 양식 내려받기**는 필수 칸을 검사한 뒤 `파스토_<양식>_<주문번호>.xlsx`를 저장합니다. 1~4행은 파스토 원본 그대로이고 5행부터 품목입니다. 엑셀은 대시보드가 이미 불러오는 SheetJS 0.18.5로 브라우저에서 만듭니다. 수량은 숫자 칸이라(템플릿 예시는 문자) 처음 쓸 때 김윤래에게 파스토가 이 파일을 받아 주는지 확인합니다.
- 주문번호(`logistics_requests.fassto_order_no`)는 등록 때 DB가 `LG날짜_순번`(KST, 예 `LG20261120_003`)으로 정하고 바꾸지 않습니다.
- 파스토는 주문번호를 다시 쓰지 못합니다. 이미 올린 파일을 고쳐 다시 올려야 하면 주문번호를 재사용하지 말고 물류 담당자에게 FMS에서 어떻게 처리할지 먼저 물어봅니다.
- 해외택배신청 양식에는 로트·유통기한 칸이 없어 해외 발송에서는 고른 로트가 파일에 실리지 않습니다. 택배·차량배송 양식은 로트를 골랐는데 유통기한이 없으면 내려받기 전에 막습니다.
- 해외 발송인 기본값은 `fassto-forms.js`의 `SENDER`입니다. 회사 정보로 정했습니다(전화 +82-70-8095-5682 회사 대표 번호, 이메일 info@entropymakeup.com 회사 공용 메일, 2026-11-23). 바꾸면 index.html과 logistics.html의 `fassto-forms.js` 버전 쿼리를 올려 배포합니다.

### 파스토 API 동기화 (사무실 PC)

설계: `docs/superpowers/specs/2026-11-27-fassto-api-sync-design.md`. 파스토 API는 파스토에 등록한 사무실 회선 IP에서만 호출됩니다. 사무실에 상주하는 PC에서 돌립니다. 키·설정·로그는 저장소에 넣지 않습니다.

Claude 데스크톱 앱 주의: 앱 안에서 Claude가 돌린 명령은 `%LOCALAPPDATA%`에 쓴 파일이 앱 전용 폴더(`%LOCALAPPDATA%\Packages\Claude_…\LocalCache\Local\…`)로 바뀌어 저장됩니다. 작업 스케줄러는 진짜 `%LOCALAPPDATA%\entropy-fassto-sync`를 읽으므로, 설정 만들기·키 넣기·미리보기·실행·스케줄러 등록은 일반 PowerShell 창이나 앱의 터미널 패널에서 합니다(2026-11-27 첫 설치 때 설정이 두 곳으로 갈라져 한 번 합쳤습니다).

새 요청 만들기 끔(2026-12-07 사용자 결정): 동기화는 FMS 출고로 물류 요청을 새로 만들지 않습니다(설정 `approval_private.logistics_fassto_settings.create_requests`, 기본 false). 해외 B2B 출고는 물류 요청이 접수되면 사용자가 패킹리스트를 만들어 FMS 출고 등록에 첨부해 일괄로 올립니다(출고 서류·정보 전달을 FMS로 일원화). 동기화는 FMS 출고를 기존 요청에만 잇습니다: FMS 주문번호가 요청의 `LG…` 번호이거나, 대시보드 주문번호(invoices.no)이고 그 주문에 연결된 열린 요청(출고완료·취소 전, 파스토 미연결)이 하나뿐일 때. 어느 요청에도 안 이어지는 FMS 출고는 '건너뜀'으로 세고 물류 요청 화면·배송요청 점검(입금 전 출고 감시)에 나타나지 않습니다. 이미 연결된 요청(예전에 동기화가 만든 요청 포함)은 계속 갱신합니다. 다시 켜려면 `update approval_private.logistics_fassto_settings set create_requests = true where id = 1;`

(아래 두 문단은 새 요청 만들기를 켰을 때의 규칙입니다.) 새 요청을 만드는 범위(2026-11-27 사용자 결정): 차량 출고는 시작일(`create_from_date`) 이후 주문만, 택배는 파스토 주문번호가 대시보드 주문번호(invoices.no)나 `LG…`일 때만 만듭니다(CS 수작업 발송은 만들지 않음). 이미 연결된 요청은 범위와 상관없이 계속 갱신합니다.

등록 규칙(2026-11-27 사용자 결정, 2026-12-07 새 요청 만들기를 끄면서 대체): 출고는 FMS에만 등록하고, 물류 요청은 동기화가 만듭니다. 같은 출고를 대시보드 "+ 새 요청"으로 따로 만들지 않습니다(두 번 생깁니다). FMS 주문번호 칸에는 대시보드 주문번호(예 `RE_20261126`)를 넣습니다. 그러면 동기화가 물류 요청을 그 주문에 자동으로 연결합니다(출고완료·취소 전 요청만). 대시보드에서 먼저 만든 요청은 "파스토 양식 내려받기" 엑셀(주문번호 `LG…`)로 FMS에 올리면 같은 요청에 이어집니다.

1. 열쇠 만들기(저장소 폴더에서): `node tools/fassto-sync.cjs --new-key`. 화면의 열쇠(64자)는 4단계 설정 파일에만 넣고, 함께 나온 `insert into approval_private.logistics_fassto_keys …` 문장을 Supabase SQL 편집기에서 실행합니다(해시만 들어 있습니다). 열쇠를 채팅이나 저장소에 붙이지 않습니다.
2. 기본 요청자(파스토 등록자를 명단에서 못 찾을 때) 넣기:

   ```sql
   insert into approval_private.logistics_fassto_settings(id, default_requester_email) values (1, 'name@entropymakeup.com')
    on conflict (id) do update set default_requester_email = excluded.default_requester_email;
   ```

   켜는 날 시작일도 넣습니다(그 전 주문의 출고는 새 요청으로 만들지 않음): `update approval_private.logistics_fassto_settings set create_from_date = '<켜는 날 YYYY-MM-DD>' where id = 1;`

3. `node tools/fassto-sync.cjs`를 한 번 실행하면 `%LOCALAPPDATA%\entropy-fassto-sync\config.json` 빈 양식이 생깁니다. 파일을 현재 사용자만 읽게 잠급니다:

   ```powershell
   icacls "$env:LOCALAPPDATA\entropy-fassto-sync" /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"
   ```

4. 설정 파일에 사용자가 직접 넣습니다: `fassto.apiCd`, `fassto.apiKey`, `fassto.cstCd`(고객사 코드), `supabase.url`, `supabase.anonKey`(웹페이지가 쓰는 공개 키), `supabase.syncKey`(1단계 열쇠). 파스토 키는 `node tools/fassto-set-keys.cjs`로 넣으면 화면에 보이지 않게 입력받아 저장합니다(채팅에 붙이지 않음).
5. 미리보기: `node tools/fassto-sync.cjs --dry-run`. DB에 쓰지 않고 동기화 대상 목록을 보여 줍니다. 확인할 것: 쇼핑몰 택배가 빠졌는지, 작업상태가 모두 읽혔는지("모르는 작업상태"가 없어야 함), 재고 상품코드가 지금 재고 표와 같은 체계(고객사상품코드)인지. "상태별: ORDER … · DONE …" 줄과 "오늘 전 주문의 출고완료 N건" 줄도 봅니다. 연결된 요청이 없는 출고완료 건 중 주문일이 오늘(KST) 전인 건은 이미 나간 출고로 보고 새로 만들지 않습니다(첫 실행 때 지난 출고가 한꺼번에 요청·슬랙 알림으로 쏟아지지 않게).
6. 한 번 실제 실행: `node tools/fassto-sync.cjs`. 물류 요청 화면에 파스토 요청이 생기고, 상단에 "파스토 동기화: … 정상"이 보이는지 확인합니다.
7. 작업 스케줄러 등록(평일 08:00부터 11시간, 10분마다, 로그온 중에만, 창 없이). PowerShell 스크립트 실행이 막힌 PC에서도 되도록 `schtasks`로 등록합니다(2026-11-27 등록). 일반 PowerShell 창에서 `<저장소 폴더>`를 실제 경로로 바꿔 한 줄로 실행합니다:

   ```powershell
   schtasks /Create /F /TN "Entropy Fassto Sync" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 08:00 /RI 10 /DU 11:00 /IT /TR "C:\Windows\System32\conhost.exe --headless \"C:\Program Files\nodejs\node.exe\" \"<저장소 폴더>\tools\fassto-sync.cjs\""
   ```

   - `conhost.exe --headless`는 10분마다 검은 창이 뜨지 않게 합니다. Node가 다른 곳에 있으면 `node -p "process.execPath"`로 확인해 바꿉니다.
   - `/IT`는 로그온 중일 때만 돌게 합니다(사용자 계정, 비밀번호 저장 안 함).
   - 확인: `schtasks /Query /TN "Entropy Fassto Sync" /V /FO LIST`. 바로 한 번 돌리기: `schtasks /Run /TN "Entropy Fassto Sync"`. 그 뒤 화면 상단 "파스토 동기화: … 정상" 시각이 바뀌었는지 봅니다.
   - 멈추기: `schtasks /Change /TN "Entropy Fassto Sync" /DISABLE`. 지우기: `schtasks /Delete /TN "Entropy Fassto Sync" /F`.

8. 브라우저 재고 갱신 예약 작업(`fassto-stock-sync`)은 2026-11-27 사용자 결정으로 껐습니다. 재고는 API 하나로 받습니다(LOT 번호 없이 유통기한별). 아래 "파스토 목록 갱신 (Claude, 브라우저)"는 API가 안 될 때 쓰는 예비 절차로 남깁니다.

문제 해결: 로그는 `%LOCALAPPDATA%\entropy-fassto-sync\logs\<날짜>.log`(30일 보관). "IP를 거부함"은 사무실 밖에서 실행된 경우라 무시해도 됩니다. 실패는 화면 상단에 빨간 "파스토 동기화 오류"로 보입니다. 열쇠를 바꾸려면 1단계를 다시 하고 옛 열쇠는 `update approval_private.logistics_fassto_keys set is_active=false where label_text=…`로 끕니다. 쓰는 함수는 `public.logistics_fassto_ingest`, `public.logistics_fassto_report_error` 두 개뿐이고 anon만 실행할 수 있습니다.

- 오류에 `57014` 또는 "canceling statement due to statement timeout"이 보이면 한 번에 보낸 출고 묶음이 너무 커서 Supabase 시간 제한에 걸린 것입니다. `tools/fassto-sync.cjs`의 `CHUNK`(한 번에 보내는 출고 건수, 기본 30)를 줄이고 다시 실행합니다. 성공한 묶음까지는 이미 반영돼 있고, 나머지는 다음 실행에서 다시 보냅니다.
- 로그의 "품목 확인 필요 <출고요청번호>"는 파스토 상세에 품목이 없거나 품목 합계가 주문 수량과 다른 건입니다. 품목 없이 보내(저장된 품목은 그대로) 다음 실행에서 다시 불러옵니다. 계속 나오면 FMS에서 그 출고 건을 확인합니다.
- "설정 파일(config.json)을 읽지 못했어요"는 설정 파일 JSON 형식이 깨진 경우입니다(쉼표·따옴표 확인). `token.json`·`state.json`이 깨지면 자동으로 새로 만듭니다.
- 상단에 "파스토 동기화: … 이후 멈춤 · 사무실 PC를 확인해 주세요"가 보이면 평일 08:30~19:00인데 30분 넘게 동기화가 없었던 것입니다. 사무실 PC가 켜져 있고 로그온돼 있는지, 작업 스케줄러가 돌고 있는지 확인합니다.
- 동기화는 동기화가 직접 만든 요청의 품목만 파스토 내용으로 바꿉니다. 대시보드에서 사람이 만든 요청(LG 주문번호로 연결된 요청)은 품목이 달라도 바꾸지 않고 "파스토에서 품목이 바뀌었어요" 댓글만 한 번 남깁니다.

### 파스토 목록 갱신 (Claude, 브라우저)

사용자가 "파스토 목록 갱신해줘"라고 하거나 예약 작업이 돌면 아래를 그대로 합니다.

1. 브라우저에서 `https://fms.fassto.ai`의 상품별재고현황 화면을 열고 엑셀로 내려받습니다. 내려받은 열(2026-11-19 확인): 상품코드, 상품바코드, 상품명, 상품구분, 유통기한, LOT번호, 출고 가능 수량(그 밖의 열도 있음). 로그인이 풀려 있으면 아무것도 바꾸지 않고 멈춥니다. 예약 작업은 그날 첫 시도에서 사용자 본인 DM으로 로그인을 부탁하고, 마지막 시도까지 안 되면 "오늘은 갱신 못 함"을 DM으로 알립니다. 비밀번호·인증번호는 입력하지 않습니다.
2. 저장소 폴더에서 변환합니다(요약은 화면에, SQL은 파일로).

   먼저 이전 `fassto-stock.sql`을 지웁니다(옛 파일을 실행하지 않도록). 아래 어느 단계에서든 멈추면 그 파일을 다시 지웁니다.

   ```bash
   node tools/fassto-stock-json.cjs "<내려받은 파일>" --sql > "<스크래치 폴더>/fassto-stock.sql"
   ```

   필수 열을 못 찾으면 찾은 제목을 보여 주고 멈춥니다. 그때는 `tools/fassto-stock-json.cjs`의 `ALIASES`에 FMS 열 이름을 더하고 `tests/fassto-stock-json.test.cjs`를 맞춘 뒤 다시 합니다.
   변환기는 상품코드·바코드 칸이 숫자인 파일(문자로 내보내야 합니다)과 수량·날짜가 잘못된 파일을 거부합니다. 거부하면 아무것도 바꾸지 말고 그 문구를 사용자에게 알립니다.
3. 실행 전 확인(비우기 전에 합니다). 운영 Supabase에서 지난번 행 수를 읽습니다.

   ```sql
   select row_count from public.logistics_fassto_sync where kind_code='stock' order by synced_at desc limit 1;
   ```

   변환기가 화면에 낸 "로트 행 N개"의 N이 지난번 `row_count`의 절반보다 적으면 아무것도 실행하지 않고 두 숫자를 사용자에게 알린 채 끝냅니다(이 함수는 실행하면 기존 목록을 먼저 비웁니다). 지난 행이 없는 첫 갱신은 이 확인을 건너뜁니다.
4. 운영 Supabase(SQL 편집기 또는 Supabase MCP `execute_sql`)에서 그 파일의 select 문 하나만 postgres 권한으로 실행합니다. 돌려준 숫자가 넣은 로트 행 수입니다. 이 함수는 anon·authenticated에는 실행 권한이 없습니다.
5. 확인합니다. `row_count`가 변환기가 낸 N과 다르면 자동으로 다시 실행하지 말고 두 숫자를 사용자에게 알립니다.

   ```sql
   select synced_at, source_text, row_count from public.logistics_fassto_sync where kind_code='stock' order by synced_at desc limit 1;
   select count(*) as lots, count(distinct product_code) as products from public.logistics_fassto_stock;
   ```

6. 내려받은 엑셀과 SQL 파일은 저장소에 넣지 않고 지웁니다.

예약 작업(평일 08:30·11:30·14:30 KST, 그날 이미 갱신했으면 건너뜀)은 `tools/fassto-sync-routine.txt`의 지시문을 그대로 씁니다. FMS 로그인 화면에는 "아이디 저장"만 있고 로그인 유지가 없어 로그인이 매일 풀립니다(2026-11-24·25 아침 실패). 그래서 하루 세 번 시도하고 로그인을 DM으로 부탁합니다. 근본 해결은 파스토 Open API(김윤래님께 신청 부탁, 2026-11-25)입니다. 나중에 파스토 API를 받으면 같은 함수를 Edge Function이나 pg_cron이 `'fassto-api'`로 부르게 바꿉니다. 표와 화면은 그대로입니다.

## 슬랙 앱 등록 (사용자 또는 슬랙 관리자)

1. api.slack.com/apps에서 새 앱을 만들고 Bot Token Scopes에 `chat:write`를 추가합니다.
2. 워크스페이스에 설치하고 Bot User OAuth Token(`xoxb-`로 시작)을 복사합니다.
3. #업무-배송요청 채널에서 `/invite @앱이름`으로 앱을 초대합니다.
4. Supabase SQL 편집기에서 직접 넣습니다. 토큰은 채팅이나 저장소에 붙이지 않습니다.

```sql
select vault.create_secret('xoxb-...', 'logistics_slack_bot_token');
select vault.create_secret('C08MUA6K4D6', 'logistics_slack_channel');
```

토큰이나 채널이 없으면 알림은 보내지 않고 대기열에 쌓입니다. 나중에 넣으면 다음 1분 안에 차례로 보냅니다.

## 알림 확인과 정리

알림은 최소 한 번 전달 방식이라 pg_net 응답이 10분 넘게 없으면 다시 보내며, 드물게 같은 글이 두 번 올라갈 수 있습니다.

```sql
-- 실패하거나 밀린 알림
select id, request_id, event_code, state_code, attempts, last_error_text, created_at
from public.logistics_slack_outbox where state_code in ('pending','sending','failed') order by id;
-- 실패한 알림 다시 보내기
update public.logistics_slack_outbox set state_code = 'pending', attempts = 0 where id = <id>;
-- 예약 작업 확인
select jobname, schedule from cron.job where jobname = 'logistics-slack-send';
-- 행이 없는 첨부 파일(올린 직후 저장 실패) 찾기
select o.name from storage.objects o where o.bucket_id = 'logistics-docs'
 and not exists (select 1 from public.logistics_request_files f where f.storage_path = o.name);
```
