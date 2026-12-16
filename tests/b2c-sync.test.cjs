const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const C=require('../tools/b2c-sync-core.cjs');
const S=require('../tools/b2c-sync.cjs');

const HEAD=['amazon-order-id','merchant-order-id','purchase-date','last-updated-date','order-status','fulfillment-channel','sales-channel','order-channel','url','ship-service-level','product-name','sku','asin','item-status','quantity','currency','item-price','item-tax','shipping-price','shipping-tax','gift-wrap-price','gift-wrap-tax','item-promotion-discount','ship-promotion-discount','ship-city','ship-state','ship-postal-code','ship-country','promotion-ids','order-item-id'];
const row=o=>HEAD.map(h=>o[h]??'').join('\t');
const base={'fulfillment-channel':'Amazon','sales-channel':'Amazon.com','currency':'USD','item-status':'Shipped','order-status':'Shipped','quantity':'1','ship-city':'X'};
const tsv=rows=>[HEAD.join('\t'),...rows.map(r=>row({...base,...r}))].join('\r\n')+'\r\n';

test('amazon report: latest row wins, Non-Amazon excluded, PT day and net like ERP',()=>{
 const text=tsv([
  {'amazon-order-id':'111-1','order-item-id':'A','purchase-date':'2026-11-02T06:30:00+00:00','last-updated-date':'2026-11-02T07:00:00+00:00','order-status':'Pending','item-status':'Unshipped','sku':'S1','asin':'B1','product-name':'Lip "Red"','quantity':'2','item-price':'','item-promotion-discount':''},
  {'amazon-order-id':'111-1','order-item-id':'A','purchase-date':'2026-11-02T06:30:00+00:00','last-updated-date':'2026-11-03T07:00:00+00:00','sku':'S1','asin':'B1','product-name':'Lip "Red"','quantity':'2','item-price':'20.00','item-tax':'1.50','shipping-price':'0.00','item-promotion-discount':'2.50'},
  {'amazon-order-id':'111-1','order-item-id':'B','purchase-date':'2026-11-02T06:30:00+00:00','last-updated-date':'2026-11-03T07:00:00+00:00','sku':'S2','asin':'B2','item-status':'Cancelled','item-price':'5.00'},
  {'amazon-order-id':'222-2','order-item-id':'C','purchase-date':'2026-11-02T20:00:00+00:00','last-updated-date':'2026-11-02T20:00:00+00:00','sales-channel':'Non-Amazon','sku':'S1','item-price':'9.00'},
  {'amazon-order-id':'333-3','order-item-id':'D','purchase-date':'2026-11-03T01:00:00+00:00','last-updated-date':'2026-11-03T01:00:00+00:00','order-status':'Cancelled','item-status':'Cancelled','sku':'S1','item-price':''},
 ]);
 const lines=C.parseAmazonReport(text);assert.equal(lines.length,4,'같은 주문 항목은 하나');
 const r=C.normalizeAmazon(lines);
 assert.equal(r.excluded,1);assert.equal(r.errors.length,0);
 const o=r.orders.find(x=>x.externalOrderNumber==='111-1');
 assert.equal(o.salesOn,'2026-11-01','UTC 11/2 06:30 = PT 11/1');assert.equal(o.orderStatusText,'Shipped');assert.equal(o.isCanceled,false);
 assert.equal(o.lines[0].net,1750n);assert.equal(o.lines[0].discount,250n);assert.equal(o.lines[1].isCanceled,true);assert.equal(o.tax,150n);
 assert.equal(o.lines[0].name,'Lip "Red"');assert.deepEqual(o.lines[0].extra,{asin:'B1'});
 const c=r.orders.find(x=>x.externalOrderNumber==='333-3');assert.equal(c.isCanceled,true);assert.equal(c.lines[0].net,null,'가격 미정');
 assert.throws(()=>C.parseAmazonReport(tsv([{'amazon-order-id':'9','order-item-id':'Z','purchase-date':'2026-11-02T06:30:00+00:00','last-updated-date':'2026-11-02T06:30:00+00:00','currency':'CAD','item-price':'1'}])),/UNSUPPORTED_CURRENCY/);
});

test('shopify node: subtotal allocated by line weights, refund on first line, voided = canceled',()=>{
 const m=a=>({shopMoney:{amount:a,currencyCode:'USD'}});
 const n={name:'#1001',createdAt:'2026-10-22T08:00:00Z',cancelledAt:null,displayFinancialStatus:'PARTIALLY_REFUNDED',subtotalPriceSet:m('27.00'),totalShippingPriceSet:m('5.00'),totalTaxSet:m('2.10'),totalRefundedSet:m('3.00'),
  lineItems:{nodes:[{sku:'A',name:'Tint',quantity:2,originalUnitPriceSet:m('10.00'),discountAllocations:[{allocatedAmountSet:m('2.00')}]},{sku:'B',name:'Balm',quantity:1,originalUnitPriceSet:m('10.00'),discountAllocations:[]}]}};
 const o=C.normalizeShopifyNode(n);
 assert.equal(o.salesOn,'2026-10-22');assert.equal(o.orderStatusText,'partially_refunded');assert.equal(o.isCanceled,false);
 assert.deepEqual(o.lines.map(l=>[l.gross,l.net,l.discount,l.refund]),[[2000n,1736n,264n,300n],[1000n,964n,36n,0n]],'(단가×수량−할인) 1800:1000 비율로 27.00을 나눔');
 assert.equal(o.lines.reduce((a,l)=>a+l.net,0n),2700n,'라인 합 = Subtotal');
 assert.equal(C.normalizeShopifyNode({...n,displayFinancialStatus:'VOIDED'}).isCanceled,true);
 const bad=C.normalizeShopify([{...n,subtotalPriceSet:{shopMoney:{amount:'1.00',currencyCode:'CAD'}}}]);assert.equal(bad.errors[0].code,'UNSUPPORTED_CURRENCY');
});

test('chunks cover the whole range without gaps, including days with no orders',()=>{
 const mk=(id,day)=>({externalOrderNumber:id,salesOn:day,orderedAt:C.pacificStart(day),orderStatusText:'Shipped',isCanceled:false,shipping:null,tax:null,lines:[{sku:'S',name:'N',quantity:1,gross:100n,discount:0n,net:100n,refund:null,isCanceled:false,extra:{}}]});
 const orders=[mk('a','2026-11-02'),mk('b','2026-11-02'),mk('c','2026-11-05'),mk('d','2026-11-09')];
 const ch=C.planChunks({channel:'AMAZON',start:'2026-11-01',end:'2026-11-10',orders,label:'t',maxOrders:2});
 assert.deepEqual(ch.map(c=>[c.coverage_start_on,c.coverage_end_on,c.orders.length]),[['2026-11-01','2026-11-04',2],['2026-11-05','2026-11-10',2]]);
 assert.equal(ch[0].orders[0].lines[0].net_amount,'1.00');assert.match(ch[0].source_sha256,/^[0-9a-f]{64}$/);
 const empty=C.planChunks({channel:'AMAZON',start:'2026-11-01',end:'2026-11-03',orders:[],label:'t'});
 assert.deepEqual(empty.map(c=>[c.coverage_start_on,c.coverage_end_on,c.orders.length]),[['2026-11-01','2026-11-03',0]]);
 assert.throws(()=>C.planChunks({channel:'AMAZON',start:'2026-11-01',end:'2026-11-03',orders:[mk('a','2026-11-02'),mk('a','2026-11-02')],label:'t'}),/DUPLICATE_ORDER/);
});

test('sync window: 30 days back, earlier when a gap exists, capped at 90 days',()=>{
 const now=Date.parse('2026-12-03T01:00:00Z'); // PT 12/2 17:00 → 어제 12/1
 assert.deepEqual(C.syncWindow({lastCovered:'2026-11-30',nowMs:now}),{start:'2026-11-02',end:'2026-12-01'});
 assert.deepEqual(C.syncWindow({lastCovered:'2026-10-21',nowMs:now}),{start:'2026-10-22',end:'2026-12-01'});
 assert.deepEqual(C.syncWindow({lastCovered:'2025-01-01',nowMs:now}),{start:'2026-09-03',end:'2026-12-01'});
 assert.deepEqual(C.splitRange('2026-10-22','2026-12-01',30),[['2026-10-22','2026-11-20'],['2026-11-21','2026-12-01']]);
 assert.equal(C.pacificStart('2026-11-02'),'2026-11-02T08:00:00.000Z');assert.equal(C.pacificEnd('2026-11-01'),'2026-11-02T07:59:59.000Z','서머타임 끝나는 날(11/1)');assert.equal(C.pacificStart('2026-10-31'),'2026-10-31T07:00:00.000Z');
});

async function db(){
 const d=new PGlite();
 await d.exec(`create role anon;create role authenticated;create schema erp;
  create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text);
  insert into erp.common_order_channel values(1,'AMAZON'),(2,'TIKTOK'),(3,'SHOPIFY');
  create table erp.system_channel_import_batch(channel_import_batch_id bigint generated always as identity primary key,order_channel_id bigint,country_code text not null,report_kind text not null,source_file_name text not null,source_sha256 text not null unique,coverage_start_on date not null,coverage_end_on date not null,row_count integer not null,loaded_at timestamptz not null default now(),source_kind_code text not null default 'file',source_code text);
  create table erp.sales_channel_order(channel_order_id bigint generated always as identity primary key,order_channel_id bigint not null,country_code text not null,external_order_number text not null,ordered_at timestamptz not null,sales_on date not null,order_status_text text not null,is_canceled boolean not null default false,currency_code text not null,shipping_amount numeric,tax_amount numeric,channel_import_batch_id bigint not null,created_at timestamptz,updated_at timestamptz,entry_source_code text not null default 'import',record_state_code text not null default 'posted',revision integer not null default 1,has_manual_changes boolean not null default false,unique(order_channel_id,country_code,external_order_number));
  create table erp.sales_channel_order_line(channel_order_line_id bigint generated always as identity primary key,channel_order_id bigint not null,line_number integer not null,external_sku text,product_name_snapshot text,quantity numeric not null,gross_amount numeric,discount_amount numeric,net_amount numeric,refund_amount numeric,is_canceled boolean not null default false,source_extra jsonb not null default '{}',created_at timestamptz,updated_at timestamptz,unique(channel_order_id,line_number));
  create table erp.sales_channel_order_event(channel_order_event_id bigint generated always as identity primary key,channel_order_id bigint,order_channel_id bigint not null,external_order_number text not null,actor_employee_code text not null,event_kind_code text not null,change_reason text not null,before_record jsonb,after_record jsonb not null,request_key uuid not null,request_fingerprint text not null,created_at timestamptz not null default now(),unique(request_key,order_channel_id,external_order_number));`);
 await d.exec(fs.readFileSync(path.join(__dirname,'../sql/b2c-sync.sql'),'utf8'));
 return d;
}
const KEY='k'.repeat(48),hash=crypto.createHash('sha256').update(KEY).digest('hex');
const order=(id,day,{status='Shipped',net='10.00',canceled=false}={})=>({external_order_number:id,ordered_at:C.pacificStart(day),sales_on:day,order_status_text:status,is_canceled:canceled,shipping_amount:null,tax_amount:'1.00',
 lines:[{external_sku:'S1',product_name:'Lip',quantity:'1',gross_amount:net,discount_amount:'0.00',net_amount:net,refund_amount:null,is_canceled:false,source_extra:{asin:'B1'}}]});
const input=(orders,sha,s='2026-11-01',e='2026-11-02')=>({channel:'AMAZON',source_file_name:'자동 업데이트 t',source_sha256:sha.repeat(64).slice(0,64),coverage_start_on:s,coverage_end_on:e,orders});

test('b2c_sync_ingest: key required, only changed orders get revision and history, manual orders skipped',async()=>{
 const d=await db();
 try{
  const call=(fn,args)=>d.query(`select public.${fn} r`,args).then(x=>x.rows[0].r);
  const ingest=p=>call('b2c_sync_ingest($1,$2::jsonb)',[KEY,JSON.stringify(p)]);
  await d.exec('set role anon');
  await assert.rejects(()=>ingest(input([order('A','2026-11-01')],'a')),/열쇠/);
  await d.exec('reset role');await d.query('insert into erp.b2c_sync_keys(key_hash,label_text) values($1,$2)',[hash,'테스트']);await d.exec('set role anon');
  await assert.rejects(()=>d.query('select * from erp.sales_channel_order'),/permission denied/);
  assert.deepEqual(await ingest(input([order('A','2026-11-01'),order('B','2026-11-02')],'a')),{replayed:false,new:2,changed:0,same:0,skipped:0});
  assert.deepEqual(await ingest(input([order('A','2026-11-01'),order('B','2026-11-02',{status:'Cancelled',canceled:true})],'b')),{replayed:false,new:0,changed:1,same:1,skipped:0});
  assert.deepEqual(await ingest(input([order('A','2026-11-01')],'b')),{replayed:true,new:0,changed:0,same:0,skipped:0},'같은 원본 해시는 다시 반영하지 않음');
  await assert.rejects(()=>ingest(input([order('A','2026-11-03')],'c')),/주문일/,'자료 기간 밖 주문');
  await assert.rejects(()=>ingest(input([],'d','2026-11-01','2099-01-01')),/어제까지/);
  await d.exec('reset role');
  const rows=(await d.query(`select external_order_number n,revision,is_canceled,order_status_text from erp.sales_channel_order order by 1`)).rows;
  assert.deepEqual(rows.map(r=>[r.n,r.revision,r.is_canceled]),[['A',1,false],['B',2,true]]);
  const ev=(await d.query(`select external_order_number n,actor_employee_code a,before_record is null fresh from erp.sales_channel_order_event order by channel_order_event_id`)).rows;
  assert.deepEqual(ev.map(e=>[e.n,e.a,e.fresh]),[['A','auto-sync',true],['B','auto-sync',true],['B','auto-sync',false]],'같은 주문은 이력 없음');
  await d.exec(`update erp.sales_channel_order set has_manual_changes=true where external_order_number='A'`);
  await d.exec('set role anon');
  assert.equal((await ingest(input([order('A','2026-11-01',{net:'99.00'})],'e'))).skipped,1);
  assert.deepEqual(await call('b2c_sync_status($1)',[KEY]),{AMAZON:'2026-11-02',TIKTOK:null,SHOPIFY:null});
  await call(`b2c_sync_report($1,'AMAZON','error',null,null,$2)`,[KEY,'x'.repeat(400)]);
  await d.exec('reset role');
  assert.equal((await d.query(`select length(message_text) n from erp.b2c_sync_runs`)).rows[0].n,300);
  assert.equal((await d.query(`select net_amount::text v from erp.sales_channel_order_line l join erp.sales_channel_order o using(channel_order_id) where external_order_number='A'`)).rows[0].v,'10.00','수기 수정 주문은 그대로');
 }finally{await d.close();}
});

test('runner: dry-run writes a local summary only; real run sends chunks and reports',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'b2c-sync-'));
 fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({supabase:{url:'https://db.example',anonKey:'anon'},secretsFile:'s',amazon:{enabled:true,credentialsFile:'a'},chunkOrders:1}));
 const text=tsv([{'amazon-order-id':'111-1','order-item-id':'A','purchase-date':'2026-11-02T20:00:00+00:00','last-updated-date':'2026-11-02T20:00:00+00:00','sku':'S1','item-price':'12.00'},
  {'amazon-order-id':'111-2','order-item-id':'B','purchase-date':'2026-11-03T20:00:00+00:00','last-updated-date':'2026-11-03T20:00:00+00:00','sku':'S1','item-price':'8.00'}]);
 const calls=[];
 const fetch=async(url,opt)=>{const body=JSON.parse(opt.body);calls.push({url,body});
  const r=url.endsWith('b2c_sync_status')?{AMAZON:'2026-11-01'}:url.endsWith('b2c_sync_ingest')?{replayed:false,new:body.p_input.orders.length,changed:0,same:0,skipped:0}:null;
  return {ok:true,status:200,text:async()=>JSON.stringify(r)};};
 const clients={amazon:()=>({allOrders:async()=>text})};
 const dpapi=f=>f==='s'?{SYNC_KEY:KEY}:{};
 const now=Date.parse('2026-11-05T01:00:00Z'),out=[];
 const dry=await S.run({dir,fetch,nowMs:now,dryRun:true,channels:['AMAZON'],range:{start:'2026-11-02',end:'2026-11-03'},dpapi,clients,out:x=>out.push(x)});
 assert.equal(dry.status,'ok');assert.equal(calls.length,0,'미리보기는 DB를 부르지 않음');
 const sum=JSON.parse(fs.readFileSync(path.join(dir,'dry-run-AMAZON.json'),'utf8'));assert.deepEqual(sum.days,{'2026-11-02':{orders:1,canceled:0,net:'12.00'},'2026-11-03':{orders:1,canceled:0,net:'8.00'}});
 const real=await S.run({dir,fetch,nowMs:now,channels:['AMAZON'],dpapi,clients,out:x=>out.push(x)});
 assert.equal(real.status,'ok');
 const ing=calls.filter(c=>c.url.endsWith('b2c_sync_ingest'));
 assert.deepEqual(ing.map(c=>[c.body.p_input.coverage_start_on,c.body.p_input.coverage_end_on]),[['2026-10-05','2026-11-02'],['2026-11-03','2026-11-03']],'어제(11/3)까지 30일, 빈틈 없이');
 const rep=calls.find(c=>c.url.endsWith('b2c_sync_report'));assert.equal(rep.body.p_status,'ok');assert.match(rep.body.p_message,/새 2/);
 assert.ok(!JSON.stringify(calls).includes('ship-city'),'구매자 주소 열은 보내지 않음');
 const failed=await S.run({dir,fetch,nowMs:now,channels:['AMAZON'],dpapi,clients:{amazon:()=>({allOrders:async()=>{throw new Error('HTTP 403 Unauthorized');}})},out:()=>{}});
 assert.equal(failed.status,'error');process.exitCode=0;
 assert.equal(calls.filter(c=>c.url.endsWith('b2c_sync_report')).at(-1).body.p_status,'error');
});

test('shopify client: Dev Dashboard app gets a client-credentials token once, then queries orders',async()=>{
 const calls=[];
 const fetch=async(url,opt)=>{calls.push({url,opt});
  if(url.endsWith('/admin/oauth/access_token'))return {ok:true,status:200,text:async()=>JSON.stringify({access_token:'tok-1',expires_in:86399})};
  const page=calls.filter(c=>c.url.endsWith('graphql.json')).length;
  return {ok:true,status:200,text:async()=>JSON.stringify({data:{orders:{pageInfo:{hasNextPage:page<2,endCursor:'c'+page},nodes:[{name:'#'+page,lineItems:{nodes:[]}}]}}})};};
 const config={shopify:{shop:'demo-shop.myshopify.com',apiVersion:'2025-10'}};
 const client=S.shopifyClient({config,secrets:{SHOPIFY_CLIENT_ID:'id',SHOPIFY_CLIENT_SECRET:'sec'},fetch});
 const orders=await client.orders('2026-10-01','2026-10-02');
 assert.equal(orders.length,2);
 const tok=calls.filter(c=>c.url.endsWith('/admin/oauth/access_token'));
 assert.equal(tok.length,1);
 assert.equal(new URLSearchParams(tok[0].opt.body).get('grant_type'),'client_credentials');
 assert.ok(calls.filter(c=>c.url.endsWith('graphql.json')).every(c=>c.opt.headers['X-Shopify-Access-Token']==='tok-1'));
 assert.throws(()=>S.shopifyClient({config,secrets:{},fetch}),/저장돼 있지 않아요/);
});
