-- 물류 요청 유형에 '국내 B2C'(domestic_b2c)를 더한다. 국내 채널 소비자에게 택배로 보내는 건(2026-12-10 요청).
-- 매출 구분 기본값(국내 B2C)은 화면이 넣는다. 무상 건은 '매출 아님'으로 바꿀 수 있다.
-- sql/logistics.sql, sql/logistics-slack.sql 다음에 설치한다. 다시 실행해도 안전하다. 머지 전에 운영에 먼저 적용한다.
-- 아래 슬랙 문구 함수는 sql/logistics-slack.sql의 것과 같아야 한다(tests/logistics-db.test.cjs가 확인).
begin;

alter table public.logistics_requests drop constraint if exists logistics_requests_type_code_check;
alter table public.logistics_requests add constraint logistics_requests_type_code_check
 check (type_code in ('b2b','domestic_b2c','sample','quick','seeding','cs','return','etc'));

create or replace function approval_private.logistics_slack_text(p_request uuid, p_event text, p_payload jsonb) returns text
language plpgsql stable security definer set search_path='' as $$
declare
 v_type text := case p_payload->>'type_code' when 'b2b' then 'B2B출고' when 'domestic_b2c' then '국내 B2C' when 'sample' then '샘플' when 'quick' then '퀵' when 'seeding' then '마케팅·시딩'
  when 'cs' then 'CS·교체' when 'return' then '회송·재입고' else '기타' end;
 v_mode text := case p_payload->>'ship_mode_code' when 'parcel' then '택배' when 'quick' then '퀵' when 'air' then 'Air' when 'ocean' then 'Ocean'
  when 'direct' then '직납' when 'express' then '해외특송' else '기타' end;
 v_want text := coalesce(to_char((p_payload->>'want_date')::date,'FMMM/FMDD'),'미정');
 v_title text := approval_private.logistics_slack_escape(p_payload->>'title_text');
 v_req text := approval_private.logistics_slack_who(p_payload->>'requester_email');
 v_link text := '<https://entropymakeup-official.github.io/entropysales/logistics.html?id='||p_request::text||'|요청 상세 보기>';
 v_handlers text;
begin
 if p_event = 'created' then
  select string_agg(approval_private.logistics_slack_who(h.email), ' ' order by h.email) into v_handlers from public.logistics_handlers h where h.is_active and h.mention_on_new;
  return format(E'*[%s] %s*\n희망 %s · %s\n요청 %s → %s\n%s', v_type, v_title, v_want, v_mode, v_req, coalesce(v_handlers,'물류 담당'), v_link);
 elsif p_event = 'shipped' then
  return format(E'출고완료 %s · %s\n%s', coalesce(to_char((p_payload->>'shipped_on')::date,'FMMM/FMDD'),''), approval_private.logistics_slack_escape(p_payload->>'result_text'), v_req);
 elsif p_event = 'on_hold' then
  return format(E'보류: %s\n%s', approval_private.logistics_slack_escape(p_payload->>'status_note_text'), v_req);
 elsif p_event = 'canceled' then
  return format(E'취소: *[%s] %s*%s\n%s', v_type, v_title,
   case when coalesce(p_payload->>'status_note_text','')<>'' then ' · '||approval_private.logistics_slack_escape(p_payload->>'status_note_text') else '' end, v_req);
 else
  return format(E'출고완료를 되돌려 준비중으로 바꿈: %s\n%s', approval_private.logistics_slack_escape(p_payload->>'status_note_text'), v_req);
 end if;
end $$;

commit;
