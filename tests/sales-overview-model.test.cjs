const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../sales-overview-model.js');

const customers=[{name:'국내사',tax:'영세',country:'South Korea'},{name:'해외사',tax:'영세',country:'Japan'}];
const invoices=[
  {id:'a',no:'A',customer:'국내사',order_date:'2026-03-05',status:'Ordered'},
  {id:'b',no:'B',customer:'해외사',order_date:'2026-03-06',status:'Paid'},
  {id:'c',no:'C',customer:'해외사',order_date:'2026-04-01',status:'Cancelled'},
  {id:'d',no:'D',customer:'해외사',order_date:'2026-05-01',status:'Provisional'},
  {id:'e',no:'E',customer:'해외사',order_date:'2025-12-31',status:'Paid'},
];
const items=[['a',1000],['b',2000],['c',4000],['d',8000],['e',16000]].map(([invoice_id,price])=>({invoice_id,sales_type:'Paid',qty:1,price}));
const krData={range:{start:'2026-01-01',end:'2026-06-30'},coverage:[{start:'2026-02-10',end:'2026-06-30'}],
  sellers:[{code:'S1',name:'자사몰',type:'A'}],daily:[{d:'2026-03-02',s:'S1',rev:500,refund:0,orders:1,zero:0,canceled:0,units:1}],products:[]};
const usData={range:{start:'2026-01-01',end:'2026-06-30'},
  coverage:[{channel:'AMAZON',start:'2026-01-01',end:'2026-06-30'},{channel:'TIKTOK',start:'2026-01-01',end:'2026-04-15'}],
  daily:[{d:'2026-03-01',ch:'AMAZON',rev:'10.50',orders:1},{d:'2026-03-02',ch:'TIKTOK',rev:'2.25',orders:1}],products:[]};

test('monthCoverage: 미래·전체·일부·없음',()=>{
  const r=[{start:'2026-02-10',end:'2026-04-15'}];
  assert.equal(M.monthCoverage(r,'2026-01','2026-06-30'),'none');
  assert.equal(M.monthCoverage(r,'2026-02','2026-06-30'),'partial');
  assert.equal(M.monthCoverage(r,'2026-03','2026-06-30'),'full');
  assert.equal(M.monthCoverage(r,'2026-04','2026-06-30'),'partial');
  assert.equal(M.monthCoverage(r,'2026-07','2026-06-30'),'future');
  // 이번 달은 오늘까지만 덮이면 full
  assert.equal(M.monthCoverage([{start:'2026-06-01',end:'2026-06-20'}],'2026-06','2026-06-20'),'full');
});

test('performance: B2B는 발주월·국가로 나누고 취소·가발주·다른 연도는 뺀다',()=>{
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:null,usData:null});
  assert.equal(p.months.length,12);
  assert.equal(p.krB2b.total,1000);assert.equal(p.krB2b.byMonth['2026-03'],1000);
  assert.equal(p.globalB2b.total,2000);assert.equal(p.globalB2b.byMonth['2026-03'],2000);
  assert.equal(p.globalB2b.byMonth['2026-05']||0,0);
  assert.equal(p.krwTotal,3000);assert.equal(p.krwTotalExcludesKrB2c,true);
});

test('performance: 국내 B2C 월 합계와 적재 상태, 원화 합계에 더한다',()=>{
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData,usData:null});
  assert.equal(p.krB2c.byMonth['2026-03'],500);
  assert.equal(p.krB2c.status['2026-01'],'none');
  assert.equal(p.krB2c.status['2026-02'],'partial');
  assert.equal(p.krB2c.status['2026-03'],'full');
  assert.equal(p.krB2c.status['2026-07'],'future');
  assert.equal(p.krwTotal,3500);assert.equal(p.krwTotalExcludesKrB2c,false);
  assert.ok(p.gaps.some(g=>g.startsWith('국내 B2C')));
});

test('performance: 해외 B2C는 채널별 센트 합계와 채널별 적재 상태, 원화 합계에 넣지 않는다',()=>{
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:null,usData});
  assert.equal(p.usB2c.totalCents,1275);
  const tt=p.usB2c.channels.find(c=>c.code==='TIKTOK');
  assert.equal(tt.byMonth['2026-03'],225);
  assert.equal(tt.status['2026-04'],'partial');assert.equal(tt.status['2026-05'],'none');
  const sh=p.usB2c.channels.find(c=>c.code==='SHOPIFY');
  assert.equal(sh.totalCents,0);assert.equal(sh.status['2026-03'],'none');
  assert.equal(p.krwTotal,3000);
  assert.ok(p.gaps.some(g=>g.startsWith('TikTok Shop')));
});
