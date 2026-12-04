-- 물류 요청 '매출 구분'(해외 B2B·국내 B2B·해외 B2C·국내 B2C·매출 아님). sql/logistics.sql 다음에 설치한다. 다시 실행해도 안전하다.
-- 새 요청은 반드시 고른다. 기능 추가 전 요청은 비어 있을 수 있고(화면에 '미분류'), 한 번 정하면 비울 수 없다.
-- 배송요청 점검(BG-erpsystem ship_requests)은 해외 B2B만 본다.
begin;

alter table public.logistics_requests add column if not exists sales_channel_code text;
alter table public.logistics_requests drop constraint if exists logistics_requests_sales_channel_code_check;
alter table public.logistics_requests add constraint logistics_requests_sales_channel_code_check
 check (sales_channel_code is null or sales_channel_code in ('global_b2b','domestic_b2b','global_b2c','domestic_b2c','none'));

-- 변경 이력에 'channel' 항목을 더한다.
alter table public.logistics_request_history drop constraint if exists logistics_request_history_field_code_check;
alter table public.logistics_request_history add constraint logistics_request_history_field_code_check
 check (field_code in ('created','status','want_date','result','packing','invoice','channel'));

-- 등록 시 필수, 수정 시 비우기 금지. 누가 바꿀 수 있는지는 logistics_requests_stamp가 정한다(요청자는 요청 상태일 때만, 담당자는 언제나).
create or replace function approval_private.logistics_requests_channel() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op = 'INSERT' and new.sales_channel_code is null then raise exception 'LOGISTICS_CHANNEL_REQUIRED'; end if;
 if tg_op = 'UPDATE' and old.sales_channel_code is not null and new.sales_channel_code is null then raise exception 'LOGISTICS_CHANNEL_REQUIRED'; end if;
 return new;
end $$;

create or replace function approval_private.logistics_requests_channel_log() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.sales_channel_code is distinct from old.sales_channel_code then
  insert into public.logistics_request_history(request_id,field_code,from_text,to_text,changed_by_text)
   values (new.id,'channel',coalesce(old.sales_channel_code,''),coalesce(new.sales_channel_code,''),coalesce((select approval_private.current_email()),'system'));
 end if;
 return null;
end $$;

drop trigger if exists logistics_requests_channel on public.logistics_requests;
create trigger logistics_requests_channel before insert or update on public.logistics_requests for each row execute function approval_private.logistics_requests_channel();
drop trigger if exists logistics_requests_channel_log on public.logistics_requests;
create trigger logistics_requests_channel_log after update on public.logistics_requests for each row execute function approval_private.logistics_requests_channel_log();
revoke all on function approval_private.logistics_requests_channel(),approval_private.logistics_requests_channel_log() from public,anon,authenticated;

-- 규칙으로 정할 수 있는 기존 요청만 채운다. 나머지(주문 미연결 B2B 등)는 사람이 정한다.
update public.logistics_requests set sales_channel_code='global_b2b' where sales_channel_code is null and type_code='b2b' and invoice_id is not null;
update public.logistics_requests set sales_channel_code='none' where sales_channel_code is null and type_code in ('sample','seeding','cs','return');

commit;
