-- 2026-12-07 사용자 결정: 확정 발주 전 가발주도 대시보드에 등록한다.
-- 새 주문 상태 'Provisional'(가발주)을 추가한다.
--   - 매출·미수·출고 대상이 아니다(화면 집계에서 뺀다).
--   - 가발주 주문에는 입금일·출고일을 넣지 않고 출고 상태는 '준비중'만 둔다.
--     입금·출고는 발주가 확정되어 미입금(Ordered)으로 바꾼 뒤 기존 증빙 규칙대로 처리한다.
--   - 입금완료(Paid)·무상 종결(Closed)의 증빙 규칙은 그대로다.
-- Apply after change-approvals.sql and ship-no-evidence.sql.
begin;

do $$
declare def text;
  marker text:=$m$coalesce(p_values->>'status','') not in ('Ordered','Paid','Closed','Cancelled') then raise exception 'INVALID_STATUS'$m$;
begin
  if to_regprocedure('approval_private.check_values(text,jsonb,boolean)') is null then
    raise exception 'Install sql/change-approvals.sql first';
  end if;
  def:=pg_get_functiondef('approval_private.check_values(text,jsonb,boolean)'::regprocedure);
  if position('''Provisional''' in def)>0 then raise exception 'provisional-order-status is already installed'; end if;
  if (length(def)-length(replace(def,marker,'')))/length(marker)<>1 then
    raise exception 'Installed check_values changed; review before applying provisional-order-status';
  end if;
  execute replace(def,marker,$m$coalesce(p_values->>'status','') not in ('Provisional','Ordered','Paid','Closed','Cancelled') then raise exception 'INVALID_STATUS'$m$);
end $$;
-- create or replace keeps the function's existing privileges.

alter table public.invoices add constraint invoices_provisional_unsettled
  check (status is distinct from 'Provisional'
         or (coalesce(ship_status,'준비중')='준비중' and pay_date is null and ship_date is null));

commit;
