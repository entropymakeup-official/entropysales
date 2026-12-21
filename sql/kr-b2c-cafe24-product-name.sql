-- 국내 B2C 공구 관리 준비: 카페24 품목 원자료에 상품명(product_name) 칸을 더한다(2026-12-21).
-- 설계: docs/superpowers/specs/2026-12-21-kr-groupbuys-design.md
-- 수집기(tools/kr-b2c-sync-core.cjs)가 product_name을 보내기 전에 운영 DB에 먼저 적용한다. 칸 목록에 없는 칸이 오면 묶음 전체가 거부된다.
-- 새로 설치할 때는 kr-b2c-sync.sql에 같은 내용이 들어 있다. 여러 번 적용해도 된다.
begin;

insert into erp.kr_b2c_source_fields(source_code, field_name, field_type) values ('CAFE24_ITEM','product_name','text')
on conflict (source_code, field_name) do update set field_type = excluded.field_type;

create or replace view erp.kr_b2c_cafe24_order_items as
 select account_code as mall_id, row_key as order_item_code, data->>'order_id' as order_id, data->>'order_status' as order_status,
  data->>'claim_code' as claim_code, data->>'product_no' as product_no, data->>'product_code' as product_code,
  data->>'variant_code' as variant_code, data->>'payment_method' as payment_method, data->>'market_id' as market_id,
  data->>'order_place_name' as order_place_name,
  (data->>'order_date')::timestamptz as order_date, (data->>'payment_date')::timestamptz as payment_date,
  (data->>'shipped_date')::timestamptz as shipped_date, (data->>'delivered_date')::timestamptz as delivered_date,
  (data->>'purchase_confirmation_date')::timestamptz as purchase_confirmation_date, (data->>'cancel_date')::timestamptz as cancel_date,
  (data->>'refund_date')::timestamptz as refund_date, (data->>'return_confirmed_date')::timestamptz as return_confirmed_date,
  (data->>'paid')::boolean as paid, (data->>'canceled')::boolean as canceled,
  (data->>'quantity')::bigint as quantity, (data->>'product_price')::bigint as product_price, (data->>'option_price')::bigint as option_price,
  (data->>'additional_discount_price')::bigint as additional_discount_price, (data->>'coupon_discount_price')::bigint as coupon_discount_price,
  (data->>'app_item_discount_amount')::bigint as app_item_discount_amount, (data->>'payment_amount')::bigint as payment_amount,
  revision, first_seen_at, updated_at, data->>'product_name' as product_name
 from erp.kr_b2c_source_rows where source_code = 'CAFE24_ITEM';

revoke all on erp.kr_b2c_cafe24_order_items from public, anon, authenticated;

commit;
