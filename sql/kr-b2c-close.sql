-- 국내 B2C 결산 매출 2단계: 한 달 채널별 결산 금액 계산(열린 달, 2026-12-15).
-- 설계: docs/superpowers/specs/2026-12-15-kr-b2c-close-revenue-design.md 1·3·4절.
-- kr-b2c.sql, kr-b2c-sync.sql, kr-b2c-cafe24-order.sql, kr-b2c-typed.sql, kr-b2c-close-invoices.sql 다음에 적용한다.
--
-- 인식 월
--  * 이지어드민 행: 배송일(shipped_at). 배송일이 없으면 주문일로 잡고 '임시'.
--  * 보완(EXT_) 행: 주문일.
--  * 주문 단위 금액(자사몰 적립금·배송비·주문 할인, 스마트스토어 배송비)은 그 주문의 첫 출고일 달.
--  * 세금계산서 채널: 작성일 달.
-- 채널별 금액
--  * 스마트스토어(엔트로피·모란디파크): 네이버 건별 정산 상품 행 금액. 정산 전은 이지어드민 금액(임시).
--    정산 자료가 있는 달부터 배송비 = 네이버 정산 배송비 행. 2026-11부터 반품 = 네이버 반품 완료일 달에 인식 금액만큼 차감.
--  * 자사몰(카페24 엔트로피·모란디파크), 2025-04부터(지난 기간 보충): 상품 금액(할인 전) − 회사 부담 할인 − 적립금 + 배송비.
--    네이버포인트·예치금 사용분은 매출(차감 안 함). 배송 전 취소 품목은 빼고, 반품 품목은 환불일 달에 차감.
--    카페24 주문 자료가 없는 주문(2025-04 이전 주문)은 이지어드민 금액(임시).
--  * 그 외 위탁·공구: 이지어드민 상품별판매금액 + 보완 행. 배송비 자료 없음. 반품은 이지어드민 '배송후 취소'만(임시).
--  * 역발행·직매입(C·D 유형, 카카오 선물하기): 세금계산서 합계. 계산서가 없는데 출고 행이 있으면 '자료 없음'.
--  * N(비매출)·X(해외·제외)·분류 없는 판매처는 '제외' 표로 따로 돌려준다.

-- 피어나(카카오스타일 지그재그 글로벌)는 직매입: 세금계산서 금액(사용자 결정 2026-12-15).
insert into erp.kr_b2c_sellers(seller_code,seller_name,brand_text,type_code,note_text) values
 ('EXT_PIEONA','피어나(카카오스타일 직매입)','엔트로피','D','카카오스타일에 발행한 매출 세금계산서 금액. 사용자 결정 2026-12-15')
on conflict (seller_code) do nothing;

-- 지난 기간 보충(2026-12-16) 뒤 계산이 화면 제한(8초)을 넘지 않게: 카페24·네이버 정산은 형식 표(kr-b2c-typed.sql)에서 읽고, 이지어드민 취소일 색인.
drop index if exists erp.kr_b2c_source_rows_cafe24_return_idx;
create index if not exists kr_b2c_order_lines_close_idx on erp.kr_b2c_order_lines(ordered_on)
 include (seller_code, order_number, order_detail_number, shipped_at, cs_text, sale_amount, refund_amount);
create index if not exists kr_b2c_order_lines_canceled_idx on erp.kr_b2c_order_lines(canceled_on) where canceled_on is not null;

-- 계산 본체(권한 확인 없음, 내부 전용). 화면은 public.get_kr_b2c_close(아래·kr-b2c-close-months.sql)로 부른다.
create or replace function erp.kr_b2c_close_compute(p_month text) returns jsonb
language plpgsql stable security definer set search_path='' set plan_cache_mode='force_custom_plan' as $$
declare m0 date; m1 date; cafe_on boolean; settle_on boolean; ret_on boolean; k0 text; k1 text; kr text; result jsonb;
begin
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 m0:=(p_month||'-01')::date; m1:=(m0+interval '1 month')::date;
 -- API 자료가 있는 기간(2026-12-16 지난 기간 보충, 설계 7절).
 --  카페24 주문·품목: 2025-04-01부터. 네이버 건별 정산(상품·배송비 행): 2025-04-01부터.
 --  네이버 반품 완료일(상품주문 상태): 자동 수집을 시작한 2026-11부터만. 그 전 달 스마트스토어 반품은 이지어드민 '배송후 취소'(임시).
 cafe_on:=m0>=date '2025-04-01';
 settle_on:=m0>=date '2025-04-01';
 ret_on:=m0>=date '2026-11-01';
 -- 원자료 키(카페24 주문·품목번호, 네이버 상품주문·주문번호)는 주문일 YYYYMMDD로 시작한다. 이지어드민과 같은 120일(반품은 1년) 창으로 좁힌다.
 k0:=to_char(m0-120,'YYYYMMDD'); k1:=to_char(m1,'YYYYMMDD'); kr:=to_char(m0-365,'YYYYMMDD');

 with sel as not materialized (
  select s.seller_code,s.seller_name,s.type_code,
   case s.seller_code when 'EXT_NAVER_SS' then '10051' when 'EXT_CAFE_ENTROPY' then '10072' when 'EXT_MUSINSA_MFS' then '10052'
    when 'EXT_MUSINSA_MORANDI' then '10152' when 'EXT_GROUPBUY' then '10096' when '10081' then 'EXT_KAKAO_GIFT' else s.seller_code end channel,
   case when s.type_code in ('C','D') or s.seller_code in ('10081','EXT_KAKAO_GIFT') then 'invoice'
    when s.type_code='A' then 'gross' when s.type_code='B' then 'groupbuy' else 'excluded' end basis
  from erp.kr_b2c_sellers s
 ), ea as (
  -- 이지어드민 행(배송 전 전체 취소 제외). 출고가 늦은 주문을 위해 120일 전 주문까지 본다.
  select l.seller_code,l.order_number,l.order_detail_number,coalesce(l.shipped_at::date,l.ordered_on) rec_on,(l.shipped_at is null) no_ship,
   l.sale_amount-case when l.cs_text like '배송전 부분%' then l.refund_amount else 0 end amt
  from erp.kr_b2c_order_lines l
  where l.ordered_on>=m0-120 and l.ordered_on<m1 and l.cs_text not like '배송전 전체%'
   -- 그 달 출고분 + 주문 단위 금액용 스마트스토어·자사몰 주문만(첫 출고일 계산)
   and (l.seller_code in ('10051','10151','10072','10172') or coalesce(l.shipped_at::date,l.ordered_on)>=m0)
 ), first_ship as (
  -- 주문 단위 금액을 붙일 주문별 첫 출고일(스마트스토어·자사몰)
  select e.order_number,min(e.rec_on) rec_on,min(e.rec_on) filter(where not e.no_ship) shipped_on
  from ea e where e.seller_code in ('10051','10151','10072','10172') group by e.order_number
 ), settle as (
  select s.product_order_id,sum(s.pay_settle_amount) amt from erp.kr_b2c_naver_settle_tab s
  where s.product_order_type='PROD_ORDER' and s.row_key>=k0 and s.row_key<k1 group by s.product_order_id
 ), facts as (
  -- 1) 위탁·공구 이지어드민 행(스마트스토어는 아래 2, 자사몰은 카페24 자료가 있는 달부터 아래 5)
  select x.channel,e.amt product,0::bigint discount,0::bigint points,0::bigint shipping,0::bigint returns,null::bigint supply,
   1 n_lines,(e.no_ship or (x.channel in ('10072','10172'))::boolean)::int n_prov,'자료 없음' st_ship,null::text st_ret
  from ea e join sel x on x.seller_code=e.seller_code
  where x.basis in ('gross','groupbuy') and e.rec_on>=m0 and e.rec_on<m1
   and x.channel not in ('10051','10151') and not (cafe_on and x.channel in ('10072','10172'))
  union all
  -- 1r) 이지어드민 '배송후 취소'를 취소일 달 반품으로(임시). 1년 전 주문까지 본다.
  select x.channel,0,0,0,0,l.sale_amount,null,0,0,null,'임시'
  from erp.kr_b2c_order_lines l join sel x on x.seller_code=l.seller_code
  where l.ordered_on>=m0-365 and l.ordered_on<m1 and l.cs_text like '배송후%' and l.canceled_on>=m0 and l.canceled_on<m1
   and x.basis in ('gross','groupbuy') and not (ret_on and x.channel in ('10051','10151')) and not (cafe_on and x.channel in ('10072','10172'))
  union all
  -- 1e) 보완 행(주문일). 이지어드민에 같은 행이 있으면 뺀다(관리 실적과 같은 규칙).
  select x.channel,x2.sale_amount,0,0,0,x2.refund_amount,null,1,0,
   case when x.channel in ('10051') then null else '자료 없음' end,case when x2.refund_amount<>0 then '임시' else null end
  from erp.kr_b2c_ext_lines x2 join sel x on x.seller_code=x2.seller_code
  where x.basis in ('gross','groupbuy') and not x2.canceled and x2.ordered_on>=m0 and x2.ordered_on<m1
   and not (cafe_on and x2.seller_code='EXT_CAFE_ENTROPY')
   and not exists(select 1 from erp.kr_b2c_order_lines o where o.order_detail_number=x2.line_id)
   and not (x2.seller_code='EXT_CAFE_ENTROPY' and exists(select 1 from erp.kr_b2c_order_lines o where o.order_number=x2.order_id))
   and not (x2.seller_code='EXT_NAVER_SS' and exists(select 1 from erp.kr_b2c_order_lines o where o.order_number=x2.order_id))
  union all
  -- 2) 스마트스토어: 정산 금액, 정산 전은 이지어드민 금액(임시)
  select e.seller_code,coalesce(s.amt,e.amt),0,0,0,0,null,1,(s.amt is null)::int,
   case when settle_on then '확정' else '자료 없음' end,case when ret_on then '확정' else null end
  from ea e left join settle s on s.product_order_id=e.order_detail_number
  where e.seller_code in ('10051','10151') and e.rec_on>=m0 and e.rec_on<m1
  union all
  -- 3) 스마트스토어 배송비(정산 배송비 행, 주문 첫 출고일 달)
  select case d.store_code when 'entropy-smartstore' then '10051' else '10151' end,0,0,0,d.amt,0,null,0,0,'확정','확정'
  from (select s.store_code,s.order_id,sum(s.pay_settle_amount) amt,min(s.settle_basis_date) basis
        from erp.kr_b2c_naver_settle_tab s where s.product_order_type='DELIVERY' and s.store_code in ('entropy-smartstore','morandipark-smartstore')
         and s.row_key>=k0 and s.row_key<k1
        group by s.store_code,s.order_id) d
  left join first_ship f on f.order_number=d.order_id
  where settle_on and coalesce(f.rec_on,d.basis)>=m0 and coalesce(f.rec_on,d.basis)<m1
  union all
  -- 4) 스마트스토어 반품(반품 완료일 달, 인식 금액만큼)
  select case p.store_code when 'entropy-smartstore' then '10051' else '10151' end,0,0,0,0,
   coalesce(s.amt,(select sum(l.sale_amount) from erp.kr_b2c_order_lines l where l.order_detail_number=p.product_order_id and l.seller_code in ('10051','10151')),
    p.total_payment_amount,0),null,0,0,'확정','확정'
  from erp.kr_b2c_naver_product_orders p left join settle s on s.product_order_id=p.product_order_id
  where ret_on and p.store_code in ('entropy-smartstore','morandipark-smartstore') and p.dispatched_at is not null
   and p.return_completed_at is not null and (p.return_completed_at at time zone 'Asia/Seoul')::date>=m0 and (p.return_completed_at at time zone 'Asia/Seoul')::date<m1
  union all
  select c,0,0,0,0,0,null,0,0,'확정',case when ret_on then '확정' end from unnest(array['10051','10151']) c where settle_on
  union all
  select c,0,0,0,0,0,null,0,0,'확정','확정' from unnest(array['10072','10172']) c where cafe_on
  union all
  -- 5) 자사몰(카페24 주문 금액, 주문 첫 출고일 달)
  select o.channel,o.gross-o.c_gross,o.disc+o.nc_add-o.c_cp,o.points,o.ship,0,null,o.n_items,0,'확정','확정'
  from (
   select case c.mall_id when 'pshsh0801' then '10072' else '10172' end channel,
    coalesce(c.order_price_amount,0) gross,
    coalesce(c.coupon_discount_price,0)+coalesce(c.membership_discount_amount,0)+coalesce(c.set_product_discount_amount,0)
     +coalesce(c.app_discount_amount,0)+coalesce(c.market_other_discount_amount,0) disc,
    coalesce(c.points_spent_amount,0) points,
    coalesce(c.shipping_fee,0)-coalesce(c.shipping_fee_discount_amount,0)-coalesce(c.coupon_shipping_fee_amount,0) ship,
    coalesce(i.c_gross,0) c_gross,coalesce(i.c_cp,0) c_cp,coalesce(i.nc_add,0) nc_add,coalesce(i.n_items,0) n_items,coalesce(i.n_live,0) n_live,
    least(f.shipped_on,i.shipped_on) rec_on
   from erp.kr_b2c_cafe24_order_tab c
   left join first_ship f on f.order_number=c.order_id
   left join (select it.mall_id,it.order_id,count(*) n_items,
     count(*) filter(where coalesce(it.order_status,'') not like 'C%') n_live,
     sum((coalesce(it.product_price,0)+coalesce(it.option_price,0))*coalesce(it.quantity,0)) filter(where coalesce(it.order_status,'') like 'C%') c_gross,
     sum(coalesce(it.coupon_discount_price,0)) filter(where coalesce(it.order_status,'') like 'C%') c_cp,
     sum(coalesce(it.additional_discount_price,0)) filter(where coalesce(it.order_status,'') not like 'C%') nc_add,
     min((it.shipped_date at time zone 'Asia/Seoul')::date) shipped_on
    from erp.kr_b2c_cafe24_item_tab it where it.order_item_code>=k0 and it.order_item_code<k1 group by it.mall_id,it.order_id) i on i.mall_id=c.mall_id and i.order_id=c.order_id
   where cafe_on and c.mall_id in ('pshsh0801','pshsh0821') and coalesce(c.paid,true) and c.order_id>=k0 and c.order_id<k1
  ) o
  where o.n_live>0 and o.rec_on>=m0 and o.rec_on<m1
  union all
  -- 5b) 카페24 주문 자료가 없는 자사몰 주문(2025-04 이전 주문 등): 이지어드민 금액(임시)
  select e.seller_code,e.amt,0,0,0,0,null,1,1,'확정','확정'
  from ea e
  where cafe_on and e.seller_code in ('10072','10172') and e.rec_on>=m0 and e.rec_on<m1
   and not exists(select 1 from erp.kr_b2c_cafe24_order_tab c where c.order_id=e.order_number)
  union all
  -- 6) 자사몰 반품(반품 품목, 환불일 달)
  select case it.mall_id when 'pshsh0801' then '10072' else '10172' end,0,0,0,0,
   (coalesce(it.product_price,0)+coalesce(it.option_price,0))*coalesce(it.quantity,0)-coalesce(it.additional_discount_price,0)
    -coalesce(it.coupon_discount_price,0)-coalesce(it.app_item_discount_amount,0),null,0,0,'확정','확정'
  from erp.kr_b2c_cafe24_item_tab it
  where cafe_on and it.mall_id in ('pshsh0801','pshsh0821') and it.order_item_code>=kr and it.order_item_code<k1 and it.order_status like 'R%'
   and it.refund_date is not null and (it.refund_date at time zone 'Asia/Seoul')::date>=m0 and (it.refund_date at time zone 'Asia/Seoul')::date<m1
  union all
  -- 7) 쿠팡 로켓그로스(ERP 일별 − 이지어드민 쿠팡, 주문일, 2025-04~2026-08). 관리 실적과 같은 계산, 임시.
  select 'ERP_COUPANG_RG',
   coalesce((select sum(coalesce(m.our_sales_amount,0)) from erp.sales_channel_daily_metric m join erp.common_order_channel c on c.order_channel_id=m.order_channel_id
     where c.channel_code='COUPANG' and m.metric_on>=m0 and m.metric_on<m1),0)::bigint
   -coalesce((select sum(l.sale_amount) from erp.kr_b2c_order_lines l where l.seller_code='10053' and l.ordered_on>=m0 and l.ordered_on<m1 and l.cs_text not like '%취소%'),0),
   0,0,0,0,null,0,1,'자료 없음','자료 없음'
  where m0>=date '2025-04-01' and m0<=date '2026-08-01'
  union all
  -- 8) 역발행·직매입 세금계산서(작성월)
  select x.channel,v.gross_amount,0,0,0,0,v.supply_amount,1,0,'해당 없음','해당 없음'
  from erp.kr_b2c_close_invoices v join sel x on x.seller_code=v.seller_code
  where v.written_date>=m0 and v.written_date<m1
  union all
  -- 8b) 계산서 채널인데 출고·보완 행만 있는 달: 0원 + 자료 없음 표시(근거 행 수만)
  select x.channel,0,0,0,0,0,0,1,1,'해당 없음','해당 없음'
  from ea e join sel x on x.seller_code=e.seller_code where x.basis='invoice' and e.rec_on>=m0 and e.rec_on<m1
  union all
  select x.channel,0,0,0,0,0,0,1,1,'해당 없음','해당 없음'
  from erp.kr_b2c_ext_lines x2 join sel x on x.seller_code=x2.seller_code where x.basis='invoice' and not x2.canceled and x2.ordered_on>=m0 and x2.ordered_on<m1
 ), ch as (
  select f.channel,sum(f.product) product,sum(f.discount) discount,sum(f.points) points,sum(f.shipping) shipping,sum(f.returns) returns,
   sum(f.supply) supply,sum(f.n_lines) n_lines,sum(f.n_prov) n_prov,
   count(*) filter(where f.supply is not null and f.n_prov=0) n_invoices,
   case when bool_or(f.st_ship='확정') then '확정' when bool_or(f.st_ship='자료 없음') then '자료 없음' else '해당 없음' end st_ship,
   case when bool_or(f.st_ret='확정') then '확정' when bool_or(f.st_ret='임시') then '임시' when bool_or(f.st_ship='해당 없음') then '해당 없음' else '자료 없음' end st_ret
  from facts f group by f.channel
 ), rows_ as (
  select c.*,coalesce(x.seller_name,c.channel) name,coalesce(x.basis,'gross') basis,
   c.product-c.discount-c.points+c.shipping-c.returns total
  from ch c left join sel x on x.seller_code=c.channel
 ), excluded as (
  select e.seller_code,coalesce(x.seller_name,'(분류 없음)') name,coalesce(x.type_code,'?') type,sum(e.amt) amount,count(*) n_lines
  from ea e left join sel x on x.seller_code=e.seller_code
  where (x.seller_code is null or x.basis='excluded') and e.rec_on>=m0 and e.rec_on<m1
  group by e.seller_code,x.seller_name,x.type_code
 )
 select jsonb_build_object(
  'month',p_month,'api_on',cafe_on and settle_on,'cafe_on',cafe_on,'settle_on',settle_on,'ret_on',ret_on,
  'rows',coalesce((select jsonb_agg(jsonb_build_object(
    'group',case r.basis when 'invoice' then '역발행·직매입(순액)' when 'groupbuy' then '공구(총액)' else '위탁(총액)' end,
    'channel',r.channel,'name',r.name,'product',r.product,'discount',r.discount,'points',r.points,'shipping',r.shipping,'returns',r.returns,
    'total',r.total,'supply',case when r.basis='invoice' then r.supply else round(r.total/1.1)::bigint end,
    'status',case when r.basis='invoice' and r.n_invoices=0 then '자료 없음' when r.basis='invoice' then '확정' when r.n_prov>0 then '임시' else '확정' end,
    'st_shipping',case when r.st_ship='확정' and r.n_prov>0 then '임시' else r.st_ship end,'st_returns',r.st_ret,
    'lines',r.n_lines,'provisional',case when r.basis='invoice' then 0 else r.n_prov end)
   order by case r.basis when 'gross' then 1 when 'groupbuy' then 2 else 3 end,r.channel) from rows_ r),'[]'),
  'excluded',coalesce((select jsonb_agg(jsonb_build_object('code',e.seller_code,'name',e.name,'type',e.type,'amount',e.amount,'lines',e.n_lines) order by e.seller_code) from excluded e),'[]')
 ) into result;
 return result;
end $$;

revoke all on function erp.kr_b2c_close_compute(text) from public, anon, authenticated;

-- 화면 입구 public.get_kr_b2c_close(회사 계정 읽기 전용)는 kr-b2c-close-months.sql에 있다(마감 스냅샷·이전 달 조정 포함).
