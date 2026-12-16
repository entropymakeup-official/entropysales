const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const C=require('../tools/kr-b2c-core.cjs');
const I=require('../tools/kr-b2c-import.cjs');
const M=require('../kr-b2c-model.js');
const Page=require('../kr-b2c.js');

const HEAD=['관리번호','판매처','주문번호','상태','CS','사은품여부','상품코드','바코드','판매처 상품코드','상품명','옵션명','판매처 상품명','판매처 옵션','주문수량','상품수량','판매가','정산금액','주문일','발주일','배송일','주문상세번호','취소일','상품별판매금액','상품별정산금액','환불액','교환일','상품관리번호','배송후교환_관리번호','복사_관리번호','주문타입','결제금액','판매처코드','원본파일명'];
const base={'상태':'배송','CS':'정상','사은품여부':'0','상품코드':'00076','바코드':'8809908690571 ','상품명':'브로우','주문수량':'1','상품수량':'1','판매가':'21000','정산금액':'20370','주문일':'2026-11-26','발주일':'2026-11-27','배송일':'2026-11-27 16:43:06','상품별판매금액':'21,000','상품별정산금액':'20370','환불액':'0','주문타입':'발주','결제금액':'13329','판매처코드':'10072','판매처':'자사몰_엔트로피메이크업'};
const mk=o=>HEAD.map(h=>({...base,...o})[h]??'');
// 이지어드민 HTML 형식 다운로드(앞에 meta·style, 그다음 표)
const html=rows=>Buffer.from(`<meta http-equiv='Content-Type' content='text/html; charset=utf-8'>\n<html><body><style>.x{}</style><table>${[HEAD,...rows].map(r=>'<tr>'+r.map(c=>`<td>${c}</td>`).join('')+'</tr>').join('')}</table></body></html>`,'utf8');

test('ezadmin file: HTML format read, columns mapped, bad rows reported',()=>{
 const buf=html([mk({'관리번호':'1','상품관리번호':'11','주문번호':'A-1'}),mk({'관리번호':'2','상품관리번호':'21','주문번호':'A-2','상태':'접수','배송일':'3 일 지연','CS':'배송전 전체 취소'}),
  mk({'관리번호':'3','상품관리번호':'31','주문번호':'A-3','상품별판매금액':'2147483647'}),mk({'관리번호':'1','상품관리번호':'11','주문번호':'A-1'})]);
 const n=C.normalize(C.readSheet(buf));
 assert.equal(n.lines.length,2);
 assert.deepEqual(n.errors.map(e=>[e.row,e.message]),[[4,'금액 이상값(1억 원·개당 10만 원 초과)'],[5,'같은 관리번호·상품관리번호 중복']]);
 const bulk=C.normalize(C.readSheet(html([mk({'관리번호':'7','상품관리번호':'71','주문번호':'B-1','상품수량':'10000','상품별판매금액':'120,000,000'}),
  mk({'관리번호':'8','상품관리번호':'81','주문번호':'B-2','상품수량':'240','상품별판매금액':'362,880,000'})])));
 assert.deepEqual(bulk.lines.map(l=>[l.manage_no,l.sale_amount]),[['7',120000000]],'개당 금액이 평범한 대량 주문(1억 초과)은 그대로 넣는다');
 assert.deepEqual(bulk.errors.map(e=>[e.manage_no,e.message]),[['8','금액 이상값(1억 원·개당 10만 원 초과)']],'개당 151만 원짜리 1억 초과 행은 이상값');
 const [a,b]=n.lines;
 assert.equal(a.sale_amount,21000,'쉼표 제거');assert.equal(a.barcode,'8809908690571','공백 제거');assert.equal(a.product_code,'00076','앞자리 0 유지');
 assert.equal(a.shipped_at,'2026-11-27 16:43:06');assert.equal(b.shipped_at,null,'배송 전 글자는 비움');
 assert.equal('결제금액' in a,false);assert.deepEqual(n.sellers,{'10072':'자사몰_엔트로피메이크업'});
 assert.deepEqual(C.checkCoverage(n.lines,{basis:'collected',start:'2026-11-27',end:'2026-11-30'}),[]);
 assert.deepEqual(C.checkCoverage(n.lines,{basis:'shipped',start:'2026-11-27',end:'2026-11-30'}),['2/21'],'배송일 기준이면 미배송 행은 기간 밖');
 assert.throws(()=>C.normalize([HEAD.filter(h=>h!=='환불액')]),/MISSING_COLUMN:환불액/);
 const s=C.normalize(C.readSheet(buf),{skipAbnormal:true});
 assert.equal(s.lines.length,2);assert.deepEqual(s.skipped.map(k=>[k.row,k.manage_no,k.sale_amount]),[[4,'3',2147483647]],'이상 금액 행만 빼고 나머지는 그대로');
 assert.deepEqual(s.errors.map(e=>e.message),['같은 관리번호·상품관리번호 중복'],'중복은 여전히 오류');
 const shell=html([mk({'관리번호':'5','상품관리번호':'51','주문번호':'O-1'}),mk({'관리번호':'6','상품관리번호':'','상품명':'','상품수량':'','상품별판매금액':'','주문일':'','주문번호':'6342_0','판매처':'올리브영(셀아웃)','판매처코드':'10184'})]);
 assert.deepEqual(C.normalize(C.readSheet(shell)).errors.map(e=>[e.row,e.message]),[[3,'관리번호·상품관리번호']],'상품 없는 주문 머리 행은 기본은 오류');
 const sh=C.normalize(C.readSheet(shell),{skipAbnormal:true});
 assert.equal(sh.lines.length,1);assert.equal(sh.errors.length,0);assert.deepEqual(sh.skipped.map(k=>[k.row,k.manage_no,k.reason]),[[3,'6','상품 없는 주문']]);
 const manual=C.normalize(C.readSheet(html([mk({'관리번호':'9','상품관리번호':'91','주문번호':'S-1','주문일':'','발주일':'2026-09-11','판매처':'시딩(엔트로피)','판매처코드':'10201'})])));
 assert.equal(manual.errors.length,0);assert.equal(manual.lines[0].ordered_on,'2026-09-11','주문일이 비면 발주일');assert.equal(manual.lines[0].ordered_on_from_collected,true);
 const ch=C.planChunks({lines:new Array(3001).fill(a),fileSha:'f'.repeat(64),fileName:'x.xls',basis:'collected',start:'2026-11-01',end:'2026-11-30'});
 assert.deepEqual(ch.map(c=>[c.chunk_no,c.chunk_count,c.lines.length]),[[1,3,1500],[2,3,1500],[3,3,1]]);
});

async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
  grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
  create table erp.b2c_sync_keys(key_hash text primary key,is_active boolean not null default true);
  create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text not null);
  create table erp.sales_channel_daily_metric(order_channel_id bigint not null,metric_on date not null,our_sales_amount numeric,order_count integer,cancel_count integer,sold_quantity integer,return_amount numeric);
  create function erp.b2c_sync_key_ok(p_key text) returns boolean language sql stable security definer set search_path='' as $$
   select coalesce(length(p_key) between 32 and 200,false) and exists(select 1 from erp.b2c_sync_keys k where k.is_active and k.key_hash=encode(sha256(convert_to(p_key,'UTF8')),'hex'));$$;`);
 await d.exec(fs.readFileSync(path.join(__dirname,'../sql/kr-b2c.sql'),'utf8'));
 return d;
}
const KEY='k'.repeat(48),hash=crypto.createHash('sha256').update(KEY).digest('hex');
const line=(o={})=>({manage_no:'1',product_manage_no:'11',seller_code:'10072',seller_name:'자사몰_엔트로피메이크업',order_number:'A-1',order_detail_number:'',status_text:'배송',cs_text:'정상',is_gift:false,product_code:'P1',barcode:'',product_name:'브로우',option_name:'',order_type:'발주',order_qty:1,product_qty:1,sale_amount:21000,settle_amount:20000,refund_amount:0,ordered_on:'2026-11-02',collected_on:'2026-11-02',shipped_at:'2026-11-03 10:00:00',canceled_on:null,exchanged_on:null,...o});
const input=(lines,sha='a',o={})=>({source_file_name:'t.xls',source_sha256:sha.repeat(64).slice(0,64),chunk_no:1,chunk_count:1,basis:'collected',coverage_start_on:'2026-11-01',coverage_end_on:'2026-11-30',lines,...o});

test('kr_b2c_ingest: key required, upsert with change history, new sellers unclassified; get_kr_b2c_sales aggregates by order date',async()=>{
 const d=await db();
 try{
  const ingest=(p,key=KEY)=>d.query('select public.kr_b2c_ingest($1,$2::jsonb) r',[key,JSON.stringify(p)]).then(x=>x.rows[0].r);
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec('set role anon');
  await assert.rejects(()=>ingest(input([line()]),'x'.repeat(48)),/열쇠/);
  const first=await ingest(input([
   line(),
   line({manage_no:'1',product_manage_no:'12',product_code:'P2',product_name:'틴트',sale_amount:9000,product_qty:2}),
   line({manage_no:'2',product_manage_no:'21',order_number:'A-2',cs_text:'배송전 전체 취소',sale_amount:5000}),
   line({manage_no:'3',product_manage_no:'31',order_number:'A-3',sale_amount:0,is_gift:true}),
   line({manage_no:'4',product_manage_no:'41',order_number:'S-1',seller_code:'10999',seller_name:'시딩(엔트로피)',sale_amount:0}),
   line({manage_no:'5',product_manage_no:'51',order_number:'Z-1',seller_code:'10031',seller_name:'지그재그',ordered_on:'2026-11-05',collected_on:'2026-11-05',sale_amount:30000,refund_amount:30000}),
  ]));
  assert.deepEqual(first,{replayed:false,new:6,changed:0,same:0,new_sellers:1});
  assert.equal((await ingest(input([line()]))).replayed,true,'같은 원본·묶음은 다시 반영하지 않음');
  const second=await ingest(input([line({status_text:'배송',sale_amount:20000}),line({manage_no:'1',product_manage_no:'12',product_code:'P2',product_name:'틴트',sale_amount:9000,product_qty:2})],'b'));
  assert.deepEqual(second,{replayed:false,new:0,changed:1,same:1,new_sellers:0});
  await assert.rejects(()=>ingest(input([line({collected_on:'2026-12-01'})],'c')),/기간 밖/);
  await assert.rejects(()=>ingest(input([line()],'d',{coverage_end_on:'2099-01-01'})),/기간/);
  await assert.rejects(()=>ingest(input([line({sale_amount:'1e5'})],'e')),/상품행/);
  await d.exec('reset role');
  const ch=(await d.query('select before_record->>\'sale_amount\' b,after_record->>\'sale_amount\' a from erp.kr_b2c_order_line_changes')).rows;
  assert.deepEqual(ch,[{b:'21000',a:'20000'}]);
  const rev=(await d.query('select revision from erp.kr_b2c_order_lines where manage_no=1 and product_manage_no=11')).rows[0].revision;assert.equal(rev,2);
  const seller=(await d.query("select type_code,seller_name from erp.kr_b2c_sellers where seller_code='10999'")).rows[0];assert.deepEqual(seller,{type_code:null,seller_name:'시딩(엔트로피)'});
  const call=()=>d.query("select public.get_kr_b2c_sales('2026-11-01','2026-11-30') r").then(x=>x.rows[0].r);
  await d.exec('set role anon');await assert.rejects(call,/permission denied/);
  await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'someone@example.com'})]);
  await d.exec('set role authenticated');await assert.rejects(call,/Unauthorized/);
  await d.exec('reset role');await d.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({email:'member@entropymakeup.com'})]);await d.exec('set role authenticated');
  const r=await call();
  assert.deepEqual(r.coverage,[{start:'2026-11-01',end:'2026-11-30'}]);
  const own=r.daily.find(x=>x.s==='10072');
  assert.deepEqual([Number(own.rev),own.orders,own.zero,own.canceled,Number(own.units)],[29000,1,1,1,4],'A-1 = 20000+9000(수량 1+2), A-3은 0원 사은품(수량 1), A-2는 취소');
  const zz=r.daily.find(x=>x.s==='10031');assert.equal(Number(zz.refund),30000);
  assert.deepEqual(r.products.filter(p=>p.s==='10072').map(p=>[p.code,Number(p.rev)]),[['P2',9000],['P1',20000]].sort((a,b)=>b[1]-a[1]));

  // 화면 계산: 미분류(시딩)는 합계 제외, 순매출 = 매출 − 환불
  const s=M.summarize(r,'ALL','month');
  assert.deepEqual(s.included.map(x=>x.code),['10031','10072']);
  assert.equal(s.total.rev,59000);assert.equal(s.total.net,29000);assert.equal(s.total.orders,2);assert.equal(s.total.aov,29500);
  assert.deepEqual(s.excluded.map(x=>[x.name,x.typeLabel]),[['시딩(엔트로피)','미분류']]);
  assert.equal(M.summarize(r,'BRAND:모란디파크','month').included.length,0);
  assert.deepEqual(M.summarize(r,'SELLER:10999','month').included.map(x=>x.code),['10999'],'판매처 하나만 보면 유형과 상관없이 보여 줌');
  assert.equal(s.products[0].code,'P1');
  const out=Page.render(r,'ALL','month').html;
  assert.match(out,/합계 제외/);assert.match(out,/59,000원/);assert.match(out,/주문일 기준 관리 실적/);
 }finally{await d.close();}
});

test('get_kr_b2c_sales: 쿠팡 로켓그로스 = ERP 쿠팡 일별 − 이지어드민 쿠팡(10053), 2025-04-01~2026-08-31만',async()=>{
 const d=await db();
 try{
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec(`insert into erp.common_order_channel values(1,'COUPANG'),(2,'SMARTSTORE');
   insert into erp.sales_channel_daily_metric values(1,'2026-08-02',100000,10,1,12,null),(1,'2026-09-02',50000,5,0,5,null),(2,'2026-08-02',70000,7,0,7,null),(1,'2025-03-31',90000,9,0,9,null);`);
  await d.exec('set role anon');
  await d.query('select public.kr_b2c_ingest($1,$2::jsonb)',[KEY,JSON.stringify(input([
   line({manage_no:'7',product_manage_no:'71',order_number:'C-1',seller_code:'10053',seller_name:'쿠팡',ordered_on:'2026-08-02',collected_on:'2026-08-02',sale_amount:30000,product_qty:3}),
   line({manage_no:'8',product_manage_no:'81',order_number:'C-2',seller_code:'10053',seller_name:'쿠팡',ordered_on:'2026-09-02',collected_on:'2026-09-02',sale_amount:50000,product_qty:5}),
  ],'f',{coverage_start_on:'2026-08-01',coverage_end_on:'2026-09-30'}))]);
  await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'member@entropymakeup.com'})]);
  await d.exec('set role authenticated');
  const r=(await d.query("select public.get_kr_b2c_sales('2025-03-01','2026-09-30') r")).rows[0].r;
  const rg=r.daily.filter(x=>x.s==='ERP_COUPANG_RG').map(x=>[x.d,Number(x.rev),Number(x.orders),Number(x.units),Number(x.canceled)]);
  assert.deepEqual(rg,[['2026-08-02',70000,8,9,1]],'100000−30000, 주문 (10−1)−1, 수량 12−3. 9월·2025-03은 기간 밖, 스마트스토어는 안 섞임');
  const seller=r.sellers.find(x=>x.code==='ERP_COUPANG_RG');assert.deepEqual([seller.type,seller.brand],['A','엔트로피']);
  const s=M.summarize(r,'ALL','month');
  assert.equal(s.total.rev,70000+30000+50000,'로켓그로스도 합계에 들어감');
  assert.equal(s.products.some(p=>p.sellers.includes('쿠팡 로켓그로스(ERP)')),false);
 }finally{await d.close();}
});

test('네이버 정산 보완: 이지어드민에 없는 스마트스토어 주문만 EXT_NAVER_SS로 집계',async()=>{
 const N=require('../tools/kr-b2c-naver-import.cjs');
 const settle=N.parseCsv('﻿settleBasisDate,payDate,orderId,productOrderId,productOrderType,settleType,productId,productName,paySettleAmount\n'+
  '2026-06-10,2026-06-01T10:00:00,2026060100000001,2026060100000011,PROD_ORDER,NORMAL_SETTLE_ORIGINAL,123,"브로우, 블리치",20000\n'+
  '2026-06-10,2026-06-01T10:00:00,2026060100000001,2026060100000011,DELIVERY,NORMAL_SETTLE_ORIGINAL,,,3000\n'+
  '2026-06-12,2026-06-02T10:00:00,2026060200000002,2026060200000022,PROD_ORDER,NORMAL_SETTLE_ORIGINAL,456,틴트,9000\n');
 const status=N.parseCsv('상품주문번호,주문번호,주문일,상태,수량\n2026060100000011,2026060100000001,2026-06-01T23:30:00.000+09:00,PURCHASE_DECIDED,2\n2026060200000022,2026060200000002,2026-06-02T09:00:00.000+09:00,PURCHASE_DECIDED,1\n');
 const {lines,errors}=N.buildLines(settle,status);
 assert.deepEqual(errors,[]);
 assert.deepEqual(lines.map(l=>[l.product_order_id,l.ordered_on,l.settle_amount,l.quantity,l.product_name]),[['2026060100000011','2026-06-01',20000,2,'브로우, 블리치'],['2026060200000022','2026-06-02',9000,1,'틴트']],'배송비 행은 빼고, 쉼표 든 상품명도 읽음');
 assert.match(N.buildLines(settle,[]).errors[0],/상태 조회 결과에 없음/);
 const d=await db();
 try{
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec('set role anon');
  const ing=x=>d.query('select public.kr_b2c_ingest_naver($1,$2::jsonb) r',[KEY,JSON.stringify(x)]).then(r=>r.rows[0].r);
  await assert.rejects(()=>d.query('select public.kr_b2c_ingest_naver($1,$2::jsonb)',['x'.repeat(48),JSON.stringify({source_file_name:'s.csv',lines})]),/열쇠/);
  assert.deepEqual(await ing({source_file_name:'s.csv',lines}),{new:2,changed:0,same:0});
  assert.deepEqual(await ing({source_file_name:'s.csv',lines:[{...lines[0],settle_amount:19000},lines[1]]}),{new:0,changed:1,same:1});
  await assert.rejects(()=>ing({source_file_name:'s.csv',lines:[{...lines[0],quantity:'1e3'}]}),/네이버 행/);
  // 두 번째 주문은 이지어드민에도 있음(상품주문번호 = 주문상세번호) → 네이버 행은 안 씀
  await d.query('select public.kr_b2c_ingest($1,$2::jsonb)',[KEY,JSON.stringify(input([
   line({manage_no:'9',product_manage_no:'91',seller_code:'10051',seller_name:'스마트스토어',order_number:'2026060200000002',order_detail_number:'2026060200000022',ordered_on:'2026-06-02',collected_on:'2026-06-02',sale_amount:9500}),
  ],'9',{coverage_start_on:'2026-06-01',coverage_end_on:'2026-06-30'}))]);
  await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'member@entropymakeup.com'})]);
  await d.exec('set role authenticated');
  const r=(await d.query("select public.get_kr_b2c_sales('2026-06-01','2026-06-30') r")).rows[0].r;
  const ext=r.daily.filter(x=>x.s==='EXT_NAVER_SS').map(x=>[x.d,Number(x.rev),x.orders,Number(x.units)]);
  assert.deepEqual(ext,[['2026-06-01',19000,1,2]]);
  assert.equal(Number(r.daily.find(x=>x.s==='10051').rev),9500,'이지어드민 행은 그대로');
  assert.deepEqual(r.products.filter(p=>p.s==='EXT_NAVER_SS').map(p=>[p.code,p.name]),[['N:123','브로우, 블리치']]);
  const sm=M.summarize(r,'ALL','month');assert.equal(sm.total.rev,28500);
 }finally{await d.close();}
});

test('무신사 MFS 보완: 내보낸 엑셀을 읽어 이지어드민에 없는 주문만 EXT_MUSINSA_MFS로 집계',async()=>{
 const X=require('../tools/kr-b2c-ext-import.cjs');
 const cell=v=>`<Cell><Data ss:Type="String"><![CDATA[${v}]]></Data></Cell>`;
 const row=a=>'<Row>'+a.map(cell).join('')+'</Row>\n';
 const head=['주문일시','주문번호','주문일련번호','주문상태','클레임상태','상품번호','상품명','주문자','수량','판매가','물류 유형'];
 const xml='﻿<?xml version="1.0"?><Workbook><Worksheet><Table>'+row(head)+
  row(['2026.06.01 23:10','202606012310000001','400000001','구매확정','','111','튤 글로스 & 틴트','홍길동','2','18,000','MFS'])+
  row(['2026.06.01 10:00','202606011000000002','400000002','결제완료','환불완료','222','참 틴트','김철수','1','16000','MFS'])+
  row(['2026.06.02 09:00','202606020900000003','400000003','배송완료','환불완료','111','튤 글로스','이영희','1','18000','MFS'])+
  '<Row><Cell ss:Index="2"><Data ss:Type="String">202606020900000004</Data></Cell></Row>'+
  row(['2026.06.02 12:00','202606021200000005','400000005','구매확정','','333','브로우','박민수','1','12000','MFS'])+
  '</Table></Worksheet></Workbook>';
 const rows=X.parseSpreadsheetMl(xml);
 assert.equal(rows.length,5);assert.equal(rows[0]['상품명'],'튤 글로스 & 틴트');assert.equal(rows[3]['주문번호'],'202606020900000004');
 const bad=X.buildMusinsaMfs(rows);assert.equal(bad.errors.length,1,'번호 없는 행은 오류');
 const {lines,errors}=X.buildMusinsaMfs(rows.filter((r,i)=>i!==3));
 assert.deepEqual(errors,[]);
 assert.deepEqual(lines.map(l=>[l.line_id,l.ordered_on,l.sale_amount,l.refund_amount,l.canceled,l.quantity,l.product_code]),[
  ['400000001','2026-06-01',36000,0,false,2,'M:111'],['400000002','2026-06-01',16000,0,true,1,'M:222'],
  ['400000003','2026-06-02',18000,18000,false,1,'M:111'],['400000005','2026-06-02',12000,0,false,1,'M:333']],'출고 전 환불=취소, 출고 뒤 환불=환불');
 assert.ok(!JSON.stringify(lines).includes('홍길동'),'주문자 이름은 넣지 않음');
 assert.equal(X.mergeLines([...lines,{...lines[0],sale_amount:1}]).find(l=>l.line_id==='400000001').sale_amount,1,'같은 일련번호는 뒤 값');
 assert.throws(()=>X.parseArgs(['naver','a.xls']),/사용/);
 // 모란디파크 스토어 주문내역(물류 유형 '파트너')은 musinsa-morandi로만 읽는다
 const partner=rows.filter((r,i)=>i!==3).map(r=>({...r,'물류 유형':'파트너'}));
 assert.equal(X.buildMusinsaMfs(partner).errors.length,4,'MFS로는 안 읽힘');
 assert.deepEqual(X.SOURCES['musinsa-morandi'].build(partner).lines.map(l=>l.sale_amount),[36000,16000,18000,12000]);
 assert.equal(X.SOURCES['musinsa-morandi'].seller,'EXT_MUSINSA_MORANDI');
 assert.equal(X.parseArgs(['musinsa-morandi','a.xls']).source,'musinsa-morandi');
 const d=await db();
 try{
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec('set role anon');
  const ing=x=>d.query('select public.kr_b2c_ingest_ext($1,$2::jsonb) r',[KEY,JSON.stringify(x)]).then(r=>r.rows[0].r);
  await assert.rejects(()=>d.query('select public.kr_b2c_ingest_ext($1,$2::jsonb)',['x'.repeat(48),JSON.stringify({seller_code:'EXT_MUSINSA_MFS',source_file_name:'m.xls',lines})]),/열쇠/);
  await assert.rejects(()=>ing({seller_code:'10052',source_file_name:'m.xls',lines}),/입력/,'EXT_ 판매처만');
  await assert.rejects(()=>ing({seller_code:'EXT_NAVER_SS',source_file_name:'m.xls',lines}),/입력/,'네이버는 따로');
  assert.deepEqual(await ing({seller_code:'EXT_MUSINSA_MFS',source_file_name:'m.xls',lines}),{new:4,changed:0,same:0});
  assert.deepEqual(await ing({seller_code:'EXT_MUSINSA_MFS',source_file_name:'m.xls',lines:[{...lines[0],canceled:true},lines[1]]}),{new:0,changed:1,same:1});
  await ing({seller_code:'EXT_MUSINSA_MFS',source_file_name:'m.xls',lines:[lines[0]]});
  await assert.rejects(()=>ing({seller_code:'EXT_MUSINSA_MFS',source_file_name:'m.xls',lines:[{...lines[0],canceled:'yes'}]}),/판매처 행/);
  // 마지막 상세는 이지어드민 무신사에도 있음(주문일련번호) → 보완 행은 안 씀.
  // 첫 주문은 다른 상품만 이지어드민에 있음(주문번호만 같음, 혼합 출고) → 보완 행은 그대로 씀.
  await d.query('select public.kr_b2c_ingest($1,$2::jsonb)',[KEY,JSON.stringify(input([
   line({manage_no:'8',product_manage_no:'81',seller_code:'10052',seller_name:'무신사',order_number:'202606021200000005',order_detail_number:'400000005',ordered_on:'2026-06-02',collected_on:'2026-06-02',sale_amount:12000}),
   line({manage_no:'7',product_manage_no:'71',seller_code:'10052',seller_name:'무신사',order_number:'202606012310000001',order_detail_number:'400000009',ordered_on:'2026-06-01',collected_on:'2026-06-01',sale_amount:5000}),
  ],'8',{coverage_start_on:'2026-06-01',coverage_end_on:'2026-06-30'}))]);
  await d.exec('reset role');
  await d.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email:'member@entropymakeup.com'})]);
  await d.exec('set role authenticated');
  const r=(await d.query("select public.get_kr_b2c_sales('2026-06-01','2026-06-30') r")).rows[0].r;
  const ext=r.daily.filter(x=>x.s==='EXT_MUSINSA_MFS').map(x=>[x.d,Number(x.rev),Number(x.refund),x.orders,x.canceled,Number(x.units)]);
  assert.deepEqual(ext,[['2026-06-01',36000,0,1,1,2],['2026-06-02',18000,18000,1,0,1]]);
  assert.equal(r.daily.filter(x=>x.s==='10052').reduce((a,x)=>a+Number(x.rev),0),17000,'이지어드민 행은 그대로');
  assert.deepEqual(r.products.filter(p=>p.s==='EXT_MUSINSA_MFS').map(p=>p.code).sort(),['M:111']);
 }finally{await d.close();}
});

test('model: default range, coverage warning, escaping',()=>{
 assert.deepEqual(M.defaultRange([{start:'2026-11-01',end:'2026-11-30'}]),{start:'2026-11-01',end:'2026-11-30'},'적재 시작일보다 앞으로 가지 않음');
 assert.deepEqual(M.defaultRange([{start:'2025-01-01',end:'2025-06-30'},{start:'2025-07-01',end:'2026-11-30'}]),{start:'2025-12-01',end:'2026-11-30'});
 assert.equal(M.defaultRange([]),null);
 const data={range:{start:'2026-10-01',end:'2026-11-30'},coverage:[{start:'2026-11-01',end:'2026-11-30'}],sellers:[{code:'1',name:'<b>x',brand:'엔트로피',type:'A'}],
  daily:[{d:'2026-11-02',s:'1',rev:1000,refund:0,units:1,orders:1,zero:0,canceled:0}],products:[{s:'1',code:'<i>',name:'"n"',rev:1000,units:1,orders:1}]};
 const out=Page.render(data,'ALL','week').html;
 assert.match(out,/적재 기간\(2026-11-01 ~ 2026-11-30\) 밖/);assert.doesNotMatch(out,/<b>x|<i>/);
 assert.equal(M.won(-1234567),'-1,234,567원');
 assert.deepEqual(M.buckets('2026-11-01','2026-11-03','day').map(b=>b.key),['2026-11-01','2026-11-02','2026-11-03']);
});

test('import CLI: refuses files with bad rows or rows outside the range, dry-run writes nothing',async()=>{
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'krb2c-'));
 try{
  const f=path.join(dir,'a.xls');fs.writeFileSync(f,html([mk({'관리번호':'1','상품관리번호':'11','주문번호':'A-1'})]));
  const out=[];const r=await I.run({file:f,basis:'collected',start:'2026-11-01',end:'2026-11-30',dryRun:true,out:m=>out.push(m)});
  assert.equal(r.status,'dry-run');assert.match(out.join('\n'),/자사몰_엔트로피메이크업: 1행, 판매금액\(취소 제외\) 21,000원/);
  await assert.rejects(()=>I.run({file:f,basis:'collected',start:'2026-11-28',end:'2026-11-30',dryRun:true,out:()=>{}}),/기간\(2026-11-28~2026-11-30\) 밖의 행 1개/);
  let called=false;
  const fetch=async(url,opt)=>{called=true;const body=JSON.parse(opt.body);assert.equal(body.p_key,'K'.repeat(40));assert.equal(body.p_input.lines.length,1);return {ok:true,text:async()=>JSON.stringify({replayed:false,new:1,changed:0,same:0,new_sellers:0})};};
  fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({supabase:{anonKey:'anon'},secretsFile:'x'}));
  const r2=await I.run({file:f,basis:'collected',start:'2026-11-01',end:'2026-11-30',dir,fetch,dpapi:()=>({SYNC_KEY:'K'.repeat(40)}),out:()=>{}});
  assert.equal(called,true);assert.equal(r2.new,1);
  assert.throws(()=>I.parseArgs(['a.xls','--basis','collected']),/사용/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('카카오 선물하기 보완: 거래내역서(일별·월합계 두 양식)를 판매가 기준 EXT_KAKAO_GIFT 행으로 읽음',async()=>{
 const X=require('../tools/kr-b2c-ext-import.cjs');
 const K=X.SOURCES['kakao-gift'];
 assert.equal(K.seller,'EXT_KAKAO_GIFT');
 // 일별 양식: 제목의 연월 + 'N일' 칸마다 수량·매출
 const daily=[
  ['엔트로피메이크업 카카오 선물하기 2026년 11월 정산(거래) 내역서','',''],
  ['카카오\r\n상품코드','상품명','매입가','합계','','일평균','','1일','','2일','','30일',''],
  ['','','','수량','매출','수량','매출','수량','매출','수량','매출','수량','매출'],
  [11157876,'참 틴트','342144',3,52200,0,1740,2,36000,'','',1,16200],
  [11899959,'피네셔','11520',1,16000,0,533,'','',1,16000,'',''],
  ['','','매출합계',4,68200,0,0,2,36000,1,16000,1,16200],
 ];
 const r=K.build(daily);
 assert.deepEqual(r.errors,[]);
 assert.deepEqual(r.lines.map(l=>[l.line_id,l.order_id,l.ordered_on,l.product_code,l.quantity,l.sale_amount,l.canceled]),[
  ['KG-20261101-11157876','KG-202611','2026-11-01','K:11157876',2,36000,false],
  ['KG-20261130-11157876','KG-202611','2026-11-30','K:11157876',1,16200,false],
  ['KG-20261102-11899959','KG-202611','2026-11-02','K:11899959',1,16000,false]]);
 const bad=daily.map(x=>[...x]);bad[3][4]=99999;
 assert.match(K.build(bad).errors.join(),/합계/,'일별 합이 합계와 다르면 막음');
 // 월합계 양식(거래명세표): DATE 아래 날짜(엑셀 일련번호), REF·출고 수량·매출액, TOTAL
 const monthly=[
  ['','DATE','거래명세표'],['',46326,''],
  ['','BRAND','REF','ITEM\r\n(KR)','출고 수량','공급가','부가세','매출액','매입가'],
  ['','엔트로피 메이크업',11157876,'참 틴트',36,424145,42415,648000,466560],
  ['','엔트로피 메이크업',13512961,'스무디 듀오',3,43200,4320,66000,47520],
  ['','TOTAL','','',39,'-',46735,714000,514080],
  ['','비고','수수료','','','','','',''],
 ];
 const m=K.build(monthly);
 assert.deepEqual(m.errors,[]);
 assert.deepEqual(m.lines.map(l=>[l.line_id,l.ordered_on,l.quantity,l.sale_amount]),[['KG-20261031-11157876','2026-10-31',36,648000],['KG-20261031-13512961','2026-10-31',3,66000]]);
 const bad2=monthly.map(x=>[...x]);bad2[5][7]=1;
 assert.match(K.build(bad2).errors.join(),/TOTAL/);
 assert.match(K.build([['무엇','']]).errors.join(),/양식/);
 assert.equal(X.parseArgs(['kakao-gift','a.xlsx']).source,'kakao-gift');
 const d=await db();
 try{
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec('set role anon');
  const ing=x=>d.query('select public.kr_b2c_ingest_ext($1,$2::jsonb) r',[KEY,JSON.stringify(x)]).then(q=>q.rows[0].r);
  assert.deepEqual(await ing({seller_code:'EXT_KAKAO_GIFT',source_file_name:'k.xlsx',lines:[...r.lines,...m.lines]}),{new:5,changed:0,same:0});
 }finally{await d.close();}
});
