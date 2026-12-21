-- 국내 B2C 공구 관리: 공구 등록(확정 시점)·대상 상품·사은품·실적 출처와 실적 조회 (2026-12-21).
-- 설계: docs/superpowers/specs/2026-12-21-kr-groupbuys-design.md
-- Install after change-approvals.sql, kr-channels.sql, kr-b2c.sql, kr-b2c-sync.sql and kr-b2c-cafe24-product-name.sql.
-- Additive only: no existing business rows or pending approval requests change. Writes go through change requests only.
-- 자사몰 합계·판매처별 관리 실적·결산 매출 계산은 바꾸지 않는다(공구 실적은 별도 조회).
begin;
create table public.kr_groupbuys (
 id uuid primary key default gen_random_uuid(),
 name text not null,
 partner text not null,
 brand text not null default '엔트로피',
 sale_mode text not null,
 start_on date not null,
 end_on date not null,
 commission_rate numeric(5,2) not null,
 owner text not null,
 evidence_url text not null,
 no_gift boolean not null default false,
 close_state text not null default '열림',
 note text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_groupbuys_name check(name<>'' and length(name)<=200),
 constraint kr_groupbuys_partner check(partner<>'' and length(partner)<=200),
 constraint kr_groupbuys_brand check(brand in ('엔트로피','모란디파크')),
 constraint kr_groupbuys_sale_mode check(sale_mode in ('자사몰 링크','공구사 몰')),
 constraint kr_groupbuys_dates check(start_on<=end_on),
 constraint kr_groupbuys_rate check(commission_rate between 0 and 100),
 constraint kr_groupbuys_owner check(owner<>'' and length(owner)<=100),
 constraint kr_groupbuys_evidence check(length(evidence_url)<=500 and evidence_url ~* '^https://[^[:space:]]+$'),
 constraint kr_groupbuys_close_state check(close_state in ('열림','종료','취소')),
 constraint kr_groupbuys_note check(length(note)<=2000)
);

create table public.kr_groupbuy_products (
 id uuid primary key default gen_random_uuid(),
 groupbuy_id uuid not null references public.kr_groupbuys(id) on delete restrict,
 product_id uuid not null references public.products(id) on delete restrict,
 sale_price integer not null,
 expected_qty integer not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_groupbuy_products_unique unique(groupbuy_id,product_id),
 constraint kr_groupbuy_products_price check(sale_price between 0 and 100000000),
 constraint kr_groupbuy_products_qty check(expected_qty between 1 and 10000000)
);
create index kr_groupbuy_products_groupbuy on public.kr_groupbuy_products(groupbuy_id);

create table public.kr_groupbuy_gifts (
 id uuid primary key default gen_random_uuid(),
 groupbuy_id uuid not null references public.kr_groupbuys(id) on delete restrict,
 product_id uuid references public.products(id) on delete restrict,
 gift_text text not null default '',
 qty integer not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_groupbuy_gifts_what check(product_id is not null or gift_text<>''),
 constraint kr_groupbuy_gifts_text check(length(gift_text)<=200),
 constraint kr_groupbuy_gifts_qty check(qty between 1 and 10000000)
);
create index kr_groupbuy_gifts_groupbuy on public.kr_groupbuy_gifts(groupbuy_id);

-- 실적 출처: 자사몰 링크 = 카페24 상품번호, 공구사 몰 = 매출 보완 행(EXT_GROUPBUY) 주문번호.
create table public.kr_groupbuy_sources (
 id uuid primary key default gen_random_uuid(),
 groupbuy_id uuid not null references public.kr_groupbuys(id) on delete restrict,
 source_kind text not null,
 source_ref text not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_groupbuy_sources_unique unique(groupbuy_id,source_kind,source_ref),
 constraint kr_groupbuy_sources_kind check(source_kind in ('카페24 상품','매출 보완행')),
 constraint kr_groupbuy_sources_ref check((source_kind='카페24 상품' and source_ref ~ '^[0-9]{1,10}$')
  or (source_kind='매출 보완행' and source_ref ~ '^[0-9A-Za-z_-]{1,40}$'))
);
create index kr_groupbuy_sources_groupbuy on public.kr_groupbuy_sources(groupbuy_id);

create function approval_private.can_read_kr_groupbuys() returns boolean language plpgsql security definer set search_path='' as $$
begin perform approval_private.identity();return true;end $$;
revoke all on function approval_private.can_read_kr_groupbuys() from public,anon,authenticated;
grant execute on function approval_private.can_read_kr_groupbuys() to authenticated;

-- 앞뒤 공백을 지우고 수정 시각을 남긴다(제약 검사 전에 실행).
create function approval_private.touch_kr_groupbuy_row() returns trigger language plpgsql set search_path='' as $$
declare k text; v text; normalized jsonb := '{}';
begin
 foreach k in array case tg_table_name
  when 'kr_groupbuys' then array['name','partner','brand','sale_mode','owner','evidence_url','close_state','note']
  when 'kr_groupbuy_gifts' then array['gift_text']
  when 'kr_groupbuy_sources' then array['source_kind','source_ref']
  else array[]::text[] end loop
  v:=to_jsonb(new)->>k;
  if v is not null then normalized:=normalized||jsonb_build_object(k,btrim(v));end if;
 end loop;
 new:=jsonb_populate_record(new,normalized);
 new.updated_at:=clock_timestamp();
 return new;
end $$;
revoke all on function approval_private.touch_kr_groupbuy_row() from public,anon,authenticated;

-- 출처 종류는 공구의 판매 방식과 맞아야 한다. 판매 방식을 바꾸려면 맞지 않는 출처를 먼저 지운다.
create function approval_private.check_kr_groupbuy_source() returns trigger language plpgsql set search_path='' as $$
declare sale text; want text;
begin
 if tg_table_name='kr_groupbuy_sources' then
  select g.sale_mode into sale from public.kr_groupbuys g where g.id=new.groupbuy_id;
  want:=case sale when '자사몰 링크' then '카페24 상품' when '공구사 몰' then '매출 보완행' end;
  if want is not null and new.source_kind<>want then
   raise exception 'INVALID_GROUPBUY_SOURCE: 판매 방식(%)에 맞지 않는 실적 출처입니다.',sale using errcode='23514';
  end if;
 elsif new.sale_mode is distinct from old.sale_mode then
  want:=case new.sale_mode when '자사몰 링크' then '카페24 상품' when '공구사 몰' then '매출 보완행' end;
  if exists(select 1 from public.kr_groupbuy_sources s where s.groupbuy_id=new.id and s.source_kind<>want) then
   raise exception 'INVALID_GROUPBUY_SOURCE: 판매 방식을 바꾸기 전에 기존 실적 출처를 지워 주세요.' using errcode='23514';
  end if;
 end if;
 return new;
end $$;
revoke all on function approval_private.check_kr_groupbuy_source() from public,anon,authenticated;

do $setup$
declare t text;
begin
 foreach t in array array['kr_groupbuys','kr_groupbuy_products','kr_groupbuy_gifts','kr_groupbuy_sources'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select approval_private.can_read_kr_groupbuys()))',t||'_company_read',t);
  execute format('create trigger require_change_approval before insert or update or delete on public.%I for each row execute function approval_private.require_approval()',t);
  execute format('create trigger require_approval_truncate before truncate on public.%I for each statement execute function approval_private.require_approval()',t);
  execute format('create trigger touch_kr_groupbuy_row before insert or update on public.%I for each row execute function approval_private.touch_kr_groupbuy_row()',t);
 end loop;
end $setup$;
create trigger check_kr_groupbuy_source after insert or update on public.kr_groupbuy_sources for each row execute function approval_private.check_kr_groupbuy_source();
create trigger check_kr_groupbuy_mode after update on public.kr_groupbuys for each row execute function approval_private.check_kr_groupbuy_source();

-- 카페24 몰: 브랜드로 정한다(엔트로피 pshsh0801, 모란디파크 pshsh0821).
create function erp.kr_groupbuy_mall(p_brand text) returns text language sql immutable set search_path='' as $$
 select case p_brand when '엔트로피' then 'pshsh0801' when '모란디파크' then 'pshsh0821' end $$;
revoke all on function erp.kr_groupbuy_mall(text) from public,anon,authenticated;

-- 공구별 실적. 취소된 공구는 빼고, 나머지는 공구 기간(자사몰 링크) 또는 연결한 보완 행(공구사 몰) 기준.
-- 자사몰 링크: 판매가 총액 = (상품가+옵션가)×수량(취소 제외, 자사몰 보완 행과 같은 계산). 반품 = 환불·반품 확정된 품목의 같은 금액.
-- 기간 밖 주문: 같은 상품번호의 기간 앞뒤 30일 주문(취소 제외) 수.
create function public.get_kr_groupbuy_stats() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform approval_private.identity();
 with g as (
  select id,brand,start_on,end_on,erp.kr_groupbuy_mall(brand) mall from public.kr_groupbuys where close_state<>'취소'
 ), items as (
  select g.id gid,c.order_id,c.product_no,c.product_name,(c.order_date at time zone 'Asia/Seoul')::date d,g.start_on,g.end_on,
   coalesce(c.quantity,0) qty,(coalesce(c.product_price,0)+coalesce(c.option_price,0))*coalesce(c.quantity,0) amt,
   coalesce(c.additional_discount_price,0)+coalesce(c.coupon_discount_price,0)+coalesce(c.app_item_discount_amount,0) disc,
   (coalesce(c.canceled,false) or coalesce(c.order_status,'') like 'C%') canceled,
   (coalesce(c.order_status,'') like 'R%' and (c.refund_date is not null or c.return_confirmed_date is not null)) returned
  from g join public.kr_groupbuy_sources s on s.groupbuy_id=g.id and s.source_kind='카페24 상품'
  join erp.kr_b2c_cafe24_order_items c on c.mall_id=g.mall and c.product_no=s.source_ref
   and c.order_item_code>=to_char(g.start_on-30,'YYYYMMDD') and c.order_item_code<to_char(g.end_on+31,'YYYYMMDD')
  where c.order_date is not null
 ), cafe as (
  select gid,
   count(distinct order_id) filter(where not canceled and d between start_on and end_on) orders,
   coalesce(sum(qty) filter(where not canceled and d between start_on and end_on),0) units,
   coalesce(sum(amt) filter(where not canceled and d between start_on and end_on),0) gross,
   coalesce(sum(disc) filter(where not canceled and d between start_on and end_on),0) discount,
   coalesce(sum(qty) filter(where canceled and d between start_on and end_on),0) canceled_units,
   coalesce(sum(amt) filter(where returned and not canceled and d between start_on and end_on),0) returns,
   count(distinct order_id) filter(where not canceled and (d<start_on or d>end_on)) outside_orders,
   min(d) filter(where not canceled and d between start_on and end_on) first_on,
   max(d) filter(where not canceled and d between start_on and end_on) last_on
  from items group by gid
 ), cafe_products as (
  select gid,jsonb_agg(jsonb_build_object('product_no',product_no,'name',name,'units',units,'gross',gross) order by product_no) products
  from (select gid,product_no,max(product_name) name,coalesce(sum(qty),0) units,coalesce(sum(amt),0) gross
        from items where not canceled and d between start_on and end_on group by gid,product_no) p group by gid
 ), ext as (
  select s.groupbuy_id gid,count(e.line_id) lines,coalesce(sum(e.quantity) filter(where not e.canceled),0) units,
   coalesce(sum(e.sale_amount) filter(where not e.canceled),0) gross,coalesce(sum(e.refund_amount) filter(where not e.canceled),0) returns,
   min(e.ordered_on) first_on,max(e.ordered_on) last_on,
   coalesce(jsonb_agg(distinct s.source_ref) filter(where not exists(select 1 from erp.kr_b2c_ext_lines x where x.seller_code='EXT_GROUPBUY' and x.order_id=s.source_ref)),'[]') missing
  from public.kr_groupbuy_sources s join g on g.id=s.groupbuy_id
  left join erp.kr_b2c_ext_lines e on e.seller_code='EXT_GROUPBUY' and e.order_id=s.source_ref
  where s.source_kind='매출 보완행' group by s.groupbuy_id
 )
 select jsonb_build_object(
  'cafe24_through',(select jsonb_object_agg(m,(select to_char(to_date(left(max(t.order_item_code),8),'YYYYMMDD'),'YYYY-MM-DD')
     from erp.kr_b2c_cafe24_item_tab t where t.mall_id=m and t.order_item_code ~ '^[0-9]{8}'))
    from unnest(array['pshsh0801','pshsh0821']) m),
  'stats',coalesce((select jsonb_agg(jsonb_build_object('groupbuy_id',g.id,
    'cafe24',case when c.gid is null then null else jsonb_build_object('orders',c.orders,'units',c.units,'gross',c.gross,'discount',c.discount,
      'canceled_units',c.canceled_units,'returns',c.returns,'outside_orders',c.outside_orders,'first_on',c.first_on,'last_on',c.last_on,
      'products',coalesce(p.products,'[]')) end,
    'ext',case when x.gid is null then null else jsonb_build_object('lines',x.lines,'units',x.units,'gross',x.gross,'returns',x.returns,
      'first_on',x.first_on,'last_on',x.last_on,'missing',x.missing) end) order by g.start_on,g.id)
   from g left join cafe c on c.gid=g.id left join cafe_products p on p.gid=g.id left join ext x on x.gid=g.id),'[]')
 ) into result;
 return result;
end $$;
revoke all on function public.get_kr_groupbuy_stats() from public,anon,authenticated;
grant execute on function public.get_kr_groupbuy_stats() to authenticated;

-- 등록 창의 후보: 최근 120일 카페24 상품번호(상품명·판매 기간·수량)와 공구 보완 행 주문번호.
-- flagged = 상품명에 '히든'·'공구'·'X ENTROPY'가 있는 상품(공구 링크 후보).
create function public.get_kr_groupbuy_candidates() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare since date:=(now() at time zone 'Asia/Seoul')::date-120; result jsonb;
begin
 perform approval_private.identity();
 select jsonb_build_object(
  'cafe24',coalesce((select jsonb_agg(jsonb_build_object('mall',mall_id,'product_no',product_no,'name',name,'first_on',first_on,'last_on',last_on,
     'units',units,'flagged',coalesce(name ~* '히든|공구|x[[:space:]]*entropy',false)) order by flagged_sort,last_on desc,product_no)
   from (select c.mall_id,c.product_no,max(c.product_name) name,min((c.order_date at time zone 'Asia/Seoul')::date) first_on,
          max((c.order_date at time zone 'Asia/Seoul')::date) last_on,coalesce(sum(c.quantity),0) units,
          case when max(c.product_name) ~* '히든|공구|x[[:space:]]*entropy' then 0 else 1 end flagged_sort
         from erp.kr_b2c_cafe24_order_items c
         where c.order_item_code>=to_char(since,'YYYYMMDD') and c.order_date is not null and c.product_no is not null
          and not (coalesce(c.canceled,false) or coalesce(c.order_status,'') like 'C%')
         group by c.mall_id,c.product_no) q),'[]'),
  'ext',coalesce((select jsonb_agg(jsonb_build_object('order_id',order_id,'first_on',first_on,'last_on',last_on,'gross',gross,'note',note) order by first_on desc,order_id)
   from (select e.order_id,min(e.ordered_on) first_on,max(e.ordered_on) last_on,coalesce(sum(e.sale_amount) filter(where not e.canceled),0) gross,
          left(max(e.status_text),60) note
         from erp.kr_b2c_ext_lines e where e.seller_code='EXT_GROUPBUY' group by e.order_id) q),'[]')
 ) into result;
 return result;
end $$;
revoke all on function public.get_kr_groupbuy_candidates() from public,anon,authenticated;
grant execute on function public.get_kr_groupbuy_candidates() to authenticated;

-- Extend exactly the inspected installed allowlist. Preserve all deployed function logic.
do $patch$
declare definition text; marker text := $m$'kr_channels','kr_stores','kr_channel_sellers') or a is null$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(marker in definition)=0 or length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval allowlist changed; review installed definition before applying kr_groupbuys.';
 end if;
 execute replace(definition,marker,$m$'kr_channels','kr_stores','kr_channel_sellers','kr_groupbuys','kr_groupbuy_products','kr_groupbuy_gifts','kr_groupbuy_sources') or a is null$m$);
end $patch$;
notify pgrst,'reload schema';
commit;
