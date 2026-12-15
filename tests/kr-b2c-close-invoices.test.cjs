const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const T=require('../tools/kr-b2c-invoice-import.cjs');

// 가짜 사업자번호·거래처(실제 값 아님)
const MAP=[{biz:'111-11-11111',seller:'EXT_SICOR',name:'가짜 백화점'},{biz:'2222222222',seller:'10383',name:'가짜 무신사',item_includes:'오프라인'},
 {biz:'3333333333',seller:'EXT_KAKAO_GIFT',name:'가짜 대행사'}];
const inv=o=>({id:'20261130-41000033-00000001',type:'SALES',reportingDate:'2026-11-30',issueDate:'2026-12-04',contractorCompanyName:'가짜 백화점',contractorRegNumber:'1111111111',
 contractorName:'홍길동',supplyValue:100000,taxAmount:10000,totalAmount:110000,invoiceKind:'일반',itemSummary:'상품대',note:'가짜 백화점 홍대점',...o});

test('build: 연결표로 판매처를 정하고, 품목 조건·수정 계산서·미연결 거래처를 처리한다',()=>{
 const r=T.build([
  inv(),
  inv({id:'20261130-41000033-00000002',supplyValue:-50000,taxAmount:-5000,totalAmount:-55000}),
  inv({id:'20261127-42000172-00000003',contractorCompanyName:'가짜 무신사',contractorRegNumber:'2222222222',itemSummary:'11월분 오프라인 판매분매입'}),
  inv({id:'20261127-42000172-00000004',contractorCompanyName:'가짜 무신사',contractorRegNumber:'2222222222',itemSummary:'광고비'}),
  inv({id:'20261130-10261207-00000005',contractorCompanyName:'가짜 대행사',contractorRegNumber:'3333333333',invoiceKind:'일반(수정)',itemSummary:'선물하기 11월 매출'}),
  inv({id:'20261130-10261207-00000006',contractorCompanyName:'해외 거래처',contractorRegNumber:'9999999999',invoiceKind:'영세율'}),
  inv({id:'20261130-10261207-00000007',type:'PURCHASE'}),
 ],T.checkMap(MAP));
 assert.equal(r.errors.length,0);
 assert.deepEqual(r.rows.map(x=>[x.approval_number.slice(-1),x.seller_code,x.record_kind,x.gross_amount]),
  [['1','EXT_SICOR','original',110000],['2','EXT_SICOR','original',-55000],['3','10383','original',110000],['5','EXT_KAKAO_GIFT','correction',110000]]);
 assert.deepEqual([...r.skipped.keys()].sort(),['가짜 무신사','해외 거래처'],'품목 조건이 안 맞거나 연결표에 없으면 넣지 않음');
 assert.equal(r.rows[0].branch_text,'가짜 백화점 홍대점');
 assert.doesNotMatch(JSON.stringify(r.rows),/홍길동|1111111111/,'대표자 이름·사업자번호는 행에 없음');
 assert.deepEqual(T.monthly(r.rows)['2026-11 EXT_SICOR'],{count:2,total:55000});
 const bad=T.build([inv({totalAmount:1})],MAP);assert.match(bad.errors[0],/공급가액\+세액/);
 assert.throws(()=>T.checkMap([{biz:'12',seller:'EXT_SICOR'}]),/사업자번호/);
 assert.throws(()=>T.checkMap([{biz:'1111111111',seller:'sicor'}]),/판매처 코드/);
 assert.deepEqual(T.readInvoices(JSON.stringify({content:[inv()]})).length,1);
 assert.throws(()=>T.readInvoices('{}'),/content/);
});

test('run --dry-run: DB 없이 요약만, 연결표 없으면 멈춤',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kinv-'));
 const f=path.join(dir,'c.json'),m=path.join(dir,'map.json');
 fs.writeFileSync(f,JSON.stringify({content:[inv(),inv({id:'20261130-10261207-00000006',contractorCompanyName:'해외 거래처',contractorRegNumber:'9999999999'})]}));
 await assert.rejects(()=>T.run({files:[f],map:m,dryRun:true,out:()=>{}}),/연결표가 없어요/);
 fs.writeFileSync(m,JSON.stringify(MAP));
 const out=[];const r=await T.run({files:[f],map:m,dryRun:true,out:l=>out.push(l)});
 assert.deepEqual(r,{status:'dry-run',rows:1,skipped:1});
 assert.ok(out.some(l=>l.includes('2026-11 EXT_SICOR: 1건, 합계 110,000원')));assert.ok(out.some(l=>l.includes('해외 거래처: 1건')));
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
 await d.exec(fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-close-invoices.sql'),'utf8'));
 return d;
}
const KEY='k'.repeat(48),hash=crypto.createHash('sha256').update(KEY).digest('hex');

test('DB: 면세점·미미라인 제외, 새 판매처, 계산서 넣기·고치기, 열쇠·판매처 확인',async()=>{
 const d=await db();
 try{
  assert.deepEqual((await d.query(`select seller_code,type_code from erp.kr_b2c_sellers where seller_code in ('10180','10196','10293','EXT_SICOR','EXT_DAISO') order by 1`)).rows,
   [{seller_code:'10180',type_code:'X'},{seller_code:'10196',type_code:'X'},{seller_code:'10293',type_code:'X'},{seller_code:'EXT_DAISO',type_code:'D'},{seller_code:'EXT_SICOR',type_code:'C'}]);
  await d.query('insert into erp.b2c_sync_keys(key_hash) values($1)',[hash]);
  await d.exec('set role anon');
  const ing=(rows,key=KEY)=>d.query('select public.kr_b2c_ingest_close_invoices($1,$2::jsonb) r',[key,JSON.stringify({invoices:rows})]).then(q=>q.rows[0].r);
  const row=T.build([inv()],MAP).rows[0];
  await assert.rejects(()=>ing([row],'x'.repeat(48)),/열쇠/);
  assert.deepEqual(await ing([row]),{new:1,changed:0,same:0});
  assert.deepEqual(await ing([row]),{new:0,changed:0,same:1});
  assert.deepEqual(await ing([{...row,supply_amount:90000,vat_amount:9000,gross_amount:99000}]),{new:0,changed:1,same:0});
  await assert.rejects(()=>ing([{...row,gross_amount:1}]),/세금계산서 행/);
  await assert.rejects(()=>ing([{...row,seller_code:'10180'}]),/세금계산서 행/,'제외(X) 판매처에는 못 넣음');
  await assert.rejects(()=>d.query('select * from erp.kr_b2c_close_invoices'),/permission denied/);
  await d.exec('reset role');
  assert.deepEqual((await d.query('select seller_code,gross_amount::int g,written_date::text w from erp.kr_b2c_close_invoices')).rows,[{seller_code:'EXT_SICOR',g:99000,w:'2026-11-30'}]);
  await d.exec(fs.readFileSync(path.join(__dirname,'../sql/kr-b2c-close-invoices.sql'),'utf8'));
  assert.equal((await d.query(`select count(*)::int n from erp.kr_b2c_sellers where seller_code='10180' and note_text like '%이전: B2B%'`)).rows[0].n,0,'다시 적용해도 메모가 겹치지 않음');
 }finally{await d.close();}
});
