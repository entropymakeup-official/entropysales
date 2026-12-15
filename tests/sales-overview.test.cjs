const {test}=require('node:test');
const assert=require('node:assert/strict');
const V=require('../sales-overview.js');
const M=require('../sales-overview-model.js');

const customers=[{name:'국내사',tax:'영세',country:'South Korea'},{name:'해외사',tax:'영세',country:'Japan'}];
const invoices=[{id:'a',no:'A',customer:'국내사',order_date:'2026-03-05',status:'Ordered',ship_status:'준비중'}];
const items=[{invoice_id:'a',sales_type:'Paid',qty:1,price:1000}];

test('실적: 카드 5개, 국내 B2C 없으면 제외 표시, 목표 문구 없음, 카드 이동',()=>{
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:null,usData:null});
  const html=V.renderPerformance(p,{years:['2026','2025'],loading:{kr:false,us:false},errors:{}});
  for(const t of ['원화 합계','국내 B2B','해외 B2B','국내 B2C','해외 B2C'])assert.match(html,new RegExp(t));
  assert.match(html,/국내 B2C 제외/);
  assert.doesNotMatch(html,/목표|달성/);
  assert.match(html,/go\('dash','kr'\)/);assert.match(html,/go\('dash','global'\)/);
  assert.match(html,/id="so-krw-chart"/);assert.match(html,/id="so-usd-chart"/);
});

test('실적: 읽는 중·오류 표시와 다시 시도',()=>{
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:null,usData:null});
  const html=V.renderPerformance(p,{years:['2026'],loading:{kr:true,us:false},errors:{us:'해외 B2C 자료를 불러오지 못했어요.'}});
  assert.match(html,/불러오는 중/);
  assert.match(html,/해외 B2C 자료를 불러오지 못했어요/);
  assert.match(html,/retrySalesOverview\('us'\)/);
  assert.match(html,/event\.stopPropagation\(\);retrySalesOverview\('us'\)/);
  assert.match(html,/onkeydown="event\.stopPropagation\(\)"/);
});

test('실적: 해외 B2C 자료가 있으면 USD 합계와 미국 일부 미적재를 해외 카드에만 보인다',()=>{
  const usData={coverage:[{channel:'AMAZON',start:'2026-01-01',end:'2026-06-30'},{channel:'TIKTOK',start:'2026-01-01',end:'2026-04-15'},{channel:'SHOPIFY',start:'2026-01-01',end:'2026-06-30'}],
    daily:[{d:'2026-03-01',ch:'AMAZON',rev:'10.50'},{d:'2026-03-02',ch:'TIKTOK',rev:'2.25'}]};
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:null,usData});
  const html=V.renderPerformance(p,{years:['2026'],loading:{kr:false,us:false},errors:{}});
  const us=html.split('해외 B2C (USD)')[1];
  assert.match(us,/\$12\.75/);assert.match(us,/일부 미적재: TikTok Shop/);
  const krw=html.split('원화 합계')[1].split('국내 B2B')[0];
  assert.doesNotMatch(krw,/TikTok|Shopify/);
});

test('점검: 칸 상태별 표시와 이동',()=>{
  const list=M.checks({invoices,items,customers,today:'2026-06-30',shipMissingEvidence:()=>false,b2c:null,consign:{status:'error'},contracts:{status:'ready',rows:[]},docs:[],approvals:{status:'denied'},sheet:null,drive:{status:'ready'}});
  const html=V.renderChecks(list);
  assert.match(html,/B2B 미입금/);assert.match(html,/국내 1/);
  assert.match(html,/openSalesOverviewCheck\('b2b-unpaid','kr'\)/);
  assert.match(html,/불러오지 못함/);assert.match(html,/retrySalesOverview\('consign'\)/);
  assert.match(html,/권한 없음/);
  assert.match(html,/불러오는 중/);
  assert.match(html,/<div class="val so-muted">없음<\/div>/);
});

test('영업 전체 화면: 브라우저처럼 app.js의 let·const 전역을 이름으로 읽어 그린다',async()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  const nodes={content:{innerHTML:''},'topbar-actions':{innerHTML:''}};
  const calls=[];
  const c={document:{getElementById:id=>id==='sales-overview'?(nodes.content.innerHTML.includes('sales-overview')?nodes.so||(nodes.so={innerHTML:''}):null):nodes[id]||null},console,__calls:calls};
  vm.createContext(c);
  for(const f of ['invoice-amounts.js','dashboard-model.js','kr-b2c-model.js','us-b2c-model.js','consignment-settlement.js','contracts.js','sheet-sync-status.js','sales-overview-model.js'])vm.runInContext(read(f),c);
  // app.js·dashboard-ui.js처럼 별도 스크립트에서 let·const·function으로 선언한다(globalThis 속성이 아님).
  vm.runInContext(`let _invoices=${JSON.stringify(invoices)},_items=${JSON.stringify(items)},_customers=${JSON.stringify(customers)},_docs=[];
    let _consignmentState={status:'idle',rows:[]};
    async function loadDashboardConsignment(){_consignmentState={status:'ready',rows:[]};}
    const sb={rpc:async(name)=>{__calls.push(name);return {data:null,error:{message:'테스트'}};},from:()=>({select(){return this;},order(){return this;},range:async()=>({data:[],error:null})})};
    let _driveState='unloaded'; async function loadDriveDocs(){_driveState='ready';}
    function today(){return '2026-06-30';}
    function shipMissingEvidence(){return false;}
    function go(){}
    function openInvoices(){}`,c);
  vm.runInContext(read('sales-overview.js'),c);
  assert.equal(c._invoices,undefined,'let 전역은 globalThis 속성이 아니어야 이 테스트가 의미가 있다');
  c.renderSalesOverview();
  await new Promise(r=>setImmediate(r));
  const html=nodes.so.innerHTML;
  assert.match(html,/국내 B2B/);assert.match(html,/₩1,000/);
  assert.ok(calls.includes('get_kr_b2c_sales')&&calls.includes('get_us_b2c_sales'));
  assert.match(html,/자료를 불러오지 못했어요/);
  assert.match(html,/B2B 미입금/);
});
