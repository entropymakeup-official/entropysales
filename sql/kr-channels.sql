-- 국내 영업관리 1단계: 국내 채널·오프라인 점포·채널-판매처 연결 (KR-SALES.md).
-- Install after change-approvals.sql, contracts.sql, contacts.sql, tax-invoice-amount-customer.sql,
-- customer-retail-prices.sql, tax-issuance.sql and kr-b2c.sql (erp.kr_b2c_sellers).
-- Additive only: no existing business rows or pending approval requests change. Writes go through change requests only.
begin;
create table public.kr_channels (
 id uuid primary key default gen_random_uuid(),
 channel_code text not null,
 channel_name text not null,
 customer_id uuid not null references public.customers(id) on delete restrict,
 operator_customer_id uuid references public.customers(id) on delete restrict,
 brand text not null default '엔트로피',
 settle_model text not null,
 close_scope text not null default '대상',
 scope_note text not null default '',
 status text not null default '운영',
 opened_on date, closed_on date,
 owner text not null default '',
 admin_url text not null default '',
 invoice_receive_email text not null default '',
 sort_order integer not null default 0,
 note text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_channels_code_unique unique(channel_code),
 constraint kr_channels_code_format check(channel_code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
 constraint kr_channels_name check(channel_name<>'' and length(channel_name)<=200),
 constraint kr_channels_brand check(brand in ('엔트로피','모란디파크')),
 constraint kr_channels_settle_model check(settle_model in ('위탁','판매분매입','특약매입','사입')),
 constraint kr_channels_scope check(close_scope in ('대상','제외')),
 constraint kr_channels_scope_note check(close_scope='대상' or scope_note<>''),
 constraint kr_channels_status check(status in ('준비','운영','휴점','종료')),
 constraint kr_channels_dates check(opened_on is null or closed_on is null or opened_on<=closed_on),
 constraint kr_channels_admin_url check(admin_url='' or (length(admin_url)<=500 and admin_url ~* '^https?://[^[:space:]]+$')),
 constraint kr_channels_email check(invoice_receive_email='' or (length(invoice_receive_email)<=254 and invoice_receive_email ~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$')),
 constraint kr_channels_lengths check(length(scope_note)<=500 and length(owner)<=100 and length(note)<=2000),
 constraint kr_channels_sort check(sort_order between 0 and 100000)
);
create index kr_channels_customer on public.kr_channels(customer_id);

create table public.kr_stores (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 store_name text not null,
 store_code text not null default '',
 invoice_branch_text text not null default '',
 status text not null default '운영',
 opened_on date, closed_on date,
 note text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_stores_unique unique(channel_id,store_name),
 constraint kr_stores_name check(store_name<>'' and length(store_name)<=200),
 constraint kr_stores_status check(status in ('준비','운영','종료')),
 constraint kr_stores_dates check(opened_on is null or closed_on is null or opened_on<=closed_on),
 constraint kr_stores_lengths check(length(store_code)<=100 and length(invoice_branch_text)<=200 and length(note)<=2000)
);

create table public.kr_channel_sellers (
 seller_code text primary key references erp.kr_b2c_sellers(seller_code) on delete restrict,
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 note text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_channel_sellers_note check(length(note)<=500)
);
create index kr_channel_sellers_channel on public.kr_channel_sellers(channel_id);

create function approval_private.can_read_kr_channels() returns boolean language plpgsql security definer set search_path='' as $$
begin perform approval_private.identity();return true;end $$;
revoke all on function approval_private.can_read_kr_channels() from public,anon,authenticated;
grant execute on function approval_private.can_read_kr_channels() to authenticated;

-- 앞뒤 공백을 지우고 수정 시각을 남긴다(제약 검사 전에 실행).
create function approval_private.touch_kr_channel_row() returns trigger language plpgsql set search_path='' as $$
declare k text; v text; normalized jsonb := '{}';
begin
 foreach k in array case tg_table_name
  when 'kr_channels' then array['channel_code','channel_name','brand','settle_model','close_scope','scope_note','status','owner','admin_url','invoice_receive_email','note']
  when 'kr_stores' then array['store_name','store_code','invoice_branch_text','status','note']
  else array['note'] end loop
  v:=to_jsonb(new)->>k;
  if v is not null then normalized:=normalized||jsonb_build_object(k,btrim(v));end if;
 end loop;
 new:=jsonb_populate_record(new,normalized);
 new.updated_at:=clock_timestamp();
 return new;
end $$;
revoke all on function approval_private.touch_kr_channel_row() from public,anon,authenticated;

do $setup$
declare t text;
begin
 foreach t in array array['kr_channels','kr_stores','kr_channel_sellers'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select approval_private.can_read_kr_channels()))',t||'_company_read',t);
  execute format('create trigger require_change_approval before insert or update or delete on public.%I for each row execute function approval_private.require_approval()',t);
  execute format('create trigger require_approval_truncate before truncate on public.%I for each statement execute function approval_private.require_approval()',t);
  execute format('create trigger touch_kr_channel_row before insert or update on public.%I for each row execute function approval_private.touch_kr_channel_row()',t);
 end loop;
end $setup$;

-- 화면에서 채널에 연결할 B2C 판매처를 고를 때 쓴다. erp 스키마 권한은 바꾸지 않는다.
create function public.get_kr_sales_sellers() returns table(seller_code text,seller_name text,type_code text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform approval_private.identity();
 return query select s.seller_code,s.seller_name,s.type_code from erp.kr_b2c_sellers s order by s.seller_code;
end $$;
revoke all on function public.get_kr_sales_sellers() from public,anon,authenticated;
grant execute on function public.get_kr_sales_sellers() to authenticated;

-- Extend exactly the inspected installed allowlist. Preserve all deployed function logic.
do $patch$
declare definition text; marker text := $m$'customer_retail_prices','purchase_confirmations') or a is null$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(marker in definition)=0 or length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval allowlist changed; review installed definition before applying kr_channels.';
 end if;
 execute replace(definition,marker,$m$'customer_retail_prices','purchase_confirmations','kr_channels','kr_stores','kr_channel_sellers') or a is null$m$);
end $patch$;
notify pgrst,'reload schema';
commit;
