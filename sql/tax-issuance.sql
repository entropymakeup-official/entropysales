-- 세금계산서(클로브 매출)·구매확인서(uTradeHub) 발급내역을 승인 요청으로 넣을 수 있게 한다.
-- 설치된 승인 함수가 예상과 다르면 아무것도 바꾸지 않고 멈춘다.
begin;
create table if not exists public.purchase_confirmations(
 doc_number text primary key check (length(btrim(doc_number)) between 1 and 60),
 customer_id uuid not null references public.customers(id),
 buyer_business_number text not null,
 issued_date date not null,
 amount_krw numeric not null,
 qty_text text not null default '' check (length(qty_text)<=60),
 tax_invoice_approval_number text references public.tax_invoice_amounts(approval_number),
 evidence jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now());
alter table public.purchase_confirmations enable row level security;
revoke all on public.purchase_confirmations from public,anon,authenticated;
grant select on public.purchase_confirmations to authenticated;
drop policy if exists purchase_confirmations_read on public.purchase_confirmations;
create policy purchase_confirmations_read on public.purchase_confirmations for select to authenticated using (true);
drop trigger if exists require_change_approval on public.purchase_confirmations;
create trigger require_change_approval before insert or update or delete on public.purchase_confirmations for each row execute function approval_private.require_approval();
drop trigger if exists require_approval_truncate on public.purchase_confirmations;
create trigger require_approval_truncate before truncate on public.purchase_confirmations for each statement execute function approval_private.require_approval();
do $patch$
declare definition text;
 allow_marker text := $m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices') or a is null$m$;
 old_block text := $m$  if t='tax_invoice_amounts' then
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
  end if;$m$;
 new_block text := $m$  if t='tax_invoice_amounts' then
   if a='insert' then
    if jsonb_typeof(op->'values') is distinct from 'object'
     or coalesce(op->'values'->>'approval_number','')='' or coalesce(op->'values'->>'written_date','')='' or coalesce(op->'values'->>'issued_date','')=''
     or coalesce(op->'values'->>'record_kind','') not in ('original','correction') or op->'values'->>'currency' is distinct from 'KRW'
     or coalesce(jsonb_typeof(op->'values'->'supply_amount'),'')<>'number' or coalesce(jsonb_typeof(op->'values'->'vat_amount'),'')<>'number' or coalesce(jsonb_typeof(op->'values'->'gross_amount'),'')<>'number'
     or (op->'values'->>'supply_amount')::numeric+(op->'values'->>'vat_amount')::numeric<>(op->'values'->>'gross_amount')::numeric then
     raise exception 'TAX_INVOICE_AMOUNT_INSERT_INVALID: 계산서 승인번호·날짜·구분·금액을 확인해야 합니다.';end if;
    if not exists(select 1 from public.customers c where c.id=(nullif(op->'values'->>'customer_id',''))::uuid
      and pg_catalog.regexp_replace(coalesce(op->'values'->>'buyer_business_number',''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(op->'values'->>'buyer_business_number','[^0-9]','','g')) then
     raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
   else
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
   end if;
  end if;
  if t='purchase_confirmations' then
   if a='insert' then
    if jsonb_typeof(op->'values') is distinct from 'object' or coalesce(op->'values'->>'doc_number','')='' or coalesce(op->'values'->>'issued_date','')=''
     or coalesce(jsonb_typeof(op->'values'->'amount_krw'),'')<>'number' then
     raise exception 'PURCHASE_CONFIRMATION_INVALID: 구매확인서 번호·발급일·금액을 확인해야 합니다.';end if;
    if not exists(select 1 from public.customers c where c.id=(nullif(op->'values'->>'customer_id',''))::uuid
      and pg_catalog.regexp_replace(coalesce(op->'values'->>'buyer_business_number',''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(op->'values'->>'buyer_business_number','[^0-9]','','g')) then
     raise exception 'PURCHASE_CONFIRMATION_BUYER_MISMATCH: 거래처 사업자번호가 구매확인서 사업자번호와 다릅니다.';end if;
   elsif a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k not in ('customer_id','tax_invoice_approval_number')) then
    raise exception 'PURCHASE_CONFIRMATION_LINK_ONLY: 구매확인서는 거래처·계산서 연결만 바꿀 수 있습니다.';
   end if;
  end if;$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(allow_marker in definition)=0 or length(definition)-length(replace(definition,allow_marker,''))<>length(allow_marker)
  or position(old_block in definition)=0 or length(definition)-length(replace(definition,old_block,''))<>length(old_block)
  or position('purchase_confirmations' in definition)>0 then
  raise exception 'Approval allowlist changed; review installed definition before applying tax issuance edits.';
 end if;
 definition:=replace(definition,allow_marker,$m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices','purchase_confirmations') or a is null$m$);
 definition:=replace(definition,old_block,new_block);
 execute definition;
end $patch$;
notify pgrst,'reload schema';
commit;
