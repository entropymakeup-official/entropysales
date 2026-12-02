-- 미국 B2C 매출 조회(읽기 전용). 자료는 erp 스키마(2026-12-02 BG-erpsystem에서 복사한 스냅샷)에 있다.
-- 집계 기준은 ERP의 report_channel_sales_daily와 같다: posted 주문, 취소 아닌 주문의 취소 아닌 품목 net_amount 합, 금액이 0인 주문·금액 없는 주문은 따로 센다.
-- 채널별 적재 기간(coverage)은 system_channel_import_batch(report_kind='orders', US, file)에서 읽는다. 기간을 다 덮지 못한 채널은 화면에서 합계에 넣지 않는다.
begin;

create index if not exists sales_channel_order_channel_sales_on_idx on erp.sales_channel_order(order_channel_id,sales_on);
create index if not exists sales_channel_order_line_order_idx on erp.sales_channel_order_line(channel_order_id);

create or replace function public.get_us_b2c_sales(p_start date,p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email','@',2)='entropymakeup.com'
  or auth.jwt()->>'email'='entropyadmin@entropy.internal',false
 ) then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
 if p_start is null or p_end is null or p_start>p_end then raise exception 'INVALID_RANGE'; end if;
 if p_end-p_start>800 then raise exception 'RANGE_TOO_LONG'; end if;
 with ch as (
  select order_channel_id,channel_code from erp.common_order_channel where channel_code in ('AMAZON','TIKTOK','SHOPIFY')
 ), orders as (
  select o.channel_order_id,ch.channel_code,o.sales_on,o.is_canceled,
   coalesce(sum(l.net_amount) filter(where not l.is_canceled),0) revenue,
   coalesce(bool_and(l.net_amount is null) filter(where not l.is_canceled),false) unpriced,
   sum(l.refund_amount) refund,bool_or(l.refund_amount is null) missing_refund,
   coalesce(sum(l.quantity) filter(where not l.is_canceled),0) units
  from erp.sales_channel_order o join ch using(order_channel_id)
  join erp.sales_channel_order_line l on l.channel_order_id=o.channel_order_id
  where o.record_state_code='posted' and o.country_code='US' and o.sales_on between p_start and p_end
  group by o.channel_order_id,ch.channel_code,o.sales_on,o.is_canceled
 ), daily as (
  select sales_on,channel_code,
   coalesce(sum(revenue) filter(where not is_canceled),0) revenue,
   count(*) filter(where not is_canceled and not unpriced and revenue<>0) orders,
   count(*) filter(where not is_canceled and not unpriced and revenue=0) zero_orders,
   count(*) filter(where is_canceled) canceled,
   count(*) filter(where not is_canceled and unpriced) unpriced,
   coalesce(sum(units) filter(where not is_canceled),0) units,
   case when bool_or(missing_refund) filter(where not is_canceled) then null else coalesce(sum(refund) filter(where not is_canceled),0) end refund
  from orders group by sales_on,channel_code
 ), products as (
  select channel_code,sku,name,revenue,units,orders from (
   select ch.channel_code,coalesce(nullif(l.external_sku,''),'(SKU 없음)') sku,max(l.product_name_snapshot) name,
    coalesce(sum(l.net_amount),0) revenue,coalesce(sum(l.quantity),0) units,count(distinct o.channel_order_id) orders,
    row_number() over(partition by ch.channel_code order by coalesce(sum(l.net_amount),0) desc) rn
   from erp.sales_channel_order o join ch using(order_channel_id)
   join erp.sales_channel_order_line l on l.channel_order_id=o.channel_order_id
   where o.record_state_code='posted' and o.country_code='US' and not o.is_canceled and not l.is_canceled and o.sales_on between p_start and p_end
   group by ch.channel_code,coalesce(nullif(l.external_sku,''),'(SKU 없음)')
  ) x where rn<=20
 ), coverage as (
  select ch.channel_code,b.coverage_start_on s,b.coverage_end_on e
  from erp.system_channel_import_batch b join ch using(order_channel_id)
  where b.report_kind='orders' and b.country_code='US' and b.source_kind_code='file'
 )
 select jsonb_build_object(
  'range',jsonb_build_object('start',p_start,'end',p_end),
  'coverage',coalesce((select jsonb_agg(jsonb_build_object('channel',channel_code,'start',s,'end',e) order by channel_code,s) from coverage),'[]'),
  'daily',coalesce((select jsonb_agg(jsonb_build_object('d',sales_on,'ch',channel_code,'rev',revenue,'orders',orders,'zero',zero_orders,'canceled',canceled,'unpriced',unpriced,'units',units,'refund',refund) order by sales_on,channel_code) from daily),'[]'),
  'products',coalesce((select jsonb_agg(jsonb_build_object('ch',channel_code,'sku',sku,'name',name,'rev',revenue,'units',units,'orders',orders) order by channel_code,revenue desc) from products),'[]'),
  'snapshot','2026-12-02'
 ) into result;
 return result;
end $$;

revoke all on function public.get_us_b2c_sales(date,date) from public,anon,authenticated;
grant execute on function public.get_us_b2c_sales(date,date) to authenticated;
commit;
