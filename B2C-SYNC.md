# 글로벌 B2C 자동 업데이트

아마존(미국)·쇼피파이 주문을 매일 운영 DB `erp` 스키마로 가져온다. 틱톡샵은 API 앱 심사 전까지 파일 업로드를 쓴다.

## 흐름

1. 사무실 PC 작업 스케줄러 `Entropy B2C Sync`가 매일 09:30에 `tools/b2c-sync.cjs`를 실행한다(`conhost --headless`).
2. `b2c_sync_status`로 채널별 마지막 반영일을 읽고, 그 30일 전부터 어제(미국 태평양 시간)까지 다시 받는다. 비어 있던 기간은 최대 90일까지 채운다.
3. 아마존은 SP-API 리포트 `GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL`, 쇼피파이는 Admin GraphQL `orders`를 쓴다.
4. ERP 파일 가져오기와 같은 규칙으로 정리한 뒤 하루 단위로 끊어 `b2c_sync_ingest`로 넣는다. 바뀐 주문만 revision·이벤트(`auto-sync`)가 남고, 직접 고친 주문은 건너뛴다. 같은 내용은 다시 넣지 않는다.
5. 결과는 `erp.b2c_sync_runs`와 `%USERPROFILE%\.entropy-b2c-sync\logs`에 남는다.

## 설정과 비밀값

- 설정 폴더: `%USERPROFILE%\.entropy-b2c-sync\` (`config.json`, `secrets.dpapi.xml`, 본인만 읽기). 저장소에는 비밀값을 두지 않는다.
- 비밀값은 Windows DPAPI로 저장한다: `node tools/b2c-sync-set-keys.cjs <이름>` (숨김 입력).
  - `AMAZON_ENTROPY_US_REFRESH_TOKEN`, `AMAZON_ENTROPY_US_CLIENT_SECRET`, `AMAZON_ENTROPY_US_CLIENT_ID`
  - `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` (Dev Dashboard 앱, 24시간 토큰을 실행 때마다 받음) 또는 예전 관리자 앱의 `SHOPIFY_ACCESS_TOKEN`
- DB 쓰기는 anon 키 + 전용 열쇠(해시만 `erp.b2c_sync_keys`에 저장)로만 가능하다.

## 손으로 돌리기

```
node tools/b2c-sync.cjs --channel AMAZON --dry-run --start 2026-11-02 --end 2026-11-30
node tools/b2c-sync.cjs --channel AMAZON
```

`--dry-run`은 DB에 쓰지 않고 설정 폴더에 날짜별 주문·취소·순매출 요약을 만든다.

## 파일로 넣기(쇼피파이·틱톡샵)

자동 수집이 안 될 때(쇼피파이 secret 문제, 틱톡샵 API 없음) 판매처에서 내려받은 주문 파일을 같은 경로(`b2c_sync_ingest`)로 넣는다. 규칙은 ERP 파일 업로드와 같다.

- 쇼피파이: 관리자 → 주문 → 내보내기(기간 지정, CSV) 메일로 온 `orders_export_1.zip` 또는 안의 CSV.
- 틱톡샵: Seller Center → 주문 → 내보내기 "All order" CSV.

```
node tools/b2c-file-import.cjs "<파일>" --start 2026-10-22 --end 2026-12-09 --dry-run
node tools/b2c-file-import.cjs "<파일>" --start 2026-10-22 --end 2026-12-09
```

- `--start`~`--end`는 내보낼 때 고른 기간(미국 서부 날짜)이다. 이 기간이 적재 기간으로 남으므로 파일보다 넓게 주지 않는다. 기간 밖 주문이 있으면 넣지 않는다. 끝일은 미국 서부 어제까지.
- 같은 주문은 다시 넣지 않고, 상태·금액이 바뀐 주문만 고친다. 오래된 파일을 나중에 넣으면 최신 상태가 옛 상태로 돌아갈 수 있으니 최신 파일을 넣는다.
- 구매자 이름·주소·전화·이메일 열은 읽지 않는다. 원본 파일은 저장소에 넣지 않는다.

## 주의

- 아마존 LWA client secret은 주기적으로 교체해야 한다. Solution Provider Portal 첫 화면의 앱 줄 "LWA 자격 증명 → 보기"에 교체 마감일이 나온다. 마감이 지나면 SP-API가 403을 돌려준다. 새 값은 `set-keys AMAZON_ENTROPY_US_CLIENT_SECRET`로 저장한다.
- 쇼피파이는 관리자 화면에서 새 사용자 정의 앱을 더 만들 수 없다. Dev Dashboard에서 앱을 만들고 `read_orders`(60일 넘는 주문은 `read_all_orders`) 범위로 버전을 내고 가게에 설치한 뒤, Client ID·secret을 저장한다. `config.json`의 `shopify.shop`(xxx.myshopify.com)과 `enabled:true`가 있어야 돈다.
