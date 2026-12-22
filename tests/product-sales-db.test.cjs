const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');

// 가짜 자료(실제 주문·수량 아님). 원본 표는 필요한 칸만 만든다.
const FIXTURE=`create role anon;create role authenticated;create schema auth;create schema erp;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
 create table erp.kr_b2c_sellers(seller_code text primary key,seller_name text,brand_text text,type_code text);
 create table erp.kr_b2c_order_lines(seller_code text,order_number text,order_detail_number text,cs_text text default '',is_gift boolean default false,barcode text,product_name text,product_qty integer,ordered_on date);
 create table erp.kr_b2c_naver_lines(product_order_id text,order_id text,seller_code text,ordered_on date,product_id text,product_name text,quantity integer);
 create table erp.kr_b2c_ext_lines(seller_code text,line_id text,order_id text,ordered_on date,product_code text,product_name text,quantity integer,canceled boolean default false);
 create table erp.kr_b2c_cafe24_order_items(order_item_code text,product_code text,variant_code text);
 create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text);
 create table erp.sales_channel_product_daily(order_channel_id bigint,metric_on date,product_line_text text,option_text text,quantity integer);
 create table erp.sales_channel_daily_metric(order_channel_id bigint,metric_on date,sold_quantity integer);
 create table erp.sales_channel_order(channel_order_id bigint primary key,order_channel_id bigint,sales_on date,is_canceled boolean,record_state_code text);
 create table erp.sales_channel_order_line(channel_order_id bigint,external_sku text,product_name_snapshot text,quantity numeric,is_canceled boolean,source_extra jsonb not null default '{}');
 create table erp.kr_b2c_fassto_outbounds(account_code text,slip_no text,shop_name text,work_status text,out_date date);
 create table erp.kr_b2c_fassto_outbound_items(account_code text,slip_no text,product_code text,quantity bigint);
 create table public.products(name text,barcode text,cat text,name_eng text);
 create table public.customers(id uuid primary key default gen_random_uuid(),name text,country text);
 create table public.invoices(id uuid primary key default gen_random_uuid(),customer text,order_date date,status text);
 create table public.invoice_items(invoice_id uuid,name text,barcode text,sales_type text,qty numeric);
 create table public.consignment_settlements(customer_id uuid,month date,sold_qty integer);
 create table public.logistics_fassto_stock(product_code text,barcode text,product_name text,available_qty integer);
 create table public.logistics_fassto_sync(kind_code text,synced_at timestamptz,error_text text default '');
 insert into public.products values('참 틴트 #2340C 루비참','8800000000001','틴트'),('참 틴트 #2341C 오팔참','8800000000002','틴트'),
  ('브로우 컬러 애쉬 브라운 (리뉴얼)','8800000000003','브로우'),('브로우 컬러 #애쉬 브라운 (구버전)','8800000000004','브로우'),
  ('엔트로피 튤 글로스 샴페인 컬렉션 #2340C 벨리니','8800000000005','글로스'),
  ('엔트로피 셀프 키트(탈색)','8800000000006-01','브로우'),('엔트로피 셀프 키트(염색)','8800000000006-02','브로우'),
  ('엔트로피 겹침 키트','8800000000007','브로우'),('겹침 키트 #A','8800000000008','브로우'),('겹침키트 #A','8800000000009','래쉬'),('원-유즈 브로우 블리치 (구버전)','8800000000016','브로우'),('셀프 밤 (리뉴얼)','8800000000018','브로우');
 insert into public.products values('참 틴트 #492C 앰버참','8800000000017','틴트','ENTROPY CHARM TINT: AMBER CHARM');
 update public.products set name_eng='ENTROPY CHARM TINT: RUBY CHARM' where barcode='8800000000001';
 insert into erp.kr_b2c_sellers values('10072','자사몰','엔트로피','A'),('10096','공동구매','엔트로피','B'),('10184','올리브영(셀아웃)','엔트로피','D'),
  ('10088','하이퍼케이프',null,'D'),('10094','시딩(엔트로피)','엔트로피','N'),('10098','재고이동_시코르','엔트로피','N'),('10091','재고이동_아마존FBA',null,'N'),
  ('10380','큐텐_일본',null,'X'),('10082','해외거래처',null,'X'),('10053','쿠팡','엔트로피','A'),('EXT_NAVER_SS','스마트스토어(보완)','엔트로피','A'),('10073','자사몰2','엔트로피','A'),('EXT_MUSINSA_MFS','무신사 MFS','엔트로피','A'),('EXT_CAFE_ENTROPY','자사몰(카페24 보완)','엔트로피','A');
 insert into erp.kr_b2c_order_lines values
  ('10072','A1','A1-1','',false,'8800000000001-v5','참 틴트 루비참',3,'2026-11-03'),
  ('10072','A1','A1-2','',true,'8800000000002','오팔참 증정',1,'2026-11-03'),
  ('10072','A2','A2-1','배송전 전체 취소',false,'8800000000001','참 틴트',5,'2026-11-04'),
  ('10072','A3','A3-1','',false,'8800000000004','브로우 컬러 구버전',2,'2026-11-10'),
  ('10072','A4','A4-1','',false,'8800000000003','브로우 컬러 리뉴얼',4,'2026-10-06'),
  ('10096','B1','B1-1','',false,'8800000000001','참 틴트',7,'2026-11-05'),
  ('10184','D1','D1-1','',false,'8800000000002','참 틴트',20,'2026-11-06'),
  ('10088','H1','H1-1','',false,'8800000000002','참 틴트',30,'2026-11-06'),
  ('10094','S1','S1-1','',false,'8800000000001','참 틴트',6,'2026-11-07'),
  ('10098','T1','T1-1','',false,'8800000000001','참 틴트',9,'2026-11-07'),
  ('10091','T2','T2-1','',false,'8800000000001','참 틴트',50,'2026-11-07'),
  ('10380','Q1','Q1-1','',false,'8800000000001','참 틴트',2,'2026-11-08'),
  ('10082','X1','X1-1','',false,'8800000000001','참 틴트',40,'2026-11-08'),
  ('10053','C1','C1-1','',false,'8800000000001','참 틴트',1,'2026-08-01'),
  ('10072','Z1','Z1-1','',false,'9999','엔트로피 버블클렌저',8,'2026-11-09'),
  ('10073','V1','V1-1','',false,'8800000000016_V','엔트로피 브로우 블리치 원-유즈',5,'2026-11-09'),
  ('10073','V2','V2-1','',false,'ETPN1','엔트로피메이크업 원 유즈 브로우 블리치',2,'2026-11-09'),
  ('10073','V3','V3-1','',false,'ETPN2','엔트로피 브로우컬러 애쉬브라운 기획세트(+미니피니셔 토스트)',3,'2026-11-09'),
  ('10073','V4','V4-1','',false,'ETPN3','엔트로피 셀프래쉬펌 기획세트(+원유즈 애쉬브라운(OY))',4,'2026-11-09');
 insert into erp.kr_b2c_naver_lines values('PO1','N1','EXT_NAVER_SS','2026-11-11','111','참 틴트 #2341C',2),('PO2','A1','EXT_NAVER_SS','2026-11-11','111','참 틴트',9);
 insert into erp.kr_b2c_ext_lines values('EXT_MUSINSA_MFS','M1','M1','2026-11-12','ETP1','해핑 헤어 집게핀',3,false),('EXT_MUSINSA_MFS','M2','M2','2026-11-12','ETP2','브로우 컬러',4,true);
 insert into erp.common_order_channel values(1,'OLIVEYOUNG'),(2,'CAFE24'),(3,'COUPANG'),(4,'AMAZON'),(5,'TIKTOK'),(6,'DAISO'),(7,'SHOPIFY');
 insert into erp.sales_channel_product_daily values(1,'2026-10-20','참 틴트','C5 엠버참',11),(2,'2026-10-20','참 틴트','루비참',99),
  (6,'2026-10-21','셀프 키트','탈색',7),(6,'2026-10-21','셀프 키트','염색',5),(6,'2026-10-22','셀프 밤','리뉴얼',3),(6,'2026-10-21','셀프키트 / 탈색','x',1),(6,'2026-10-21','겹침 키트','A',2),
  (1,'2026-10-21','참 틴트','세트',4),(1,'2026-10-21','참 틴트','옵션 모름',1),(1,'2026-10-21','셀프 래쉬펌','',2),(1,'2026-10-21','원유즈 브로우 블리치','1회용',6);
 insert into erp.sales_channel_daily_metric values(3,'2026-08-01',10),(3,'2026-09-01',10);
 insert into erp.sales_channel_order values(5,7,'2026-11-02',false,'posted'),(1,4,'2026-11-02',false,'posted'),(2,5,'2026-11-02',false,'posted'),(3,4,'2026-11-02',true,'posted'),(4,4,'2026-11-02',false,'draft');
 insert into erp.sales_channel_order_line values(5,'EP-RU','CHARM TINT Glossy Gel Line - RUBY CHARM',1,false),(5,'EP-RU','CHARM TINT Glossy Gel Line',2,false),
  (5,'','[ENTROPY] Charm tint DUO',3,false),(5,'','CHARM TINT Blurry Base Line',4,false),(5,'_8800000000002','ENTROPY Makeup 2-in-1 Charm Lip & Cheek Gloss Tint Keychain',6,false),(1,'FBA8800000000001','Charm Tint Ruby',2,false),(1,'FBA-8800000000001','Charm Tint Ruby',1,false),(1,'X9','x',1,true),(2,'EP-1','CHARM TINT #2341C Opal Charm',5,false),(2,'EP-AM','CHARM TINT Glossy Gel Line',4,false),(1,'J7-QR','Juicy Glow Lip Tint',3,false),(3,'FBA8800000000001','c',7,false),(4,'FBA8800000000001','c',7,false);
 insert into public.customers(name,country) values('해외상사','Japan'),('국내상사','South Korea');
 insert into public.invoices(id,customer,order_date,status) values('00000000-0000-0000-0000-00000000000a','해외상사','2026-11-15','Paid'),('00000000-0000-0000-0000-00000000000b','국내상사','2026-11-16','Ordered'),('00000000-0000-0000-0000-00000000000c','해외상사','2026-11-17','Cancelled');
 insert into public.invoice_items values('00000000-0000-0000-0000-00000000000a','참 틴트 오팔참','8800000000002','Paid',100),('00000000-0000-0000-0000-00000000000a','참 틴트','8800000000001','FOC',10),
  ('00000000-0000-0000-0000-00000000000a','참 틴트','8800000000001','Lost',3),('00000000-0000-0000-0000-00000000000b','참 틴트','8800000000001','Paid',12),('00000000-0000-0000-0000-00000000000c','참 틴트','8800000000001','Paid',999);
 insert into public.consignment_settlements select id,'2026-11-01',15 from public.customers where name='국내상사';
 insert into erp.kr_b2c_fassto_outbounds values('a','S1','다이소 남사센터','DONE','2026-11-18'),('a','S2','다이소 부산센터','CANCEL',null);
 insert into erp.kr_b2c_fassto_outbound_items values('a','S1','F1',24),('a','S2','F1',99),('a','S1','F3',10);
 insert into public.logistics_fassto_stock values('F1','8800000000001','참 틴트',500),('F2','8800000000003','브로우 컬러',40),('F3','9900000000001','엔트로피 다이소 셀프 키트 #탈색',60);
 insert into public.logistics_fassto_sync values('stock','2026-12-16 01:00+00','');`;

async function db(){const d=new PGlite();await d.exec(FIXTURE);await d.exec(fs.readFileSync(path.join(__dirname,'../sql/product-sales.sql'),'utf8'));return d;}
const asUser=async(d,email)=>{await d.exec(`set role authenticated;select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false),
 set_config('request.jwt.claims','${JSON.stringify({email})}',false);`);};

test('product_sales_line·color·guess: 라인과 색상을 나누고 구버전·리뉴얼은 같은 색으로',async()=>{
 const d=await db();
 try{
  const q=async s=>(await d.query(s)).rows[0];
  const cases=[['참 틴트 #2340C 루비참','참 틴트','2340C 루비참'],['엔트로피 참 틴트 스무디 에디션(영어ver) #구아바 슬라이스','참 틴트 스무디 에디션','구아바 슬라이스'],
   ['브로우 컬러 #애쉬 브라운 (구버전)','브로우 컬러','애쉬 브라운'],['브로우 컬러 애쉬 브라운 (리뉴얼)','브로우 컬러','애쉬 브라운'],
   ['원유즈 브로우 블리치 (리뉴얼)','원-유즈 브로우 블리치',''],['엔트로피 튤 글로스 GWP 바디캡 #No.1 [포장완료]','튤 글로스 GWP 바디캡','No.1'],
   ['참 틴트 스무디 에디션 #피치 아일랜드 (아이멧유 ver.)','참 틴트 스무디 에디션','피치 아일랜드'],['모란디파크 막수밤','모란디파크 막수밤',''],
   ['원-유즈 브로우 컬러 애쉬브라운','원-유즈 브로우 컬러','애쉬 브라운']];
  for(const [n,l,c] of cases){const r=await q(`select erp.product_sales_line('${n}') l,erp.product_sales_color('${n}') c`);assert.deepEqual([r.l,r.c],[l,c],n);}
  for(const [n,l] of [['CHARM TINT Blurry Base Line','참 틴트'],['Charm Tint Smoothie Edition','참 틴트 스무디 에디션'],['엔트로피 원-유즈 브로우 블리치','원-유즈 브로우 블리치'],
   ['Brow Color Ash Brown','브로우 컬러'],['SLIDE UP DOUGH CHEEK','슬라이드 업 도우 치크'],['해핑 헤어 집게핀',null],
   ['엔트로피 브로우 블리치 원-유즈','원-유즈 브로우 블리치'],['엔트로피메이크업 원 유즈 브로우 블리치','원-유즈 브로우 블리치'],
   ['ENTROPY Makeup 2-in-1 Charm Shiny Glowy Lip & Cheek Gloss Tint Keychain, C1 Opal Charm','참 틴트'],['ENTROPY Lip & Cheek DUO','슬라이드 업 립 앤 치크 스무디 에디션'],
   ['ENTROPY Makeup Glossy Lip Tint - Juicy Glow Line/Ultra Glossy Lip Serum','51% 립 세럼'],['엔트로피 튤 글로스 바디캡(골드)','튤 글로스 GWP 바디캡']])
   assert.equal((await q(`select erp.product_sales_guess('${n}') g`)).g,l,n);
  for(const [e,c,x] of [['ENTROPY CHARM TINT: RUBY CHARM','2340C 루비참','RUBY CHARM'],['ENTROPY SLIDE UP DOUGH CHEEK ANY PINK','애니 핑크','ANY PINK'],
   ['ENTROPY TOUGH BROW SCULPTURE CHARCOAL','2336C 차콜','CHARCOAL'],['Entropy Tulle Gloss Champagne Collection 2340C Bellini','2340C 벨리니','Bellini'],['','애니 핑크','']])
   assert.equal((await q(`select erp.product_sales_color_en('${e}','${c}') x`)).x,x,e);
  for(const [a,b] of [['C5 엠버참','492C 앰버참'],['피치스톤젬','4053C 피치 스톤젬'],['19.8호','19.8']])
   assert.equal((await q(`select erp.product_sales_color_key('${a}') a`)).a,(await q(`select erp.product_sales_color_key('${b}') b`)).b,a);
  for(const [n,x] of [['세트',true],['2개',true],['1+1',true],['[ENTROPY] Charm tint DUO',true],['(15개입)',true],['탈색제 1EA',false],['리뉴얼',false],['Glow Serum ( 2 Type )',false]])
   assert.equal((await q(`select erp.product_sales_is_set('${n}') x`)).x,x,n);
  // 부자재·굿즈 판정: [상품명, 제품표 분류, 제품표 연결, 결과]
  for(const [raw,cat,mapped,x] of [['엔트로피 오간자 핏 키링','파운데이션',false,'우리 부자재·굿즈'],['엔트로피 슬라이드업 도우치크 실리콘케이스','치크',false,'우리 부자재·굿즈'],
   ['엔트로피 튤글로스 GWP 바디캡 (No.2)[포장완료]','GWP',false,'우리 부자재·굿즈'],['Accessory S1','GWP',true,'우리 부자재·굿즈'],['엔트로피 치크 스티커+미니퍼프 [포장완료]','',false,'우리 부자재·굿즈'],
   ['엔트로피 카카오톡선물하기 ver.2 상자','',false,'포장·상자'],['엔트로피 스무디에디션 쇼핑백','GWP',true,'포장·상자'],['엔트로피 튤글로스 시딩박스[포장완료]','글로스',false,'포장·상자'],
   ['엔트로피 루비셀 치크퍼프','',false,'협업·타사(추정)'],['엔트로피 버블클렌저','',false,'협업·타사(추정)'],['엔트로피x클리시어 파우치+스크런치','',false,'협업·타사(추정)'],
   ['엔트로피x클리시어 브로우 컬러 애쉬 브라운 기획세트','브로우',false,null],['2-in-1 Charm Lip & Cheek Gloss Tint Keychain','틴트',false,null],
   ['참틴트 루비참 + 푸드레젬 + 퍼글러키링','틴트',false,null],['[미니퍼프 증정] 슬라이드 업 도우 치크 (10종 중 택1)','치크',false,null],
   ['엔트로피 시딩박스 참 틴트 (5개입)','틴트',false,null],['쇼핑백이 든 이름이어도 제품표 연결 품목','틴트',true,null],['엔트로피 필오프네일 플럼','',false,null]])
   assert.equal((await q(`select erp.product_sales_goods('${raw}','${cat}',${mapped}) x`)).x,x,raw);
 }finally{await d.close();}
});

test('product_sales_refresh: 소비자 판매·거래처 발주·무상 출고·제외로 나눠 세고 품목을 묶는다',async()=>{
 const d=await db();
 try{
  // 미국 SKU 연결표(가짜 값): 틱톡 상품 SKU, 아마존 셀러 SKU → 제품표 바코드. 상품코드 없는 주문은 옵션번호(sku_id)로 찾는다.
  await d.exec(`insert into erp.product_sales_code_map(code,barcode,source) values('EP-AM','8800000000017','test'),('ETPN1','8800000000016','test'),('J7-QR','8800000000001','test'),('sku_id:900001','8800000000017','test'),('sku_id:900002','SET:8800000000017','test'),('name:Y Blend Box','SET:8800000000017','test'),('GF-1','GIFT:테스트 스티커','test');
   update erp.sales_channel_order_line set source_extra='{"sku_id":"900001"}' where product_name_snapshot='CHARM TINT Blurry Base Line';
   insert into erp.sales_channel_order_line(channel_order_id,external_sku,product_name_snapshot,quantity,is_canceled,source_extra) values(5,null,'X Market Pick',2,false,'{"sku_id":"900002"}'),
    (5,null,'Y Blend Box',1,false,'{}'),(5,'GF-1','Free Gift Thing - 1ea',4,false,'{}');
   select erp.product_sales_refresh(date '2025-01-01',(now() at time zone 'Asia/Seoul')::date);`);
  const rows=(await d.query(`select ch,kind,grp,line,color,mapped,sum(qty)::int q from erp.product_sales_daily group by 1,2,3,4,5,6 order by 1,4,5`)).rows;
  const get=(ch,kind,line)=>rows.filter(r=>r.ch===ch&&r.kind===kind&&(line===undefined||r.line===line)).reduce((s,r)=>s+r.q,0);
  assert.equal(get('10072','consumer','참 틴트'),3,'취소 제외, 바코드 버전 표시 떼고 연결');
  assert.equal(get('10072','consumer','브로우 컬러'),6,'구버전·리뉴얼은 같은 라인');
  assert.deepEqual(rows.filter(r=>r.ch==='10072'&&r.line==='브로우 컬러').map(r=>r.color),['애쉬 브라운'],'구버전·리뉴얼은 같은 색');
  assert.equal(get('10072:gift','free'),1,'증정 표시 행은 무상 출고');
  assert.equal(get('10096','consumer'),7);
  assert.equal(get('10184','order'),20,'D 유형 = 매장 입고');
  assert.equal(get('10088','excluded'),30,'하이퍼케이프는 인보이스로 셈');
  assert.equal(get('10094','free'),6);assert.equal(get('10098','order'),9,'재고이동_시코르 = 매장 입고');
  assert.equal(get('10091','excluded'),50);assert.equal(get('10380','consumer'),2,'큐텐 = 해외 B2C');assert.equal(get('10082','excluded'),40);
  assert.equal(get('EXT_NAVER_SS','consumer'),2,'이지어드민에 같은 주문이 있는 보완 행은 뺀다');
  const naver=rows.find(r=>r.ch==='EXT_NAVER_SS');assert.deepEqual([naver.line,naver.color,naver.mapped],['참 틴트','2341C 오팔참',true],'색상 번호로 연결');
  assert.equal(get('EXT_MUSINSA_MFS','consumer'),3,'취소된 보완 행 제외');
  const mfs=rows.find(r=>r.ch==='EXT_MUSINSA_MFS');assert.deepEqual([mfs.line,mfs.color],['부자재·굿즈','해핑 헤어 집게핀'],'굿즈는 부자재·굿즈 라인, 색상 칸 = 품목 이름');
  const zz=rows.find(r=>r.color==='버블클렌저');assert.deepEqual([zz.line,zz.mapped],['부자재·굿즈',false]);
  assert.deepEqual((await d.query(`select distinct cat from erp.product_sales_daily where line='부자재·굿즈' order by 1`)).rows.map(r=>r.cat),['우리 부자재·굿즈','협업·타사(추정)'],'분류 = 굿즈 묶음');
  assert.equal(get('ERP:OLIVEYOUNG','consumer'),24);
  const oy=rows.filter(r=>r.ch==='ERP:OLIVEYOUNG').map(r=>[r.line,r.color,r.mapped,r.q]);
  assert.deepEqual(oy,[['셀프 래쉬펌','',false,2],['원-유즈 브로우 블리치','',true,6],['참 틴트','492C 앰버참',true,11],['참 틴트','세트·묶음',false,4],['참 틴트','확인 필요 · 옵션 모름',false,1]],
   'ERP 옵션 색상은 제품표 색상으로(엠버·앰버, 앞 번호 무시)·연결됨, 세트는 세트·묶음, 못 읽으면 확인 필요, 색상 없는 라인은 품목이 하나(판 표시 무시)면 연결, 제품표에 없는 라인은 미연결');
  // 미국: 영문 색상 이름, 같은 상품코드의 다른 이름에서 색상 이어받기, 듀오는 세트·묶음, 못 읽으면 원래 이름
  const sh=rows.filter(r=>r.ch==='SHOPIFY').map(r=>[r.line,r.color,r.mapped,r.q]);
  assert.deepEqual(sh,[['부자재·굿즈','테스트 스티커',false,4],['참 틴트','2340C 루비참',false,3],['참 틴트','2341C 오팔참',true,6],['참 틴트','492C 앰버참',true,4],['참 틴트','세트·묶음',false,6]],
   '상품코드 없는 줄은 옵션번호·상품명 연결표로 찾고, SET: 표시는 그 라인의 세트·묶음, GIFT: 표시는 사은품(부자재·굿즈로 모임)');
  assert.equal((await d.query(`select max(cat) c from erp.product_sales_daily where color='테스트 스티커'`)).rows[0].c,'우리 부자재·굿즈','사은품(GWP)은 우리 부자재·굿즈');
  // 이지어드민: '_V' 바코드, 블리치 원-유즈(이름 순서·띄어쓰기), 덤 표시는 떼고 라인·색상 추정
  const v=rows.filter(r=>r.ch==='10073').map(r=>[r.line,r.color,r.mapped,r.q]);
  assert.deepEqual(v,[['브로우 컬러','애쉬 브라운',false,3],['셀프 래쉬펌','세트·묶음',false,4],['원-유즈 브로우 블리치','',true,7]],'국내 코드도 연결표에 있으면 그 바코드로 연결');
  assert.equal(get('ERP:CAFE24','excluded'),99,'ERP 온라인은 대조용');
  assert.equal(get('ERP_COUPANG_RG','consumer'),9,'로켓그로스 = ERP 쿠팡 − 이지어드민 쿠팡, 2026-08-31까지');
  assert.equal(rows.find(r=>r.ch==='ERP_COUPANG_RG').line,null,'품목 구분 없음');
  assert.equal(get('AMAZON','consumer','참 틴트'),6,'FBA·FBA- 떼고 바코드, 연결표 SKU는 바코드로, 취소·draft 제외');
  assert.ok(rows.filter(r=>r.ch==='AMAZON').every(r=>r.mapped),'연결표로 바꾼 아마존 SKU는 연결됨');
  assert.deepEqual(rows.filter(r=>r.ch==='TIKTOK').map(r=>[r.line,r.color,r.mapped,r.q]),[['참 틴트','2341C 오팔참',true,5],['참 틴트','492C 앰버참',true,4]],'틱톡 상품 SKU는 연결표로 바코드');
  const tt=rows.find(r=>r.ch==='TIKTOK');assert.deepEqual([tt.line,tt.color,tt.mapped,tt.q],['참 틴트','2341C 오팔참',true,5]);
  assert.equal(get('INV:해외상사','order'),100);assert.equal(rows.find(r=>r.ch==='INV:해외상사').grp,'해외 B2B');
  assert.equal(get('INV:국내상사','order'),12);assert.equal(rows.find(r=>r.ch==='INV:국내상사').grp,'국내 B2B');
  assert.equal(get('INV:해외상사:free','free'),10);assert.equal(get('INV:해외상사:lost','excluded'),3);
  assert.equal(rows.filter(r=>r.q===999).length,0,'취소 인보이스 제외');
  assert.equal(get('CONSIGN:국내상사','consumer'),15);
  assert.equal(get('FASSTO:DAISO','order','참 틴트'),24,'파스토 상품코드 → 재고 표 바코드, 완료 출고만');
  // 바코드가 안 맞으면 제품표 이름과 글자로 같은 품목(다이소 전용명·파스토 자체 바코드)
  const fk=rows.find(r=>r.ch==='FASSTO:DAISO'&&r.line==='셀프 키트');assert.deepEqual([fk.color,fk.mapped,fk.q],['탈색',true,10],'파스토 이름 → 제품표 이름');
  const dz=rows.filter(r=>r.ch==='ERP:DAISO'&&r.line==='셀프 키트').map(r=>[r.color,r.mapped,r.q]);
  assert.deepEqual(dz,[['염색',true,5],['탈색',true,7]],'ERP 라인 / 옵션 → 제품표 이름, 색상은 옵션 글자');
  const bm=rows.find(r=>r.ch==='ERP:DAISO'&&r.line==='셀프 밤');assert.deepEqual([bm.color,bm.mapped,bm.q],['',true,3],'리뉴얼 같은 판 표시는 색상이 아니다');
  assert.equal(rows.find(r=>r.ch==='ERP:DAISO'&&r.q===1).mapped,false,'글자가 완전히 같지 않으면 연결하지 않는다');
  assert.equal(rows.find(r=>r.ch==='ERP:DAISO'&&r.q===2).mapped,false,'같은 이름이 서로 다른 품목을 가리키면 연결하지 않는다');
  // 다시 돌려도 겹치지 않는다
  const before=(await d.query('select sum(qty)::int s,count(*)::int n from erp.product_sales_daily')).rows[0];
  await d.query(`select erp.product_sales_refresh('2026-11-01','2026-11-30')`);
  assert.deepEqual((await d.query('select sum(qty)::int s,count(*)::int n from erp.product_sales_daily')).rows[0],before);
 }finally{await d.close();}
});

test('product_sales_refresh: 카페24 보완 행은 옵션 코드로, 없으면 상품번호로 연결표를 찾는다',async()=>{
 const d=await db();
 try{
  // 가짜 값: 카페24 상품번호 P0000AAA(옵션 2개), P0000BBB(연결표 없음)
  await d.exec(`insert into erp.kr_b2c_ext_lines values('EXT_CAFE_ENTROPY','K1-01','K1','2026-11-13','P0000AAA','',2,false),('EXT_CAFE_ENTROPY','K2-01','K2','2026-11-13','P0000AAA','',3,false),
    ('EXT_CAFE_ENTROPY','K3-01','K3','2026-11-13','P0000BBB','',4,false),('EXT_CAFE_ENTROPY','K4-01','K4','2026-11-13','P0000AAA','',5,false),
    ('EXT_CAFE_ENTROPY','K5-01','K5','2026-11-13','P0000CCC','',6,false),('EXT_CAFE_ENTROPY','K6-01','K6','2026-11-13','P0000DDD','',7,false),('EXT_CAFE_ENTROPY','K7-01','K7','2026-11-13','P0000EEE','',8,false);
   insert into erp.kr_b2c_cafe24_order_items values('K1-01','P0000AAA','P0000AAA00BA'),('K2-01','P0000AAA','P0000AAA00BB'),('K3-01','P0000BBB','P0000BBB000A'),('K4-01','P0000ZZZ','P0000ZZZ000A'),
    ('K5-01','P0000CCC','P0000CCC000A'),('K6-01','P0000DDD','P0000DDD000G'),('K7-01','P0000EEE','P0000EEE000A');
   insert into erp.product_sales_code_map(code,barcode,source) values('P0000AAA00BA','8800000000001','test'),('P0000AAA','8800000000002','test'),
    ('P0000CCC','GIFT:테스트 키링','test'),('P0000DDD000G','SKIP','test'),('P0000EEE000A','PARTS:8800000000001+8800000000002','test');
   select erp.product_sales_refresh(date '2026-11-01',date '2026-11-30');`);
  const rows=(await d.query(`select code,line,color,mapped,sum(qty)::int q from erp.product_sales_daily where ch='EXT_CAFE_ENTROPY' group by 1,2,3,4 order by 1`)).rows;
  assert.deepEqual(rows.map(r=>[r.code,r.line,r.color,r.mapped,r.q]),[
   ['P0000AAA','참 틴트','2341C 오팔참',true,5],
   ['P0000AAA00BA','참 틴트','2340C 루비참',true,2],
   ['P0000AAA00BB','참 틴트','2341C 오팔참',true,3],
   ['P0000BBB000A','(미연결) 상품명 없음','',false,4],
   ['P0000CCC000A','부자재·굿즈','테스트 키링',false,6],
   ['P0000EEE000A >> 8800000000001','참 틴트','2340C 루비참',true,8],
   ['P0000EEE000A >> 8800000000002','참 틴트','2341C 오팔참',true,8]],'옵션 코드 먼저, 없으면 앞 8자리 상품번호, 품목 원자료가 다른 상품이면 상품번호 그대로, GIFT:는 사은품(굿즈), SKIP은 세지 않음, PARTS:는 구성품마다 1개씩');
  assert.equal((await d.query(`select max(cat) c from erp.product_sales_daily where code='P0000CCC000A'`)).rows[0].c,'우리 부자재·굿즈');
 }finally{await d.close();}
});

test('product_sales_refresh: 스마트스토어 보완 행은 옵션이 있으면 상품번호 / 옵션으로, 없으면 상품번호로 연결표를 찾는다',async()=>{
 const d=await db();
 try{
  // 가짜 값: 상품번호 777(여러 색), 옵션 없는 주문 하나
  await d.exec(`insert into erp.kr_b2c_naver_lines values('PN1','NN1','EXT_NAVER_SS','2026-11-12','777','틴트 여러 색',3),('PN2','NN2','EXT_NAVER_SS','2026-11-12','777','틴트 여러 색',4),
    ('PN3','NN3','EXT_NAVER_SS','2026-11-12','777','틴트 여러 색',5),('PN4','NN4','EXT_NAVER_SS','2026-11-12','777','틴트 여러 색',6),('PN5','NN5','EXT_NAVER_SS','2026-11-12','777','틴트 여러 색',2);
   insert into erp.kr_b2c_naver_options(product_order_id,product_option) values('PN1','선택: 루비'),('PN2','선택: 오팔'),('PN3','CHEEK: A / LIP: B'),('PN5','듀오: 루비 + 오팔');
   insert into erp.product_sales_code_map(code,barcode,source) values('777 / 선택: 루비','8800000000001','test'),('777','8800000000002','test'),('777 / 듀오: 루비 + 오팔','PARTS:8800000000001+8800000000002','test');
   select erp.product_sales_refresh(date '2026-11-12',date '2026-11-12');`);
  const rows=(await d.query(`select code,line,color,mapped,sum(qty)::int q from erp.product_sales_daily where ch='EXT_NAVER_SS' and code like '777%' group by 1,2,3,4 order by 1`)).rows;
  assert.deepEqual(rows.map(r=>[r.code,r.color,r.mapped,r.q]),[
   ['777','2341C 오팔참',true,6],
   ['777 / CHEEK: A / LIP: B','2341C 오팔참',true,5],
   ['777 / 듀오: 루비 + 오팔 >> 8800000000001','2340C 루비참',true,2],
   ['777 / 듀오: 루비 + 오팔 >> 8800000000002','2341C 오팔참',true,2],
   ['777 / 선택: 루비','2340C 루비참',true,3],
   ['777 / 선택: 오팔','2341C 오팔참',true,4]],'옵션 코드 먼저, 없으면 상품번호(옵션 안에 / 가 있어도 상품번호는 첫 칸)');
 }finally{await d.close();}
});

test('get_product_sales: 회사 계정만, 기간·비교 기간·채널 목록·재고',async()=>{
 const d=await db();
 try{
  await asUser(d,'staff@entropymakeup.com');
  const r=(await d.query(`select public.get_product_sales('2026-11-01','2026-11-30','2026-10-01','2026-10-31') r`)).rows[0].r;
  const ch=Object.fromEntries(r.channels.map(c=>[c.ch+'|'+c.kind,c]));
  assert.equal(ch['10072|consumer'].qty,13);assert.equal(ch['10072|consumer'].nomap,0,'굿즈는 미연결로 세지 않는다');assert.equal(ch['10072|consumer'].goods,8);
  assert.equal(ch['ERP:OLIVEYOUNG|consumer'].qty,0,'기간 밖이면 0이어도 목록에는 나온다');assert.equal(ch['ERP:OLIVEYOUNG|consumer'].last,'2026-10-21');
  assert.equal(ch['ERP_COUPANG_RG|consumer'].last,'2026-08-01');
  assert.ok(r.items.every(x=>x[0]!=='excluded'&&x[2]!==null));
  assert.ok(r.items.some(x=>x[1]==='10072'&&x[2]==='참 틴트'&&x[6]==3));
  assert.deepEqual(r.cmp.filter(x=>x[1]==='10072').map(x=>[x[2],x[4]]),[['브로우 컬러',4]]);
  assert.ok(r.weekly.some(x=>x[1]==='10096'&&x[3]==='2026-11-02'&&x[4]==7));
  assert.ok(r.monthly.some(x=>x[1]==='CONSIGN:국내상사'&&x[2]==='2026-11'&&x[3]==15));
  assert.ok(!r.unmapped.some(x=>x.raw==='엔트로피 버블클렌저'),'굿즈는 미연결 목록에서 뺀다');
  assert.ok(r.monthly.some(x=>x[1]==='10072'&&x[2]==='2026-11'&&x[3]==13&&x[4]==8),'월별 다섯째 칸 = 그중 굿즈');
  assert.ok(r.items.some(x=>x[1]==='10072'&&x[2]==='부자재·굿즈'&&x[3]==='버블클렌저'&&x[4]==='협업·타사(추정)'&&x[6]==8));
  assert.deepEqual(r.stock.find(x=>x[0]==='참 틴트'),['참 틴트','2340C 루비참',500]);
  assert.ok(!r.unmapped.some(x=>x.ch==='FASSTO:DAISO'),'이름으로 연결된 파스토 출고는 미연결 목록에 없다');
  assert.ok(r.meta.refreshed_at);assert.ok(r.stock_at);
  await assert.rejects(()=>d.query(`select public.get_product_sales('2026-11-30','2026-11-01')`),/INVALID_RANGE/);
  await assert.rejects(()=>d.query(`select public.get_product_sales('2026-11-01','2026-11-30','2026-10-01',null)`),/INVALID_COMPARE/);
  const s=(await d.query('select public.refresh_product_sales() r')).rows[0].r;assert.equal(s.skipped,true,'10분 안에는 건너뜀');
  await asUser(d,'someone@example.com');
  await assert.rejects(()=>d.query(`select public.get_product_sales('2026-11-01','2026-11-30')`),/Unauthorized/);
  await d.exec('reset role;set role anon');
  await assert.rejects(()=>d.query(`select public.get_product_sales('2026-11-01','2026-11-30')`),/permission denied/);
  await assert.rejects(()=>d.query(`select erp.product_sales_refresh('2026-11-01','2026-11-30')`),/permission denied/);
  await d.exec('reset role');
  await d.exec(fs.readFileSync(path.join(__dirname,'../sql/product-sales.sql'),'utf8'));
 }finally{await d.close();}
});
