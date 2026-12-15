const {test}=require('node:test');
const assert=require('node:assert/strict');
const O=require('../sales-overview.js');

const customers=[{name:'국내사',tax:'과세',country:'South Korea'},{name:'해외사',tax:'영세',country:'Japan'}];
const invoices=[
  {id:'a',no:'A',customer:'국내사',order_date:'2026-03-01',status:'Ordered'},
  {id:'b',no:'B',customer:'해외사',order_date:'2026-03-02',status:'Ordered'},
  {id:'c',no:'C',customer:'해외사',order_date:'2025-03-02',status:'Ordered'},
  {id:'d',no:'D',customer:'해외사',order_date:'2026-04-02',status:'Cancelled'},
];
const items=[['a',1000],['b',2000],['c',4000],['d',8000]].map(([id,price])=>({invoice_id:id,sales_type:'Paid',qty:1,price}));
const krData={range:{start:'2026-01-01',end:'2026-12-09'},coverage:[{start:'2026-01-01',end:'2026-12-09'}],
  sellers:[{code:'S1',name:'스마트스토어',type:'OWN_MALL'}],daily:[{d:'2026-05-01',s:'S1',rev:500,refund:0,orders:1}],products:[]};
const usData={range:{start:'2026-01-01',end:'2026-12-09'},coverage:[{ch:'AMAZON',start:'2026-01-01',end:'2026-12-09'},{ch:'TIKTOK',start:'2026-06-01',end:'2026-12-09'}],
  daily:[{d:'2026-05-01',ch:'AMAZON',rev:'10.50',orders:1},{d:'2026-07-01',ch:'TIKTOK',rev:'2.25',orders:1}],products:[]};

test('영업 전체: B2B는 거래처 국가로 국내/해외를 나누고 원화 합계에 국내 B2C를 더한다',()=>{
  const s=O.summarize({invoices,items,customers,year:'2026',krData,usData});
  assert.equal(s.b2b.kr.recordedRevenue,1000);
  assert.equal(s.b2b.global.recordedRevenue,2000,'다른 연도·취소 주문 제외');
  assert.ok(s.krB2c,'국내 B2C 자료가 있으면 합계에 들어간다');
  assert.equal(s.krwTotal,1000+2000+s.krB2c.rev);
});

test('영업 전체: 해외 B2C는 달러로 따로, 기간 일부만 적재된 채널도 적재분을 더하고 원화 합계에 넣지 않는다',()=>{
  const s=O.summarize({invoices,items,customers,year:'2026',krData:null,usData});
  assert.equal(s.usB2c.revCents,1275);
  assert.equal(s.krwTotal,3000);
  const html=O.render(s,{years:['2026'],loading:false,error:''});
  assert.match(html,/\$12\.75/);assert.match(html,/국내 B2C 제외/);assert.match(html,/환산 안 함/);
  assert.match(html,/go\('dash','kr'\)/);assert.match(html,/go\('dash','global'\)/);
});

test('영업 전체: 2026년에만 B2B 연간 목표 달성률을 보여 준다',()=>{
  assert.ok(O.summarize({invoices,items,customers,year:'2026'}).goal);
  assert.equal(O.summarize({invoices,items,customers,year:'2025'}).goal,null);
});

test('영업 전체 화면: 브라우저처럼 app.js의 let·const 전역(_invoices, sb)을 이름으로 읽어 그린다',async()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  const nodes={content:{innerHTML:''},'topbar-actions':{innerHTML:''}};
  const calls=[];
  const c={document:{getElementById:id=>id==='sales-overview'?(nodes.content.innerHTML.includes('sales-overview')?{}:null):nodes[id]||null},console};
  vm.createContext(c);
  for(const f of ['invoice-amounts.js','dashboard-model.js','kr-b2c-model.js','us-b2c-model.js'])vm.runInContext(read(f),c);
  // app.js처럼 별도 스크립트에서 let·const·function으로 선언한다(globalThis 속성이 아님).
  vm.runInContext(`let _invoices=${JSON.stringify(invoices)},_items=${JSON.stringify(items)},_customers=${JSON.stringify(customers)};
    const sb={rpc:async(name,args)=>{__calls.push(name);return {data:null,error:{message:'테스트'}};}};
    function today(){return '2026-06-30';}`,Object.assign(c,{__calls:calls}));
  vm.runInContext(read('sales-overview.js'),c);
  assert.equal(c._invoices,undefined,'let 전역은 globalThis 속성이 아니어야 이 테스트가 의미가 있다');
  c.renderSalesOverview();
  assert.match(nodes.content.innerHTML,/국내 B2B/);
  assert.match(nodes.content.innerHTML,/₩1,000/);
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls.sort(),['get_kr_b2c_sales','get_us_b2c_sales']);
  assert.match(nodes.content.innerHTML,/자료를 불러오지 못했어요/);
});
