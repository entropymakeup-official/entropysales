-- 상품 판매(판매수량) 1단계: 채널별·품목별 수량 요약표와 조회 함수(2026-12-16).
-- 화면: product-sales.js(사이드바 '상품 판매'). 문서: PRODUCT-SALES.md.
-- kr-b2c.sql, kr-b2c-raw-fill.sql, us-b2c-sales.sql, logistics-fassto.sql 다음에 적용한다.
--
-- 수량은 세 가지로 나눠 세고 섞지 않는다.
--  consumer(소비자 판매): 국내 온라인(이지어드민 A 유형 + 보완 행, 쿠팡 로켓그로스는 ERP 일별 합계),
--    공구(B 유형), 매장 판매(ERP 품목 일별의 올리브영·시코르·다이소·무신사 오프라인, 면세점 월 정산), 해외 B2C(아마존·틱톡샵·쇼피파이, 큐텐 일본).
--  order(거래처 발주): B2B 인보이스 Paid 품목(국내·해외), 매장 입고(이지어드민 C·D 유형, 재고이동_시코르, 파스토 다이소 출고).
--  free(무상 출고): 증정 표시 상품행, 인보이스 FOC·GWP·Sample·Replacement, 시딩·체험단·CS 재발송 등 N 유형.
--  excluded(제외, 채널 목록에만 보임): 재고 이동, 인보이스와 겹치는 해외 판매처(X 유형) 출고, ERP 온라인 대조 자료, 인보이스 Lost.
-- 품목: 대시보드 제품표(products) 바코드로 묶고, 바코드가 없는 자료는 상품명 글자로 제품 라인만 추정한다(mapped=false, '미연결').
-- 요약표는 예약 작업이 30분마다 최근 120일, 매일 새벽 전체를 다시 만든다. 화면의 '다시 계산'은 최근 120일만 다시 만든다.
begin;

create table if not exists erp.product_sales_daily (
 d date not null,
 src text not null,
 ch text not null,
 ch_name text not null,
 grp text not null,
 kind text not null check (kind in ('consumer','order','free','excluded')),
 note text not null default '',
 code text not null default '',
 raw text not null default '',
 line text,
 color text not null default '',
 cat text not null default '',
 brand text not null default '',
 mapped boolean not null default false,
 qty numeric not null
);
create index if not exists product_sales_daily_d_idx on erp.product_sales_daily(d);
create table if not exists erp.product_sales_meta (
 id integer primary key default 1 check (id=1),
 refreshed_at timestamptz,
 last_from date,
 last_to date,
 full_at timestamptz
);
insert into erp.product_sales_meta(id) values(1) on conflict do nothing;
alter table erp.product_sales_daily enable row level security;
alter table erp.product_sales_meta enable row level security;
revoke all on erp.product_sales_daily, erp.product_sales_meta from public, anon, authenticated;
-- 판매처 상품코드 → 제품표 바코드 연결표(미국 판매용). 아마존 셀러 SKU·한진(틱톡) 상품 SKU처럼 바코드가 아닌 코드를 바코드로 바꾼다.
-- 채우는 곳: 구글 시트 '아마존리스팅 확인시트'의 '아마존 리스팅'(SKU→바코드)·'한진재고리스트'(Product Sku→Unit BarCode) 탭. 묶음(번들) SKU는 넣지 않는다.
create table if not exists erp.product_sales_code_map (
 code text primary key,
 barcode text not null,
 source text not null default '',
 note text not null default ''
);
alter table erp.product_sales_code_map enable row level security;
revoke all on erp.product_sales_code_map from public, anon, authenticated;

-- 스마트스토어 보완 행(erp.kr_b2c_naver_lines)의 옵션. 네이버 정산 자료에는 옵션이 없어, 커머스API 상품주문 조회(productOption)로 받아 넣는다.
-- 한 상품번호에 여러 색상이 있는 상품을 옵션으로 연결하려고 쓴다(연결표 코드 '<상품번호> / <옵션>').
create table if not exists erp.kr_b2c_naver_options (
 product_order_id text primary key,
 product_option text not null default '',
 source text not null default '',
 fetched_at timestamptz not null default now()
);
alter table erp.kr_b2c_naver_options enable row level security;
revoke all on erp.kr_b2c_naver_options from public, anon, authenticated;

-- 제품표 이름 → 제품 라인. 앞의 '엔트로피', 색상(' #' 뒤), [포장완료] 같은 표시, 끝 괄호(구버전·리뉴얼 등), 브로우 컬러 색 이름을 뗀다.
create or replace function erp.product_sales_line(p text) returns text
language sql immutable set search_path='' as $$
 select nullif(btrim(regexp_replace(replace(regexp_replace(regexp_replace(regexp_replace(
  split_part(replace(regexp_replace(coalesce(p,''),'^\s*(엔트로피|ENTROPY)\s+','','i'),'(영어ver)',''),' #',1),
  '\s*\[[^]]*\]','','g'),'\s*\([^)]*\)\s*$',''),'\s+(애쉬|베이지) ?브라운$',''),'원유즈','원-유즈'),'\s+',' ','g')),'')
$$;
-- 제품표 이름 → 색상·옵션(' #' 뒤 또는 브로우 컬러 색 이름). 구버전·리뉴얼·판 표시는 떼서 같은 색으로 묶는다.
-- 브로우 컬러 색 이름은 붙여 써도('애쉬브라운') 띄어 쓴 이름('애쉬 브라운')으로 맞춘다.
create or replace function erp.product_sales_color(p text) returns text
language sql immutable set search_path='' as $$
 select btrim(regexp_replace(regexp_replace(
  case when coalesce(p,'') ~ ' #' then substring(replace(p,'(영어ver)','') from ' #(.*)$')
       when coalesce(p,'') ~ '(애쉬|베이지) ?브라운' then substring(p from '(애쉬|베이지) ?브라운')||' 브라운'
       else '' end,
  '\s*\[[^]]*\]','','g'),'\s*\([^)]*\)\s*$',''))
$$;
-- 색상 비교용 글자: 앞의 색상 번호('4099C ', ERP 'C9 ')와 빈칸·기호를 떼고 소문자로. '엠버'·'앰버'는 같게, 파운데이션 '호'는 뗀다.
create or replace function erp.product_sales_color_key(p text) returns text
language sql immutable set search_path='' as $$
 select replace(regexp_replace(lower(regexp_replace(regexp_replace(coalesce(p,''),'^\s*([0-9]{3,4}C|[A-Za-z][0-9]{1,2})\s+',''),'호\s*$','')),'[\s\-_/·:,|()]+','','g'),'엠버','앰버')
$$;
-- 제품표 영문명(name_eng)에서 색상 영문 이름을 뗀다. 색상 번호·'#'·':' 뒤가 있으면 그 뒤, 없으면 국문 색상 낱말 수만큼 끝 낱말.
create or replace function erp.product_sales_color_en(p_eng text, p_color text) returns text
language sql immutable set search_path='' as $$
 select case when btrim(coalesce(p_eng,''))='' or btrim(coalesce(p_color,''))='' then ''
  when p_eng ~ '([0-9]{3,4}C\s+|#|:\s*)' then btrim(regexp_replace(p_eng,'^.*([0-9]{3,4}C\s+|#|:\s*)',''))
  else (select array_to_string(w[greatest(1,cardinality(w)-n+1):cardinality(w)],' ')
        from (select regexp_split_to_array(btrim(p_eng),'\s+') w,
               cardinality(regexp_split_to_array(btrim(regexp_replace(p_color,'^\s*[0-9]{3,4}C\s+','')),'\s+')) n) x) end
$$;
-- 세트·묶음 표시(듀오·세트·1+1·2개 이상·N개입·BOGO 등). 색상이 하나로 읽히면 색상이 먼저다.
create or replace function erp.product_sales_is_set(p text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(p,'') ~* '세트|듀오|\mduo\M|1\+1|\mbogo\M|\mset\M|bundle|([2-9]|[1-9][0-9]+) ?(개입|개|ea|pcs|pack)'
$$;
-- 바코드가 없는 자료(채널 상품번호·ERP 글자·해외 SKU)의 상품명 → 제품 라인 추정. 모르면 null.
-- 덤 표시('(+미니피니셔 토스트)')는 부르는 쪽에서 떼고 넘긴다. '원 유즈'·'블리치 원-유즈'처럼 띄어 쓰거나 순서가 바뀌어도 같게 본다.
create or replace function erp.product_sales_guess(p text) returns text
language sql immutable set search_path='' as $$
 select case
  when p ~* '(참 ?틴트|charm ?tint).*(스무디|smoothie)|(스무디|smoothie).*(참 ?틴트|charm ?tint)' then '참 틴트 스무디 에디션'
  -- 미국 참 틴트 상품명('2-in-1 Charm ... Lip & Cheek Gloss Tint Keychain', 'Glossy Lip Tint - Juicy Glow Line')
  when p ~* '(gloss|lip) tint' and p !~* 'lip ?serum' then '참 틴트'
  when p ~* '립 ?앤 ?치크|lip ?(&|and) ?cheek' then '슬라이드 업 립 앤 치크 스무디 에디션'
  when p ~* '(튤 ?글로스|tulle ?gloss).*(샴페인|champagne)|(샴페인|champagne).*(글로스|gloss)' then '튤 글로스 샴페인 컬렉션'
  when p ~* '(원[- ]?유즈|one-?use).*(블리치|bleach)|(블리치|bleach).*(원[- ]?유즈|one-?use)' then '원-유즈 브로우 블리치'
  when p ~* '원[- ]?유즈|one-?use' then '원-유즈 브로우 컬러'
  when p ~* '블리치|bleach' then '브로우 블리치'
  when p ~* '브로우 ?컬러|brow ?colou?r|brow ?tint' then '브로우 컬러'
  when p ~* '미니 ?틴트|mini ?tint' then '미니틴트'
  when p ~* '참 ?틴트|charm ?tint' then '참 틴트'
  when p ~* '도우 ?치크|dough ?cheek|slide ?up' then '슬라이드 업 도우 치크'
  when p ~* '바디 ?캡|body ?cap|tulle ?gloss ?acc' then '튤 글로스 GWP 바디캡'
  when p ~* '튤 ?글로스|tulle ?gloss' then '튤 글로스'
  when p ~* '스컬프|sculpt' then '터프 브로우 스컬프쳐'
  when p ~* '피니셔|finisher' then '터프 브로우 피니셔'
  when p ~* '리프트 ?펌|brow ?lift' then '터프 브로우리프트펌'
  when p ~* '래쉬 ?펌|lash ?(lift|perm)' then '셀프 래쉬펌'
  when p ~* '래쉬 ?부스터|lash ?booster' then '래쉬 부스터 세럼'
  when p ~* '오간자|organza' then '오간자 핏 스파츌라 파운데이션'
  when p ~* '립 ?세럼|lip ?serum' then '51% 립 세럼'
  when p ~* '막수밤' then '모란디파크 막수밤'
  when p ~* '효소 ?파우더|enzyme' then '모란디파크 곡물 효소 파우더 클렌저'
  when p ~* '(피디알엔|pdrn).*(선|sun)' then '모란디파크 코코넛 워터 피디알엔 선 세럼'
  when p ~* '판테놀|panthenol' then '모란디파크 판테놀 울트라 라이트 선스크린'
 end
$$;
revoke all on function erp.product_sales_line(text), erp.product_sales_color(text), erp.product_sales_guess(text),
 erp.product_sales_color_key(text), erp.product_sales_color_en(text,text), erp.product_sales_is_set(text) from public, anon, authenticated;
-- 이름 맞춤 열쇠: 바코드가 제품표와 다를 때(다이소 전용명·파스토 자체 바코드·ERP '라인 / 옵션' 글자) 제품표 이름과 글자로 맞춘다.
-- 앞의 '엔트로피', '다이소', [포장완료] 같은 표시, 띄어쓰기·#·괄호·/·-·.·_ 를 떼고 소문자로 비교한다(완전히 같을 때만 연결).
create or replace function erp.product_sales_namekey(p text) returns text
language sql immutable set search_path='' as $$
 select nullif(regexp_replace(lower(regexp_replace(regexp_replace(coalesce(p,''),'^\s*(엔트로피|ENTROPY)\s+','','i'),'\[[^]]*\]','','g')),'다이소|[\s#()/_.-]','','g'),'')
$$;
revoke all on function erp.product_sales_namekey(text) from public, anon, authenticated;
-- 부자재·굿즈 판정(판매 품목과 따로 센다). 키링·케이스·퍼프·바디캡 같은 굿즈, 쇼핑백·시딩박스·선물 상자 같은 포장,
-- 우리 제품이 아닌 것으로 보이는 협업·타사 상품을 나눈다. 판매 품목이면 null.
-- 제품표 분류가 GWP면 굿즈다. 'N개입'처럼 제품이 든 시딩박스는 판매 품목(세트)으로 둔다. 제품표에 연결되지 않은 줄만 상품명 글자로 본다(틴트가 든 이름은 덤 굿즈가 붙은 판매 품목이라 뺀다).
create or replace function erp.product_sales_goods(p_raw text, p_cat text, p_mapped boolean) returns text
language sql immutable set search_path='' as $$
 select case
  when r ~* '루비셀|버블 ?클렌저|해핑|클리시어' and r !~* '브로우|틴트|래쉬|블리치' then '협업·타사(추정)'
  when (p_cat='GWP' or not p_mapped) and r !~ '[0-9]+ ?개입' and r ~* '선물하기.*상자|쇼핑백|시딩 ?박스|아웃박스|프레스 ?키트|리플렛|엽서|\mpvc ?백' then '포장·상자'
  when p_cat='GWP' then '우리 부자재·굿즈'
  when not p_mapped and r !~* '틴트|tint' and r ~* '키링|키체인|keychain|케이스|브러쉬|브러시|퍼프|파우치|스티커|sticker|스크런치|세안 ?밴드|바디 ?캡|바디체인|수건|리유저블|믹서기|스머지 립' then '우리 부자재·굿즈'
 end
 from (select regexp_replace(coalesce(p_raw,''),'^\s*(\[[^]]*\]\s*)+','') r) x
$$;
revoke all on function erp.product_sales_goods(text,text,boolean) from public, anon, authenticated;

-- 요약표 다시 만들기(내부 전용). p_from~p_to 날짜의 행을 지우고 원본에서 다시 넣는다.
create or replace function erp.product_sales_refresh(p_from date, p_to date) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if p_from is null or p_to is null or p_from>p_to then raise exception 'INVALID_RANGE'; end if;
 perform pg_advisory_xact_lock(hashtext('erp.product_sales_refresh'));
 delete from erp.product_sales_daily where d between p_from and p_to;
 with sel as (
  -- 이지어드민 판매처 분류(유형 + 판매처 이름 규칙). 증정 표시 행은 아래에서 무상 출고로 돌린다.
  select s.seller_code,s.seller_name,
   case
    when s.type_code='A' then 'consumer' when s.type_code='B' then 'consumer'
    when s.type_code='C' then 'order'
    when s.type_code='D' and s.seller_name like '하이퍼케이프%' then 'excluded'
    when s.type_code='D' then 'order'
    when s.type_code='N' and s.seller_name like '재고이동_시코르%' then 'order'
    when s.type_code='N' and (s.seller_name like '재고이동%' or s.seller_name like '%반출%') then 'excluded'
    when s.type_code='N' then 'free'
    when s.type_code='X' and s.seller_name like '큐텐%' then 'consumer'
    else 'excluded' end kind,
   case
    when s.type_code='A' then '국내 온라인' when s.type_code='B' then '공구·라이브'
    when s.type_code in ('C','D') and not s.seller_name like '하이퍼케이프%' then '국내 매장'
    when s.type_code='N' and s.seller_name like '재고이동_시코르%' then '국내 매장'
    when s.type_code='N' and not (s.seller_name like '재고이동%' or s.seller_name like '%반출%') then '무상 출고'
    when s.type_code='X' and s.seller_name like '큐텐%' then '해외 B2C'
    else '제외' end grp,
   case
    when s.type_code in ('C','D') and s.seller_name like '하이퍼케이프%' then '인보이스로 셈'
    when s.type_code in ('C','D') then '매장 입고'
    when s.type_code='N' and s.seller_name like '재고이동_시코르%' then '매장 입고(재고 이동)'
    when s.type_code='N' and (s.seller_name like '재고이동%' or s.seller_name like '%반출%') then '재고 이동(판매 아님)'
    when s.type_code='X' and s.seller_name like '큐텐%' then '개별 소비자 주문'
    when s.type_code='X' then '인보이스로 셈'
    when s.type_code not in ('A','B','N') or s.type_code is null then '분류 없음'
    else '' end note
  from erp.kr_b2c_sellers s
 ), ez as (
  -- 이지어드민 상품행(취소 제외). 바코드 뒤 버전 표시('-v5', '_V')는 뗀다.
  select l.ordered_on d,l.seller_code,regexp_replace(coalesce(l.barcode,''),'(-v[0-9]+|_v)$','','i') code,coalesce(l.product_name,'') raw,l.is_gift gift,l.product_qty::numeric q
  from erp.kr_b2c_order_lines l where l.ordered_on between p_from and p_to and l.cs_text not like '%취소%'
 ), f0 as (
  select e.d,'ez' src,
   case when e.gift and x.kind in ('consumer','order') then e.seller_code||':gift' else e.seller_code end ch,
   case when e.gift and x.kind in ('consumer','order') then x.seller_name||' 증정' else x.seller_name end ch_name,
   case when e.gift and x.kind in ('consumer','order') then '무상 출고' else x.grp end grp,
   case when e.gift and x.kind in ('consumer','order') then 'free' else x.kind end kind,
   case when e.gift and x.kind in ('consumer','order') then '증정 표시 상품행' else x.note end note,
   e.code,e.raw,e.q
  from ez e join sel x on x.seller_code=e.seller_code
  union all
  -- 스마트스토어 네이버 정산 보완(이지어드민에 같은 주문이 없을 때만, 관리 실적과 같은 규칙)
  -- 옵션을 받아 둔 주문은 코드를 '<상품번호> / <옵션>'으로 쓴다(연결표는 그 코드로 먼저, 없으면 상품번호로 찾는다).
  select n.ordered_on,'naver',n.seller_code,x.seller_name,x.grp,x.kind,'보완 행(네이버 정산)',
   coalesce(n.product_id,'')||coalesce(' / '||nullif(btrim(nop.product_option),''),''),coalesce(n.product_name,''),n.quantity
  from erp.kr_b2c_naver_lines n join sel x on x.seller_code=n.seller_code
  left join erp.kr_b2c_naver_options nop on nop.product_order_id=n.product_order_id
  where n.ordered_on between p_from and p_to
   and not exists(select 1 from erp.kr_b2c_order_lines o where o.order_number=n.order_id)
   and not exists(select 1 from erp.kr_b2c_order_lines o where o.order_detail_number=n.product_order_id)
  union all
  -- 판매처 자료 보완(무신사 MFS·카페24·카카오 선물하기 등)
  -- 카페24는 상품명이 없고 한 상품번호에 여러 옵션(색상)이 있어, 카페24 품목 원자료의 옵션 코드(variant_code, 예 P00000FP00CB)를 코드로 쓴다.
  -- 연결표 바코드가 'SKIP'인 코드('선택 안함' 빈 옵션처럼 실제로 나간 상품이 없는 줄)는 세지 않는다.
  select e.ordered_on,'ext',e.seller_code,x.seller_name,x.grp,x.kind,'보완 행(판매처 자료)',coalesce(nullif(ci.variant_code,''),e.product_code,''),coalesce(e.product_name,''),e.quantity
  from erp.kr_b2c_ext_lines e join sel x on x.seller_code=e.seller_code
  left join erp.kr_b2c_cafe24_order_items ci on e.seller_code='EXT_CAFE_ENTROPY' and ci.order_item_code=e.line_id and ci.product_code=e.product_code
  where e.ordered_on between p_from and p_to and not e.canceled
   and not exists(select 1 from erp.kr_b2c_order_lines o where o.order_detail_number=e.line_id)
   and not (e.seller_code='EXT_CAFE_ENTROPY' and exists(select 1 from erp.kr_b2c_order_lines o where o.order_number=e.order_id))
   and not exists(select 1 from erp.product_sales_code_map sk where sk.code=coalesce(nullif(ci.variant_code,''),e.product_code) and sk.barcode='SKIP')
  union all
  -- ERP 품목 일별: 매장 4곳은 매장 판매(셀아웃), 온라인은 대조용(제외)
  select d.metric_on,'erp','ERP:'||c.channel_code,
   case c.channel_code when 'OLIVEYOUNG' then '올리브영 매장 판매' when 'CHICOR' then '시코르 매장 판매' when 'DAISO' then '다이소 매장 판매'
    when 'MUSINSA_STORE' then '무신사 오프라인 매장 판매' else 'ERP '||c.channel_code end,
   case when c.channel_code in ('OLIVEYOUNG','CHICOR','DAISO','MUSINSA_STORE') then '국내 매장' else '제외' end,
   case when c.channel_code in ('OLIVEYOUNG','CHICOR','DAISO','MUSINSA_STORE') then 'consumer' else 'excluded' end,
   case when c.channel_code in ('OLIVEYOUNG','CHICOR','DAISO','MUSINSA_STORE') then '셀아웃(ERP 이관 자료)' else '온라인 대조용(이지어드민 기준)' end,
   coalesce(d.product_line_text,'')||' / '||coalesce(d.option_text,''),coalesce(d.product_line_text,'')||' / '||coalesce(d.option_text,''),d.quantity
  from erp.sales_channel_product_daily d join erp.common_order_channel c on c.order_channel_id=d.order_channel_id
  where d.metric_on between p_from and p_to
  union all
  -- 쿠팡 로켓그로스: ERP 쿠팡 일별 판매수량 − 이지어드민 쿠팡(판매자 배송). 관리 실적과 같은 기간(2025-04-01~2026-08-31). 품목 구분 없음.
  select m.metric_on,'rg','ERP_COUPANG_RG','쿠팡 로켓그로스','국내 온라인','consumer','일별 합계(품목 구분 없음)','','',
   sum(coalesce(m.sold_quantity,0))-coalesce((select sum(o.product_qty) from erp.kr_b2c_order_lines o where o.seller_code='10053' and o.ordered_on=m.metric_on and o.cs_text not like '%취소%'),0)
  from erp.sales_channel_daily_metric m join erp.common_order_channel c on c.order_channel_id=m.order_channel_id
  where c.channel_code='COUPANG' and m.metric_on between greatest(p_from,date '2025-04-01') and least(p_to,date '2026-08-31')
  group by m.metric_on
  union all
  -- 해외 B2C(미국): 연결표(erp.product_sales_code_map)에 있는 SKU는 그 바코드로 바꾼다(SKU 그대로, 없으면 앞 'FBA'·'_'·'-'를 뗀 SKU로 찾음).
  -- 연결표에 없으면 앞 'FBA'·'_'·'-'를 뗀 SKU를 그대로 쓴다(바코드인 경우가 있다). 'FBA-'·'FBA_'처럼 겹쳐 붙어도 모두 뗀다.
  -- 상품코드가 비어 있는 틱톡 주문은 옵션번호(source_extra의 sku_id)로 연결표를 찾는다(연결표 코드 'sku_id:<번호>').
  -- 상품코드도 옵션번호도 없으면 상품명 그대로 연결표를 찾는다(연결표 코드 'name:<상품명>', 쇼피파이 번들 앱 상품 등).
  -- 연결표 바코드가 'SET:<바코드>'이면 여러 품목이 든 세트다. 그 바코드의 라인에 '세트·묶음'으로 센다.
  -- 연결표 바코드가 'GIFT:<이름>'이면 사은품이다. '사은품' 라인에 그 이름으로 센다(분류 GWP, 품목 연결은 아님).
  select o.sales_on,'us',c.channel_code,
   case c.channel_code when 'AMAZON' then 'Amazon(미국)' when 'TIKTOK' then 'TikTok Shop(미국)' else 'Shopify(미국)' end,
   '해외 B2C','consumer','',coalesce(sm1.barcode,sm2.barcode,sm3.barcode,sm4.barcode,regexp_replace(btrim(coalesce(l.external_sku,'')),'^(FBA|[-_])+','')),coalesce(l.product_name_snapshot,''),l.quantity
  from erp.sales_channel_order o join erp.common_order_channel c on c.order_channel_id=o.order_channel_id
  join erp.sales_channel_order_line l on l.channel_order_id=o.channel_order_id
  left join erp.product_sales_code_map sm1 on sm1.code=btrim(l.external_sku)
  left join erp.product_sales_code_map sm2 on sm1.code is null and sm2.code=regexp_replace(btrim(coalesce(l.external_sku,'')),'^(FBA|[-_])+','')
  left join erp.product_sales_code_map sm3 on sm1.code is null and sm2.code is null and coalesce(btrim(l.external_sku),'')=''
   and sm3.code='sku_id:'||(l.source_extra->>'sku_id')
  left join erp.product_sales_code_map sm4 on sm1.code is null and sm2.code is null and sm3.code is null and coalesce(btrim(l.external_sku),'')=''
   and sm4.code='name:'||btrim(coalesce(l.product_name_snapshot,''))
  where c.channel_code in ('AMAZON','TIKTOK','SHOPIFY') and o.record_state_code='posted' and not o.is_canceled and not l.is_canceled
   and o.sales_on between p_from and p_to
  union all
  -- B2B 인보이스(발주일). Paid = 거래처 발주, Lost = 제외, 나머지(FOC·GWP·Sample·Replacement) = 무상 출고.
  select i.order_date,'inv',
   case when ii.sales_type='Paid' then 'INV:'||i.customer when ii.sales_type='Lost' then 'INV:'||i.customer||':lost' else 'INV:'||i.customer||':free' end,
   case when ii.sales_type='Paid' then i.customer when ii.sales_type='Lost' then i.customer||' 분실' else i.customer||' 무상' end,
   case when ii.sales_type='Paid' then (case when btrim(coalesce(c.country,''))='South Korea' then '국내 B2B' else '해외 B2B' end)
    when ii.sales_type='Lost' then '제외' else '무상 출고' end,
   case when ii.sales_type='Paid' then 'order' when ii.sales_type='Lost' then 'excluded' else 'free' end,
   case when ii.sales_type='Paid' then coalesce(nullif(btrim(c.country),''),'국가 없음') when ii.sales_type='Lost' then '인보이스 분실' else 'B2B 무상(FOC·샘플 등)' end,
   coalesce(ii.barcode,''),coalesce(ii.name,''),ii.qty
  from public.invoice_items ii join public.invoices i on i.id=ii.invoice_id
  left join lateral (select x.country from public.customers x where x.name=i.customer limit 1) c on true
  where coalesce(i.status,'') not in ('Cancelled','Provisional') and i.order_date between p_from and p_to and coalesce(ii.qty,0)<>0
  union all
  -- 면세점 위탁 정산: 월 판매수량(품목 구분 없음). 날짜 = 그 달 1일.
  select s.month,'consign','CONSIGN:'||c.name,c.name||' 판매','국내 매장','consumer','월 정산 합계(품목 구분 없음)','','',s.sold_qty
  from public.consignment_settlements s join public.customers c on c.id=s.customer_id
  where s.month between p_from and p_to and coalesce(s.sold_qty,0)<>0
  union all
  -- 파스토 다이소 센터 출고 = 다이소 입고(2026-11-05부터 자료). 상품명은 파스토 재고 표의 이름(없으면 파스토 상품코드).
  select o.out_date,'fassto','FASSTO:DAISO','다이소 입고(파스토 출고)','국내 매장','order','매장 입고(파스토 출고, 2026-11-05부터)',
   coalesce((select max(st.barcode) from public.logistics_fassto_stock st where st.product_code=it.product_code and coalesce(st.barcode,'')<>''),it.product_code),
   coalesce((select max(st.product_name) from public.logistics_fassto_stock st where st.product_code=it.product_code and coalesce(st.product_name,'')<>''),it.product_code),it.quantity
  from erp.kr_b2c_fassto_outbounds o join erp.kr_b2c_fassto_outbound_items it on it.account_code=o.account_code and it.slip_no=o.slip_no
  where o.shop_name like '다이소%' and o.work_status='DONE' and o.out_date between p_from and p_to
 ), f as (
  -- 국내 판매처 세트(카페24 옵션 코드, 스마트스토어 '<상품번호> / <옵션>')는 연결표 바코드를 'PARTS:<바코드>+<바코드>…'로 적으면
  -- 구성품마다 1개씩 나눠 센다(세트 1개 = 구성품 각 1개). 나눈 줄의 코드는 '<세트 코드> >> <구성품 바코드>'.
  select f0.d,f0.src,f0.ch,f0.ch_name,f0.grp,f0.kind,f0.note,
   case when pt.b is null then f0.code else f0.code||' >> '||btrim(pt.b) end code,f0.raw,f0.q
  from f0
  left join lateral (select m.barcode from erp.product_sales_code_map m
   where f0.src in ('naver','ext') and m.code=btrim(f0.code) and m.barcode like 'PARTS:%' limit 1) sp on true
  left join lateral unnest(string_to_array(substring(sp.barcode from 7),'+')) pt(b) on true
 ), p as (
  select b.code,b.name,b.cat,erp.product_sales_line(b.name) line,erp.product_sales_color(b.name) color,b.eng
  from (select btrim(barcode) code,max(name) name,max(coalesce(cat,'')) cat,max(coalesce(name_eng,'')) eng from public.products where coalesce(btrim(barcode),'')<>'' group by btrim(barcode)) b
 ), pn as (
  -- 제품표 이름 열쇠 → 품목. 같은 열쇠가 서로 다른 라인·색상을 가리키면 연결하지 않는다.
  select k,min(line) line,min(color) color,max(cat) cat from (
   select erp.product_sales_namekey(x.name) k,erp.product_sales_line(x.name) line,erp.product_sales_color(x.name) color,coalesce(x.cat,'') cat
   from public.products x where coalesce(btrim(x.barcode),'')<>'') t
  where k is not null and line is not null group by k having count(distinct (line,color))=1
 ), linecat as (
  select line,mode() within group (order by cat) cat from p where cat<>'' and line is not null group by line
 ), pc as (
  -- 라인별 색상 찾기 글자: 제품표 국문 색상과 영문명 색상. 너무 짧은 글자(영문 3자 미만, 국문 2자 미만)는 쓰지 않는다.
  select distinct line,color,k from (
   select line,color,erp.product_sales_color_key(color) k from p where color<>'' and line is not null
   union all
   select line,color,erp.product_sales_color_key(erp.product_sales_color_en(eng,color)) from p where color<>'' and line is not null
  ) x where length(k)>=case when k ~ '^[a-z0-9.]+$' then 3 else 2 end
 ), k as (
  select distinct src,code,raw from f where src not in ('rg','consign')
 ), kt as (
  -- gt: 라인 추정에 쓰는 글자, ct: 색상을 찾는 글자(ERP는 옵션, 나머지는 상품명 + 상품코드). 덤 표시('(+…)')는 뗀다.
  select k.src,k.code,k.raw,
   regexp_replace(case when k.src='erp' then split_part(k.raw,' / ',1)||' '||k.raw else k.raw end,'\(\+.*$','') gt,
   regexp_replace(case when k.src='erp' then coalesce(substring(k.raw from ' / (.*)$'),'') else k.raw||' '||regexp_replace(k.code,'[-_:]+',' ','g') end,'\(\+.*$','') ct
  from k
 ), km0 as (
  -- 국내 판매처 코드도 연결표 바코드가 'GIFT:<이름>'이면 사은품이다(카페24 0원 증정 상품 등).
  select kt.src,kt.code,kt.raw,kt.ct,
   case when coalesce(dmap.barcode,kt.code) like 'GIFT:%' then '사은품' else coalesce(pm.line,nm.line,cm.line,g.g) end line,
   case when coalesce(dmap.barcode,kt.code) like 'GIFT:%' then nullif(btrim(substring(coalesce(dmap.barcode,kt.code) from 6)),'')
    when pm.line is not null and kt.code like 'SET:%' then '세트·묶음'
    when pm.line is not null then pm.color
    when nm.line is not null and nm.color<>'' then nm.color
    -- 이름으로 연결했는데 제품표 이름에 색상이 없고 그 라인에 색상 목록도 없으면(예: '셀프 키트(탈색)') 원본 글자(ERP 옵션, 파스토 '#' 뒤)를 쓴다.
    -- 단 '리뉴얼'·'구버전'·'1회용'·'옵션 모름' 같은 판 표시는 색상이 아니라 빈칸.
    when nm.line is not null and not exists(select 1 from pc where pc.line=nm.line) then
     regexp_replace(btrim(case when kt.src='erp' then split_part(kt.raw,' / ',2) else erp.product_sales_color(kt.raw) end),'^(리뉴얼|구버전|신버전|1회용|옵션 ?모름)$','')
    when nm.line is null and cm.line is not null then cm.color end fixed,
   case when coalesce(dmap.barcode,kt.code) like 'GIFT:%' then 'GWP' else coalesce(nullif(pm.cat,''),nullif(nm.cat,''),nullif(cm.cat,''),lc.cat,'') end cat,
   coalesce(dmap.barcode,kt.code) not like 'GIFT:%' and ((pm.line is not null and kt.code not like 'SET:%') or nm.line is not null or cm.line is not null) mapped
  from kt
  -- 1) 바코드가 제품표와 같으면 그 품목. 'SET:<바코드>'(연결표의 세트 표시)는 그 바코드의 라인에 '세트·묶음'으로 넣는다(품목 연결은 아님).
  --    국내 판매처 코드(이지어드민·네이버·판매처 자료)는 연결표(erp.product_sales_code_map)에 있으면 그 바코드로 찾는다(국문판·협업 포장 등 제품표에 없는 코드).
  --    카페24 옵션 코드(P…12자)는 옵션 코드로 먼저, 없으면 앞 8자리 상품번호로 찾는다.
  --    스마트스토어 '<상품번호> / <옵션>' 코드는 그 코드로 먼저, 없으면 상품번호로 찾는다.
  left join lateral (
   select m.code,m.barcode from erp.product_sales_code_map m
   where kt.src in ('ez','naver','ext')
    and m.code in (btrim(kt.code),case when kt.src='ext' and btrim(kt.code) ~ '^P[0-9A-Z]{11}$' then left(btrim(kt.code),8) end,
     case when kt.src='naver' and strpos(kt.code,' / ')>0 and strpos(kt.code,' >> ')=0 then split_part(kt.code,' / ',1) end)
    and strpos(kt.code,' >> ')=0
   order by length(m.code) desc limit 1) dmap on true
  left join p pm on (kt.src in ('ez','inv','us','fassto') or dmap.code is not null or strpos(kt.code,' >> ')>0)
   and pm.code=case when dmap.code is null and strpos(kt.code,' >> ')>0 then split_part(kt.code,' >> ',2) else regexp_replace(coalesce(dmap.barcode,kt.code),'^SET:','') end
  -- 2) 바코드가 안 맞으면 상품명이 제품표 이름과 글자로 같은 품목(다이소 전용명·파스토 자체 바코드·ERP 셀아웃 '라인 / 옵션').
  --    제품표 이름에 색상이 없으면(예: '(탈색)' 괄호 표기) 색상은 원본 글자 또는 아래 4)의 색상 찾기로 정한다.
  left join pn nm on pm.line is null and nm.k=erp.product_sales_namekey(kt.raw)
  -- 3) 상품명으로 라인을 추정하고, 상품명의 색상 번호('#2340C')가 그 라인 제품과 같으면 그 품목
  cross join lateral (select erp.product_sales_guess(kt.gt) g) g
  left join lateral (
   select p2.line,p2.color,p2.cat from p p2
   where pm.line is null and nm.line is null and g.g is not null and p2.line=g.g and substring(kt.raw from '([0-9]{3,4}C)\M') is not null
    and p2.name ~ ('#'||substring(kt.raw from '([0-9]{3,4}C)\M')||'\M')
   order by p2.name limit 1) cm on true
  left join linecat lc on lc.line=coalesce(pm.line,nm.line,cm.line,g.g)
 ), km1 as (
  -- 4) 색상: 연결된 제품 색상 → 상품명(ERP는 옵션)에서 그 라인 색상 이름 찾기(국문·영문, 한 가지일 때만)
  --    → 여러 색이거나 세트 표시면 '세트·묶음' → 색상 있는 라인인데 못 읽으면 '확인 필요 · 원래 이름'
  -- 매장 셀아웃(ERP '라인 / 옵션')은 라인이 제품표에 있고 옵션에서 그 라인 색상이 한 가지로 읽히면 연결한 것으로 본다.
  -- 색상 없는 라인은 그 라인 품목이 판 표시('리뉴얼'·'구버전')를 빼고 한 가지일 때만 연결한다.
  select m.src,m.code,m.raw,m.line,m.cat,
   (m.mapped or (m.src='erp' and m.fixed is null and m.line is not null and not erp.product_sales_is_set(m.ct) and (
     (dm.n=1 and exists(select 1 from p where p.line=m.line))
     or (coalesce(dm.n,0)=0 and not exists(select 1 from pc where pc.line=m.line)
      and (select count(distinct erp.product_sales_namekey(regexp_replace(p.name,'\(?(리뉴얼|구버전|신버전)\)?','','g'))) from p where p.line=m.line)=1)))) mapped,
   case when m.fixed is not null then m.fixed
    when dm.n=1 then dm.c
    when dm.n>1 or erp.product_sales_is_set(m.ct) then '세트·묶음'
    when exists(select 1 from pc where pc.line=m.line) then '확인 필요 · '||left(coalesce(nullif(btrim(case when m.src='erp' then m.ct end),''),nullif(btrim(regexp_replace(m.raw,'^\s*(엔트로피|ENTROPY)\s+','','i')),''),'이름 없음'),40)
    else '' end color
  from km0 m
  left join lateral (
   select count(distinct x.color) n,min(x.color) c from pc x
   where m.fixed is null and x.line=m.line and strpos(erp.product_sales_color_key(m.ct),x.k)>0
    -- 더 긴 색상 이름에 들어 있는 짧은 이름은 빼고 센다
    and not exists(select 1 from pc y where y.line=x.line and y.color<>x.color and length(y.k)>length(x.k) and strpos(y.k,x.k)>0
     and strpos(erp.product_sales_color_key(m.ct),y.k)>0)) dm on true
 ), km as (
  -- 5) 같은 상품코드의 다른 상품명에서 색상이 한 가지로 읽혔으면 그 색상(상품명이 잘린 미국 판매 등)
  select a.src,a.code,a.raw,a.line,a.cat,a.mapped,
   case when a.color like '확인 필요 · %' and a.code<>'' and a.src<>'erp' then coalesce((
     select min(b.color) from km1 b where b.src=a.src and b.code=a.code and b.line=a.line and b.color<>'' and b.color<>'세트·묶음' and b.color not like '확인 필요 · %'
     having count(distinct b.color)=1),a.color)
    else a.color end color
  from km1 a
 )
 insert into erp.product_sales_daily(d,src,ch,ch_name,grp,kind,note,code,raw,line,color,cat,brand,mapped,qty)
 select f.d,f.src,f.ch,max(f.ch_name),max(f.grp),f.kind,max(f.note),f.code,f.raw,
  case when f.src in ('rg','consign') then null else coalesce(km.line,'(미연결) '||left(nullif(btrim(f.raw),''),30),'(미연결) 상품명 없음') end,
  coalesce(km.color,''),coalesce(km.cat,''),
  case when coalesce(km.line,f.raw) ~* '모란디|morandi' or max(f.ch_name) like '%모란디파크%' then '모란디파크' else '엔트로피' end,
  coalesce(km.mapped,false),sum(f.q)
 from f left join km on km.src=f.src and km.code=f.code and km.raw=f.raw
 where f.d between p_from and p_to and f.q is not null
 group by f.d,f.src,f.ch,f.kind,f.code,f.raw,km.line,km.color,km.cat,km.mapped;
 get diagnostics n=row_count;
 -- 부자재·굿즈는 '부자재·굿즈' 라인 하나로 모은다. 색상 칸 = 품목 이름(사은품은 그 이름, 제품표 연결이면 라인·색상), 분류 = 굿즈·포장·협업 묶음.
 update erp.product_sales_daily set line='부자재·굿즈',cat=erp.product_sales_goods(raw,cat,mapped),
  color=left(case when line='사은품' and color<>'' then color when mapped then btrim(line||' '||color)
   else coalesce(nullif(btrim(regexp_replace(regexp_replace(regexp_replace(raw,'^\s*(\[[^]]*\]\s*)+',''),'^\s*(엔트로피|ENTROPY)(\s+makeup)?\s+','','i'),'\s*\[[^]]*\]','','g')),''),'이름 없음') end,40)
 where d between p_from and p_to and line is not null and line<>'부자재·굿즈' and erp.product_sales_goods(raw,cat,mapped) is not null;
 update erp.product_sales_meta set refreshed_at=now(),last_from=p_from,last_to=p_to,
  full_at=case when p_from<=date '2025-01-01' then now() else full_at end where id=1;
 return n;
end $$;
revoke all on function erp.product_sales_refresh(date,date) from public, anon, authenticated;

create or replace function erp.product_sales_check_reader() returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email','@',2)='entropymakeup.com'
  or auth.jwt()->>'email'='entropyadmin@entropy.internal',false
 ) then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
end $$;
revoke all on function erp.product_sales_check_reader() from public, anon, authenticated;

-- 화면 조회. 기간(p_start~p_end)과 비교 기간(없으면 null)의 수량을 묶어서 돌려준다.
create or replace function public.get_product_sales(p_start date, p_end date, p_cmp_start date default null, p_cmp_end date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform erp.product_sales_check_reader();
 if p_start is null or p_end is null or p_start>p_end then raise exception 'INVALID_RANGE'; end if;
 if p_end-p_start>800 then raise exception 'RANGE_TOO_LONG'; end if;
 if (p_cmp_start is null)<>(p_cmp_end is null) or p_cmp_start>p_cmp_end or p_cmp_end-p_cmp_start>800 then raise exception 'INVALID_COMPARE'; end if;
 with r as (select * from erp.product_sales_daily where d between p_start and p_end),
 allch as (select ch,kind,max(grp) grp,max(ch_name) ch_name,max(note) note,min(d) first_all,max(d) last_all from erp.product_sales_daily group by ch,kind),
 rch as (select ch,kind,sum(qty) qty,sum(qty) filter(where not mapped and line is not null and line<>'부자재·굿즈') nomap,sum(qty) filter(where line is null) noitem,
  sum(qty) filter(where line='부자재·굿즈') goods,max(d) last_in from r group by ch,kind)
 select jsonb_build_object(
  'range',jsonb_build_object('start',p_start,'end',p_end),
  'compare',case when p_cmp_start is null then null else jsonb_build_object('start',p_cmp_start,'end',p_cmp_end) end,
  'meta',(select jsonb_build_object('refreshed_at',m.refreshed_at,'full_at',m.full_at) from erp.product_sales_meta m where m.id=1),
  'stock_at',(select max(s.synced_at) from public.logistics_fassto_sync s where s.kind_code='stock' and s.error_text=''),
  'channels',coalesce((select jsonb_agg(jsonb_build_object('ch',a.ch,'kind',a.kind,'grp',a.grp,'name',a.ch_name,'note',a.note,'first',a.first_all,'last',a.last_all,
    'qty',coalesce(x.qty,0),'nomap',coalesce(x.nomap,0),'noitem',coalesce(x.noitem,0),'goods',coalesce(x.goods,0),'last_in',x.last_in) order by a.grp,coalesce(x.qty,0) desc,a.ch_name)
   from allch a left join rch x on x.ch=a.ch and x.kind=a.kind),'[]'),
  -- 품목: [kind, ch, line, color, cat, brand, qty, mapped]
  'items',coalesce((select jsonb_agg(jsonb_build_array(kind,ch,line,color,cat,brand,qty,mapped))
   from (select kind,ch,line,color,max(cat) cat,max(brand) brand,sum(qty) qty,bool_and(mapped) mapped from r where kind<>'excluded' and line is not null group by kind,ch,line,color) t),'[]'),
  -- 비교 기간: [kind, ch, line, color, qty]
  'cmp',coalesce((select jsonb_agg(jsonb_build_array(kind,ch,line,color,qty))
   from (select kind,ch,line,color,sum(qty) qty from erp.product_sales_daily where p_cmp_start is not null and d between p_cmp_start and p_cmp_end and kind<>'excluded' group by kind,ch,line,color) t),'[]'),
  -- (비교 기간 행에는 품목 구분 없는 채널(line=null)도 들어 있어 채널 합계에 쓴다.)
  -- 월별: [kind, ch, 'YYYY-MM', qty, 그중 부자재·굿즈 qty]
  'monthly',coalesce((select jsonb_agg(jsonb_build_array(kind,ch,m,qty,goods))
   from (select kind,ch,to_char(d,'YYYY-MM') m,sum(qty) qty,coalesce(sum(qty) filter(where line='부자재·굿즈'),0) goods from r where kind<>'excluded' group by kind,ch,to_char(d,'YYYY-MM')) t),'[]'),
  -- 주별: [kind, ch, line, 주 시작일(월), qty]
  'weekly',coalesce((select jsonb_agg(jsonb_build_array(kind,ch,line,w,qty))
   from (select kind,ch,line,date_trunc('week',d)::date w,sum(qty) qty from r where kind<>'excluded' and line is not null group by kind,ch,line,date_trunc('week',d)) t),'[]'),
  -- 미연결: 제품표 바코드와 안 맞는 상품코드(수량 큰 순 300개, 부자재·굿즈는 뺀다)
  'unmapped',coalesce((select jsonb_agg(jsonb_build_object('src',src,'ch',ch,'code',code,'raw',raw,'line',line,'kind',kind,'qty',qty) order by qty desc)
   from (select src,ch,kind,code,max(raw) raw,max(line) line,sum(qty) qty from r where not mapped and line is not null and line<>'부자재·굿즈' and kind<>'excluded'
    group by src,ch,kind,code,case when code='' then raw else '' end order by sum(qty) desc limit 300) t),'[]'),
  -- 파스토 가용 재고: [line, color, qty]
  'stock',coalesce((select jsonb_agg(jsonb_build_array(line,color,qty))
   from (select erp.product_sales_line(p.name) line,erp.product_sales_color(p.name) color,sum(s.available_qty) qty
    from public.logistics_fassto_stock s
    join lateral (select x.name from public.products x where btrim(x.barcode)=btrim(s.barcode) order by x.name limit 1) p on true
    group by 1,2) t where line is not null),'[]')
 ) into result;
 return result;
end $$;
revoke all on function public.get_product_sales(date,date,date,date) from public, anon, authenticated;
grant execute on function public.get_product_sales(date,date,date,date) to authenticated;

-- 화면의 '다시 계산': 최근 120일을 다시 만든다. 10분 안에 이미 다시 만들었으면 건너뛴다.
create or replace function public.refresh_product_sales() returns jsonb
language plpgsql security definer set search_path='' as $$
declare n integer; last timestamptz;
begin
 perform erp.product_sales_check_reader();
 select refreshed_at into last from erp.product_sales_meta where id=1;
 if last is not null and last>now()-interval '10 minutes' then
  return jsonb_build_object('skipped',true,'refreshed_at',last);
 end if;
 n:=erp.product_sales_refresh((now() at time zone 'Asia/Seoul')::date-120,(now() at time zone 'Asia/Seoul')::date);
 return jsonb_build_object('skipped',false,'rows',n,'refreshed_at',now());
end $$;
revoke all on function public.refresh_product_sales() from public, anon, authenticated;
grant execute on function public.refresh_product_sales() to authenticated;

-- 처음 채우기(2025-01-01부터)와 예약 작업. 예약 작업은 pg_cron이 있을 때만 건다.
select erp.product_sales_refresh(date '2025-01-01',(now() at time zone 'Asia/Seoul')::date);
do $$ begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname in ('product-sales-recent','product-sales-full');
  perform cron.schedule('product-sales-recent','7,37 * * * *',$c$select erp.product_sales_refresh((now() at time zone 'Asia/Seoul')::date-120,(now() at time zone 'Asia/Seoul')::date)$c$);
  perform cron.schedule('product-sales-full','15 18 * * *',$c$select erp.product_sales_refresh(date '2025-01-01',(now() at time zone 'Asia/Seoul')::date)$c$);
 end if;
end $$;
commit;
