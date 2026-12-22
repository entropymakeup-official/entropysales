-- 국내 영업관리 3단계: 월 장부 (KR-SALES.md, docs/superpowers/specs/2026-12-22-kr-ledgers-design.md).
-- Install after kr-terms.sql (approval allowlist marker). Additive only.
-- Writes: change requests only, except three definer paths (auto create, close/reopen, migration load/rollback)
-- that mark the transaction in approval_private.kr_ledger_system_tx. No real amounts in this repo.
begin;
lock table approval_private.requests in share row exclusive mode;

create table approval_private.kr_ledger_system_tx(transaction_id bigint primary key);
alter table approval_private.kr_ledger_system_tx enable row level security;
revoke all on approval_private.kr_ledger_system_tx from public,anon,authenticated;

create function approval_private.kr_ledger_system() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from approval_private.kr_ledger_system_tx where transaction_id=txid_current());
$$;
revoke all on function approval_private.kr_ledger_system() from public,anon,authenticated;

-- ─── 장부 항목 기준표 ───
create table public.kr_line_types (
 settle_model text not null check(settle_model in ('위탁','판매분매입','특약매입','사입')),
 line_code text not null check(line_code ~ '^[A-Z_]{2,20}$'),
 label text not null check(length(label) between 1 and 100),
 settle_sign smallint not null check(settle_sign in (-1,0,1)),
 invoice_sign smallint not null check(invoice_sign in (-1,0,1)),
 pay_sign smallint not null check(pay_sign in (-1,0,1)),
 sort_order integer not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(settle_model,line_code)
);
insert into public.kr_line_types(settle_model,line_code,label,settle_sign,invoice_sign,pay_sign,sort_order) values
 ('위탁','SALE','판매',1,0,1,10),('위탁','DISCOUNT','우리 부담 할인',-1,0,-1,20),('위탁','FEE','판매수수료',-1,1,-1,30),
 ('위탁','FEE_CUT','수수료 차감(플랫폼 부담 할인)',0,-1,0,40),('위탁','DEDUCT','기타 공제(물류비, 광고비 등)',-1,1,-1,50),
 ('위탁','ADD','가산(배송비, 지원금 등)',1,0,1,60),('위탁','EXTRA','정산 밖 별도 청구',0,1,0,70),('위탁','OFFSET','상계',0,0,-1,80),
 ('판매분매입','SALE','판매',1,1,1,10),('판매분매입','MARGIN','채널 마진',-1,-1,-1,20),('판매분매입','OFFSET','상계',0,0,-1,80),
 ('특약매입','SALE_REF','매장 판매액(참고)',0,0,0,10),('특약매입','SUPPLY','입고 매입가',1,1,1,20),('특약매입','RETURN','반품',-1,-1,-1,30),
 ('특약매입','COST_ADJ','할인 원가조정',-1,-1,-1,40),('특약매입','NET','정산 합계(세부 미확인)',1,1,1,50),('특약매입','OFFSET','상계',0,0,-1,80),
 ('사입','SUPPLY','납품',1,1,1,10),('사입','RETURN','반품',-1,-1,-1,20),('사입','PREORDER','선발주 상계',-1,-1,-1,30),
 ('사입','OFFSET','집기비 등 입금 상계',0,0,-1,40),('사입','SUPPORT','지원금 공제',0,0,-1,50),('사입','NET','정산 합계(세부 미확인)',1,1,1,60);

-- ─── 월 장부 ───
create table public.kr_ledgers (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 month text not null check(month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 term_id uuid references public.kr_trade_terms(id) on delete restrict,
 close_scope text not null default '대상' check(close_scope in ('대상','제외')),
 scope_note text not null default '',
 sales_basis text not null default '', sales_note text not null default '', deduct_note text not null default '',
 invoice_basis text not null default '',
 settle_amount numeric(14,0),
 settle_status text not null default '미확인' check(settle_status in ('미확인','확인')),
 settle_note text not null default '',
 ref_sales_amount numeric(14,0), ref_diff_note text not null default '',
 diff_note text not null default '',
 invoice_required boolean not null default true, deposit_required boolean not null default true,
 invoice_exempt_note text not null default '', deposit_exempt_note text not null default '',
 handover_needed boolean not null default false, handover_note text not null default '',
 closed_at timestamptz, closed_by text not null default '',
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_ledgers_unique unique(channel_id,month),
 constraint kr_ledgers_scope_note check(close_scope='대상' or scope_note<>''),
 constraint kr_ledgers_invoice_exempt check(invoice_required or invoice_exempt_note<>''),
 constraint kr_ledgers_deposit_exempt check(deposit_required or deposit_exempt_note<>''),
 constraint kr_ledgers_handover check(not handover_needed or handover_note<>''),
 constraint kr_ledgers_lengths check(length(scope_note)<=500 and length(sales_basis)<=500 and length(sales_note)<=4000 and length(deduct_note)<=4000
  and length(invoice_basis)<=500 and length(settle_note)<=4000 and length(ref_diff_note)<=2000 and length(diff_note)<=2000
  and length(invoice_exempt_note)<=500 and length(deposit_exempt_note)<=500 and length(handover_note)<=2000)
);
create index kr_ledgers_month on public.kr_ledgers(month);

-- ─── 상계·보증금 ───
create table public.kr_offsets (
 id uuid primary key default gen_random_uuid(),
 channel_id uuid not null references public.kr_channels(id) on delete restrict,
 offset_type text not null check(offset_type in ('음수 정산','보증금','선발주','집기비','기타')),
 direction text not null check(direction in ('차감','수령')),
 occurred_on date not null,
 original_amount numeric(14,0) not null check(original_amount>0),
 source_ledger_id uuid references public.kr_ledgers(id) on delete restrict,
 agreed_note text not null default '' check(length(agreed_note)<=2000),
 closed_on date,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- ─── 세부 항목 ───
create table public.kr_ledger_lines (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 settle_model text not null,
 line_code text not null,
 store_id uuid references public.kr_stores(id) on delete restrict,
 item_name text not null default '' check(length(item_name)<=200),
 amount numeric(14,0),
 offset_id uuid references public.kr_offsets(id) on delete restrict,
 invoice_id uuid references public.invoices(id) on delete restrict,
 source text not null default '직접 입력' check(source in ('직접 입력','정산서','인보이스','마감표 이관')),
 note text not null default '' check(length(note)<=2000),
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(settle_model,line_code) references public.kr_line_types(settle_model,line_code) on delete restrict
);
create index kr_ledger_lines_ledger on public.kr_ledger_lines(ledger_id);

-- ─── 계산서 확인(3단계 기본 칸. 승인번호 칸은 4단계) ───
create table public.kr_ledger_invoices (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 direction text not null check(direction in ('매출','매입')),
 status text not null default '예정' check(status in ('예정','기안중','완료')),
 planned_amount numeric(14,0),
 due_date date,
 allocated_amount numeric(14,0),
 no_approval_reason text not null default '' check(length(no_approval_reason)<=200),
 note text not null default '' check(length(note)<=2000),
 migration_batch text not null default '' check(migration_batch ~ '^[A-Za-z0-9_-]{0,40}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 constraint kr_ledger_invoices_done check(status<>'완료' or no_approval_reason<>'')
);
create index kr_ledger_invoices_ledger on public.kr_ledger_invoices(ledger_id);

-- ─── 근거 파일 ───
create table public.kr_ledger_files (
 id uuid primary key default gen_random_uuid(),
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 step text not null check(step in ('판매','정산','계산서','입금','기타')),
 file_name text not null check(length(file_name) between 1 and 300),
 file_url text not null check(length(file_url)<=500 and file_url ~* '^https?://[^[:space:]]+$'),
 captured_on date,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

-- ─── 마감 기록(함수만 쓴다) ───
create table public.kr_ledger_logs (
 id bigint generated always as identity primary key,
 ledger_id uuid not null references public.kr_ledgers(id) on delete cascade,
 action text not null check(action in ('생성','마감','해제')),
 actor text not null,
 acted_at timestamptz not null default now(),
 reason text not null default '',
 snapshot jsonb not null default '{}'
);
create index kr_ledger_logs_ledger on public.kr_ledger_logs(ledger_id,id);

-- 승인 적용 중이거나 시스템 경로일 때만 쓴다.
create function approval_private.require_kr_ledger_write() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='TRUNCATE' then raise exception 'APPROVAL_REQUIRED: 일괄 비우기는 허용되지 않습니다.' using errcode='42501';end if;
 if not (approval_private.kr_ledger_system()
   or exists(select 1 from approval_private.apply_context where transaction_id=txid_current() and actor_id=auth.uid())) then
  raise exception 'APPROVAL_REQUIRED: 변경 요청 후 관리자 페이지에서 승인해 주세요.' using errcode='42501';
 end if;
 if TG_OP='DELETE' then return old; else return new; end if;
end $$;
revoke all on function approval_private.require_kr_ledger_write() from public,anon,authenticated;

-- 항목의 거래 방식 = 장부 채널의 거래 방식. 점포는 같은 채널의 점포.
create function approval_private.check_kr_ledger_row() returns trigger language plpgsql set search_path='' as $$
declare ch uuid; model text;
begin
 select l.channel_id,c.settle_model into ch,model from public.kr_ledgers l join public.kr_channels c on c.id=l.channel_id where l.id=new.ledger_id;
 if new.settle_model is distinct from model then raise exception 'KR_LINE_MODEL_MISMATCH' using errcode='23514';end if;
 if new.store_id is not null and not exists(select 1 from public.kr_stores s where s.id=new.store_id and s.channel_id=ch) then
  raise exception 'KR_LEDGER_STORE_MISMATCH' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function approval_private.check_kr_ledger_row() from public,anon,authenticated;
create trigger check_kr_ledger_row before insert or update on public.kr_ledger_lines for each row execute function approval_private.check_kr_ledger_row();

create function approval_private.touch_kr_ledger_row() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=clock_timestamp(); return new; end $$;
revoke all on function approval_private.touch_kr_ledger_row() from public,anon,authenticated;

do $setup$
declare t text;
begin
 foreach t in array array['kr_line_types','kr_ledgers','kr_ledger_lines','kr_ledger_invoices','kr_offsets','kr_ledger_files','kr_ledger_logs'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy %I on public.%I for select to authenticated using ((select approval_private.can_read_kr_channels()))',t||'_company_read',t);
  execute format('create trigger require_change_approval before insert or update or delete on public.%I for each row execute function approval_private.require_kr_ledger_write()',t);
  execute format('create trigger require_approval_truncate before truncate on public.%I for each statement execute function approval_private.require_kr_ledger_write()',t);
  if t<>'kr_ledger_logs' then
   execute format('create trigger touch_kr_ledger_row before insert or update on public.%I for each row execute function approval_private.touch_kr_ledger_row()',t);
  end if;
 end loop;
end $setup$;

-- ─── 계산 ───
create function approval_private.kr_ledger_calc(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 with s as (
  select sum(l.amount*t.settle_sign) settle,sum(l.amount*t.invoice_sign) invoice,sum(l.amount*t.pay_sign) pay,
   coalesce(bool_or(l.amount is null),false) unknown,count(l.id) n
  from public.kr_ledger_lines l join public.kr_line_types t on t.settle_model=l.settle_model and t.line_code=l.line_code
  where l.ledger_id=p_id)
 select jsonb_build_object('settle',coalesce(s.settle,0),'invoice',coalesce(s.invoice,0),'pay',coalesce(s.pay,0),'unknown',s.unknown,'line_count',s.n,
  'diff',case when s.unknown or g.settle_amount is null then null else coalesce(s.settle,0)-g.settle_amount end)
 from s cross join public.kr_ledgers g where g.id=p_id;
$$;
revoke all on function approval_private.kr_ledger_calc(uuid) from public,anon,authenticated;

create function approval_private.kr_ledger_actor() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('email',lower(u.email),'is_admin',
   lower(u.email)='entropyadmin@entropy.internal' or coalesce(u.raw_app_meta_data->'dashboard_admin'='true'::jsonb,false))
 from auth.users u
 where u.id=auth.uid() and u.email_confirmed_at is not null
  and (split_part(lower(u.email),'@',2)='entropymakeup.com' or lower(u.email)='entropyadmin@entropy.internal');
$$;
revoke all on function approval_private.kr_ledger_actor() from public,anon,authenticated;

create function public.kr_ledger_is_admin() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false);
$$;
revoke all on function public.kr_ledger_is_admin() from public,anon,authenticated;
grant execute on function public.kr_ledger_is_admin() to authenticated;

create function approval_private.kr_ledger_snapshot(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('ledger',to_jsonb(g),'calc',approval_private.kr_ledger_calc(p_id),
  'lines',coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at,l.id) from public.kr_ledger_lines l where l.ledger_id=p_id),'[]'),
  'invoices',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at,i.id) from public.kr_ledger_invoices i where i.ledger_id=p_id),'[]'))
 from public.kr_ledgers g where g.id=p_id;
$$;
revoke all on function approval_private.kr_ledger_snapshot(uuid) from public,anon,authenticated;

-- 마감된 장부의 장부 칸·항목·계산서 확인은 시스템 경로가 아니면 바꿀 수 없다.
create function approval_private.check_kr_ledger_lock() returns trigger language plpgsql security definer set search_path='' as $$
declare lid uuid; closed timestamptz;
begin
 if approval_private.kr_ledger_system() then if TG_OP='DELETE' then return old; else return new; end if; end if;
 if tg_table_name='kr_ledgers' then
  if TG_OP<>'INSERT' and old.closed_at is not null then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
  if TG_OP<>'DELETE' and (new.closed_at is not null or new.closed_by<>'') then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
 else
  foreach lid in array array[case when TG_OP<>'INSERT' then old.ledger_id end, case when TG_OP<>'DELETE' then new.ledger_id end] loop
   if lid is not null then
    select g.closed_at into closed from public.kr_ledgers g where g.id=lid;
    if closed is not null then raise exception 'KR_LEDGER_CLOSED' using errcode='42501'; end if;
   end if;
  end loop;
 end if;
 if TG_OP='DELETE' then return old; else return new; end if;
end $$;
revoke all on function approval_private.check_kr_ledger_lock() from public,anon,authenticated;
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledgers for each row execute function approval_private.check_kr_ledger_lock();
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledger_lines for each row execute function approval_private.check_kr_ledger_lock();
create trigger check_kr_ledger_lock before insert or update or delete on public.kr_ledger_invoices for each row execute function approval_private.check_kr_ledger_lock();

create function approval_private.kr_ledger_log(p_id uuid,p_action text,p_actor text,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.kr_ledger_logs;
begin
 insert into public.kr_ledger_logs(ledger_id,action,actor,reason,snapshot)
 values(p_id,p_action,p_actor,coalesce(p_reason,''),approval_private.kr_ledger_snapshot(p_id)) returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function approval_private.kr_ledger_log(uuid,text,text,text) from public,anon,authenticated;

create function public.close_kr_ledger(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare who jsonb:=approval_private.kr_ledger_actor(); g public.kr_ledgers; c jsonb; result jsonb;
begin
 if not coalesce((who->>'is_admin')::boolean,false) then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 select * into g from public.kr_ledgers where id=p_id for update;
 if not found then raise exception 'KR_LEDGER_NOT_FOUND'; end if;
 if g.closed_at is not null then raise exception 'KR_LEDGER_ALREADY_CLOSED'; end if;
 if g.close_scope<>'대상' then raise exception 'KR_LEDGER_NOT_TARGET'; end if;
 if g.settle_status<>'확인' then raise exception 'KR_LEDGER_SETTLE_UNCONFIRMED'; end if;
 c:=approval_private.kr_ledger_calc(p_id);
 if (c->>'unknown')::boolean and btrim(g.settle_note)='' then raise exception 'KR_LEDGER_UNKNOWN_NOTE'; end if;
 if c->>'diff' is not null and (c->>'diff')::numeric<>0 and btrim(g.diff_note)='' then raise exception 'KR_LEDGER_DIFF_NOTE'; end if;
 if g.invoice_required and (not exists(select 1 from public.kr_ledger_invoices i where i.ledger_id=p_id)
   or exists(select 1 from public.kr_ledger_invoices i where i.ledger_id=p_id and i.status<>'완료')) then
  raise exception 'KR_LEDGER_INVOICE_OPEN';
 end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 update public.kr_ledgers set closed_at=clock_timestamp(),closed_by=who->>'email' where id=p_id;
 result:=approval_private.kr_ledger_log(p_id,'마감',who->>'email','');
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return result;
end $$;
revoke all on function public.close_kr_ledger(uuid) from public,anon,authenticated;
grant execute on function public.close_kr_ledger(uuid) to authenticated;

create function public.reopen_kr_ledger(p_id uuid,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$
declare who jsonb:=approval_private.kr_ledger_actor(); g public.kr_ledgers; result jsonb;
begin
 if not coalesce((who->>'is_admin')::boolean,false) then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 if btrim(coalesce(p_reason,''))='' or length(p_reason)>500 then raise exception 'KR_LEDGER_REOPEN_REASON'; end if;
 select * into g from public.kr_ledgers where id=p_id for update;
 if not found then raise exception 'KR_LEDGER_NOT_FOUND'; end if;
 if g.closed_at is null then raise exception 'KR_LEDGER_NOT_CLOSED'; end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 result:=approval_private.kr_ledger_log(p_id,'해제',who->>'email',btrim(p_reason));
 update public.kr_ledgers set closed_at=null,closed_by='' where id=p_id;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return result;
end $$;
revoke all on function public.reopen_kr_ledger(uuid,text) from public,anon,authenticated;
grant execute on function public.reopen_kr_ledger(uuid,text) to authenticated;

create function public.create_kr_ledgers(p_month text) returns integer language plpgsql security definer set search_path='' as $$
declare first_day date; last_day date; made integer:=0; r record; prev public.kr_ledgers; new_id uuid;
begin
 if auth.uid() is not null and not coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false) then
  raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501';
 end if;
 if auth.uid() is null and session_user in ('authenticator','anon','authenticated') then raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501'; end if;
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 first_day:=(p_month||'-01')::date; last_day:=(first_day+interval '1 month'-interval '1 day')::date;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 for r in select c.* from public.kr_channels c
   where c.status='운영' and c.close_scope='대상'
    and (c.opened_on is null or c.opened_on<=last_day) and (c.closed_on is null or c.closed_on>=first_day)
    and not exists(select 1 from public.kr_ledgers g where g.channel_id=c.id and g.month=p_month)
 loop
  select * into prev from public.kr_ledgers g where g.channel_id=r.id and g.month<p_month order by g.month desc limit 1;
  insert into public.kr_ledgers(channel_id,month,term_id,close_scope,scope_note,sales_basis,invoice_basis)
  values(r.id,p_month,
   (select t.id from public.kr_trade_terms t where t.channel_id=r.id and t.store_id is null and t.effective_from<=last_day
     and (t.effective_to is null or t.effective_to>=first_day) order by t.effective_from desc limit 1),
   r.close_scope,coalesce(r.scope_note,''),coalesce(prev.sales_basis,''),coalesce(prev.invoice_basis,''))
  returning id into new_id;
  perform approval_private.kr_ledger_log(new_id,'생성',coalesce(approval_private.kr_ledger_actor()->>'email','자동 생성'),'');
  made:=made+1;
 end loop;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return made;
end $$;
revoke all on function public.create_kr_ledgers(text) from public,anon,authenticated;
grant execute on function public.create_kr_ledgers(text) to authenticated;

create function public.rollback_kr_ledger_migration(p_batch text) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if not coalesce((approval_private.kr_ledger_actor()->>'is_admin')::boolean,false) and (auth.uid() is not null or session_user in ('authenticator','anon','authenticated')) then
  raise exception 'KR_LEDGER_NOT_ADMIN' using errcode='42501';
 end if;
 if p_batch is null or p_batch !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'INVALID_BATCH'; end if;
 insert into approval_private.kr_ledger_system_tx values(txid_current()) on conflict do nothing;
 delete from public.kr_ledger_lines where migration_batch=p_batch;
 delete from public.kr_ledger_invoices where migration_batch=p_batch;
 delete from public.kr_ledgers where migration_batch=p_batch;
 get diagnostics n=row_count;
 delete from approval_private.kr_ledger_system_tx where transaction_id=txid_current();
 return n;
end $$;
revoke all on function public.rollback_kr_ledger_migration(text) from public,anon,authenticated;
grant execute on function public.rollback_kr_ledger_migration(text) to authenticated;

do $cron$ begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname='kr-ledgers-monthly';
  perform cron.schedule('kr-ledgers-monthly','10 15 * * *',
   $c$select public.create_kr_ledgers(to_char((now() at time zone 'Asia/Seoul')-interval '1 month','YYYY-MM'))$c$);
 end if;
end $cron$;

do $patch$
declare definition text; marker text := $m$'kr_contract_scopes','kr_trade_terms','kr_payment_rules') or a is null$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(marker in definition)=0 or length(definition)-length(replace(definition,marker,''))<>length(marker) then
  raise exception 'Approval allowlist changed; review installed definition before applying kr_ledgers.';
 end if;
 execute replace(definition,marker,$m$'kr_contract_scopes','kr_trade_terms','kr_payment_rules','kr_line_types','kr_ledgers','kr_ledger_lines','kr_ledger_invoices','kr_offsets','kr_ledger_files') or a is null$m$);
end $patch$;
notify pgrst,'reload schema';
commit;
