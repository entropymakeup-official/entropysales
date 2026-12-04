-- Install after invoice-number-allocation.sql and request-revisions.sql (CEO decision 2026-12-05).
-- 1) New automatic invoice numbers become [customer code]-[order date yyyymmdd]-[NN] (NN from 01, always present),
--    assigned by the server. Existing numbers are never renamed.
-- 2) One-off, idempotent: customers.code gets the ISO country prefix (UK, ME, GL are house rules) in the same transaction.
--    Aborts (nothing changed) if a customer with a code has a country outside the mapping.
-- Direct UPDATE is blocked by the require_change_approval trigger, so only that trigger is disabled for the update and re-enabled.
begin;
create or replace function approval_private.allocate_invoice_numbers(p_operations jsonb,p_exclude_id uuid default null)
returns jsonb language plpgsql set search_path='' as $$
declare op jsonb; result jsonb:='[]'; used text[]; candidate text; base text; code text; n bigint; unchanged boolean;
begin
 if p_operations is null or jsonb_typeof(p_operations)<>'array' or jsonb_array_length(p_operations) not between 1 and 1000 or octet_length(p_operations::text)>5242880 then raise exception 'INVALID_OPERATIONS';end if;
 -- Same lock as submit/review: the reservation and its request commit together.
 perform pg_catalog.pg_advisory_xact_lock(72411903001);
 select coalesce(array_agg(no),array[]::text[]) into used from (
  select i.no from public.invoices i
  union
  select case when o->>'action'='invoice' then o->'invoice'->>'no' else o->'values'->>'no' end
  from approval_private.requests r cross join lateral jsonb_array_elements(r.operations) o
  where r.status='pending' and (p_exclude_id is null or r.id<>p_exclude_id)
   and (o->>'action'='invoice' or (o->>'table'='invoices' and o->>'action' in ('insert','update')))
 ) reserved where no is not null;
 -- Reserve fixed references first, so batch order cannot let auto allocation
 -- consume a later edit/import's number. Reject edits stealing pending numbers.
 for op in select value from jsonb_array_elements(p_operations) loop
  candidate:=null;unchanged:=false;
  if op->>'action'='invoice' and not coalesce((nullif(op->>'id','') is null and op->'auto_number'='true'::jsonb),false) then
   candidate:=op->'invoice'->>'no';
   unchanged:=nullif(op->>'id','') is not null and candidate=op->'before'->'invoice'->>'no';
  elsif op->>'table'='invoices' and op->>'action' in ('insert','update') then
   candidate:=op->'values'->>'no';
   unchanged:=op->>'action'='update' and candidate=op->'before'->>'no';
  end if;
  if candidate is not null and not coalesce(unchanged,false) then
   if candidate=any(used) then
    raise exception 'INVOICE_NUMBER_CONFLICT: 이미 사용 중이거나 승인 대기 중인 인보이스 번호입니다: %',candidate using errcode='23505';
   end if;
   used:=array_append(used,candidate);
  end if;
 end loop;
 for op in select value from jsonb_array_elements(p_operations) loop
  if op->>'action'='invoice' and nullif(op->>'id','') is null and op->'auto_number'='true'::jsonb then
   candidate:=op->'invoice'->>'no';
   select c.code into code from public.customers c where c.name=op->'invoice'->>'customer' order by c.id limit 1;
   if op->'invoice'->>'order_date' ~ '^\d{4}-\d{2}-\d{2}$' then
    -- Server is authoritative for new automatic numbers: [customer code]-[yyyymmdd]-[NN], smallest free NN>=1.
    -- The client's candidate (even an old-shape one from a cached page) is ignored. Issued numbers are never renamed.
    base:=coalesce(nullif(code,''),'UNK')||'-'||replace(op->'invoice'->>'order_date','-','')||'-';
    n:=1;
    loop
     candidate:=base||case when n<10 then '0'||n::text else n::text end;
     exit when not (candidate=any(used));
     n:=n+1;
    end loop;
    op:=jsonb_set(op,'{invoice,no}',to_jsonb(candidate));
   elsif candidate=any(used) then
    raise exception 'INVOICE_NUMBER_CONFLICT: 이미 사용 중이거나 승인 대기 중인 인보이스 번호입니다: %',candidate using errcode='23505';
   end if;
   if candidate is not null then used:=array_append(used,candidate);end if;
  end if;
  result:=result||jsonb_build_array(op);
 end loop;
 return result;
end $$;
revoke all on function approval_private.allocate_invoice_numbers(jsonb,uuid) from public,anon,authenticated;

create temp table _country_iso(country text primary key,iso text not null) on commit drop;
insert into _country_iso values
 ('united states','US'),('japan','JP'),('russia','RU'),('china','CN'),('canada','CA'),('myanmar','MM'),('hong kong','HK'),
 ('taiwan','TW'),('mexico','MX'),('malaysia','MY'),('singapore','SG'),('vietnam','VN'),('south korea','KR'),
 ('middle east','ME'),('thailand','TH'),('united kingdom','UK'),('cambodia','KH'),('global','GL');
do $$declare bad text;trg boolean;begin
 select string_agg(distinct coalesce(c.country,'(empty)'),', ') into bad from public.customers c
  left join _country_iso m on m.country=lower(btrim(c.country))
  where coalesce(c.code,'')<>'' and c.code !~ '^[A-Z]{2}-' and m.iso is null;
 if bad is not null then raise exception 'CUSTOMER_COUNTRY_UNMAPPED: %',bad;end if;
 trg:=exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.customers'::regclass and tgname='require_change_approval' and not tgisinternal);
 if trg then alter table public.customers disable trigger require_change_approval;end if;
 update public.customers c set code=m.iso||'-'||c.code from _country_iso m
  where m.country=lower(btrim(c.country)) and coalesce(c.code,'')<>'' and c.code !~ '^[A-Z]{2}-';
 if trg then alter table public.customers enable trigger require_change_approval;end if;
end $$;
commit;
