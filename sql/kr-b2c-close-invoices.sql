-- 국내 B2C 결산 매출 1단계: 역발행·직매입 매출 세금계산서(2026-12-15).
-- 설계: docs/superpowers/specs/2026-12-15-kr-b2c-close-revenue-design.md 2절·9절.
-- 시코르(신세계 역발행)·다이소(역발행)·카카오 선물하기(에스엘라이프)·무신사 오프라인(판매분 매입)·D 유형 사입처는
-- 결산 매출 = 세금계산서 금액(작성월). Clobe 매출 세금계산서를 월 1회 tools/kr-b2c-invoice-import.cjs로 넣는다.
-- 상대 사업자번호·대표자 이름은 저장하지 않는다(거래처 연결표는 레포 밖 로컬 파일).
-- kr-b2c.sql 다음에 적용한다.
begin;

-- 판매처 분류(2026-12-15 결정): 면세점·미미라인은 B2B에서 관리하므로 국내 B2C에서 뺀다.
update erp.kr_b2c_sellers set type_code='X',
 note_text=left('B2B(면세점 정산·원브릿지)에서 관리, 국내 B2C 제외. 사용자 결정 2026-12-15. 이전: '||note_text,300),updated_at=now()
 where seller_code in ('10180','10196','10293') and type_code is distinct from 'X';

-- 이지어드민에 없는 세금계산서 기준 판매처.
insert into erp.kr_b2c_sellers(seller_code,seller_name,brand_text,type_code,note_text) values
 ('EXT_SICOR','시코르(신세계 역발행)','엔트로피','C','신세계 각 점·법인이 역발행하는 매출 세금계산서 금액. 사용자 결정 2026-12-15'),
 ('EXT_DAISO','다이소(스마트빌 역발행)','엔트로피','D','아성다이소 역발행 매출 세금계산서 금액. 사용자 결정 2026-12-15')
on conflict (seller_code) do nothing;

create table if not exists erp.kr_b2c_close_invoices (
 approval_number text primary key check (approval_number ~ '^[0-9A-Za-z-]{10,40}$'),
 seller_code text not null references erp.kr_b2c_sellers(seller_code),
 written_date date not null,
 issued_date date,
 record_kind text not null check (record_kind in ('original','correction')),
 invoice_kind text not null default '' check (length(invoice_kind) <= 20),
 supply_amount bigint not null,
 vat_amount bigint not null,
 gross_amount bigint not null,
 item_text text not null default '' check (length(item_text) <= 200),
 branch_text text not null default '' check (length(branch_text) <= 100),
 source_text text not null default 'clobe' check (source_text in ('clobe')),
 imported_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (supply_amount + vat_amount = gross_amount)
);
create index if not exists kr_b2c_close_invoices_month_idx on erp.kr_b2c_close_invoices(written_date, seller_code);
alter table erp.kr_b2c_close_invoices enable row level security;
revoke all on erp.kr_b2c_close_invoices from public, anon, authenticated;

-- 넣기: 승인번호가 같으면 고친다. 열쇠는 글로벌 B2C 자동 업데이트와 같은 전용 열쇠.
create or replace function public.kr_b2c_ingest_close_invoices(p_key text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r jsonb; cur erp.kr_b2c_close_invoices%rowtype; n_new integer:=0; n_changed integer:=0; n_same integer:=0;
 v_kind text; v_sup bigint; v_vat bigint; v_tot bigint;
begin
 if not erp.b2c_sync_key_ok(p_key) then raise exception '자동 업데이트 열쇠가 맞지 않습니다.' using errcode='42501'; end if;
 if jsonb_typeof(p_input) is distinct from 'object' or jsonb_typeof(p_input->'invoices') is distinct from 'array'
  or jsonb_array_length(p_input->'invoices')>2000 then raise exception '입력을 확인해 주세요.'; end if;
 perform pg_advisory_xact_lock(26121501);
 for r in select value from jsonb_array_elements(p_input->'invoices') loop
  if coalesce(r->>'approval_number','') !~ '^[0-9A-Za-z-]{10,40}$'
   or coalesce(r->>'written_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   or (r->>'issued_date' is not null and r->>'issued_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
   or coalesce(r->>'record_kind','') not in ('original','correction')
   or coalesce(r->>'supply_amount','') !~ '^-?[0-9]{1,12}$' or coalesce(r->>'vat_amount','') !~ '^-?[0-9]{1,12}$' or coalesce(r->>'gross_amount','') !~ '^-?[0-9]{1,12}$'
   or (r->>'supply_amount')::bigint+(r->>'vat_amount')::bigint<>(r->>'gross_amount')::bigint
   or length(coalesce(r->>'invoice_kind',''))>20 or length(coalesce(r->>'item_text',''))>200 or length(coalesce(r->>'branch_text',''))>100
   or not exists(select 1 from erp.kr_b2c_sellers s where s.seller_code=r->>'seller_code' and s.type_code in ('A','B','C','D'))
  then raise exception '세금계산서 행을 확인해 주세요: 승인번호 %',left(coalesce(r->>'approval_number',''),40); end if;
  v_kind:=coalesce(r->>'invoice_kind','');v_sup:=(r->>'supply_amount')::bigint;v_vat:=(r->>'vat_amount')::bigint;v_tot:=(r->>'gross_amount')::bigint;
  cur:=null;
  select * into cur from erp.kr_b2c_close_invoices where approval_number=r->>'approval_number' for update;
  if cur.approval_number is null then
   insert into erp.kr_b2c_close_invoices(approval_number,seller_code,written_date,issued_date,record_kind,invoice_kind,supply_amount,vat_amount,gross_amount,item_text,branch_text)
    values(r->>'approval_number',r->>'seller_code',(r->>'written_date')::date,(r->>'issued_date')::date,r->>'record_kind',v_kind,v_sup,v_vat,v_tot,
     coalesce(r->>'item_text',''),coalesce(r->>'branch_text',''));
   n_new:=n_new+1;
  elsif (cur.seller_code,cur.written_date,cur.issued_date,cur.record_kind,cur.invoice_kind,cur.supply_amount,cur.vat_amount,cur.gross_amount,cur.item_text,cur.branch_text)
   is distinct from (r->>'seller_code',(r->>'written_date')::date,(r->>'issued_date')::date,r->>'record_kind',v_kind,v_sup,v_vat,v_tot,coalesce(r->>'item_text',''),coalesce(r->>'branch_text','')) then
   update erp.kr_b2c_close_invoices set seller_code=r->>'seller_code',written_date=(r->>'written_date')::date,issued_date=(r->>'issued_date')::date,
    record_kind=r->>'record_kind',invoice_kind=v_kind,supply_amount=v_sup,vat_amount=v_vat,gross_amount=v_tot,
    item_text=coalesce(r->>'item_text',''),branch_text=coalesce(r->>'branch_text',''),updated_at=now()
    where approval_number=cur.approval_number;
   n_changed:=n_changed+1;
  else n_same:=n_same+1; end if;
 end loop;
 return jsonb_build_object('new',n_new,'changed',n_changed,'same',n_same);
end; $$;

revoke all on function public.kr_b2c_ingest_close_invoices(text,jsonb) from public, anon, authenticated;
grant execute on function public.kr_b2c_ingest_close_invoices(text,jsonb) to anon;
commit;
