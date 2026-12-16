const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const M=require('../us-b2c-model.js');
const Page=require('../us-b2c.js');

const cov=[{channel:'AMAZON',start:'2025-01-01',end:'2025-06-30'},{channel:'AMAZON',start:'2025-07-01',end:'2025-11-30'},{channel:'TIKTOK',start:'2025-01-01',end:'2025-10-11'},{channel:'SHOPIFY',start:'2025-01-01',end:'2025-10-22'}];

test('coverage and default range follow channel ends',()=>{
 assert.equal(M.covers(cov.filter(r=>r.channel==='AMAZON'),'2025-03-01','2025-11-30'),true);
 assert.equal(M.covers([{start:'2025-01-01',end:'2025-01-10'},{start:'2025-01-12',end:'2025-01-31'}],'2025-01-01','2025-01-31'),false,'빈 날이 있으면 덮지 않음');
 assert.deepEqual(M.defaultRange(cov,'ALL'),{start:'2024-11-01',end:'2025-10-11'},'전체는 가장 이른 끝일');
 assert.deepEqual(M.defaultRange(cov,'AMAZON'),{start:'2024-12-01',end:'2025-11-30'},'채널은 그 채널 끝일');
 assert.equal(M.defaultRange([],'ALL'),null);
 assert.equal(M.validDate('2025-02-30'),false);assert.equal(M.validDate('2025-02-28'),true);
});

test('summary excludes partially covered channels from totals and series',()=>{
 const data={range:{start:'2025-10-01',end:'2025-11-30'},coverage:cov,snapshot:'2026-12-02',
  daily:[{d:'2025-10-02',ch:'AMAZON',rev:'10.10',orders:2,zero:1,canceled:1,unpriced:0,units:3,refund:'1.00'},{d:'2025-11-03',ch:'AMAZON',rev:20.2,orders:1,zero:0,canceled:0,unpriced:0,units:1,refund:0},
   {d:'2025-10-05',ch:'TIKTOK',rev:5,orders:1,zero:0,canceled:0,unpriced:0,units:1,refund:null}],
  products:[{ch:'AMAZON',sku:'A1',name:'Lip',rev:'30.30',units:4,orders:3},{ch:'TIKTOK',sku:'T1',name:'Tint',rev:5,units:1,orders:1}]};
 const s=M.summarize(data,'ALL','month');
 assert.deepEqual(s.excluded,['TIKTOK','SHOPIFY']);
 assert.equal(s.total.revCents,3030);assert.equal(s.total.orders,3);assert.equal(s.totalAovCents,1010);assert.equal(s.total.refundCents,100);
 assert.equal(s.cards.find(c=>c.channel==='AMAZON').sharePct,100);
 assert.deepEqual(s.monthly.map(m=>[m.key,m.byChannel.AMAZON,m.byChannel.TIKTOK]),[['2025-10',1010,null],['2025-11',2020,null]]);
 assert.equal(s.products.length,2,'상품 표는 선택 채널 기준(합계 제외와 별개)');
 const t=M.summarize({...data,range:{start:'2025-10-01',end:'2025-10-11'}},'TIKTOK','week');
 assert.equal(t.cards[0].covered,true);assert.equal(t.total.refundCents,null,'환불 값이 빠진 날이 있으면 모름');
 assert.deepEqual(t.trend.map(x=>x.key),['2025-09-29','2025-10-06']);
 assert.equal(M.usd(-1234567),'-$12,345.67');assert.equal(M.usd(null),'—');
 const html=Page.render(data,'ALL','month').html;
 assert.match(html,/합계에서 뺐어요/);assert.match(html,/\$30\.30/);
 assert.doesNotMatch(Page.render({...data,products:[{ch:'AMAZON',sku:'<img src=x>',name:'"x"',rev:1,units:1,orders:1}]},'AMAZON','month').html,/<img/,'상품명·SKU는 이스케이프');
});

test('get_us_b2c_sales aggregates like the ERP view and only for company users',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;create schema erp;
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   grant usage on schema auth to authenticated;grant execute on function auth.jwt(),auth.uid() to authenticated;
   create table erp.common_order_channel(order_channel_id bigint primary key,channel_code text);
   create table erp.sales_channel_order(channel_order_id bigint primary key,order_channel_id bigint,country_code text,sales_on date,is_canceled boolean,record_state_code text);
   create table erp.sales_channel_order_line(channel_order_line_id bigint primary key,channel_order_id bigint,external_sku text,product_name_snapshot text,quantity numeric,net_amount numeric,refund_amount numeric,is_canceled boolean);
   create table erp.system_channel_import_batch(channel_import_batch_id bigint primary key,order_channel_id bigint,country_code text,report_kind text,source_kind_code text,coverage_start_on date,coverage_end_on date);
   insert into erp.common_order_channel values(1,'AMAZON'),(2,'TIKTOK'),(3,'SHOPIFY'),(4,'COUPANG');
   insert into erp.system_channel_import_batch values(1,1,'US','orders','file','2025-01-01','2025-11-30'),(2,4,'KR','domestic_bundle','file','2025-01-01','2025-12-31');
   insert into erp.sales_channel_order values
    (1,1,'US','2025-10-01',false,'posted'),(2,1,'US','2025-10-01',false,'posted'),(3,1,'US','2025-10-01',true,'posted'),
    (4,1,'US','2025-10-02',false,'draft'),(5,1,'US','2025-10-02',false,'posted'),(6,4,'US','2025-10-02',false,'posted');
   insert into erp.sales_channel_order_line values
    (1,1,'A1','Lip',2,10.50,0,false),(2,1,'A2','Tint',1,5,0,true),
    (3,2,'A1','Lip',1,0,0,false),
    (4,3,'A1','Lip',1,9,9,false),
    (5,4,'A1','Lip',1,100,0,false),
    (6,5,'A2','Tint',1,7.25,null,false),(7,6,'X','Other',1,50,0,false);`);
  await db.exec(fs.readFileSync(path.join(__dirname,'../sql/us-b2c-sales.sql'),'utf8'));
  const call=()=>db.query("select public.get_us_b2c_sales('2025-10-01','2025-10-31') r").then(x=>x.rows[0].r);
  const login=async email=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",['00000000-0000-0000-0000-000000000001',JSON.stringify({email})]);await db.exec('set role authenticated');};
  await db.exec('set role anon');await assert.rejects(call,/permission denied/);
  await login('someone@example.com');await assert.rejects(call,/Unauthorized/);
  await login('member@entropymakeup.com');
  const r=await call();
  assert.deepEqual(r.coverage,[{channel:'AMAZON',start:'2025-01-01',end:'2025-11-30'}]);
  const d1=r.daily.find(x=>x.d==='2025-10-01'),d2=r.daily.find(x=>x.d==='2025-10-02');
  assert.equal(Number(d1.rev),10.5);assert.equal(d1.orders,1);assert.equal(d1.zero,1);assert.equal(d1.canceled,1);assert.equal(Number(d1.units),3);assert.equal(Number(d1.refund),0);
  assert.equal(Number(d2.rev),7.25);assert.equal(d2.refund,null,'환불 값이 빠진 주문이 있으면 null');
  assert.equal(r.daily.length,2,'다른 채널·draft는 제외');
  assert.deepEqual(r.products.map(p=>[p.sku,Number(p.rev),Number(p.units),p.orders]),[['A1',10.5,3,2],['A2',7.25,1,1]]);
  await assert.rejects(()=>db.query("select public.get_us_b2c_sales('2025-10-02','2025-10-01')"),/INVALID_RANGE/);
  await assert.rejects(()=>db.query("select public.get_us_b2c_sales('2023-01-01','2025-10-01')"),/RANGE_TOO_LONG/);
 }finally{await db.close();}
});

test('menu tabs fix the channel and keep each channel range separately',async()=>{
 const els={};const doc={getElementById:id=>(els[id]??={id,innerHTML:'',value:''})};
 const calls=[];
 const client={rpc:async(_,a)=>{calls.push(a);return {data:{range:{start:a.p_start,end:a.p_end},coverage:cov,daily:[],products:[],snapshot:'2026-12-02'},error:null};}};
 const page=Page.mountTab({client,doc,Chart:null});
 await page.show('AMAZON');
 assert.deepEqual(page.state.range,{start:'2024-12-01',end:'2025-11-30'});
 assert.doesNotMatch(els['topbar-actions'].innerHTML,/ub-ch/,'채널 선택 상자는 없음(메뉴로 고름)');
 await page.show('TIKTOK');
 assert.deepEqual(page.state.range,{start:'2024-11-01',end:'2025-10-11'});
 const n=calls.length;await page.show('AMAZON');
 assert.equal(calls.length,n,'돌아오면 기억한 결과를 다시 씀');assert.equal(page.state.range.end,'2025-11-30');
 page.hide();assert.equal(els['topbar-actions'].innerHTML,'');
});
