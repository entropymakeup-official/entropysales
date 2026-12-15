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
  assert.ok(p.usGaps.some(g=>g.startsWith('TikTok Shop')));assert.equal(p.gaps.length,0,'미국 채널은 원화 합계 gaps에 넣지 않는다');
});

const CS=require('../consignment-settlement.js');
const today='2026-06-30';
const base={invoices:[
  {id:'u1',no:'U1',customer:'국내사',order_date:'2026-06-01',status:'Ordered',ship_status:'준비중'},
  {id:'u2',no:'U2',customer:'해외사',order_date:'2026-06-02',status:'Ordered',ship_status:'준비중'},
  {id:'x1',no:'X1',customer:'해외사',order_date:'2026-06-03',status:'Cancelled',ship_status:'준비중'},
  {id:'p1',no:'P1',customer:'해외사',order_date:'2026-06-04',status:'Paid',ship_status:'준비중'},
  {id:'p2',no:'P2',customer:'해외사',order_date:'2026-06-05',status:'Paid',ship_status:'출고완료'},
  {id:'v1',no:'V1',customer:'국내사',order_date:'2026-06-06',status:'Provisional',ship_status:'준비중'},
],items:[['u1',100],['u2',200],['x1',400],['p1',800],['p2',1600],['v1',3200]].map(([invoice_id,price])=>({invoice_id,sales_type:'Paid',qty:1,price})),
customers:[{name:'국내사',tax:'과세',country:'South Korea'},{name:'해외사',tax:'영세',country:'Japan'}],today,
shipMissingEvidence:v=>v.id==='p2'};
const byKey=list=>Object.fromEntries(list.map(c=>[c.key,c]));

test('checks: B2B 미입금은 취소를 빼고 국내/해외로 나눈다',()=>{
  assert.equal(typeof CS.checkRows,'function');
  const c=byKey(M.checks({...base,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(c['b2b-unpaid'].count,2);assert.deepEqual(c['b2b-unpaid'].split,{kr:1,global:1});assert.equal(c['b2b-unpaid'].amount,300);
  assert.equal(c['b2b-unpaid'].state,'alert');
  assert.deepEqual(c['b2b-unpaid'].go,{page:'invoices',preset:{pay:'미입금'}});
  assert.equal(c['b2b-ship-wait'].count,1);assert.deepEqual(c['b2b-ship-wait'].go,{page:'invoices',preset:{pay:'입금완료',ship:'준비중'}});
  assert.equal(c['b2b-no-evidence'].count,1);
  assert.equal(c['provisional'].count,1);assert.equal(c['provisional'].amount,3200);
  assert.equal(c['tax-pending'].count,1,'과세 국내사 주문 u1이 세금 기준 확인 필요');
  assert.equal(c['b2c-stale'].state,'loading');assert.equal(c['consign'].state,'loading');
  assert.equal(c['docs'].state,'ok');assert.equal(c['docs'].count,0);
});

test('checks: B2C 적재 지연은 마지막 적재일이 3일 넘게 지난 채널',()=>{
  const b2c={kr:[{start:'2026-01-01',end:'2026-06-27'}],us:[{channel:'AMAZON',start:'2026-01-01',end:'2026-06-26'},{channel:'TIKTOK',start:'2026-01-01',end:'2026-06-29'}]};
  const c=byKey(M.checks({...base,b2c,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  // 국내 06-27은 3일 전 → 지연 아님, Amazon 06-26은 4일 전 → 지연, Shopify는 적재 기록 없음 → 지연
  assert.equal(c['b2c-stale'].count,2);
  assert.match(c['b2c-stale'].detail,/Amazon/);assert.match(c['b2c-stale'].detail,/Shopify/);assert.doesNotMatch(c['b2c-stale'].detail,/국내/);
});

test('checks: 서류 30일, 계약은 Contracts.alerts, 면세점은 확인 필요 줄, 승인 대기, 시트 오류',()=>{
  const docs=[{customer:'국내사',type:'인증서',exp_date:'2026-07-30'},{customer:'국내사',type:'인증서',exp_date:'2026-07-31'},{customer:'해외사',type:'계약',exp_date:'2026-06-01'},{customer:'해외사',type:'기타',exp_date:null}];
  const contracts={status:'ready',rows:[{status:'유효',end_date:'2026-09-28'},{status:'유효',end_date:'2026-09-29'},{status:'해지',end_date:'2026-07-01'}]};
  const approvals={status:'ready',isAdmin:true,requests:[{status:'pending'},{status:'approved'},{status:'pending'}]};
  const sheet={enabled:true,pending_count:5,failed_count:1,delayed_count:2,missing_count:0,checked_at:'2026-06-30T00:00:00Z',last_synced_at:null,problems:[]};
  const c=byKey(M.checks({...base,b2c:null,consign:{status:'error',rows:[]},contracts,docs,approvals,sheet,drive:{status:'ready'}}));
  assert.equal(c['docs'].count,2,'30일째(07-30)와 지난 서류');
  assert.equal(c['contracts'].count,1,'90일째(09-28)만, 해지 제외');
  assert.equal(c['consign'].state,'error');
  assert.equal(c['approvals'].count,2);
  assert.equal(c['sheet'].count,3);assert.equal(c['sheet'].state,'alert');
});

test('checks: 권한 없음과 없음 상태',()=>{
  const sheet={enabled:true,pending_count:0,failed_count:0,delayed_count:0,missing_count:0,checked_at:'2026-06-30T00:00:00Z',last_synced_at:'2026-06-30T00:00:00Z',problems:[]};
  const c=byKey(M.checks({...base,invoices:[],items:[],b2c:{kr:[{start:'2026-01-01',end:today}],us:M.US_CHANNELS.map(([channel])=>({channel,start:'2026-01-01',end:today}))},
    consign:{status:'ready',rows:[]},contracts:{status:'ready',rows:[]},docs:[],approvals:{status:'denied'},sheet,drive:{status:'ready'}}));
  assert.equal(c['approvals'].state,'denied');
  for(const k of ['b2b-unpaid','b2c-stale','consign','contracts','docs','sheet'])assert.equal(c[k].state,'ok',k);
});

test('checks: 미국 B2C 자료가 없으면 미국 채널은 건너뛴다',()=>{
  const b2c={kr:[{start:'2026-01-01',end:'2026-06-29'}],us:null};
  const c=byKey(M.checks({...base,b2c,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(c['b2c-stale'].count,0);assert.equal(c['b2c-stale'].state,'ok');
});

test('checks: 시트 권한 없음은 denied',()=>{
  const c=byKey(M.checks({...base,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:{status:'denied'},drive:{status:'ready'}}));
  assert.equal(c['sheet'].state,'denied');
});

test('checks: 세금 기준 확인 필요의 국내/해외 합은 건수와 같다',()=>{
  const c=byKey(M.checks({...base,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(c['tax-pending'].split.kr+c['tax-pending'].split.global,c['tax-pending'].count);
  // 단가 0인 Paid 줄: 금액은 0이어도 건수에는 들어가므로 나눔에도 들어가야 한다
  const z=byKey(M.checks({...base,invoices:[base.invoices[0]],items:[{invoice_id:'u1',sales_type:'Paid',qty:1,price:0}],b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(z['tax-pending'].count,1);assert.deepEqual(z['tax-pending'].split,{kr:1,global:0});
});

test('checks: B2C 읽기 오류는 error, 면세점 loading·idle은 loading (없음으로 보이지 않는다)',()=>{
  const e=byKey(M.checks({...base,b2c:{status:'error'},consign:{status:'loading',rows:[]},contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(e['b2c-stale'].state,'error');assert.equal(e['consign'].state,'loading');
  const i=byKey(M.checks({...base,b2c:null,consign:{status:'idle',rows:[]},contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(i['consign'].state,'loading');
});

test('checks: 증빙없음 칸은 선적서류 Drive 자료를 읽기 전에는 loading·error, 읽으면 센다',()=>{
  const args={...base,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null};
  assert.equal(byKey(M.checks({...args,drive:null}))['b2b-no-evidence'].state,'loading');
  assert.equal(byKey(M.checks({...args,drive:{status:'error'}}))['b2b-no-evidence'].state,'error');
  const r=byKey(M.checks({...args,drive:{status:'ready'}}))['b2b-no-evidence'];
  assert.equal(r.count,1);assert.equal(r.state,'alert');
});

test('checks: 가발주 금액은 amount_override를 따른다(B2B 대시보드와 같은 함수)',()=>{
  const it=[{invoice_id:'v1',sales_type:'Paid',qty:2,price:100,amount_override:777}];
  const c=byKey(M.checks({...base,invoices:[base.invoices[5]],items:it,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null,drive:{status:'ready'}}));
  assert.equal(c['provisional'].amount,777);
});

test('splitRange: 분기 단위로 나누고 끝은 오늘까지',()=>{
  assert.deepEqual(M.splitRange('2026-01-01','2026-12-15'),[
    {p_start:'2026-01-01',p_end:'2026-03-31'},{p_start:'2026-04-01',p_end:'2026-06-30'},
    {p_start:'2026-07-01',p_end:'2026-09-30'},{p_start:'2026-10-01',p_end:'2026-12-15'}]);
  assert.deepEqual(M.splitRange('2026-01-01','2026-01-01'),[{p_start:'2026-01-01',p_end:'2026-01-01'}]);
  assert.deepEqual(M.splitRange('2025-01-01','2025-12-31').length,4);
});

test('mergeParts: 조각을 합친 결과가 한 번에 부른 것과 같은 실적',()=>{
  const a={...krData,range:{start:'2026-01-01',end:'2026-03-31'},daily:[{d:'2026-03-02',s:'S1',rev:500,refund:0,orders:1,zero:0,canceled:0,units:1}],loaded_at:'2026-12-01'};
  const b={...krData,range:{start:'2026-04-01',end:'2026-06-30'},daily:[{d:'2026-04-02',s:'S1',rev:300,refund:0,orders:1,zero:0,canceled:0,units:1}],loaded_at:'2026-12-03'};
  const m=M.mergeParts([a,b],'2026-01-01','2026-06-30');
  assert.deepEqual(m.range,{start:'2026-01-01',end:'2026-06-30'});
  assert.equal(m.daily.length,2);
  assert.equal(m.loaded_at,'2026-12-03');
  assert.deepEqual(m.coverage,krData.coverage);
  const p=M.performance({invoices,items,customers,year:'2026',today:'2026-06-30',krData:m,usData:null});
  assert.equal(p.krB2c.total,800);
  assert.equal(p.krB2c.byMonth['2026-03'],500);
  assert.equal(p.krB2c.byMonth['2026-04'],300);
});
