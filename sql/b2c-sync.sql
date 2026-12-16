-- 글로벌 B2C 자동 업데이트(Amazon·Shopify·TikTok Shop 주문 → erp 스키마).
-- 사무실 PC의 작업 스케줄러가 tools/b2c-sync.cjs로 채널 API에서 주문을 받아, anon 키 + 전용 열쇠로 아래 함수만 부른다.
-- 적재 규칙은 ERP channel_order_command('import')와 같다(주문 upsert, 상품행 다시 쓰기, 적재 기간 batch).
-- 다른 점: 바뀐 주문만 revision·이력(event)을 남긴다(매일 30일치를 다시 받아도 이력이 불어나지 않게).
-- 열쇠는 sha256 해시만 저장한다. 열쇠 원문은 그 PC의 Windows 사용자 암호화 저장소(DPAPI)에만 있다.
begin;

create table if not exists erp.b2c_sync_keys (
 key_hash text primary key check (key_hash ~ '^[0-9a-f]{64}$'),
 label_text text not null default '' check (length(label_text) <= 60),
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
-- 실행 기록(성공·실패). 화면에 채널별 마지막 자동 업데이트를 보여 주는 데 쓴다. 비밀값·원본 행은 넣지 않는다.
create table if not exists erp.b2c_sync_runs (
 run_id bigint generated always as identity primary key,
 channel_code text not null check (channel_code in ('AMAZON','SHOPIFY','TIKTOK')),
 status_code text not null check (status_code in ('ok','error')),
 coverage_start_on date,
 coverage_end_on date,
 message_text text not null default '' check (length(message_text) <= 300),
 created_at timestamptz not null default now()
);
create index if not exists b2c_sync_runs_channel_idx on erp.b2c_sync_runs(channel_code, created_at desc);
alter table erp.b2c_sync_keys enable row level security;
alter table erp.b2c_sync_runs enable row level security;
revoke all on erp.b2c_sync_keys, erp.b2c_sync_runs from public, anon, authenticated;

create or replace function erp.b2c_sync_key_ok(p_key text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(length(p_key) between 32 and 200, false) and exists(
  select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash = encode(sha256(convert_to(p_key,'UTF8')),'hex'));
$$;

-- 주문 비교용 스냅샷(ERP channel_order_snapshot과 같은 모양).
create or replace function erp.b2c_order_snapshot(p_id bigint) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('external_order_number',o.external_order_number,'ordered_at',o.ordered_at,'sales_on',o.sales_on::text,
  'order_status_text',o.order_status_text,'is_canceled',o.is_canceled,'record_state_code',o.record_state_code,
  'shipping_amount',o.shipping_amount::text,'tax_amount',o.tax_amount::text,
  'lines',coalesce((select jsonb_agg(jsonb_build_object('line_number',l.line_number,'external_sku',l.external_sku,
    'product_name',l.product_name_snapshot,'quantity',l.quantity::text,'gross_amount',l.gross_amount::text,
    'discount_amount',l.discount_amount::text,'net_amount',l.net_amount::text,'refund_amount',l.refund_amount::text,
    'is_canceled',l.is_canceled,'source_extra',l.source_extra) order by l.line_number)
    from erp.sales_channel_order_line l where l.channel_order_id=o.channel_order_id),'[]'::jsonb))
 from erp.sales_channel_order o where o.channel_order_id=p_id;
$$;

-- 상품행 다시 쓰기(ERP channel_order_write_lines와 같은 검사).
create or replace function erp.b2c_write_lines(p_id bigint, p_lines jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare l jsonb; n integer:=0; k text; v text; qty numeric;
begin
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 100 then raise exception '상품은 1개부터 100개까지여야 합니다.'; end if;
 for l in select value from jsonb_array_elements(p_lines) loop
  n:=n+1;
  if jsonb_typeof(l) is distinct from 'object' or coalesce(l->>'quantity','') !~ '^[0-9]{1,11}(\.[0-9]{1,3})?$' then raise exception '상품 수량을 확인해 주세요.'; end if;
  qty:=(l->>'quantity')::numeric;
  if length(coalesce(l->>'product_name',''))>300 or length(coalesce(l->>'external_sku',''))>200 then raise exception '상품명·SKU를 확인해 주세요.'; end if;
  foreach k in array array['gross_amount','discount_amount','net_amount','refund_amount'] loop
   v:=l->>k;
   if v is not null and v !~ '^-?[0-9]{1,12}(\.[0-9]{1,2})?$' then raise exception '상품 금액 형식을 확인해 주세요.'; end if;
  end loop;
  if jsonb_typeof(coalesce(l->'source_extra','{}')) is distinct from 'object'
   or exists(select 1 from jsonb_object_keys(coalesce(l->'source_extra','{}')) key where key not in ('asin','sku_id'))
   or length(coalesce(l->'source_extra','{}')::text)>1000 then raise exception '상품 출처를 확인해 주세요.'; end if;
  insert into erp.sales_channel_order_line(channel_order_id,line_number,external_sku,product_name_snapshot,quantity,gross_amount,discount_amount,net_amount,refund_amount,is_canceled,source_extra,created_at,updated_at)
   values(p_id,n,nullif(btrim(l->>'external_sku'),''),nullif(btrim(l->>'product_name'),''),qty,(l->>'gross_amount')::numeric,
    (l->>'discount_amount')::numeric,(l->>'net_amount')::numeric,(l->>'refund_amount')::numeric,coalesce((l->>'is_canceled')::boolean,false),coalesce(l->'source_extra','{}'),now(),now())
   on conflict(channel_order_id,line_number) do update set external_sku=excluded.external_sku,product_name_snapshot=excluded.product_name_snapshot,
    quantity=excluded.quantity,gross_amount=excluded.gross_amount,discount_amount=excluded.discount_amount,net_amount=excluded.net_amount,
    refund_amount=excluded.refund_amount,is_canceled=excluded.is_canceled,source_extra=excluded.source_extra,updated_at=now()
   where (erp.sales_channel_order_line.external_sku,erp.sales_channel_order_line.product_name_snapshot,erp.sales_channel_order_line.quantity,
     erp.sales_channel_order_line.gross_amount,erp.sales_channel_order_line.discount_amount,erp.sales_channel_order_line.net_amount,
     erp.sales_channel_order_line.refund_amount,erp.sales_channel_order_line.is_canceled,erp.sales_channel_order_line.source_extra)
    is distinct from (excluded.external_sku,excluded.product_name_snapshot,excluded.quantity,excluded.gross_amount,excluded.discount_amount,
     excluded.net_amount,excluded.refund_amount,excluded.is_canceled,excluded.source_extra);
 end loop;
 delete from erp.sales_channel_order_line where channel_order_id=p_id and line_number>n;
end; $$;

-- 묶음 하나를 한 트랜잭션으로 반영한다. 묶음 = 연속된 미국 서부 날짜 구간 + 그 구간 주문 전체.
-- 같은 원본 해시를 다시 보내면 아무것도 바꾸지 않고 replayed로 답한다.
create or replace function public.b2c_sync_ingest(p_key text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare ch bigint; channel text; batch_id bigint; item jsonb; o erp.sales_channel_order%rowtype; id bigint;
 before_value jsonb; after_value jsonb; req uuid:=gen_random_uuid(); reason text;
 n_new integer:=0; n_changed integer:=0; n_same integer:=0; n_skipped integer:=0; cs date; ce date;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 if jsonb_typeof(p_input) is distinct from 'object' then raise exception '입력을 확인해 주세요.'; end if;
 channel:=p_input->>'channel';
 select order_channel_id into ch from erp.common_order_channel where channel_code=channel and channel in ('AMAZON','SHOPIFY','TIKTOK');
 if ch is null then raise exception '판매 채널을 확인해 주세요.'; end if;
 if jsonb_typeof(p_input->'orders') is distinct from 'array' or jsonb_array_length(p_input->'orders')>5000 then raise exception '주문 목록을 확인해 주세요.'; end if;
 if coalesce(p_input->>'source_sha256','') !~ '^[0-9a-f]{64}$' or length(coalesce(p_input->>'source_file_name','')) not between 1 and 200 then raise exception '원본 정보를 확인해 주세요.'; end if;
 cs:=(p_input->>'coverage_start_on')::date; ce:=(p_input->>'coverage_end_on')::date;
 if cs is null or ce is null or cs>ce or ce>=(now() at time zone 'America/Los_Angeles')::date then raise exception '자료 기간을 확인해 주세요(끝일은 미국 서부 어제까지).'; end if;
 if exists(select 1 from jsonb_array_elements(p_input->'orders') v group by v->>'external_order_number' having count(*)>1) then raise exception '같은 주문번호가 중복됐습니다.'; end if;
 perform pg_advisory_xact_lock(26120301);
 if exists(select 1 from erp.system_channel_import_batch where source_sha256=p_input->>'source_sha256') then
  return jsonb_build_object('replayed',true,'new',0,'changed',0,'same',0,'skipped',0);
 end if;
 reason:='자동 업데이트 '||channel||' '||cs||'~'||ce;
 insert into erp.system_channel_import_batch(order_channel_id,country_code,report_kind,source_file_name,source_sha256,coverage_start_on,coverage_end_on,row_count,source_kind_code)
  values(ch,'US','orders',p_input->>'source_file_name',p_input->>'source_sha256',cs,ce,jsonb_array_length(p_input->'orders'),'file') returning channel_import_batch_id into batch_id;
 for item in select value from jsonb_array_elements(p_input->'orders') order by value->>'external_order_number' loop
  if length(btrim(coalesce(item->>'external_order_number',''))) not between 1 and 120 or length(coalesce(item->>'order_status_text','')) not between 1 and 100
   or (item->>'ordered_at') is null or (item->>'sales_on') is null or ((item->>'ordered_at')::timestamptz at time zone 'America/Los_Angeles')::date<>(item->>'sales_on')::date
   or (item->>'sales_on')::date not between cs and ce then raise exception '주문번호·상태·주문일을 확인해 주세요: %',left(item->>'external_order_number',40); end if;
  id:=null;
  select * into o from erp.sales_channel_order where order_channel_id=ch and country_code='US' and external_order_number=item->>'external_order_number' for update;
  if found and (o.has_manual_changes or o.entry_source_code='manual') then n_skipped:=n_skipped+1; continue; end if;
  before_value:=case when o.channel_order_id is null then null else erp.b2c_order_snapshot(o.channel_order_id) end;
  insert into erp.sales_channel_order(order_channel_id,country_code,external_order_number,ordered_at,sales_on,order_status_text,is_canceled,currency_code,shipping_amount,tax_amount,channel_import_batch_id,entry_source_code,record_state_code,created_at,updated_at)
   values(ch,'US',item->>'external_order_number',(item->>'ordered_at')::timestamptz,(item->>'sales_on')::date,item->>'order_status_text',coalesce((item->>'is_canceled')::boolean,false),'USD',(item->>'shipping_amount')::numeric,(item->>'tax_amount')::numeric,batch_id,'import','posted',now(),now())
   on conflict(order_channel_id,country_code,external_order_number) do update set ordered_at=excluded.ordered_at,sales_on=excluded.sales_on,
    order_status_text=excluded.order_status_text,is_canceled=excluded.is_canceled,shipping_amount=excluded.shipping_amount,tax_amount=excluded.tax_amount
   where (erp.sales_channel_order.ordered_at,erp.sales_channel_order.sales_on,erp.sales_channel_order.order_status_text,erp.sales_channel_order.is_canceled,
     erp.sales_channel_order.shipping_amount,erp.sales_channel_order.tax_amount)
    is distinct from (excluded.ordered_at,excluded.sales_on,excluded.order_status_text,excluded.is_canceled,excluded.shipping_amount,excluded.tax_amount)
   returning channel_order_id into id;
  -- 머리 값이 같으면 update가 일어나지 않아 returning이 비므로 기존 id를 쓴다.
  id:=coalesce(id,o.channel_order_id);
  perform erp.b2c_write_lines(id,item->'lines');
  after_value:=erp.b2c_order_snapshot(id);
  if before_value is null then
   n_new:=n_new+1;
  elsif before_value is distinct from after_value then
   n_changed:=n_changed+1;
   update erp.sales_channel_order set revision=revision+1,channel_import_batch_id=batch_id,updated_at=now() where channel_order_id=id;
  else
   n_same:=n_same+1; continue;
  end if;
  insert into erp.sales_channel_order_event(channel_order_id,order_channel_id,external_order_number,actor_employee_code,event_kind_code,change_reason,before_record,after_record,request_key,request_fingerprint)
   values(id,ch,item->>'external_order_number','auto-sync','import',reason,before_value,after_value,req,md5(p_input->>'source_sha256'));
 end loop;
 return jsonb_build_object('replayed',false,'new',n_new,'changed',n_changed,'same',n_same,'skipped',n_skipped);
end; $$;

-- 채널 실행 결과 기록(성공은 기간, 실패는 짧은 문구). 채널마다 최근 200건만 남긴다.
create or replace function public.b2c_sync_report(p_key text, p_channel text, p_status text, p_start date default null, p_end date default null, p_message text default '')
returns void language plpgsql security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 insert into erp.b2c_sync_runs(channel_code,status_code,coverage_start_on,coverage_end_on,message_text) values(p_channel,p_status,p_start,p_end,left(coalesce(p_message,''),300));
 delete from erp.b2c_sync_runs where channel_code=p_channel and run_id not in (select run_id from erp.b2c_sync_runs where channel_code=p_channel order by run_id desc limit 200);
end; $$;

-- 채널별로 어디까지 적재됐는지(자동 업데이트가 받을 기간을 정하는 데 쓴다).
create or replace function public.b2c_sync_status(p_key text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 return coalesce((select jsonb_object_agg(c.channel_code,(select max(b.coverage_end_on)::text from erp.system_channel_import_batch b
   where b.order_channel_id=c.order_channel_id and b.report_kind='orders' and b.country_code='US' and b.source_kind_code='file'))
  from erp.common_order_channel c where c.channel_code in ('AMAZON','SHOPIFY','TIKTOK')),'{}'::jsonb);
end; $$;

revoke all on function erp.b2c_sync_key_ok(text), erp.b2c_order_snapshot(bigint), erp.b2c_write_lines(bigint,jsonb) from public, anon, authenticated;
revoke all on function public.b2c_sync_ingest(text,jsonb), public.b2c_sync_report(text,text,text,date,date,text), public.b2c_sync_status(text) from public, anon, authenticated;
grant execute on function public.b2c_sync_ingest(text,jsonb), public.b2c_sync_report(text,text,text,date,date,text), public.b2c_sync_status(text) to anon;

commit;
