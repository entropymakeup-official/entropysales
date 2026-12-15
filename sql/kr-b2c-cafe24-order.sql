-- 국내 B2C 결산 매출 준비: 카페24 주문 단위 금액(배송비·적립금·예치금·네이버포인트·주문 할인)을 원본 행으로 받는다(2026-12-15).
-- 경영지원 회신(12/10): 고객 배송비는 매출, 적립금은 매출 차감, 네이버포인트는 매출, 선불금(예치금)은 사용 시 매출.
-- 운영 DB에 이미 kr-b2c-sync.sql이 적용돼 있을 때 이것만 적용한다. 새로 설치할 때는 kr-b2c-sync.sql에 같은 내용이 들어 있다.
begin;

alter table erp.kr_b2c_source_fields drop constraint if exists kr_b2c_source_fields_source_code_check;
alter table erp.kr_b2c_source_fields add constraint kr_b2c_source_fields_source_code_check
 check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','CAFE24_ORDER','FASSTO_OUT','FASSTO_ITEM'));
alter table erp.kr_b2c_source_rows drop constraint if exists kr_b2c_source_rows_source_code_check;
alter table erp.kr_b2c_source_rows add constraint kr_b2c_source_rows_source_code_check
 check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','CAFE24_ORDER','FASSTO_OUT','FASSTO_ITEM'));

insert into erp.kr_b2c_source_fields(source_code, field_name, field_type) values
 ('CAFE24_ORDER','order_id','text'),('CAFE24_ORDER','market_id','text'),('CAFE24_ORDER','order_date','ts'),('CAFE24_ORDER','payment_date','ts'),('CAFE24_ORDER','cancel_date','ts'),
 ('CAFE24_ORDER','paid','bool'),('CAFE24_ORDER','canceled','bool'),
 ('CAFE24_ORDER','order_price_amount','int'),('CAFE24_ORDER','shipping_fee','int'),('CAFE24_ORDER','shipping_fee_discount_amount','int'),('CAFE24_ORDER','coupon_shipping_fee_amount','int'),
 ('CAFE24_ORDER','points_spent_amount','int'),('CAFE24_ORDER','credits_spent_amount','int'),('CAFE24_ORDER','naver_point','int'),
 ('CAFE24_ORDER','coupon_discount_price','int'),('CAFE24_ORDER','membership_discount_amount','int'),('CAFE24_ORDER','set_product_discount_amount','int'),
 ('CAFE24_ORDER','app_discount_amount','int'),('CAFE24_ORDER','market_other_discount_amount','int'),('CAFE24_ORDER','payment_amount','int')
on conflict (source_code, field_name) do update set field_type = excluded.field_type;

create or replace view erp.kr_b2c_cafe24_orders as
 select account_code as mall_id, row_key as order_id, data->>'market_id' as market_id,
  (data->>'order_date')::timestamptz as order_date, (data->>'payment_date')::timestamptz as payment_date, (data->>'cancel_date')::timestamptz as cancel_date,
  (data->>'paid')::boolean as paid, (data->>'canceled')::boolean as canceled,
  (data->>'order_price_amount')::bigint as order_price_amount, (data->>'shipping_fee')::bigint as shipping_fee,
  (data->>'shipping_fee_discount_amount')::bigint as shipping_fee_discount_amount, (data->>'coupon_shipping_fee_amount')::bigint as coupon_shipping_fee_amount,
  (data->>'points_spent_amount')::bigint as points_spent_amount, (data->>'credits_spent_amount')::bigint as credits_spent_amount,
  (data->>'naver_point')::bigint as naver_point, (data->>'coupon_discount_price')::bigint as coupon_discount_price,
  (data->>'membership_discount_amount')::bigint as membership_discount_amount, (data->>'set_product_discount_amount')::bigint as set_product_discount_amount,
  (data->>'app_discount_amount')::bigint as app_discount_amount, (data->>'market_other_discount_amount')::bigint as market_other_discount_amount,
  (data->>'payment_amount')::bigint as payment_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'CAFE24_ORDER';

revoke all on erp.kr_b2c_cafe24_orders from public, anon, authenticated;

commit;
