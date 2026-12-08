# 경영지원 요청

세금계산서·구매확인서·증명서·날인·지출·결제카드·계좌·입금 확인·계정 등 경영지원 담당자가 처리하는 일을 요청하는 화면입니다. 물류 요청(LOGISTICS.md)과 같은 구조입니다.

- **전사용 단독 페이지 `support.html`**: 경영지원 담당자와 다른 팀이 쓰는 주소입니다. 로그인은 `logistics-standalone.js`를 같이 씁니다(`title:'경영지원'`). 슬랙 알림의 "요청 상세 보기" 링크(`support.html?id=<요청 id>`)가 여기로 와서 그 요청을 엽니다.
- **해외영업 대시보드(`index.html`)의 "경영지원" 탭**: "업무" 묶음의 물류 요청 아래. 상단에 "별도 페이지로 열기" 링크가 있습니다.
- 화면 코드는 `support.js`(`SupportPage.mountTab`)와 `support-model.js`. 모양은 `logistics.css`의 `lg-*` 클래스를 같이 쓰고, 요소 id만 `sp-*`로 둡니다.

설계: `docs/superpowers/specs/2026-11-27-management-support-requests-design.md`(처음), `docs/superpowers/specs/2026-12-01-support-request-details-design.md`(종류 10개·종류별 상세 칸)

## 동작 기준

- 회사 계정이면 누구나 요청을 올리고 목록·댓글·이력을 볼 수 있습니다. 상태 변경·결과 입력·발급본 첨부는 `support_handlers` 명단만 합니다.
- 상태: 요청 → 처리중 → 완료, 보류(사유 필수), 취소. 완료 → 처리중 되돌리기(사유 필수).
- **완료하려면 발급본(kind=result) 파일이 1개 이상 있어야 합니다.** 완료 상태에서 마지막 발급본은 지울 수 없습니다(되돌린 뒤 지움). DB 트리거가 판정합니다.
- **첨부는 회사 계정이면 누구나 볼 수 있습니다**(행·버킷 모두, 2026-12-08부터. 다른 직원도 검토할 수 있게). 올리기·지우기는 요청자·담당자만 합니다.
- 요청자는 자기 요청이 "요청" 상태일 때만 요약 수정·취소, 열린 요청에만 근거 파일(요청 근거·기타)을 올립니다. 담당자는 취소 전이면 완료 뒤에도 정정본을 올릴 수 있습니다.
- 결과 칸(승인번호 등)은 완료 알림에 실려 슬랙 채널에 보입니다. 파일은 슬랙에 올리지 않습니다.
- 승인 절차(APPROVALS.md)는 쓰지 않고 바로 저장합니다. 연결 주문은 연결만 하고 주문 내용은 바꾸지 않습니다.

## 종류와 완료 조건

칸 정의(이름·필수·조건·선택지)는 `support-model.js`의 `FIELDS` 표 하나에 있고, 화면·검사·공개 요약·Flex 복사 문구가 모두 이 표를 읽습니다.

| 코드 | 이름 | Flex 링크 | 완료 조건 |
|---|---|---|---|
| `tax_invoice` | 세금계산서 | 처리 전 필수 | 발급본 파일 |
| `purchase_confirm` | 구매확인서 | 처리 전 필수 | 발급본 파일 |
| `certificate` | 증명서·회사 서류 | 선택 | 발급본 파일 |
| `seal` | 계약서·위임장 날인 | 처리 전 필수 | 발급본 파일 |
| `payment` | 지출·대금 지급 | 처리 전 필수 | 발급본 파일(송금증 등) |
| `card` | 결제카드·구독 | 선택 | 처리 결과 글 |
| `banking` | 계좌·해외송금·외담대 | 선택 | 처리 결과 글 |
| `deposit_check` | 입금·정산 확인 | 선택 | 처리 결과 글 |
| `account` | 계정·도메인·권한 | 선택 | 처리 결과 글 |
| `etc` | 기타(구매·출장, 지원사업 포함) | 세부 구분이 구매·출장일 때만 신청 시 필수 | 처리 결과 글 |

- 옛 `business_doc`은 화면 목록에서 빠지고 `certificate`와 같은 칸을 씁니다. DB 허용 목록에는 남아 있습니다.
- **Flex 링크는 처리 전 필수**입니다(세금계산서·구매확인서·날인·지출, 2026-12-07부터). 요청과 Flex 상신을 동시에 진행하도록, 등록할 때는 링크가 없어도 되고 요청자가 '요약 수정'에서 나중에 붙입니다. 담당자가 '처리중'이나 '완료'로 바꿀 때 링크가 없으면 DB 트리거와 화면이 막습니다(`SUPPORT_FLEX_REQUIRED`). 보류·취소는 링크 없이 됩니다. 2026-12-07 이전에 올라온 요청은 이 검사에서 뺍니다(`approval_private.support_flex_since()`, `support-model.js` `FLEX_SINCE_MS`와 같은 값). 기타 중 구매·출장은 화면에서만 신청 시 확인합니다. 형식은 `https://flex.team/…`이고, 링크가 비면 목록에 "Flex 미기록"으로 표시합니다.
- Flex 상신은 Claude가 대신 임시저장·상신할 수 있습니다(평일 10시·14시 점검, 상신은 사용자가 "상신해"라고 한 뒤). 절차는 `FLEX-SUBMIT.md`.
- **상세도 회사 계정이면 누구나 볼 수 있습니다**(`support_request_details`, 2026-12-08부터). 고치기는 요청자(요청 상태)·담당자(열린 요청)만 합니다. 슬랙에는 공개 요약(`summary_text`)만 갑니다. 공개 요약에는 금액·사업자번호·계좌·계정 명의를 넣지 않습니다. 이력에는 값 없이 "상세 수정"만 남습니다.
- 요청은 `support_create_request` 함수 하나로 요청 행과 상세 행을 한 번에 만듭니다(상세 저장이 실패하면 요청도 남지 않습니다).
- 이전 요청(상세 행 없음)은 "상세 없음(이전 요청)"으로 보이고, 수정 창에도 상세 칸이 없으며 상세를 저장하지 않습니다(요약은 그대로). 수정은 상세를 다 불러온 뒤에만 됩니다.
- 세금계산서는 포함 주문을 고르면 거래처·금액을 채웁니다(Paid 품목만). 과세면 합계에서 공급가(합계×10/11 내림, 정수 계산)와 세액을 계산해 넣지만 고칠 수 있습니다. 줄별 합계와 다르면 "금액 근거"에 적습니다. "Flex에 붙여넣을 내용 복사" 버튼은 Flex 링크 칸 위에 있습니다.
- 글 칸에 비밀번호 같은 표현이 있으면 저장 전에 "로그인 정보는 적지 말고 보관 위치만 적어 주세요" 확인 창이 한 번 더 뜹니다. 비밀번호·계좌번호 칸은 따로 두지 않습니다.

## 설치 순서 (운영 DB, 사용자 승인 후)

`sql/logistics.sql`, `sql/logistics-slack.sql`이 이미 설치돼 있어야 합니다(슬랙 ID 명단 `logistics_people`과 이름 표시 함수를 같이 씀).

1. `sql/support.sql` (**머지 전에 운영에 먼저 적용합니다.** 머지가 곧 GitHub Pages 배포라, 순서가 바뀌면 새 화면이 없는 표를 부릅니다). 주의: 적용하는 순간부터 옛 화면에서는 세금계산서·구매확인서를 새로 올릴 수 없습니다(Flex 링크 필수인데 옛 화면엔 그 칸이 없음). **DB 적용과 사이트 머지는 연달아 합니다.** 이미 있는 요청 조회·상태 변경은 그대로 동작합니다.
2. `sql/support-storage.sql`
3. `sql/support-slack.sql` (종류 이름표·요약·Flex 링크·함께 알릴 사람 반영, 다시 적용)
4. 명단 넣기(실제 값은 저장소에 넣지 않습니다)

```sql
insert into public.support_handlers(email, display_name) values ('name@entropymakeup.com', '이름');
-- 슬랙 멘션은 logistics_people의 slack_user_id를 씁니다. 없으면 넣습니다.
insert into public.logistics_people(email, display_name, slack_user_id) values ('name@entropymakeup.com', '이름', 'U0123456789')
 on conflict (email) do update set slack_user_id = excluded.slack_user_id;
```

   함께 알릴 사람(새 요청 글에서 담당자와 같이 멘션) 등록. 슬랙 ID는 위 `logistics_people`에서 찾으므로 그 사람도 거기 있어야 합니다.

```sql
insert into public.support_type_watchers(type_code, email) values
 ('seal', 'boss@entropymakeup.com'), ('payment', 'boss@entropymakeup.com'), ('card', 'boss@entropymakeup.com')
 on conflict do nothing;
```

5. 슬랙 채널: 봇(물류와 같은 앱)을 채널에 초대한 뒤 Vault에 채널 ID를 넣습니다. `select vault.create_secret('C0123456789', 'support_slack_channel');` 채널이 없으면 알림은 보내지 않고 대기열에 남습니다.
6. Supabase Auth 리디렉트 허용 목록에 `https://entropymakeup-official.github.io/entropysales/support.html` 추가
7. 머지(= 정적 파일 배포): index.html, app.js, support.html, support.js, support-model.js, logistics-standalone.js, logistics.html. 바꾼 파일은 index.html·logistics.html·support.html의 버전 쿼리를 함께 올리고, app.js를 바꾸면 index.html의 app.js 해시(tests/asset-cache.test.cjs)를 갱신합니다.

퇴사·담당 변경 시: `update public.support_handlers set is_active = false where email = 'name@entropymakeup.com';`

## 검증

`npm test`의 `tests/support-db.test.cjs`(PGlite: 권한·상태·완료 조건·첨부 범위·버킷·슬랙)와 `tests/support-ui.test.cjs`(모델·데이터 계층·렌더링·단독 페이지, 종류별 칸·Flex·상세 권한 포함). 가상 데이터만 씁니다.
