-- 국내 B2C 1단계: 판매처 분류표 + 이지어드민 주문 상품행 + 관리 실적 조회.
-- 설계: docs/superpowers/specs/2026-12-03-domestic-b2c-revenue-recognition-design.md (1·3·6절). 결산(출고일·정산 대사)은 2단계.
-- 쓰기는 tools/kr-b2c-import.cjs가 anon 키 + 글로벌 B2C와 같은 전용 열쇠(erp.b2c_sync_keys, 해시만 저장)로 kr_b2c_ingest만 부른다.
-- 이 레포는 공개다. 수수료율·거래 조건은 여기에 넣지 않는다(2단계에서 DB에만 둔다).
begin;

-- 판매처 분류표. 유형: A 위탁판매, B 공구·라이브, C 판매분 정산, D 사입·직매입, N 비매출, X 해외. 유형이 비면 '미분류'.
-- 관리 실적 합계에는 A·B만 넣는다. C·D는 매출 근거가 마감자료·계산서라 이지어드민 행은 참고로만 보여 준다.
create table if not exists erp.kr_b2c_sellers (
 seller_code text primary key check (seller_code ~ '^([0-9]{1,10}|(ERP|EXT)_[A-Z_]{2,30})$'),
 seller_name text not null check (length(seller_name) between 1 and 100),
 brand_text text check (brand_text is null or length(brand_text) <= 40),
 type_code text check (type_code is null or type_code in ('A','B','C','D','N','X')),
 is_dormant boolean not null default false,
 note_text text not null default '' check (length(note_text) <= 300),
 updated_at timestamptz not null default now()
);

-- 받은 원본 파일(묶음 단위). basis: collected = 이지어드민 발주일(수집일) 기준 다운로드, shipped = 배송일 기준 다운로드.
-- 관리 실적의 적재 기간은 collected 파일의 기간으로 정한다.
create table if not exists erp.kr_b2c_import_files (
 import_file_id bigint generated always as identity primary key,
 source_file_name text not null check (length(source_file_name) between 1 and 200),
 source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
 chunk_no integer not null check (chunk_no between 1 and 1000),
 chunk_count integer not null check (chunk_count between 1 and 1000 and chunk_no <= chunk_count),
 basis_code text not null check (basis_code in ('collected','shipped')),
 coverage_start_on date not null,
 coverage_end_on date not null check (coverage_end_on >= coverage_start_on),
 row_count integer not null,
 new_count integer not null default 0,
 changed_count integer not null default 0,
 loaded_at timestamptz not null default now(),
 unique (source_sha256, chunk_no)
);

-- 이지어드민 상품행(관리번호 + 상품관리번호). 다시 받으면 최신 값으로 덮고, 바뀐 행은 이전 값을 kr_b2c_order_line_changes에 남긴다.
-- 결제금액(주문 단위로 행마다 반복)은 받지 않는다. 금액은 원 단위 정수.
create table if not exists erp.kr_b2c_order_lines (
 manage_no bigint not null,
 product_manage_no bigint not null,
 seller_code text not null references erp.kr_b2c_sellers(seller_code),
 order_number text not null,
 order_detail_number text not null default '',
 status_text text not null,
 cs_text text not null default '',
 is_gift boolean not null default false,
 product_code text not null default '',
 barcode text not null default '',
 product_name text not null default '',
 option_name text not null default '',
 order_type text not null default '',
 order_qty integer not null,
 product_qty integer not null,
 sale_amount bigint not null,
 settle_amount bigint not null,
 refund_amount bigint not null,
 ordered_on date not null,
 collected_on date not null,
 shipped_at timestamp,
 canceled_on date,
 exchanged_on date,
 first_import_file_id bigint not null references erp.kr_b2c_import_files(import_file_id),
 last_import_file_id bigint not null references erp.kr_b2c_import_files(import_file_id),
 revision integer not null default 1,
 updated_at timestamptz not null default now(),
 primary key (manage_no, product_manage_no)
);
create index if not exists kr_b2c_order_lines_ordered_idx on erp.kr_b2c_order_lines(ordered_on, seller_code);

create table if not exists erp.kr_b2c_order_line_changes (
 change_id bigint generated always as identity primary key,
 manage_no bigint not null,
 product_manage_no bigint not null,
 import_file_id bigint not null references erp.kr_b2c_import_files(import_file_id),
 before_record jsonb not null,
 after_record jsonb not null,
 created_at timestamptz not null default now()
);
create index if not exists kr_b2c_order_line_changes_line_idx on erp.kr_b2c_order_line_changes(manage_no, product_manage_no);

alter table erp.kr_b2c_sellers enable row level security;
alter table erp.kr_b2c_import_files enable row level security;
alter table erp.kr_b2c_order_lines enable row level security;
alter table erp.kr_b2c_order_line_changes enable row level security;
revoke all on erp.kr_b2c_sellers, erp.kr_b2c_import_files, erp.kr_b2c_order_lines, erp.kr_b2c_order_line_changes from public, anon, authenticated;

-- 2025-05~2026-11 원본에 나온 판매처. 2026년 9~11월분 유형·브랜드는 판매처 분류표 초안(2026-12-03), 그 전 달에 처음 나온 곳은 2026-12-04 사용자 승인 기준이다. 다른 판매처는 적재 때 미분류로 들어온다.
insert into erp.kr_b2c_sellers(seller_code,seller_name,brand_text,type_code,note_text) values
 ('10012','29CM','엔트로피','A','분류표 초안 2026-12-03'),
 ('10031','지그재그','엔트로피','A','분류표 초안 2026-12-03'),
 ('10051','스마트스토어','엔트로피','A','분류표 초안 2026-12-03'),
 ('10052','무신사','엔트로피','A','분류표 초안 2026-12-03'),
 ('10053','쿠팡','엔트로피','A','분류표 초안 2026-12-03'),
 ('10069','W컨셉','엔트로피','A','분류표 초안 2026-12-03'),
 ('10072','자사몰_엔트로피메이크업','엔트로피','A','분류표 초안 2026-12-03'),
 ('10151','스마트스토어_모란디파크','모란디파크','A','분류표 초안 2026-12-03'),
 ('10172','자사몰_모란디파크','모란디파크','A','분류표 초안 2026-12-03'),
 -- 2026-09 원본에서 처음 나온 판매처(2026-12-03 적재 후 분류표 초안대로 지정)
 ('10081','카카오선물하기','엔트로피','A','분류표 초안 2026-12-03'),
 ('10152','무신사_모란디파크','모란디파크','A','분류표 초안 2026-12-03'),
 ('10096','공동구매','엔트로피','B','분류표 초안 2026-12-03'),
 ('10293','미미라인_명동','엔트로피','C','분류표 초안 2026-12-03'),
 ('10184','올리브영(셀아웃)','엔트로피','D','분류표 초안 2026-12-03'),
 ('10094','시딩(엔트로피)','엔트로피','N','분류표 초안 2026-12-03'),
 ('10095','CS재발송',null,'N','분류표 초안 2026-12-03'),
 ('10098','재고이동_시코르','엔트로피','N','분류표 초안 2026-12-03'),
 ('10290','시딩(모란디파크)','모란디파크','N','분류표 초안 2026-12-03'),
 ('10282','뷰티더라이브_중국','엔트로피','X','분류표 초안 2026-12-03'),
 -- 2026-01~08 원본에서 처음 나온 판매처(2026-12-04 적재 후 사용자 승인으로 지정). 사무실(10093)·하이퍼케이프(10088)는 2026-12-04 사용자 지정(아래 초기값).
 ('10002','G마켓',null,'A','사용자 승인 2026-12-04'),
 ('10080','SSF',null,'A','사용자 승인 2026-12-04'),
 ('10295','스마트스토어_N배송',null,'A','사용자 승인 2026-12-04'),
 ('10180','면세점(신세계)',null,'C','사용자 승인 2026-12-04'),
 ('10196','면세점(롯데)',null,'C','사용자 승인 2026-12-04'),
 ('10383','무신사_오프라인',null,'C','사용자 승인 2026-12-04'),
 ('10089','에이원비앤에이치',null,'D','올리브영 유통사, 사입 구조(2026-12-04 사용자)'),
 ('10091','재고이동_아마존FBA',null,'N','사용자 승인 2026-12-04'),
 ('10092','태그백_일본',null,'N','사용자 승인 2026-12-04'),
 ('10097','재고이동_쿠팡로켓그로스',null,'N','사용자 승인 2026-12-04'),
 ('10191','재고이동_플루고_태국',null,'N','사용자 승인 2026-12-04'),
 ('10198','시딩(일본)',null,'N','사용자 승인 2026-12-04'),
 ('10291','재고이동_드림트랜스(미국창고)',null,'N','사용자 승인 2026-12-04'),
 ('10299','체험단',null,'N','사용자 승인 2026-12-04'),
 ('10381','시딩(용성)',null,'N','사용자 승인 2026-12-04'),
 ('10082','스타일앤코_일본',null,'X','사용자 승인 2026-12-04'),
 ('10083','하본인터네셔널_대만',null,'X','사용자 승인 2026-12-04'),
 ('10085','예스스타일',null,'X','사용자 승인 2026-12-04'),
 ('10086','케이시스터즈_싱가포르',null,'X','사용자 승인 2026-12-04'),
 ('10189','스타일앤코_리셀(일본)',null,'X','사용자 승인 2026-12-04'),
 ('10195','케이시스터즈(말레이시아)',null,'X','사용자 승인 2026-12-04'),
 ('10284','옴니버스',null,'X','사용자 승인 2026-12-04'),
 ('10289','홍콩_엣코스메',null,'X','사용자 승인 2026-12-04'),
 ('10292','아시아비엔씨',null,'X','사용자 승인 2026-12-04'),
 ('10297','리에스티_캄보디아',null,'X','사용자 승인 2026-12-04'),
 ('10380','큐텐_일본',null,'X','사용자 승인 2026-12-04'),
 ('10382','코마렉스',null,'X','사용자 승인 2026-12-04'),
 ('10186','나이스웨더(셀아웃)',null,'D','사용자 승인 2026-12-04(2025년 원본)'),
 ('10090','나이스웨더',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10099','재고이동_자빈드서울',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10190','재고이동_플루고_인도네시아',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10193','헤메코',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10197','재고이동_무드린치',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10199','재고이동_W컨셉',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10280','제조사_반출',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10283','재고이동_오벨로',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10287','한남생텀',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10298','히로인스',null,'N','사용자 승인 2026-12-04(2025년 원본)'),
 ('10084','더블유어스_베트남',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10183','하파크리스틴(미국)',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10192','코스메틱스_멕시코',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10281','Kosmetrics_멕시코',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10288','플루고_태국',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10088','하이퍼케이프',null,'D','사용자 지정 2026-12-04'),
 ('10093','사무실',null,'N','사용자 지정 2026-12-04'),
 ('10194','올리티',null,'D','사용자 지정 2026-12-04'),
 ('10285','송오브스킨',null,'X','사용자 지정 2026-12-04'),
 ('10087','뷰티메이크업_인도네시아',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10181','FACES_중동',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10182','모스트(미국)',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10188','Nedali(일본)',null,'X','사용자 승인 2026-12-04(2025년 원본)'),
 ('10286','성수팝업','엔트로피','N','2025-09 팝업용 재고 출고(0원)만 있음. 판매는 EXT_SEONGSU_POPUP. 사용자 지정 2026-12-08')
on conflict (seller_code) do nothing;

-- 이지어드민에 주문이 없는 판매처(ERP 자료로 채움). 코드는 ERP_로 시작해 이지어드민 판매처 코드와 겹치지 않는다.
-- 쿠팡 로켓그로스: 쿠팡 창고에서 바로 나가 이지어드민에는 재고 이동(10097, N)만 남는다. 2026-12-08 사용자 지정.
alter table erp.kr_b2c_sellers drop constraint if exists kr_b2c_sellers_seller_code_check;
alter table erp.kr_b2c_sellers add constraint kr_b2c_sellers_seller_code_check check (seller_code ~ '^([0-9]{1,10}|(ERP|EXT)_[A-Z_]{2,30})$');
insert into erp.kr_b2c_sellers(seller_code,seller_name,brand_text,type_code,note_text) values
 ('ERP_COUPANG_RG','쿠팡 로켓그로스(ERP)','엔트로피','A','ERP 쿠팡 일별 매출 − 이지어드민 쿠팡(10053). 사용자 지정 2026-12-08'),
 ('EXT_NAVER_SS','스마트스토어(네이버 정산 보완)','엔트로피','A','이지어드민에 없는 엔트로피 스마트스토어 주문, 네이버 건별 정산 기준. 사용자 지정 2026-12-08'),
 ('EXT_MUSINSA_MFS','무신사 MFS(파트너센터 보완)','엔트로피','A','무신사 풀필먼트(MFS) 출고 주문. 이지어드민을 거치지 않아 파트너센터 MFS 주문내역으로 채움. 사용자 지정 2026-12-08'),
 ('EXT_MUSINSA_MORANDI','무신사_모란디파크(파트너센터 보완)','모란디파크','A','2026-09-19부터 이지어드민에 등록되지 않은 모란디파크 무신사 주문. 모란디파크 파트너센터 주문내역으로 채움(11/2 판매 중지). 사용자 지정 2026-12-08'),
 ('EXT_KAKAO_GIFT','카카오 선물하기(거래내역서 보완)','엔트로피','A','2026-09-18부터 이지어드민에 등록되지 않은 카카오 선물하기 판매. 에스엘라이프 월 거래내역서 매출(판매가)로 채움. 사용자 지정 2026-12-08'),
 ('EXT_SEONGSU_POPUP','성수팝업(매출 현황 보완)','엔트로피','A','2025-09-28~10-14 성수 팝업 판매. 이지어드민 10286에는 재고 출고(0원)만 있어 2025 매출 현황 마스터 국내_일일매출 일별 합계(부가세 포함)로 채움. 사용자 지정 2026-12-08'),
 ('EXT_GROUPBUY','공동구매(매출 현황 보완)','엔트로피','B','이지어드민 공동구매(10096)에 0원으로 들어갔거나 빠진 2025-05·09 공구 판매. 2025 매출 현황 마스터 국내_일일매출 공동구매2(부가세 포함)와의 차액으로 채움. 사용자 지정 2026-12-08')
on conflict (seller_code) do nothing;
-- 2026-11-27경부터 자사몰(카페24) 주문이 이지어드민을 거치지 않고 파스토로 간다. 카페24 자동 수집 자료로 채운다(sql/kr-b2c-raw-fill.sql). 2026-12-15 사용자 승인.
insert into erp.kr_b2c_sellers(seller_code,seller_name,brand_text,type_code,note_text) values
 ('EXT_CAFE_ENTROPY','자사몰_엔트로피(카페24 보완)','엔트로피','A','이지어드민에 없는 엔트로피 자사몰 주문. 카페24 자동 수집 품목의 (상품가+옵션가)×수량(할인 전). 사용자 승인 2026-12-15')
on conflict (seller_code) do nothing;
update erp.kr_b2c_sellers set brand_text='엔트로피',type_code='N',note_text='2025-09 팝업용 재고 출고(0원)만 있음. 판매는 EXT_SEONGSU_POPUP. 사용자 지정 2026-12-08' where seller_code='10286' and type_code is null;

-- 스마트스토어(엔트로피) 상품주문 중 이지어드민에 없는 것을 채우는 네이버 건별 정산 행(상품주문번호 하나에 한 행).
-- 2026-04-25~10-29 이지어드민 수집이 끊겨 넣었다. 금액 = 정산대상금액(paySettleAmount) 합(2026-12-03 금액 기준 결정).
-- 같은 주문이 이지어드민에 있으면(주문번호 또는 상품주문번호) 조회할 때 이 행은 쓰지 않는다. 구매자 정보는 받지 않는다.
create table if not exists erp.kr_b2c_naver_lines (
 product_order_id text primary key check (product_order_id ~ '^[0-9]{6,30}$'),
 order_id text not null check (order_id ~ '^[0-9]{6,30}$'),
 seller_code text not null default 'EXT_NAVER_SS' references erp.kr_b2c_sellers(seller_code),
 ordered_on date not null,
 product_id text not null default '' check (length(product_id) <= 30),
 product_name text not null default '' check (length(product_name) <= 300),
 quantity integer not null check (quantity between 0 and 100000),
 settle_amount bigint not null,
 status_text text not null default '' check (length(status_text) <= 40),
 settle_basis_on date,
 source_file_name text not null check (length(source_file_name) between 1 and 200),
 loaded_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists kr_b2c_naver_lines_ordered_idx on erp.kr_b2c_naver_lines(ordered_on);
create index if not exists kr_b2c_order_lines_order_number_idx on erp.kr_b2c_order_lines(order_number);
create index if not exists kr_b2c_order_lines_detail_idx on erp.kr_b2c_order_lines(order_detail_number);
alter table erp.kr_b2c_naver_lines enable row level security;
revoke all on erp.kr_b2c_naver_lines from public, anon, authenticated;

-- 이지어드민을 거치지 않는 판매처 주문을 판매처 자료로 채우는 행(판매처 주문 상세번호 하나에 한 행). 판매처 코드는 EXT_로 시작한다.
-- 무신사 MFS(EXT_MUSINSA_MFS): 무신사 창고에서 바로 나가 이지어드민에 주문이 없다. 금액 = 판매가×수량(이지어드민 무신사와 같은 기준).
-- 같은 주문이 이지어드민에 있으면(주문번호 또는 주문 상세번호) 조회할 때 이 행은 쓰지 않는다. 구매자·수령자 정보는 받지 않는다.
create table if not exists erp.kr_b2c_ext_lines (
 seller_code text not null references erp.kr_b2c_sellers(seller_code) check (seller_code like 'EXT\_%'),
 line_id text not null check (line_id ~ '^[0-9A-Za-z_-]{1,40}$'),
 order_id text not null check (order_id ~ '^[0-9A-Za-z_-]{1,40}$'),
 ordered_on date not null,
 product_code text not null default '' check (length(product_code) <= 40),
 product_name text not null default '' check (length(product_name) <= 300),
 quantity integer not null check (quantity between 0 and 100000),
 sale_amount bigint not null,
 refund_amount bigint not null default 0,
 canceled boolean not null default false,
 status_text text not null default '' check (length(status_text) <= 60),
 source_file_name text not null check (length(source_file_name) between 1 and 200),
 loaded_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (seller_code, line_id)
);
create index if not exists kr_b2c_ext_lines_ordered_idx on erp.kr_b2c_ext_lines(ordered_on);
alter table erp.kr_b2c_ext_lines enable row level security;
revoke all on erp.kr_b2c_ext_lines from public, anon, authenticated;

create or replace function erp.kr_b2c_line_record(l erp.kr_b2c_order_lines) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('seller_code',l.seller_code,'order_number',l.order_number,'order_detail_number',l.order_detail_number,
  'status_text',l.status_text,'cs_text',l.cs_text,'is_gift',l.is_gift,'product_code',l.product_code,'barcode',l.barcode,
  'product_name',l.product_name,'option_name',l.option_name,'order_type',l.order_type,'order_qty',l.order_qty,'product_qty',l.product_qty,
  'sale_amount',l.sale_amount,'settle_amount',l.settle_amount,'refund_amount',l.refund_amount,'ordered_on',l.ordered_on,
  'collected_on',l.collected_on,'shipped_at',l.shipped_at,'canceled_on',l.canceled_on,'exchanged_on',l.exchanged_on);
$$;

-- 묶음 하나를 한 트랜잭션으로 반영한다. 같은 원본 해시·묶음 번호를 다시 보내면 아무것도 바꾸지 않는다(replayed).
create or replace function public.kr_b2c_ingest(p_key text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare fid bigint; l jsonb; cur erp.kr_b2c_order_lines%rowtype; nxt erp.kr_b2c_order_lines%rowtype;
 n_new integer:=0; n_changed integer:=0; n_same integer:=0; cs date; ce date; basis text; d date; new_sellers integer:=0;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'lines') is distinct from 'array' or jsonb_array_length(p_input->'lines')>3000 then raise exception '입력을 확인해 주세요.'; end if;
 if coalesce(p_input->>'source_sha256','') !~ '^[0-9a-f]{64}$' or length(coalesce(p_input->>'source_file_name','')) not between 1 and 200 then raise exception '원본 정보를 확인해 주세요.'; end if;
 basis:=p_input->>'basis'; cs:=(p_input->>'coverage_start_on')::date; ce:=(p_input->>'coverage_end_on')::date;
 if basis not in ('collected','shipped') or cs is null or ce is null or cs>ce or ce>=(now() at time zone 'Asia/Seoul')::date then raise exception '자료 기간을 확인해 주세요(끝일은 어제까지).'; end if;
 perform pg_advisory_xact_lock(26120302);
 if exists(select 1 from erp.kr_b2c_import_files where source_sha256=p_input->>'source_sha256' and chunk_no=(p_input->>'chunk_no')::integer) then
  return jsonb_build_object('replayed',true,'new',0,'changed',0,'same',0,'new_sellers',0);
 end if;
 insert into erp.kr_b2c_import_files(source_file_name,source_sha256,chunk_no,chunk_count,basis_code,coverage_start_on,coverage_end_on,row_count)
  values(p_input->>'source_file_name',p_input->>'source_sha256',(p_input->>'chunk_no')::integer,(p_input->>'chunk_count')::integer,basis,cs,ce,jsonb_array_length(p_input->'lines'))
  returning import_file_id into fid;
 for l in select value from jsonb_array_elements(p_input->'lines') loop
  if coalesce(l->>'manage_no','') !~ '^[0-9]{1,12}$' or coalesce(l->>'product_manage_no','') !~ '^[0-9]{1,12}$'
   or coalesce(l->>'seller_code','') !~ '^[0-9]{1,10}$' or length(coalesce(l->>'seller_name','')) not between 1 and 100
   or length(coalesce(l->>'order_number','')) not between 1 and 120 or length(coalesce(l->>'status_text','')) not between 1 and 40
   or length(coalesce(l->>'product_name',''))>300 or length(coalesce(l->>'option_name',''))>300
   or exists(select 1 from unnest(array['order_qty','product_qty','sale_amount','settle_amount','refund_amount']) k where coalesce(l->>k,'') !~ '^-?[0-9]{1,9}$')
  then raise exception '상품행을 확인해 주세요: 관리번호 %',left(coalesce(l->>'manage_no',''),20); end if;
  d:=case when basis='collected' then (l->>'collected_on')::date else (l->>'shipped_at')::timestamp::date end;
  if d is null or d not between cs and ce then raise exception '자료 기간 밖의 행이 있습니다: 관리번호 %',l->>'manage_no'; end if;
  insert into erp.kr_b2c_sellers(seller_code,seller_name) values(l->>'seller_code',l->>'seller_name') on conflict(seller_code) do nothing;
  if found then new_sellers:=new_sellers+1; end if;
  select * into cur from erp.kr_b2c_order_lines where manage_no=(l->>'manage_no')::bigint and product_manage_no=(l->>'product_manage_no')::bigint for update;
  nxt:=null;
  nxt.manage_no:=(l->>'manage_no')::bigint; nxt.product_manage_no:=(l->>'product_manage_no')::bigint; nxt.seller_code:=l->>'seller_code';
  nxt.order_number:=l->>'order_number'; nxt.order_detail_number:=coalesce(l->>'order_detail_number',''); nxt.status_text:=l->>'status_text';
  nxt.cs_text:=coalesce(l->>'cs_text',''); nxt.is_gift:=coalesce((l->>'is_gift')::boolean,false); nxt.product_code:=coalesce(l->>'product_code','');
  nxt.barcode:=coalesce(l->>'barcode',''); nxt.product_name:=coalesce(l->>'product_name',''); nxt.option_name:=coalesce(l->>'option_name','');
  nxt.order_type:=coalesce(l->>'order_type',''); nxt.order_qty:=(l->>'order_qty')::integer; nxt.product_qty:=(l->>'product_qty')::integer;
  nxt.sale_amount:=(l->>'sale_amount')::bigint; nxt.settle_amount:=(l->>'settle_amount')::bigint; nxt.refund_amount:=(l->>'refund_amount')::bigint;
  nxt.ordered_on:=(l->>'ordered_on')::date; nxt.collected_on:=(l->>'collected_on')::date; nxt.shipped_at:=(l->>'shipped_at')::timestamp;
  nxt.canceled_on:=(l->>'canceled_on')::date; nxt.exchanged_on:=(l->>'exchanged_on')::date;
  if nxt.ordered_on is null or nxt.collected_on is null then raise exception '주문일·발주일을 확인해 주세요: 관리번호 %',l->>'manage_no'; end if;
  if cur.manage_no is null then
   insert into erp.kr_b2c_order_lines(manage_no,product_manage_no,seller_code,order_number,order_detail_number,status_text,cs_text,is_gift,product_code,barcode,product_name,option_name,order_type,order_qty,product_qty,sale_amount,settle_amount,refund_amount,ordered_on,collected_on,shipped_at,canceled_on,exchanged_on,first_import_file_id,last_import_file_id)
    values(nxt.manage_no,nxt.product_manage_no,nxt.seller_code,nxt.order_number,nxt.order_detail_number,nxt.status_text,nxt.cs_text,nxt.is_gift,nxt.product_code,nxt.barcode,nxt.product_name,nxt.option_name,nxt.order_type,nxt.order_qty,nxt.product_qty,nxt.sale_amount,nxt.settle_amount,nxt.refund_amount,nxt.ordered_on,nxt.collected_on,nxt.shipped_at,nxt.canceled_on,nxt.exchanged_on,fid,fid);
   n_new:=n_new+1;
  elsif erp.kr_b2c_line_record(cur) is distinct from erp.kr_b2c_line_record(nxt) then
   insert into erp.kr_b2c_order_line_changes(manage_no,product_manage_no,import_file_id,before_record,after_record)
    values(cur.manage_no,cur.product_manage_no,fid,erp.kr_b2c_line_record(cur),erp.kr_b2c_line_record(nxt));
   update erp.kr_b2c_order_lines set seller_code=nxt.seller_code,order_number=nxt.order_number,order_detail_number=nxt.order_detail_number,status_text=nxt.status_text,
    cs_text=nxt.cs_text,is_gift=nxt.is_gift,product_code=nxt.product_code,barcode=nxt.barcode,product_name=nxt.product_name,option_name=nxt.option_name,order_type=nxt.order_type,
    order_qty=nxt.order_qty,product_qty=nxt.product_qty,sale_amount=nxt.sale_amount,settle_amount=nxt.settle_amount,refund_amount=nxt.refund_amount,ordered_on=nxt.ordered_on,
    collected_on=nxt.collected_on,shipped_at=nxt.shipped_at,canceled_on=nxt.canceled_on,exchanged_on=nxt.exchanged_on,last_import_file_id=fid,revision=revision+1,updated_at=now()
    where manage_no=cur.manage_no and product_manage_no=cur.product_manage_no;
   n_changed:=n_changed+1;
  else
   update erp.kr_b2c_order_lines set last_import_file_id=fid where manage_no=cur.manage_no and product_manage_no=cur.product_manage_no;
   n_same:=n_same+1;
  end if;
 end loop;
 update erp.kr_b2c_import_files set new_count=n_new,changed_count=n_changed where import_file_id=fid;
 return jsonb_build_object('replayed',false,'new',n_new,'changed',n_changed,'same',n_same,'new_sellers',new_sellers);
end; $$;

-- 네이버 건별 정산 행 넣기(tools/kr-b2c-naver-import.cjs). 상품주문번호 기준으로 새로 넣거나 최신 값으로 덮는다.
create or replace function public.kr_b2c_ingest_naver(p_key text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l jsonb; n_new integer:=0; n_changed integer:=0; n_same integer:=0; cur erp.kr_b2c_naver_lines%rowtype;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'lines') is distinct from 'array' or jsonb_array_length(p_input->'lines')>3000
  or length(coalesce(p_input->>'source_file_name','')) not between 1 and 200 then raise exception '입력을 확인해 주세요.'; end if;
 perform pg_advisory_xact_lock(26120302);
 for l in select value from jsonb_array_elements(p_input->'lines') loop
  if coalesce(l->>'product_order_id','') !~ '^[0-9]{6,30}$' or coalesce(l->>'order_id','') !~ '^[0-9]{6,30}$'
   or coalesce(l->>'ordered_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(l->>'quantity','') !~ '^[0-9]{1,6}$'
   or coalesce(l->>'settle_amount','') !~ '^-?[0-9]{1,10}$' or length(coalesce(l->>'product_name',''))>300 or length(coalesce(l->>'product_id',''))>30
   or length(coalesce(l->>'status_text',''))>40 or (l->>'settle_basis_on' is not null and l->>'settle_basis_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  then raise exception '네이버 행을 확인해 주세요: 상품주문번호 %',left(coalesce(l->>'product_order_id',''),30); end if;
  cur:=null;
  select * into cur from erp.kr_b2c_naver_lines where product_order_id=l->>'product_order_id' for update;
  if cur.product_order_id is null then
   insert into erp.kr_b2c_naver_lines(product_order_id,order_id,ordered_on,product_id,product_name,quantity,settle_amount,status_text,settle_basis_on,source_file_name)
    values(l->>'product_order_id',l->>'order_id',(l->>'ordered_on')::date,coalesce(l->>'product_id',''),coalesce(l->>'product_name',''),(l->>'quantity')::integer,
     (l->>'settle_amount')::bigint,coalesce(l->>'status_text',''),(l->>'settle_basis_on')::date,p_input->>'source_file_name');
   n_new:=n_new+1;
  elsif (cur.order_id,cur.ordered_on,cur.product_id,cur.product_name,cur.quantity,cur.settle_amount,cur.status_text,cur.settle_basis_on)
   is distinct from (l->>'order_id',(l->>'ordered_on')::date,coalesce(l->>'product_id',''),coalesce(l->>'product_name',''),(l->>'quantity')::integer,(l->>'settle_amount')::bigint,coalesce(l->>'status_text',''),(l->>'settle_basis_on')::date) then
   update erp.kr_b2c_naver_lines set order_id=l->>'order_id',ordered_on=(l->>'ordered_on')::date,product_id=coalesce(l->>'product_id',''),product_name=coalesce(l->>'product_name',''),
    quantity=(l->>'quantity')::integer,settle_amount=(l->>'settle_amount')::bigint,status_text=coalesce(l->>'status_text',''),settle_basis_on=(l->>'settle_basis_on')::date,
    source_file_name=p_input->>'source_file_name',updated_at=now() where product_order_id=cur.product_order_id;
   n_changed:=n_changed+1;
  else n_same:=n_same+1; end if;
 end loop;
 return jsonb_build_object('new',n_new,'changed',n_changed,'same',n_same);
end; $$;

-- 판매처 자료 행 넣기(tools/kr-b2c-ext-import.cjs). 판매처 코드 + 주문 상세번호 기준으로 새로 넣거나 최신 값으로 덮는다.
create or replace function public.kr_b2c_ingest_ext(p_key text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare l jsonb; s text; n_new integer:=0; n_changed integer:=0; n_same integer:=0; cur erp.kr_b2c_ext_lines%rowtype;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 s:=p_input->>'seller_code';
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'lines') is distinct from 'array' or jsonb_array_length(p_input->'lines')>3000
  or length(coalesce(p_input->>'source_file_name','')) not between 1 and 200
  or coalesce(s,'') not like 'EXT\_%' or s='EXT_NAVER_SS' or not exists(select 1 from erp.kr_b2c_sellers where seller_code=s)
 then raise exception '입력을 확인해 주세요.'; end if;
 perform pg_advisory_xact_lock(26120801);
 for l in select value from jsonb_array_elements(p_input->'lines') loop
  if coalesce(l->>'line_id','') !~ '^[0-9A-Za-z_-]{1,40}$' or coalesce(l->>'order_id','') !~ '^[0-9A-Za-z_-]{1,40}$'
   or coalesce(l->>'ordered_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or coalesce(l->>'quantity','') !~ '^[0-9]{1,6}$'
   or coalesce(l->>'sale_amount','') !~ '^-?[0-9]{1,10}$' or coalesce(l->>'refund_amount','0') !~ '^-?[0-9]{1,10}$'
   or jsonb_typeof(coalesce(l->'canceled','false'::jsonb)) <> 'boolean'
   or length(coalesce(l->>'product_name',''))>300 or length(coalesce(l->>'product_code',''))>40 or length(coalesce(l->>'status_text',''))>60
  then raise exception '판매처 행을 확인해 주세요: 상세번호 %',left(coalesce(l->>'line_id',''),40); end if;
  cur:=null;
  select * into cur from erp.kr_b2c_ext_lines where seller_code=s and line_id=l->>'line_id' for update;
  if cur.line_id is null then
   insert into erp.kr_b2c_ext_lines(seller_code,line_id,order_id,ordered_on,product_code,product_name,quantity,sale_amount,refund_amount,canceled,status_text,source_file_name)
    values(s,l->>'line_id',l->>'order_id',(l->>'ordered_on')::date,coalesce(l->>'product_code',''),coalesce(l->>'product_name',''),(l->>'quantity')::integer,
     (l->>'sale_amount')::bigint,coalesce((l->>'refund_amount')::bigint,0),coalesce((l->>'canceled')::boolean,false),coalesce(l->>'status_text',''),p_input->>'source_file_name');
   n_new:=n_new+1;
  elsif (cur.order_id,cur.ordered_on,cur.product_code,cur.product_name,cur.quantity,cur.sale_amount,cur.refund_amount,cur.canceled,cur.status_text)
   is distinct from (l->>'order_id',(l->>'ordered_on')::date,coalesce(l->>'product_code',''),coalesce(l->>'product_name',''),(l->>'quantity')::integer,
    (l->>'sale_amount')::bigint,coalesce((l->>'refund_amount')::bigint,0),coalesce((l->>'canceled')::boolean,false),coalesce(l->>'status_text','')) then
   update erp.kr_b2c_ext_lines set order_id=l->>'order_id',ordered_on=(l->>'ordered_on')::date,product_code=coalesce(l->>'product_code',''),product_name=coalesce(l->>'product_name',''),
    quantity=(l->>'quantity')::integer,sale_amount=(l->>'sale_amount')::bigint,refund_amount=coalesce((l->>'refund_amount')::bigint,0),canceled=coalesce((l->>'canceled')::boolean,false),
    status_text=coalesce(l->>'status_text',''),source_file_name=p_input->>'source_file_name',updated_at=now() where seller_code=s and line_id=cur.line_id;
   n_changed:=n_changed+1;
  else n_same:=n_same+1; end if;
 end loop;
 return jsonb_build_object('new',n_new,'changed',n_changed,'same',n_same);
end; $$;

-- 관리 실적(주문일 기준) 조회. 취소 행 = CS에 '취소'가 들어간 행(배송전 전체·부분 취소). 환불은 환불액 합으로 따로 준다.
create or replace function public.get_kr_b2c_sales(p_start date,p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email','@',2)='entropymakeup.com'
  or auth.jwt()->>'email'='entropyadmin@entropy.internal',false
 ) then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
 if p_start is null or p_end is null or p_start>p_end then raise exception 'INVALID_RANGE'; end if;
 if p_end-p_start>800 then raise exception 'RANGE_TOO_LONG'; end if;
 with lines as (
  select l.seller_code,l.ordered_on,l.order_number,l.sale_amount,l.refund_amount,l.product_qty,l.product_code,l.product_name,(l.cs_text like '%취소%') canceled
  from erp.kr_b2c_order_lines l where l.ordered_on between p_start and p_end
  union all
  -- 스마트스토어(네이버 정산 보완): 이지어드민에 같은 주문이 없을 때만. 상품코드는 'N:'+네이버 상품번호.
  select n.seller_code,n.ordered_on,n.order_id,n.settle_amount,0::bigint,n.quantity,coalesce('N:'||nullif(n.product_id,''),''),n.product_name,false
  from erp.kr_b2c_naver_lines n where n.ordered_on between p_start and p_end
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_number=n.order_id)
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_detail_number=n.product_order_id)
  union all
  -- 판매처 자료 보완(무신사 MFS 등): 이지어드민에 같은 주문 상세번호가 없을 때만.
  -- 주문번호로는 거르지 않는다: 한 주문에서 일부 상품만 MFS로 나가고 나머지는 이지어드민에 들어온 주문이 있다(2026-06~11 106행).
  select e.seller_code,e.ordered_on,e.order_id,e.sale_amount,e.refund_amount,e.quantity,e.product_code,e.product_name,e.canceled
  from erp.kr_b2c_ext_lines e where e.ordered_on between p_start and p_end
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_detail_number=e.line_id)
   -- 자사몰(카페24 보완)은 이지어드민 상세번호 형식이 달라 주문번호로 거른다.
   and not (e.seller_code='EXT_CAFE_ENTROPY' and exists(select 1 from erp.kr_b2c_order_lines x where x.order_number=e.order_id))
 ), orders as (
  select seller_code,ordered_on,order_number,
   coalesce(sum(sale_amount) filter(where not canceled),0) rev,
   coalesce(sum(refund_amount) filter(where not canceled),0) refund,
   coalesce(sum(product_qty) filter(where not canceled),0) units,
   bool_and(canceled) all_canceled
  from lines group by seller_code,ordered_on,order_number
 ), daily as (
  select ordered_on d,seller_code s,sum(rev) rev,sum(refund) refund,sum(units) units,
   count(*) filter(where not all_canceled and rev<>0) orders,
   count(*) filter(where not all_canceled and rev=0) zero,
   count(*) filter(where all_canceled) canceled
  from orders group by ordered_on,seller_code
 ), rg_erp as (
  -- 쿠팡 로켓그로스(ERP_COUPANG_RG): ERP 쿠팡 일별 지표(WING 기준, 로켓그로스+판매자배송)에서 이지어드민 쿠팡(10053, 판매자배송)을 날짜별로 뺀다.
  -- 2025-04-01~2026-08-31만 쓴다. 2026-09부터는 로켓그로스 재고가 없어 ERP와 이지어드민 쿠팡이 같고, ERP 자료는 2026-10까지다.
  -- 매출 = ERP 주문금액 − 취소금액, 주문 = 주문 수 − 취소 수, 수량 = ERP 판매수량. 상품 순위에는 안 들어간다.
  select m.metric_on d,sum(coalesce(m.our_sales_amount,0)) rev,sum(coalesce(m.return_amount,0)) refund,sum(coalesce(m.sold_quantity,0)) units,
   sum(coalesce(m.order_count,0)-coalesce(m.cancel_count,0)) orders,sum(coalesce(m.cancel_count,0)) canceled
  from erp.sales_channel_daily_metric m join erp.common_order_channel c on c.order_channel_id=m.order_channel_id
  where c.channel_code='COUPANG' and m.metric_on between greatest(p_start,date '2025-04-01') and least(p_end,date '2026-08-31')
  group by m.metric_on
 ), daily_all as (
  select d,s,rev,refund,units,orders,zero,canceled from daily
  union all
  select e.d,'ERP_COUPANG_RG',e.rev-coalesce(z.rev,0),greatest(e.refund-coalesce(z.refund,0),0),e.units-coalesce(z.units,0),
   e.orders-coalesce(z.orders,0),0,greatest(e.canceled-coalesce(z.canceled,0),0)
  from rg_erp e left join daily z on z.d=e.d and z.s='10053'
 ), products as (
  select seller_code s,coalesce(nullif(product_code,''),'(코드 없음)') code,max(product_name) name,
   sum(sale_amount) rev,sum(product_qty) units,count(distinct order_number) orders
  from lines where not canceled group by seller_code,coalesce(nullif(product_code,''),'(코드 없음)')
 )
 select jsonb_build_object(
  'range',jsonb_build_object('start',p_start,'end',p_end),
  'coverage',coalesce((select jsonb_agg(jsonb_build_object('start',s,'end',e) order by s) from (select distinct coverage_start_on s,coverage_end_on e from erp.kr_b2c_import_files where basis_code='collected') c),'[]'),
  'loaded_at',(select max(loaded_at) from erp.kr_b2c_import_files),
  'sellers',coalesce((select jsonb_agg(jsonb_build_object('code',seller_code,'name',seller_name,'brand',brand_text,'type',type_code,'dormant',is_dormant) order by seller_code) from erp.kr_b2c_sellers),'[]'),
  'daily',coalesce((select jsonb_agg(jsonb_build_object('d',d,'s',s,'rev',rev,'refund',refund,'units',units,'orders',orders,'zero',zero,'canceled',canceled) order by d,s) from daily_all),'[]'),
  'products',coalesce((select jsonb_agg(jsonb_build_object('s',s,'code',code,'name',name,'rev',rev,'units',units,'orders',orders) order by rev desc) from products),'[]')
 ) into result;
 return result;
end $$;

revoke all on function erp.kr_b2c_line_record(erp.kr_b2c_order_lines) from public, anon, authenticated;
revoke all on function public.kr_b2c_ingest(text,jsonb), public.kr_b2c_ingest_naver(text,jsonb), public.kr_b2c_ingest_ext(text,jsonb), public.get_kr_b2c_sales(date,date) from public, anon, authenticated;
grant execute on function public.kr_b2c_ingest(text,jsonb), public.kr_b2c_ingest_naver(text,jsonb), public.kr_b2c_ingest_ext(text,jsonb) to anon;
grant execute on function public.get_kr_b2c_sales(date,date) to authenticated;
commit;
