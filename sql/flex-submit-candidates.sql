-- Flex 상신 대행 대상(FLEX-SUBMIT.md). 읽기 전용. 운영에서는 Supabase 커넥터 execute_sql로 그대로 실행한다.
-- 대상: Flex 링크가 처리 전 필수인 4종 중 링크가 빈 요청·보류 건, 2026-12-07(support_flex_since) 이후 등록분.
select r.id,
       left(r.id::text, 8) as short_id,
       r.type_code, r.status_code, r.title_text, r.counterparty_text, r.amount_text,
       r.issue_date, r.due_date, r.note_text, r.invoice_id, r.requester_email, r.created_at,
       coalesce(d.details, '{}'::jsonb) as details,
       coalesce((select jsonb_agg(jsonb_build_object('name', f.name_text, 'kind', f.kind_code, 'path', f.storage_path) order by f.created_at)
                   from public.support_request_files f
                  where f.request_id = r.id and f.kind_code in ('request', 'etc')), '[]'::jsonb) as files
  from public.support_requests r
  left join public.support_request_details d on d.request_id = r.id
 where approval_private.support_needs_flex(r.type_code)
   and r.flex_url = ''
   and r.status_code in ('requested', 'on_hold')
   and r.created_at >= approval_private.support_flex_since()
 order by r.due_date asc nulls last, r.created_at asc
