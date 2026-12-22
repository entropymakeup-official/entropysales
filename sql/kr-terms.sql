-- 국내 영업관리 2단계: 계약서 확장 + 계약 적용 범위·거래조건 이력·지급 규칙 (KR-SALES.md).
-- Install after kr-channels.sql and kr-groupbuys.sql (approval allowlist marker).
-- Additive only: existing contracts keep working ('기간 정함' default keeps the old valid-period rule).
-- Writes go through change requests only. No real fee rates or contract terms are stored in this repo.
begin;
-- Keep pending before-snapshots valid; block new submissions during this short migration.
lock table approval_private.requests in share row exclusive mode;
do $$ begin
 if exists(select 1 from approval_private.requests r cross join lateral jsonb_array_elements(r.operations) op where r.status='pending' and op->>'table'='contracts') then
  raise exception 'Pending contract requests must be reviewed before installing kr_terms';
 end if;
end $$;

-- ─── 계약서 확장: 국내 계약 형태 5칸, 계약 유형 4개, 기간 없는 계약의 유효 처리 ───
alter table public.contracts
 add column contract_form text not null default '',
 add column term_type text not null default '기간 정함',
 add column original_status text not null default '',
 add column original_location text not null default '',
 add column terms_agreed_on date;
alter table public.contracts
 add constraint contracts_contract_form_check check(contract_form in ('','서면','전자계약','약관동의','발주서')),
 add constraint contracts_term_type_check check(term_type in ('기간 정함','기간 없음')),
 add constraint contracts_original_status_check check(original_status in ('','원본 보유','사본만','미확보')),
 add constraint contracts_original_location_check check(length(original_location)<=500),
 add constraint contracts_terms_agreed_on_check check(terms_agreed_on is null or terms_agreed_on between '1900-01-01' and '9999-12-31');
alter table public.contracts drop constraint contracts_contract_type_check;
alter table public.contracts add constraint contracts_contract_type_check
 check(contract_type in ('공급','총판','독점','기타','입점·위탁판매','특약매입','판매분매입','운영대행'));
alter table public.contracts drop constraint contract_valid_period;
alter table public.contracts add constraint contract_valid_period
 check(status<>'유효' or (start_date is not null and (term_type='기간 없음' or end_date is not null)));

-- ─── 계약 적용 범위: 계약이 어느 채널·점포에 해당하는지 ───
create table public.kr_contract_scopes (
 id uuid primary key default gen_random_uuid(),
 contract_id uuid not null references public.contracts(id) on delete restrict,
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 store_id uuid references public.kr_stores(id) on delete restrict,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_contract_scopes_unique unique nulls not distinct (contract_id,channel_id,store_id)
);
create index kr_contract_scopes_channel on public.kr_contract_scopes(channel_id);

-- ─── 거래조건 이력: 바뀌면 고치지 않고 새 줄. 같은 채널·점포의 기간은 겹칠 수 없음 ───
create table public.kr_trade_terms (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 store_id uuid references public.kr_stores(id) on delete restrict,
 contract_id uuid references public.contracts(id) on delete restrict,
 effective_from date not null,
 effective_to date,
 sales_basis text not null,
 close_cycle text not null,
 fee_rate numeric(6,3),
 supply_rate numeric(6,3),
 invoice_issue_type text not null,
 invoice_due_rule text not null default '',
 discount_share text not null default '',
 return_terms text not null default '',
 late_interest_rate numeric(6,3),
 verified_by text not null default '추정',
 evidence_url text not null default '',
 note text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_trade_terms_dates check(effective_from between '1900-01-01' and '9999-12-31' and (effective_to is null or (effective_to>=effective_from and effective_to<='9999-12-31'))),
 constraint kr_trade_terms_sales_basis check(sales_basis in ('구매확정','배송완료','정산일','결제일','판매일','입고일')),
 constraint kr_trade_terms_close_cycle check(close_cycle in ('월','주','일','건별')),
 constraint kr_trade_terms_rates check((fee_rate is null or fee_rate between 0 and 100) and (supply_rate is null or supply_rate between 0 and 100) and (late_interest_rate is null or late_interest_rate between 0 and 100)),
 constraint kr_trade_terms_invoice_issue check(invoice_issue_type in ('정발행','역발행','위수탁','플랫폼 발행','없음')),
 constraint kr_trade_terms_verified check(verified_by in ('계약서','정산화면','추정')),
 constraint kr_trade_terms_evidence check(evidence_url='' or (length(evidence_url)<=500 and evidence_url ~* '^https?://[^[:space:]]+$')),
 constraint kr_trade_terms_lengths check(length(invoice_due_rule)<=200 and length(discount_share)<=1000 and length(return_terms)<=1000 and length(note)<=2000)
);
create index kr_trade_terms_channel on public.kr_trade_terms(channel_id,effective_from);

-- ─── 지급 규칙: 입금 예정일 계산 기준. 나눠 주는 곳은 여러 줄(비율 합 100) ───
create table public.kr_payment_rules (
 id uuid primary key default gen_random_uuid(),
 term_id uuid not null references public.kr_trade_terms(id) on delete restrict,
 seq integer not null default 1,
 share_pct numeric(6,3) not null default 100,
 base text not null,
 month_offset integer not null default 0,
 pay_day integer,
 day_offset integer,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_payment_rules_seq unique(term_id,seq),
 constraint kr_payment_rules_seq_range check(seq between 1 and 12),
 constraint kr_payment_rules_share check(share_pct>0 and share_pct<=100),
 constraint kr_payment_rules_base check(base in ('마감월 말일','계산서 작성일','판매확정일')),
 constraint kr_payment_rules_month check(month_offset between 0 and 12),
 constraint kr_payment_rules_day check((pay_day is null)<>(day_offset is null)),
 constraint kr_payment_rules_pay_day check(pay_day is null or pay_day between 1 and 31),
 constraint kr_payment_rules_day_offset check(day_offset is null or day_offset between 0 and 365)
);

-- 점포는 같은 채널의 점포여야 한다. 같은 채널·점포의 거래조건 기간은 겹칠 수 없다.
create function approval_private.check_kr_terms_row() returns trigger language plpgsql set search_path='' as $$
begin
 if new.store_id is not null and not exists(select 1 from public.kr_stores s where s.id=new.store_id and s.channel_id=new.channel_id) then
  raise exception 'KR_STORE_CHANNEL_MISMATCH' using errcode='23514';
 end if;
 if tg_table_name='kr_trade_terms' then
  if exists(
   select 1 from public.kr_trade_terms t
   where t.id<>new.id and t.channel_id=new.channel_id and t.store_id is not distinct from new.store_id
    and daterange(t.effective_from,t.effective_to,'[]') && daterange((to_jsonb(new)->>'effective_from')::date,(to_jsonb(new)->>'effective_to')::date,'[]')) then
   raise exception 'KR_TERMS_OVERLAP' using errcode='23P01';
  end if;
 end if;
 return new;
end $$;
revoke all on function approval_private.check_kr_terms_row() from public,anon,authenticated;
create trigger check_kr_terms_row before insert or update on public.kr_trade_terms for each row execute function approval_private.check_kr_terms_row();
create trigger check_kr_terms_row before insert or update on public.kr_contract_scopes for each row execute function approval_private.check_kr_terms_row();

-- 한 거래조건의 지급 비율 합은 100이어야 한다(요청 안에서 여러 줄을 넣은 뒤 마지막에 검사).
create function approval_private.check_kr_payment_share() returns trigger language plpgsql set search_path='' as $$
declare term uuid := coalesce(new.term_id,old.term_id); total numeric;
begin
 select sum(share_pct) into total from public.kr_payment_rules where term_id=term;
 if total is not null and total<>100 then raise exception 'KR_PAYMENT_SHARE_NOT_100' using errcode='23514';end if;
 if tg_op='UPDATE' and old.term_id<>new.term_id then
  select sum(share_pct) into total from public.kr_payment_rules where term_id=old.term_id;
  if total is not null and total<>100 then raise exception 'KR_PAYMENT_SHARE_NOT_100' using errcode='23514';end if;
 end if;
 return null;
end $$;
revoke all on function approval_private.check_kr_payment_share() from public,anon,authenticated;
create constraint trigger check_kr_payment_share after insert or update or delete on public.kr_payment_rules
 deferrable initially deferred for each row execute function approval_private.check_kr_payment_share();

-- 앞뒤 공백을 지우고 수정 시각을 남긴다(제약 검사 전에 실행).
create function approval_private.touch_kr_terms_row() returns trigger language plpgsql set search_path='' as $$
declare k text; v text; normalized jsonb := '{}';
begin
 if tg_table_name='kr_trade_terms' then
  foreach k in array array['sales_basis','close_cycle','invoice_issue_type','invoice_due_rule','discount_share','return_terms','verified_by','evidence_url','note'] loop
   v:=to_jsonb(new)->>k;
   if v is not null then normalized:=normalized||jsonb_build_object(k,btrim(v));end if;
  end loop;
  new:=jsonb_populate_record(new,normalized);
 elsif tg_table_name='kr_payment_rules' then
  new.base:=btrim(new.base);
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $$;
revoke all on function approval_private.touch_kr_terms_row() from public,anon,authenticated;

do $setup$
declare t text;
begin
 foreach t in array array['kr_contract_scopes','kr_trade_terms','kr_payment_rules'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select approval_private.can_read_kr_channels()))',t||'_company_read',t);
  execute format('create trigger require_change_approval before insert or update or delete on public.%I for each row execute function approval_private.require_approval()',t);
  execute format('create trigger require_approval_truncate before truncate on public.%I for each statement execute function approval_private.require_approval()',t);
  execute format('create trigger touch_kr_terms_row before insert or update on public.%I for each row execute function approval_private.touch_kr_terms_row()',t);
 end loop;
end $setup$;

-- Extend exactly the inspected installed allowlist. Preserve all deployed function logic.
do $patch$
declare definition text; marker text := $m$'kr_groupbuys','kr_groupbuy_products','kr_groupbuy_gifts','kr_groupbuy_sources') or a is null$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(marker in definition)=0 or length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval allowlist changed; review installed definition before applying kr_terms.';
 end if;
 execute replace(definition,marker,$m$'kr_groupbuys','kr_groupbuy_products','kr_groupbuy_gifts','kr_groupbuy_sources','kr_contract_scopes','kr_trade_terms','kr_payment_rules') or a is null$m$);
end $patch$;
notify pgrst,'reload schema';
commit;
