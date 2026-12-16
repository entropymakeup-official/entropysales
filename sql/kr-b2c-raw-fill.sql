-- 국내 B2C: 이지어드민을 거치지 않은 주문을 매일 받는 원자료(자동 수집)로 채운다. 2026-12-15 사용자 승인.
-- 2026-11-26경부터 엔트로피 스마트스토어·자사몰 주문이 이지어드민을 거치지 않고 파스토로 바로 간다(파스토 주문번호 smst_·cafe24_).
-- sql/kr-b2c.sql, sql/kr-b2c-sync.sql, sql/kr-b2c-typed.sql을 먼저 설치한다. 자동 수집(tools/kr-b2c-sync.cjs)이 끝날 때마다 kr_b2c_fill_from_raw를 부른다.
--  1) 스마트스토어(엔트로피): 네이버 건별 정산(상품 행, 배송비 행 제외)을 상품주문번호별로 합해 kr_b2c_naver_lines(EXT_NAVER_SS)에 넣는다.
--     금액 = 정산대상금액(pay_settle_amount) 합(2026-12-03 금액 기준). 주문일은 네이버 상품주문의 주문 시각(한국 날짜).
--     정산이 아직 안 된 주문은 들어가지 않고, 정산되는 날 다음 수집 때 들어간다.
--     손으로 넣은 행(정산 파일)은 건드리지 않는다. 자동 행은 source_file_name이 'auto:'로 시작한다.
--  2) 자사몰(엔트로피, 카페24 pshsh0801): 이지어드민에 같은 주문번호가 없는 품목을 kr_b2c_ext_lines(EXT_CAFE_ENTROPY)에 넣는다.
--     금액 = (상품가 + 옵션가) × 수량(쿠폰·할인 빼기 전). 이지어드민 자사몰 금액보다 조금 낮게 잡힌다(2026-11 비교 약 3%).
--     카페24 취소(C로 시작)는 취소 행, 반품 완료(R로 시작 + 환불·반품 확정일)는 환불액 = 금액.
--  이지어드민에 같은 주문이 나중에 들어오면 조회(get_kr_b2c_sales)에서 보완 행을 쓰지 않는다. 자사몰 자동 행은 여기서도 지운다.
--  매일 수집 뒤에는 최근 120일 주문(원자료 키 앞 8자리 = 주문일)만 본다(2026-12-16 지난 기간 보충 뒤 전체를 보면 3초 제한을 넘는다).
--  전체 다시 채우기는 운영 SQL에서 erp.kr_b2c_fill_from_raw(true)로 한 번 부른다.
begin;

drop function if exists erp.kr_b2c_fill_from_raw();

create or replace function erp.kr_b2c_fill_from_raw(p_all boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare n_new integer; n_changed integer; c_new integer; c_changed integer; c_removed integer;
 since date:=case when p_all then date '2000-01-01' else (now() at time zone 'Asia/Seoul')::date-120 end;
begin
 perform pg_advisory_xact_lock(26121501);

 -- 1) 스마트스토어
 with s as (
  select s.product_order_id,max(s.order_id) order_id,sum(s.pay_settle_amount) amt,max(s.settle_basis_date) basis
  from erp.kr_b2c_naver_settle_tab s
  where s.store_code='entropy-smartstore' and s.product_order_type='PROD_ORDER' and s.product_order_id ~ '^[0-9]{6,30}$'
   and s.row_key>=to_char(since,'YYYYMMDD')
  group by s.product_order_id
 ), src as (
  select s.product_order_id,s.order_id,(p.ordered_at at time zone 'Asia/Seoul')::date ordered_on,coalesce(p.product_id,'') product_id,
   coalesce((select max(n.product_name) from erp.kr_b2c_naver_lines n where n.product_id=p.product_id and n.product_name<>''),'') product_name,
   coalesce(p.quantity,0)::integer quantity,s.amt settle_amount,left(coalesce(p.product_order_status,''),40) status_text,s.basis settle_basis_on
  from s join erp.kr_b2c_naver_product_orders p on p.store_code='entropy-smartstore' and p.product_order_id=s.product_order_id
  where p.ordered_at is not null and s.order_id ~ '^[0-9]{6,30}$'
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_number=s.order_id)
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_detail_number=s.product_order_id)
 ), ins as (
  insert into erp.kr_b2c_naver_lines as n(product_order_id,order_id,ordered_on,product_id,product_name,quantity,settle_amount,status_text,settle_basis_on,source_file_name)
  select product_order_id,order_id,ordered_on,product_id,product_name,quantity,settle_amount,status_text,settle_basis_on,'auto:naver-settle' from src
  on conflict (product_order_id) do update set order_id=excluded.order_id,ordered_on=excluded.ordered_on,product_id=excluded.product_id,
   product_name=excluded.product_name,quantity=excluded.quantity,settle_amount=excluded.settle_amount,status_text=excluded.status_text,
   settle_basis_on=excluded.settle_basis_on,updated_at=now()
  where n.source_file_name like 'auto:%'
   and (n.order_id,n.ordered_on,n.product_id,n.product_name,n.quantity,n.settle_amount,n.status_text,n.settle_basis_on)
    is distinct from (excluded.order_id,excluded.ordered_on,excluded.product_id,excluded.product_name,excluded.quantity,excluded.settle_amount,excluded.status_text,excluded.settle_basis_on)
  returning (xmax=0) inserted
 ) select count(*) filter(where inserted),count(*) filter(where not inserted) into n_new,n_changed from ins;

 -- 2) 자사몰(카페24) — 이지어드민에 주문이 들어온 자동 행은 먼저 지운다.
 delete from erp.kr_b2c_ext_lines e where e.seller_code='EXT_CAFE_ENTROPY' and e.source_file_name like 'auto:%'
  and exists(select 1 from erp.kr_b2c_order_lines x where x.order_number=e.order_id);
 get diagnostics c_removed = row_count;
 with src as (
  select c.order_item_code line_id,c.order_id,(c.order_date at time zone 'Asia/Seoul')::date ordered_on,left(coalesce(c.product_code,''),40) product_code,
   coalesce(c.quantity,0)::integer quantity,((coalesce(c.product_price,0)+coalesce(c.option_price,0))*coalesce(c.quantity,0))::bigint amt,
   (coalesce(c.canceled,false) or coalesce(c.order_status,'') like 'C%') canceled,
   (coalesce(c.order_status,'') like 'R%' and (c.refund_date is not null or c.return_confirmed_date is not null)) returned,
   left(coalesce(c.order_status,''),60) status_text
  from erp.kr_b2c_cafe24_item_tab c
  where c.mall_id='pshsh0801' and c.order_date is not null and c.order_item_code>=to_char(since,'YYYYMMDD')
   and c.order_item_code ~ '^[0-9A-Za-z_-]{1,40}$' and c.order_id ~ '^[0-9A-Za-z_-]{1,40}$'
   and not exists(select 1 from erp.kr_b2c_order_lines x where x.order_number=c.order_id)
 ), ins as (
  insert into erp.kr_b2c_ext_lines as e(seller_code,line_id,order_id,ordered_on,product_code,product_name,quantity,sale_amount,refund_amount,canceled,status_text,source_file_name)
  select 'EXT_CAFE_ENTROPY',line_id,order_id,ordered_on,product_code,'',quantity,amt,case when returned and not canceled then amt else 0 end,canceled,status_text,'auto:cafe24' from src
  on conflict (seller_code,line_id) do update set order_id=excluded.order_id,ordered_on=excluded.ordered_on,product_code=excluded.product_code,
   quantity=excluded.quantity,sale_amount=excluded.sale_amount,refund_amount=excluded.refund_amount,canceled=excluded.canceled,
   status_text=excluded.status_text,updated_at=now()
  where e.source_file_name like 'auto:%'
   and (e.order_id,e.ordered_on,e.product_code,e.quantity,e.sale_amount,e.refund_amount,e.canceled,e.status_text)
    is distinct from (excluded.order_id,excluded.ordered_on,excluded.product_code,excluded.quantity,excluded.sale_amount,excluded.refund_amount,excluded.canceled,excluded.status_text)
  returning (xmax=0) inserted
 ) select count(*) filter(where inserted),count(*) filter(where not inserted) into c_new,c_changed from ins;

 return jsonb_build_object('naver',jsonb_build_object('new',n_new,'changed',n_changed),
  'cafe24',jsonb_build_object('new',c_new,'changed',c_changed,'removed',c_removed));
end; $$;

-- 자동 수집기가 부르는 입구(anon 키 + 전용 열쇠).
create or replace function public.kr_b2c_fill_from_raw(p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 return erp.kr_b2c_fill_from_raw(false);
end; $$;

revoke all on function erp.kr_b2c_fill_from_raw(boolean), public.kr_b2c_fill_from_raw(text) from public, anon, authenticated;
grant execute on function public.kr_b2c_fill_from_raw(text) to anon;

commit;
