-- Rollback for provisional-order-status.sql.
-- Stops if any invoice is still Provisional: change those orders to Ordered or Cancelled first.
begin;

do $$
declare def text;
  marker text:=$m$coalesce(p_values->>'status','') not in ('Provisional','Ordered','Paid','Closed','Cancelled') then raise exception 'INVALID_STATUS'$m$;
begin
  if exists(select 1 from public.invoices where status='Provisional') then
    raise exception 'Provisional invoices remain; change them to Ordered or Cancelled before rollback';
  end if;
  def:=pg_get_functiondef('approval_private.check_values(text,jsonb,boolean)'::regprocedure);
  if (length(def)-length(replace(def,marker,'')))/length(marker)<>1 then
    raise exception 'Installed check_values changed; review before rolling back provisional-order-status';
  end if;
  execute replace(def,marker,$m$coalesce(p_values->>'status','') not in ('Ordered','Paid','Closed','Cancelled') then raise exception 'INVALID_STATUS'$m$);
end $$;

alter table public.invoices drop constraint invoices_provisional_unsettled;

commit;
