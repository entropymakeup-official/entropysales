-- 국내 B2C 결산 매출 4단계: 월 마감·스냅샷·이전 달 조정(2026-12-16).
-- 설계: docs/superpowers/specs/2026-12-15-kr-b2c-close-revenue-design.md 5절.
-- kr-b2c-close.sql(계산 본체 erp.kr_b2c_close_compute) 다음에 적용한다. 화면 입구 public.get_kr_b2c_close는 여기에만 있다.
--
-- 규칙
--  * 마감·마감 풀기는 대시보드 관리자(본부장)만. 관리자 판정은 승인 기능과 같다(auth.users의 확인된 회사 메일 +
--    서버 관리 raw_app_meta_data.dashboard_admin=true 또는 entropyadmin 계정).
--  * 마감한 달은 마감 때 계산한 줄(스냅샷)을 그대로 돌려준다. 원본이 나중에 바뀌어도 숫자는 안 바뀐다.
--  * 마감 뒤 원본이 바뀐 차이는 그 달 다음의 첫 열린 달에 '이전 달 조정' 줄로 더한다(채널별, 0이 아닌 것만).
--    조정 줄은 get_kr_b2c_close_adjust(열린 달, 마감 달)로 한 달씩 계산한다(로그인 쿼리 8초 제한 때문에 한 번에 계산 1번).
--    그 열린 달을 마감하면 화면이 방금 계산한 값으로 조정 줄을 스냅샷에 넣고, 조정한 달의 기준값(recognized)을 올린다.
--  * 지난 달만 마감할 수 있다(이번 달·앞으로의 달은 안 됨).
--  * 마감 풀기는 사유 필수, 그 뒤 달이 마감돼 있으면 안 된다(조정이 두 번 잡히지 않게). 풀면 그 달이 올렸던
--    기준값을 되돌린다. 마감·풀기는 모두 기록에 남는다.

create table if not exists erp.kr_b2c_close_months(
 month text primary key check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 closed_by text not null,
 closed_at timestamptz not null default now(),
 note text,
 snapshot jsonb not null,      -- 마감 때 화면에 보이던 결과(조정 줄 포함)
 recognized jsonb not null,    -- 이 달 자체 계산값(조정 비교 기준). 다음 달 마감 때 지금 값으로 올라간다
 adjusted jsonb not null default '{}'::jsonb  -- 이 달 마감으로 기준값을 올린 달 → 올리기 전 기준값(풀 때 되돌림)
);
create table if not exists erp.kr_b2c_close_log(
 id bigserial primary key,
 month text not null,
 action text not null check (action in ('close','reopen')),
 actor text not null,
 acted_at timestamptz not null default now(),
 note text,
 snapshot jsonb
);
alter table erp.kr_b2c_close_months enable row level security;
alter table erp.kr_b2c_close_log enable row level security;
revoke all on erp.kr_b2c_close_months, erp.kr_b2c_close_log from public, anon, authenticated;

-- 로그인한 사람(확인된 회사 메일)과 관리자 여부. 회사 계정이 아니면 null.
create or replace function erp.kr_b2c_close_actor() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('email',lower(u.email),'is_admin',
   lower(u.email)='entropyadmin@entropy.internal' or coalesce(u.raw_app_meta_data->'dashboard_admin'='true'::jsonb,false))
 from auth.users u
 where u.id=auth.uid() and u.email_confirmed_at is not null
  and (split_part(lower(u.email),'@',2)='entropymakeup.com' or lower(u.email)='entropyadmin@entropy.internal');
$$;
revoke all on function erp.kr_b2c_close_actor() from public, anon, authenticated;

-- 열린 달 p_month가 조정을 받을 마감 달 목록: p_month 앞의 마감 달 중 그 사이에 열린 달이 없는 것.
create or replace function erp.kr_b2c_close_targets(p_month text) returns text[]
language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(k.month order by k.month),'{}') from erp.kr_b2c_close_months k
 where k.month<p_month and not exists(
  select 1 from generate_series((k.month||'-01')::date+interval '1 month',(p_month||'-01')::date-interval '1 month',interval '1 month') g
  where not exists(select 1 from erp.kr_b2c_close_months z where z.month=to_char(g,'YYYY-MM')));
$$;
revoke all on function erp.kr_b2c_close_targets(text) from public, anon, authenticated;

-- 마감 달의 지금 계산값 캐시. 조정 줄을 볼 때 채우고, 다음 달을 마감할 때 이 값으로 조정·기준값을 고정한다
-- (한 번 부를 때 계산 1번만 하려고. 로그인 사용자 쿼리는 8초 제한).
create table if not exists erp.kr_b2c_close_live(
 month text primary key references erp.kr_b2c_close_months(month) on delete cascade,
 result jsonb not null,
 computed_at timestamptz not null default now()
);
alter table erp.kr_b2c_close_live enable row level security;
revoke all on erp.kr_b2c_close_live from public, anon, authenticated;

-- 조정 줄: 지금 값(live) − 기준값(recognized), 채널별, 0이 아닌 것만.
create or replace function erp.kr_b2c_close_diff(p_from text, live jsonb, recognized jsonb) returns jsonb
language sql immutable set search_path='' as $$
 with l as (select r from jsonb_array_elements(live->'rows') r),
  o as (select r from jsonb_array_elements(recognized->'rows') r),
  d as (
   select coalesce(l.r,o.r) b,
    coalesce((l.r->>'product')::numeric,0)-coalesce((o.r->>'product')::numeric,0) product,
    coalesce((l.r->>'discount')::numeric,0)-coalesce((o.r->>'discount')::numeric,0) discount,
    coalesce((l.r->>'points')::numeric,0)-coalesce((o.r->>'points')::numeric,0) points,
    coalesce((l.r->>'shipping')::numeric,0)-coalesce((o.r->>'shipping')::numeric,0) shipping,
    coalesce((l.r->>'returns')::numeric,0)-coalesce((o.r->>'returns')::numeric,0) returns,
    coalesce((l.r->>'total')::numeric,0)-coalesce((o.r->>'total')::numeric,0) total,
    coalesce((l.r->>'supply')::numeric,0)-coalesce((o.r->>'supply')::numeric,0) supply
   from l full join o on l.r->>'channel'=o.r->>'channel'
  )
 select coalesce(jsonb_agg(jsonb_build_object(
   'group','이전 달 조정','channel',d.b->>'channel','name',(d.b->>'name')||' ('||p_from||' 조정)','adjust_month',p_from,
   'product',d.product,'discount',d.discount,'points',d.points,'shipping',d.shipping,'returns',d.returns,'total',d.total,'supply',d.supply,
   'status','조정','st_shipping','해당 없음','st_returns','해당 없음','lines',0,'provisional',0) order by d.b->>'channel'),'[]'::jsonb)
 from d where d.product<>0 or d.discount<>0 or d.points<>0 or d.shipping<>0 or d.returns<>0 or d.total<>0 or d.supply<>0;
$$;
revoke all on function erp.kr_b2c_close_diff(text,jsonb,jsonb) from public, anon, authenticated;

create or replace function erp.kr_b2c_close_check_reader() returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(
  split_part(auth.jwt()->>'email','@',2)='entropymakeup.com'
  or auth.jwt()->>'email'='entropyadmin@entropy.internal',false
 ) then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
end $$;
revoke all on function erp.kr_b2c_close_check_reader() from public, anon, authenticated;

-- 화면 입구. 마감 달은 스냅샷, 열린 달은 그 달 계산값 + 조정을 받을 마감 달 목록(adjust_from).
-- 조정 줄은 get_kr_b2c_close_adjust(월, 마감 달)로 한 달씩 따로 부른다.
create or replace function public.get_kr_b2c_close(p_month text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare k erp.kr_b2c_close_months%rowtype; who jsonb; result jsonb; logs jsonb;
begin
 perform erp.kr_b2c_close_check_reader();
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 who:=erp.kr_b2c_close_actor();
 select coalesce(jsonb_agg(jsonb_build_object('action',g.action,'actor',g.actor,'at',g.acted_at,'note',g.note) order by g.id desc),'[]'::jsonb)
 into logs from (select * from erp.kr_b2c_close_log where month=p_month order by id desc limit 20) g;
 select * into k from erp.kr_b2c_close_months where month=p_month;
 if found then
  result:=k.snapshot||jsonb_build_object('adjust_from','[]'::jsonb,'close',jsonb_build_object('status','closed','closed_by',k.closed_by,'closed_at',k.closed_at,'note',k.note));
 else
  result:=erp.kr_b2c_close_compute(p_month)||jsonb_build_object('adjust_from',to_jsonb(erp.kr_b2c_close_targets(p_month)),'close',jsonb_build_object('status','open'));
 end if;
 return result||jsonb_build_object('is_admin',coalesce((who->>'is_admin')::boolean,false),'log',logs);
end $$;
revoke all on function public.get_kr_b2c_close(text) from public, anon, authenticated;
grant execute on function public.get_kr_b2c_close(text) to authenticated;

-- 열린 달 p_month에 붙일, 마감 달 p_from의 조정 줄(계산 1번). 지금 값을 캐시에 남긴다.
create or replace function public.get_kr_b2c_close_adjust(p_month text, p_from text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare live jsonb; rec jsonb;
begin
 perform erp.kr_b2c_close_check_reader();
 if p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' or p_from !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 if exists(select 1 from erp.kr_b2c_close_months where month=p_month) or not (p_from = any(erp.kr_b2c_close_targets(p_month))) then raise exception 'NOT_ADJUST_TARGET'; end if;
 select recognized into rec from erp.kr_b2c_close_months where month=p_from;
 live:=erp.kr_b2c_close_compute(p_from);
 insert into erp.kr_b2c_close_live(month,result,computed_at) values(p_from,live,now())
 on conflict (month) do update set result=excluded.result,computed_at=excluded.computed_at;
 return jsonb_build_object('month',p_month,'from',p_from,'rows',erp.kr_b2c_close_diff(p_from,live,rec));
end $$;
revoke all on function public.get_kr_b2c_close_adjust(text,text) from public, anon, authenticated;
grant execute on function public.get_kr_b2c_close_adjust(text,text) to authenticated;

create or replace function public.close_kr_b2c_month(p_month text, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare who jsonb; base jsonb; adj jsonb:='[]'::jsonb; prev jsonb:='{}'::jsonb; c text; lv erp.kr_b2c_close_live%rowtype; this_month text;
begin
 who:=erp.kr_b2c_close_actor();
 if who is null then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
 if not (who->>'is_admin')::boolean then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 this_month:=to_char(now() at time zone 'Asia/Seoul','YYYY-MM');
 if p_month>=this_month then raise exception 'MONTH_NOT_ENDED'; end if;
 if length(coalesce(p_note,''))>500 then raise exception 'NOTE_TOO_LONG'; end if;
 lock table erp.kr_b2c_close_months in exclusive mode;
 if exists(select 1 from erp.kr_b2c_close_months where month=p_month) then raise exception 'ALREADY_CLOSED'; end if;
 -- 조정은 화면이 방금(30분 안) 계산해 둔 값으로 고정한다. 없거나 오래됐으면 화면에서 다시 불러야 한다.
 foreach c in array erp.kr_b2c_close_targets(p_month) loop
  select * into lv from erp.kr_b2c_close_live where month=c and computed_at>now()-interval '30 minutes';
  if not found then raise exception 'ADJUST_STALE'; end if;
  select prev||jsonb_build_object(c,m.recognized),adj||erp.kr_b2c_close_diff(c,lv.result,m.recognized)
   into prev,adj from erp.kr_b2c_close_months m where m.month=c;
  update erp.kr_b2c_close_months set recognized=lv.result where month=c;
 end loop;
 base:=erp.kr_b2c_close_compute(p_month);
 insert into erp.kr_b2c_close_months(month,closed_by,note,snapshot,recognized,adjusted)
 values(p_month,who->>'email',nullif(btrim(coalesce(p_note,'')),''),
  base||jsonb_build_object('rows',(base->'rows')||adj,'adjusted_from',to_jsonb(erp.kr_b2c_close_targets(p_month))),base,prev);
 insert into erp.kr_b2c_close_log(month,action,actor,note) values(p_month,'close',who->>'email',nullif(btrim(coalesce(p_note,'')),''));
 return jsonb_build_object('month',p_month,'status','closed');
end $$;
revoke all on function public.close_kr_b2c_month(text,text) from public, anon, authenticated;
grant execute on function public.close_kr_b2c_month(text,text) to authenticated;

create or replace function public.reopen_kr_b2c_month(p_month text, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare who jsonb; k erp.kr_b2c_close_months%rowtype; c text;
begin
 who:=erp.kr_b2c_close_actor();
 if who is null then raise exception 'Unauthorized dashboard user' using errcode='42501'; end if;
 if not (who->>'is_admin')::boolean then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
 if p_month is null or p_month !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID_MONTH'; end if;
 if length(btrim(coalesce(p_reason,''))) not between 1 and 500 then raise exception 'REASON_REQUIRED'; end if;
 lock table erp.kr_b2c_close_months in exclusive mode;
 select * into k from erp.kr_b2c_close_months where month=p_month;
 if not found then raise exception 'NOT_CLOSED'; end if;
 if exists(select 1 from erp.kr_b2c_close_months where month>p_month) then raise exception 'LATER_MONTH_CLOSED'; end if;
 for c in select jsonb_object_keys(k.adjusted) loop
  update erp.kr_b2c_close_months set recognized=k.adjusted->c where month=c;
 end loop;
 insert into erp.kr_b2c_close_log(month,action,actor,note,snapshot) values(p_month,'reopen',who->>'email',btrim(p_reason),k.snapshot);
 delete from erp.kr_b2c_close_months where month=p_month;
 return jsonb_build_object('month',p_month,'status','open');
end $$;
revoke all on function public.reopen_kr_b2c_month(text,text) from public, anon, authenticated;
grant execute on function public.reopen_kr_b2c_month(text,text) to authenticated;
