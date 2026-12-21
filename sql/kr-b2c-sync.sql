-- 국내 B2C 자동 수집(2단계-1): 스마트스토어·카페24·파스토 API 원본 행과 실행 기록.
-- 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
-- 쓰기는 anon 키 + 글로벌 B2C와 같은 전용 열쇠(erp.b2c_sync_key_ok)로 아래 함수만. 회사 계정은 원본 행을 직접 읽지 못한다.
-- 개인정보 칸은 칸 목록(kr_b2c_source_fields)에 없으므로 들어오면 묶음 전체가 거부된다.
begin;

create table if not exists erp.kr_b2c_source_fields (
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','CAFE24_ORDER','FASSTO_OUT','FASSTO_ITEM')),
 field_name text not null check (field_name ~ '^[a-z][a-z0-9_]{0,40}$'),
 field_type text not null check (field_type in ('text','int','date','ts','bool')),
 primary key (source_code, field_name)
);
create table if not exists erp.kr_b2c_source_rows (
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','CAFE24_ORDER','FASSTO_OUT','FASSTO_ITEM')),
 account_code text not null check (account_code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
 row_key text not null check (length(row_key) between 1 and 200),
 data jsonb not null check (jsonb_typeof(data) = 'object'),
 revision integer not null default 1,
 first_seen_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key (source_code, account_code, row_key)
);
create table if not exists erp.kr_b2c_source_changes (
 change_id bigint generated always as identity primary key,
 source_code text not null,
 account_code text not null,
 row_key text not null,
 before_data jsonb not null,
 after_data jsonb not null,
 created_at timestamptz not null default now()
);
-- 원자료 키 앞 8자리가 주문일(YYYYMMDD)인 출처(카페24 품목·주문, 네이버 정산·상품주문)를 기간으로 좁혀 읽는다(2026-12-16 지난 기간 보충).
create index if not exists kr_b2c_source_rows_code_key_idx on erp.kr_b2c_source_rows(source_code, row_key);
create index if not exists kr_b2c_source_changes_key_idx on erp.kr_b2c_source_changes(source_code, account_code, row_key);
create table if not exists erp.kr_b2c_sync_runs (
 run_id bigint generated always as identity primary key,
 source_code text not null check (source_code in ('NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO','EZADMIN')),
 account_code text not null check (account_code ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
 status_code text not null check (status_code in ('ok','error')),
 coverage_start_on date,
 coverage_end_on date,
 message_text text not null default '' check (length(message_text) <= 300),
 created_at timestamptz not null default now(),
 check (status_code <> 'ok' or coverage_end_on is not null)
);
create index if not exists kr_b2c_sync_runs_idx on erp.kr_b2c_sync_runs(source_code, account_code, run_id desc);

alter table erp.kr_b2c_source_fields enable row level security;
alter table erp.kr_b2c_source_rows enable row level security;
alter table erp.kr_b2c_source_changes enable row level security;
alter table erp.kr_b2c_sync_runs enable row level security;
revoke all on erp.kr_b2c_source_fields, erp.kr_b2c_source_rows, erp.kr_b2c_source_changes, erp.kr_b2c_sync_runs from public, anon, authenticated;

insert into erp.kr_b2c_source_fields(source_code, field_name, field_type) values
 ('NAVER_ORDER','product_order_id','text'),('NAVER_ORDER','order_id','text'),('NAVER_ORDER','product_order_status','text'),
 ('NAVER_ORDER','claim_type','text'),('NAVER_ORDER','claim_status','text'),('NAVER_ORDER','product_id','text'),
 ('NAVER_ORDER','seller_product_code','text'),('NAVER_ORDER','option_code','text'),
 ('NAVER_ORDER','ordered_at','ts'),('NAVER_ORDER','paid_at','ts'),('NAVER_ORDER','dispatched_at','ts'),('NAVER_ORDER','delivered_at','ts'),
 ('NAVER_ORDER','decided_at','ts'),('NAVER_ORDER','cancel_completed_at','ts'),('NAVER_ORDER','return_completed_at','ts'),
 ('NAVER_ORDER','quantity','int'),('NAVER_ORDER','unit_price','int'),('NAVER_ORDER','product_discount_amount','int'),
 ('NAVER_ORDER','total_payment_amount','int'),('NAVER_ORDER','expected_settlement_amount','int'),('NAVER_ORDER','delivery_fee_amount','int'),
 ('NAVER_SETTLE','product_order_id','text'),('NAVER_SETTLE','order_id','text'),('NAVER_SETTLE','product_order_type','text'),('NAVER_SETTLE','settle_type','text'),
 ('NAVER_SETTLE','settle_basis_date','date'),('NAVER_SETTLE','settle_expect_date','date'),('NAVER_SETTLE','settle_complete_date','date'),
 ('NAVER_SETTLE','pay_settle_amount','int'),('NAVER_SETTLE','commission_amount','int'),('NAVER_SETTLE','benefit_settle_amount','int'),('NAVER_SETTLE','settle_amount','int'),
 ('CAFE24_ITEM','order_item_code','text'),('CAFE24_ITEM','order_id','text'),('CAFE24_ITEM','order_status','text'),('CAFE24_ITEM','claim_code','text'),
 ('CAFE24_ITEM','product_no','text'),('CAFE24_ITEM','product_code','text'),('CAFE24_ITEM','variant_code','text'),('CAFE24_ITEM','payment_method','text'),
 ('CAFE24_ITEM','market_id','text'),('CAFE24_ITEM','order_place_name','text'),
 ('CAFE24_ITEM','order_date','ts'),('CAFE24_ITEM','payment_date','ts'),('CAFE24_ITEM','shipped_date','ts'),('CAFE24_ITEM','delivered_date','ts'),
 ('CAFE24_ITEM','purchase_confirmation_date','ts'),('CAFE24_ITEM','cancel_date','ts'),('CAFE24_ITEM','refund_date','ts'),('CAFE24_ITEM','return_confirmed_date','ts'),
 ('CAFE24_ITEM','paid','bool'),('CAFE24_ITEM','canceled','bool'),
 ('CAFE24_ITEM','quantity','int'),('CAFE24_ITEM','product_price','int'),('CAFE24_ITEM','option_price','int'),('CAFE24_ITEM','additional_discount_price','int'),
 ('CAFE24_ITEM','coupon_discount_price','int'),('CAFE24_ITEM','app_item_discount_amount','int'),('CAFE24_ITEM','payment_amount','int'),
 ('CAFE24_ITEM','product_name','text'),
 ('CAFE24_ORDER','order_id','text'),('CAFE24_ORDER','market_id','text'),('CAFE24_ORDER','order_date','ts'),('CAFE24_ORDER','payment_date','ts'),('CAFE24_ORDER','cancel_date','ts'),
 ('CAFE24_ORDER','paid','bool'),('CAFE24_ORDER','canceled','bool'),
 ('CAFE24_ORDER','order_price_amount','int'),('CAFE24_ORDER','shipping_fee','int'),('CAFE24_ORDER','shipping_fee_discount_amount','int'),('CAFE24_ORDER','coupon_shipping_fee_amount','int'),
 ('CAFE24_ORDER','points_spent_amount','int'),('CAFE24_ORDER','credits_spent_amount','int'),('CAFE24_ORDER','naver_point','int'),
 ('CAFE24_ORDER','coupon_discount_price','int'),('CAFE24_ORDER','membership_discount_amount','int'),('CAFE24_ORDER','set_product_discount_amount','int'),
 ('CAFE24_ORDER','app_discount_amount','int'),('CAFE24_ORDER','market_other_discount_amount','int'),('CAFE24_ORDER','payment_amount','int'),
 ('FASSTO_OUT','slip_no','text'),('FASSTO_OUT','ord_no','text'),('FASSTO_OUT','shop_name','text'),('FASSTO_OUT','sales_channel','text'),
 ('FASSTO_OUT','out_div','text'),('FASSTO_OUT','work_status','text'),('FASSTO_OUT','parcel_name','text'),
 ('FASSTO_OUT','ord_date','date'),('FASSTO_OUT','out_date','date'),('FASSTO_OUT','done_at','ts'),('FASSTO_OUT','has_invoice','bool'),
 ('FASSTO_ITEM','slip_no','text'),('FASSTO_ITEM','product_code','text'),('FASSTO_ITEM','quantity','int')
on conflict (source_code, field_name) do update set field_type = excluded.field_type;

-- 값 하나가 칸 형식에 맞는지. null은 모든 형식에서 허용.
create or replace function erp.kr_b2c_value_ok(p_type text, p_value jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare v text;
begin
 if p_value is null or jsonb_typeof(p_value) = 'null' then return true; end if;
 v := p_value #>> '{}';
 if p_type = 'text' then return jsonb_typeof(p_value) = 'string' and length(v) <= 300; end if;
 if p_type = 'int' then return jsonb_typeof(p_value) = 'number' and v ~ '^-?[0-9]{1,12}$'; end if;
 if p_type = 'bool' then return jsonb_typeof(p_value) = 'boolean'; end if;
 if p_type = 'date' then
  if jsonb_typeof(p_value) <> 'string' or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  begin
   return to_char(v::date, 'YYYY-MM-DD') = v;
  exception when others then return false;
  end;
 end if;
 if p_type = 'ts' then
  if jsonb_typeof(p_value) <> 'string' or v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\+09:00$' then return false; end if;
  begin
   return to_char(left(v, 19)::timestamp, 'YYYY-MM-DD"T"HH24:MI:SS') = left(v, 19);
  exception when others then return false;
  end;
 end if;
 return false;
end; $$;

-- 묶음 하나를 한 트랜잭션으로 반영. 한 행이라도 칸·형식이 틀리면 묶음 전체 거부(롤백).
create or replace function public.kr_b2c_sync_ingest(p_key text, p_source text, p_account text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare types jsonb; r jsonb; k text; d jsonb; f record; t text; cur erp.kr_b2c_source_rows%rowtype;
 n_new integer := 0; n_changed integer := 0; n_same integer := 0;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 select jsonb_object_agg(field_name, field_type) into types from erp.kr_b2c_source_fields where source_code = p_source;
 if types is null then raise exception '출처를 확인해 주세요.'; end if;
 if coalesce(p_account, '') !~ '^[a-z0-9][a-z0-9-]{0,39}$' then raise exception '계정을 확인해 주세요.'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 3000 then raise exception '행은 1개부터 3000개까지여야 합니다.'; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  k := r->>'row_key'; d := r->'data';
  if jsonb_typeof(r->'row_key') is distinct from 'string' or length(k) not between 1 and 200 or jsonb_typeof(d) is distinct from 'object' then
   raise exception '행 형식을 확인해 주세요.';
  end if;
  for f in select key, value from jsonb_each(d) loop
   t := types->>f.key;
   if t is null then raise exception '허용하지 않은 칸: %', left(f.key, 40); end if;
   if not erp.kr_b2c_value_ok(t, f.value) then raise exception '칸 형식 오류: %', f.key; end if;
  end loop;
  select * into cur from erp.kr_b2c_source_rows where source_code = p_source and account_code = p_account and row_key = k for update;
  if not found then
   insert into erp.kr_b2c_source_rows(source_code, account_code, row_key, data) values (p_source, p_account, k, d);
   n_new := n_new + 1;
  elsif cur.data = d then
   n_same := n_same + 1;
  else
   insert into erp.kr_b2c_source_changes(source_code, account_code, row_key, before_data, after_data) values (p_source, p_account, k, cur.data, d);
   update erp.kr_b2c_source_rows set data = d, revision = revision + 1, updated_at = now()
    where source_code = p_source and account_code = p_account and row_key = k;
   n_changed := n_changed + 1;
  end if;
 end loop;
 return jsonb_build_object('new', n_new, 'changed', n_changed, 'same', n_same);
end; $$;

create or replace function public.kr_b2c_sync_report(p_key text, p_source text, p_account text, p_status text,
 p_start date default null, p_end date default null, p_message text default '') returns void
language plpgsql security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 insert into erp.kr_b2c_sync_runs(source_code, account_code, status_code, coverage_start_on, coverage_end_on, message_text)
  values (p_source, p_account, p_status, p_start, p_end, left(coalesce(p_message, ''), 300));
 delete from erp.kr_b2c_sync_runs where source_code = p_source and account_code = p_account and run_id not in (
  select run_id from erp.kr_b2c_sync_runs where source_code = p_source and account_code = p_account order by run_id desc limit 200);
end; $$;

-- 출처·계정별 최근 실행과 마지막 성공 기간 끝.
create or replace function erp.kr_b2c_sync_summary() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('source', x.source_code, 'account', x.account_code, 'status', x.status_code,
  'message', x.message_text, 'at', x.created_at,
  'last_ok_end', (select max(o.coverage_end_on)::text from erp.kr_b2c_sync_runs o
    where o.source_code = x.source_code and o.account_code = x.account_code and o.status_code = 'ok'))
  order by x.source_code, x.account_code), '[]'::jsonb)
 from (select distinct on (source_code, account_code) * from erp.kr_b2c_sync_runs order by source_code, account_code, run_id desc) x;
$$;

create or replace function public.kr_b2c_sync_last(p_key text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode = '42501'; end if;
 return erp.kr_b2c_sync_summary();
end; $$;

create or replace function public.get_kr_b2c_sync_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email', '@', 2) = 'entropymakeup.com'
  or auth.jwt()->>'email' = 'entropyadmin@entropy.internal', false
 ) then raise exception 'Unauthorized dashboard user' using errcode = '42501'; end if;
 return erp.kr_b2c_sync_summary();
end; $$;

-- 출처별 보기(2번 덩어리 결산 계산용). 회사 계정에는 열지 않는다.
create or replace view erp.kr_b2c_naver_product_orders as
 select account_code as store_code, row_key as product_order_id, data->>'order_id' as order_id,
  data->>'product_order_status' as product_order_status, data->>'claim_type' as claim_type, data->>'claim_status' as claim_status,
  data->>'product_id' as product_id, data->>'seller_product_code' as seller_product_code, data->>'option_code' as option_code,
  (data->>'ordered_at')::timestamptz as ordered_at, (data->>'paid_at')::timestamptz as paid_at,
  (data->>'dispatched_at')::timestamptz as dispatched_at, (data->>'delivered_at')::timestamptz as delivered_at,
  (data->>'decided_at')::timestamptz as decided_at, (data->>'cancel_completed_at')::timestamptz as cancel_completed_at,
  (data->>'return_completed_at')::timestamptz as return_completed_at,
  (data->>'quantity')::bigint as quantity, (data->>'unit_price')::bigint as unit_price,
  (data->>'product_discount_amount')::bigint as product_discount_amount, (data->>'total_payment_amount')::bigint as total_payment_amount,
  (data->>'expected_settlement_amount')::bigint as expected_settlement_amount, (data->>'delivery_fee_amount')::bigint as delivery_fee_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'NAVER_ORDER';

create or replace view erp.kr_b2c_naver_settlements as
 select account_code as store_code, row_key, data->>'product_order_id' as product_order_id, data->>'order_id' as order_id,
  data->>'product_order_type' as product_order_type, data->>'settle_type' as settle_type,
  (data->>'settle_basis_date')::date as settle_basis_date, (data->>'settle_expect_date')::date as settle_expect_date,
  (data->>'settle_complete_date')::date as settle_complete_date,
  (data->>'pay_settle_amount')::bigint as pay_settle_amount, (data->>'commission_amount')::bigint as commission_amount,
  (data->>'benefit_settle_amount')::bigint as benefit_settle_amount, (data->>'settle_amount')::bigint as settle_amount,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'NAVER_SETTLE';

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

create or replace view erp.kr_b2c_fassto_outbounds as
 select account_code, row_key as slip_no, data->>'ord_no' as ord_no, data->>'shop_name' as shop_name, data->>'sales_channel' as sales_channel,
  data->>'out_div' as out_div, data->>'work_status' as work_status, data->>'parcel_name' as parcel_name,
  (data->>'ord_date')::date as ord_date, (data->>'out_date')::date as out_date, (data->>'done_at')::timestamptz as done_at, (data->>'has_invoice')::boolean as has_invoice,
  revision, first_seen_at, updated_at
 from erp.kr_b2c_source_rows where source_code = 'FASSTO_OUT';

create or replace view erp.kr_b2c_fassto_outbound_items as
 select account_code, data->>'slip_no' as slip_no, data->>'product_code' as product_code, (data->>'quantity')::bigint as quantity, revision, updated_at
 from erp.kr_b2c_source_rows where source_code = 'FASSTO_ITEM';

revoke all on erp.kr_b2c_naver_product_orders, erp.kr_b2c_naver_settlements, erp.kr_b2c_cafe24_order_items, erp.kr_b2c_cafe24_orders,
 erp.kr_b2c_fassto_outbounds, erp.kr_b2c_fassto_outbound_items from public, anon, authenticated;
revoke all on function erp.kr_b2c_value_ok(text, jsonb), erp.kr_b2c_sync_summary() from public, anon, authenticated;
revoke all on function public.kr_b2c_sync_ingest(text, text, text, jsonb), public.kr_b2c_sync_report(text, text, text, text, date, date, text),
 public.kr_b2c_sync_last(text), public.get_kr_b2c_sync_status() from public, anon, authenticated;
grant execute on function public.kr_b2c_sync_ingest(text, text, text, jsonb), public.kr_b2c_sync_report(text, text, text, text, date, date, text),
 public.kr_b2c_sync_last(text) to anon;
grant execute on function public.get_kr_b2c_sync_status() to authenticated;

commit;
