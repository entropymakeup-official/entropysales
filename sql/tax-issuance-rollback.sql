-- tax-issuance.sql의 승인 함수 변경만 되돌린다. purchase_confirmations 표와 자료는 남긴다.
begin;
do $patch$
declare definition text;
 allow_marker text := $m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices','purchase_confirmations') or a is null$m$;
 old_block text := $m$  if t='tax_invoice_amounts' then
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
 new_block text := $m$  if t='tax_invoice_amounts' then
   if a<>'update' or jsonb_typeof(op->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(op->'values') k where k<>'customer_id') then raise exception 'TAX_INVOICE_AMOUNT_CUSTOMER_ONLY: 홈택스 계산서 금액은 거래처 연결만 바꿀 수 있습니다.';end if;
   if not exists(select 1 from public.tax_invoice_amounts x join public.customers c on c.id=(nullif(op->'values'->>'customer_id',''))::uuid
     where x.approval_number=op->'key'->>'approval_number'
      and pg_catalog.regexp_replace(coalesce(x.buyer_business_number,''),'[^0-9]','','g')<>''
      and pg_catalog.regexp_replace(coalesce(c.biz,''),'[^0-9]','','g')=pg_catalog.regexp_replace(x.buyer_business_number,'[^0-9]','','g')) then
    raise exception 'TAX_INVOICE_AMOUNT_BUYER_MISMATCH: 거래처 사업자번호가 계산서 공급받는자 사업자번호와 다릅니다.';end if;
  end if;$m$;
begin
 definition:=pg_get_functiondef('approval_private.apply_operations(jsonb)'::regprocedure);
 if position(allow_marker in definition)=0 or length(definition)-length(replace(definition,allow_marker,''))<>length(allow_marker)
  or position(old_block in definition)=0 or length(definition)-length(replace(definition,old_block,''))<>length(old_block) then
  raise exception 'Approval allowlist changed; review installed definition before rolling back tax issuance edits.';
 end if;
 definition:=replace(definition,allow_marker,$m$'contracts','contacts','tax_invoice_amounts','customer_retail_prices') or a is null$m$);
 definition:=replace(definition,old_block,new_block);
 execute definition;
end $patch$;
notify pgrst,'reload schema';
commit;
