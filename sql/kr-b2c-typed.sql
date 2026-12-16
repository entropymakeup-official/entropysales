-- 국내 B2C 원자료 형식 표(2026-12-16, 지난 기간 보충 뒤 속도).
-- 원자료(erp.kr_b2c_source_rows.data, JSON)를 매번 풀어 읽으면 카페24·네이버 정산 20만 행이 넘어 결산 화면(8초 제한)이 느려진다.
-- 결산 계산과 보완 채우기가 쓰는 칸만 형식 있는 표로 따로 둔다. 원자료가 들어오거나 바뀌면 트리거가 같이 고친다.
-- kr-b2c-sync.sql 다음, kr-b2c-raw-fill.sql·kr-b2c-close.sql 전에 적용한다. 여러 번 적용해도 된다.
begin;

create table if not exists erp.kr_b2c_cafe24_order_tab (
 mall_id text not null, order_id text not null,
 paid boolean, order_price_amount bigint, coupon_discount_price bigint, membership_discount_amount bigint,
 set_product_discount_amount bigint, app_discount_amount bigint, market_other_discount_amount bigint,
 points_spent_amount bigint, shipping_fee bigint, shipping_fee_discount_amount bigint, coupon_shipping_fee_amount bigint,
 primary key (mall_id, order_id)
);
create index if not exists kr_b2c_cafe24_order_tab_order_idx on erp.kr_b2c_cafe24_order_tab(order_id);

create table if not exists erp.kr_b2c_cafe24_item_tab (
 mall_id text not null, order_item_code text not null, order_id text,
 order_status text, product_code text, order_date timestamptz, shipped_date timestamptz, refund_date timestamptz, return_confirmed_date timestamptz,
 canceled boolean, quantity bigint, product_price bigint, option_price bigint,
 additional_discount_price bigint, coupon_discount_price bigint, app_item_discount_amount bigint,
 primary key (mall_id, order_item_code)
);
create index if not exists kr_b2c_cafe24_item_tab_code_idx on erp.kr_b2c_cafe24_item_tab(order_item_code);
create index if not exists kr_b2c_cafe24_item_tab_return_idx on erp.kr_b2c_cafe24_item_tab(order_item_code) where order_status like 'R%';

create table if not exists erp.kr_b2c_naver_settle_tab (
 store_code text not null, row_key text not null,
 product_order_id text, order_id text, product_order_type text, settle_basis_date date, pay_settle_amount bigint,
 primary key (store_code, row_key)
);
create index if not exists kr_b2c_naver_settle_tab_key_idx on erp.kr_b2c_naver_settle_tab(row_key);

alter table erp.kr_b2c_cafe24_order_tab enable row level security;
alter table erp.kr_b2c_cafe24_item_tab enable row level security;
alter table erp.kr_b2c_naver_settle_tab enable row level security;
revoke all on erp.kr_b2c_cafe24_order_tab, erp.kr_b2c_cafe24_item_tab, erp.kr_b2c_naver_settle_tab from public, anon, authenticated;

-- 한 원자료 행을 형식 표에 다시 쓴다(지우고 넣기).
create or replace function erp.kr_b2c_typed_put(p_source text, p_account text, p_key text, d jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_source='CAFE24_ORDER' then
  delete from erp.kr_b2c_cafe24_order_tab where mall_id=p_account and order_id=p_key;
  if d is not null then
   insert into erp.kr_b2c_cafe24_order_tab values(p_account,p_key,(d->>'paid')::boolean,(d->>'order_price_amount')::bigint,
    (d->>'coupon_discount_price')::bigint,(d->>'membership_discount_amount')::bigint,(d->>'set_product_discount_amount')::bigint,
    (d->>'app_discount_amount')::bigint,(d->>'market_other_discount_amount')::bigint,(d->>'points_spent_amount')::bigint,
    (d->>'shipping_fee')::bigint,(d->>'shipping_fee_discount_amount')::bigint,(d->>'coupon_shipping_fee_amount')::bigint);
  end if;
 elsif p_source='CAFE24_ITEM' then
  delete from erp.kr_b2c_cafe24_item_tab where mall_id=p_account and order_item_code=p_key;
  if d is not null then
   insert into erp.kr_b2c_cafe24_item_tab values(p_account,p_key,d->>'order_id',d->>'order_status',d->>'product_code',
    (d->>'order_date')::timestamptz,(d->>'shipped_date')::timestamptz,(d->>'refund_date')::timestamptz,(d->>'return_confirmed_date')::timestamptz,
    (d->>'canceled')::boolean,(d->>'quantity')::bigint,(d->>'product_price')::bigint,(d->>'option_price')::bigint,
    (d->>'additional_discount_price')::bigint,(d->>'coupon_discount_price')::bigint,(d->>'app_item_discount_amount')::bigint);
  end if;
 elsif p_source='NAVER_SETTLE' then
  delete from erp.kr_b2c_naver_settle_tab where store_code=p_account and row_key=p_key;
  if d is not null then
   insert into erp.kr_b2c_naver_settle_tab values(p_account,p_key,d->>'product_order_id',d->>'order_id',d->>'product_order_type',
    (d->>'settle_basis_date')::date,(d->>'pay_settle_amount')::bigint);
  end if;
 end if;
end $$;

create or replace function erp.kr_b2c_typed_trg() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then perform erp.kr_b2c_typed_put(old.source_code,old.account_code,old.row_key,null); return old; end if;
 perform erp.kr_b2c_typed_put(new.source_code,new.account_code,new.row_key,new.data);
 return new;
end $$;

drop trigger if exists kr_b2c_typed_trg on erp.kr_b2c_source_rows;
drop trigger if exists kr_b2c_typed_del_trg on erp.kr_b2c_source_rows;
create trigger kr_b2c_typed_trg after insert or update on erp.kr_b2c_source_rows
 for each row when (new.source_code in ('CAFE24_ORDER','CAFE24_ITEM','NAVER_SETTLE'))
 execute function erp.kr_b2c_typed_trg();
create trigger kr_b2c_typed_del_trg after delete on erp.kr_b2c_source_rows
 for each row when (old.source_code in ('CAFE24_ORDER','CAFE24_ITEM','NAVER_SETTLE'))
 execute function erp.kr_b2c_typed_trg();

revoke all on function erp.kr_b2c_typed_put(text,text,text,jsonb), erp.kr_b2c_typed_trg() from public, anon, authenticated;

-- 처음 한 번(또는 빠진 행이 있을 때) 원자료에서 채운다.
insert into erp.kr_b2c_cafe24_order_tab
 select account_code,row_key,(data->>'paid')::boolean,(data->>'order_price_amount')::bigint,(data->>'coupon_discount_price')::bigint,
  (data->>'membership_discount_amount')::bigint,(data->>'set_product_discount_amount')::bigint,(data->>'app_discount_amount')::bigint,
  (data->>'market_other_discount_amount')::bigint,(data->>'points_spent_amount')::bigint,(data->>'shipping_fee')::bigint,
  (data->>'shipping_fee_discount_amount')::bigint,(data->>'coupon_shipping_fee_amount')::bigint
 from erp.kr_b2c_source_rows where source_code='CAFE24_ORDER' on conflict do nothing;
insert into erp.kr_b2c_cafe24_item_tab
 select account_code,row_key,data->>'order_id',data->>'order_status',data->>'product_code',
  (data->>'order_date')::timestamptz,(data->>'shipped_date')::timestamptz,(data->>'refund_date')::timestamptz,(data->>'return_confirmed_date')::timestamptz,
  (data->>'canceled')::boolean,(data->>'quantity')::bigint,(data->>'product_price')::bigint,(data->>'option_price')::bigint,
  (data->>'additional_discount_price')::bigint,(data->>'coupon_discount_price')::bigint,(data->>'app_item_discount_amount')::bigint
 from erp.kr_b2c_source_rows where source_code='CAFE24_ITEM' on conflict do nothing;
insert into erp.kr_b2c_naver_settle_tab
 select account_code,row_key,data->>'product_order_id',data->>'order_id',data->>'product_order_type',(data->>'settle_basis_date')::date,(data->>'pay_settle_amount')::bigint
 from erp.kr_b2c_source_rows where source_code='NAVER_SETTLE' on conflict do nothing;

commit;
