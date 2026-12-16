# 영업 전체 대시보드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사이드바 맨 위 '대시보드 · 영업 전체' 임시 화면을, 연도별 영역 월별 실적(위)과 지금 기준 점검 11칸(아래)으로 된 정식 화면으로 바꾼다.

**Architecture:** 순수 계산은 새 파일 `sales-overview-model.js`(Node·브라우저 겸용 UMD, 기존 `*-model.js` 패턴)에 둔다. 자료 읽기·화면 그리기·Chart.js는 `sales-overview.js`를 다시 써서 담당한다. 금액은 기존 계산 함수(`DashboardModel.summarizeSupply`, `KrB2cModel.summarize`, `UsB2cModel`, `ConsignmentSettlement.checkRows`, `Contracts.alerts`, `SheetSyncStatus.describe`)를 그대로 불러 메뉴 화면과 숫자가 같게 한다. 운영 DB 변경 없음.

**Tech Stack:** 바닐라 JS(빌드 없음), Supabase JS 클라이언트(`sb`), Chart.js 4(CDN), Node 내장 테스트(`node --test tests/*.test.cjs`).

**Spec:** `docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md`

## Global Constraints

- 운영 DB 스키마·함수 변경 없음. 읽기만 한다(SELECT, 기존 RPC).
- 목표·달성률을 넣지 않는다(2026 B2B 50억 카드 포함).
- 해외 B2C는 USD 그대로, 원화 합계에 넣지 않는다.
- 원화 합계 = 국내 B2B + 해외 B2B + 국내 B2C.
- B2B 국내/해외는 `DashboardModel.customerRegion`(거래처 마스터 `country`가 `South Korea`면 국내).
- 점검 기준: B2C 적재 지연 3일 초과, 서류 만료 30일 이내·경과, 계약은 `Contracts.alerts`(90일).
- 화면 문구는 한국어. 사용자에게 보이는 문구에 영어 상태 코드를 쓰지 않는다.
- `app.js`를 바꾸면 `index.html`의 `app.js?v=` 해시를 `sha256(app.js)` 앞 12자리로 갱신(`tests/asset-cache.test.cjs`). 다른 JS·CSS를 바꾸면 `?v=` 쿼리 값을 새 값으로 바꾼다.
- 새 JS 파일은 `package.json`의 `check` 스크립트에 `node --check`를 추가한다.
- 테스트·문서에는 가상 거래처·금액만 쓴다.

## File Structure

| 파일 | 역할 |
|---|---|
| `sales-overview-model.js` (새로 만듦) | 순수 계산: 달별 적재 상태, 영역별 월 실적, 점검 11칸 |
| `sales-overview.js` (다시 씀) | 브라우저: 자료 읽기(연도별 캐시, 칸별 상태), 화면 HTML, Chart.js, 카드·칸 이동 |
| `app.js` (수정) | `openInvoices(region,preset)`: 주문·인보이스를 필터를 고른 채 연다 |
| `index.html` (수정) | `sales-overview-model.js` 스크립트, 캐시 쿼리 |
| `style.css` (수정) | 점검 칸 스타일 |
| `package.json` (수정) | check 스크립트 |
| `tests/sales-overview-model.test.cjs` (새로 만듦) | 모델 단위 테스트 |
| `tests/sales-overview.test.cjs` (다시 씀) | 화면 HTML 테스트 |
| `tests/invoice-preset.test.cjs` (새로 만듦) | `openInvoices` 테스트 |
| `DASHBOARD-CHANGE.md` (수정) | 변경 기록 |

---

### Task 1: 달별 적재 상태와 영역별 월 실적 (모델)

**Files:**
- Create: `sales-overview-model.js`
- Test: `tests/sales-overview-model.test.cjs`
- Modify: `package.json` (check 스크립트에 `node --check sales-overview-model.js` 추가, `node --check sales-overview.js` 앞)

**Interfaces:**
- Consumes: `DashboardModel.summarizeSupply(invoices,items,{start,end},customers)` → `{rows:[{invoice,recordedRevenue,...}],pendingCount,pendingRevenue,...}`; `DashboardModel.invoicesInRegion(invoices,customers,region)`; `KrB2cModel.summarize(data,'ALL','month')` → `{monthly:[{key:'YYYY-MM',total}],total:{rev}}`; 해외 B2C RPC 자료 `{range,coverage:[{channel,start,end}],daily:[{d,ch,rev}]}`.
- Produces:
  - `SalesOverviewModel.monthCoverage(ranges,month,today)` → `'future'|'full'|'partial'|'none'` (`ranges`: `[{start,end}]`, `month`: `'YYYY-MM'`)
  - `SalesOverviewModel.performance({invoices,items,customers,year,today,krData,usData})` → 
    ```
    {year, months:['YYYY-01',…,'YYYY-12'],
     krB2b:{total, byMonth:{'YYYY-MM':원}},
     globalB2b:{total, byMonth},
     krB2c:null | {total, byMonth, status:{'YYYY-MM':상태}},
     usB2c:null | {totalCents, channels:[{code,label,totalCents,byMonth:{'YYYY-MM':센트},status:{'YYYY-MM':상태}}]},
     krwTotal, krwTotalExcludesKrB2c:boolean, gaps:['국내 B2C 2025-01~2025-03', …]}
    ```

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/sales-overview-model.test.cjs`:

```js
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
```

- [ ] **Step 2: 테스트가 실패하는지 확인**

Run: `node --test tests/sales-overview-model.test.cjs`
Expected: FAIL — `Cannot find module '../sales-overview-model.js'`

- [ ] **Step 3: 최소 구현**

`sales-overview-model.js`:

```js
// 영업 전체 대시보드의 순수 계산. 금액은 각 메뉴 화면과 같은 함수로 계산한다.
// 설계: docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md
(function(root,factory){
  const isNode=typeof module==='object'&&module.exports;
  const deps=isNode?{DM:require('./dashboard-model.js'),KM:require('./kr-b2c-model.js'),UM:require('./us-b2c-model.js')}
    :{DM:root.DashboardModel,KM:root.KrB2cModel,UM:root.UsB2cModel};
  const api=factory(deps);
  if(isNode)module.exports=api;else root.SalesOverviewModel=api;
})(typeof globalThis!=='undefined'?globalThis:this,function({DM,KM,UM}){
'use strict';
const DAY=86400000;
const ms=d=>Date.parse(d+'T00:00:00Z');
const iso=t=>new Date(t).toISOString().slice(0,10);
const addDays=(d,n)=>iso(ms(d)+n*DAY);
const monthEnd=m=>iso(Date.UTC(+m.slice(0,4),+m.slice(5,7),0));
const cents=v=>v==null||v===''?0:Math.round(Number(v)*100);
const US_CHANNELS=[['AMAZON','Amazon'],['TIKTOK','TikTok Shop'],['SHOPIFY','Shopify']];

// 한 달(오늘 이후는 잘라서)이 적재 기간에 얼마나 덮이는지.
function monthCoverage(ranges,month,today){
  const start=month+'-01';
  if(start>today)return 'future';
  const end=monthEnd(month)<today?monthEnd(month):today;
  const rs=(ranges||[]).filter(r=>r.start&&r.end&&r.start<=end&&r.end>=start).sort((a,b)=>a.start<b.start?-1:1);
  if(!rs.length)return 'none';
  let cur=start;
  for(const r of rs){if(r.start>cur)return 'partial';if(r.end>=cur)cur=addDays(r.end,1);if(cur>end)return 'full';}
  return cur>end?'full':'partial';
}
function monthsOf(year){return Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0'));}
// 미적재·일부 미적재 달을 '이름 시작~끝' 구간으로 묶는다.
function gapLabels(name,status,months){
  const out=[];let run=null;
  for(const m of months){
    const bad=status[m]==='none'||status[m]==='partial';
    if(bad){if(run)run.end=m;else run={start:m,end:m};}
    else if(run){out.push(run);run=null;}
  }
  if(run)out.push(run);
  return out.map(r=>`${name} ${r.start===r.end?r.start:r.start+'~'+r.end}`);
}
function b2bByMonth(invoices,items,customers,region,year){
  const s=DM.summarizeSupply(DM.invoicesInRegion(invoices,customers,region),items,{start:year+'-01-01',end:year+'-12-31'},customers);
  const byMonth={};let total=0;
  for(const r of s.rows){const m=String(r.invoice.order_date||'').slice(0,7);byMonth[m]=(byMonth[m]||0)+r.recordedRevenue;total+=r.recordedRevenue;}
  return {total,byMonth};
}
function performance({invoices,items,customers,year,today,krData,usData}){
  const months=monthsOf(year);
  const krB2b=b2bByMonth(invoices,items,customers,'kr',year);
  const globalB2b=b2bByMonth(invoices,items,customers,'global',year);
  const gaps=[];
  let krB2c=null;
  if(krData){
    const s=KM.summarize(krData,'ALL','month');
    const byMonth={};for(const b of s.monthly)byMonth[b.key]=b.total;
    const status={};for(const m of months)status[m]=monthCoverage(krData.coverage,m,today);
    krB2c={total:s.total.rev,byMonth,status};
    gaps.push(...gapLabels('국내 B2C',status,months));
  }
  let usB2c=null;
  if(usData){
    const channels=US_CHANNELS.map(([code,label])=>{
      const byMonth={};let totalCents=0;
      for(const r of usData.daily||[])if(r.ch===code){const m=String(r.d).slice(0,7);const c=cents(r.rev);byMonth[m]=(byMonth[m]||0)+c;totalCents+=c;}
      const ranges=(usData.coverage||[]).filter(r=>r.channel===code);
      const status={};for(const m of months)status[m]=monthCoverage(ranges,m,today);
      gaps.push(...gapLabels(label,status,months));
      return {code,label,totalCents,byMonth,status};
    });
    usB2c={totalCents:channels.reduce((a,c)=>a+c.totalCents,0),channels};
  }
  const krwTotal=krB2b.total+globalB2b.total+(krB2c?krB2c.total:0);
  return {year,months,krB2b,globalB2b,krB2c,usB2c,krwTotal,krwTotalExcludesKrB2c:!krB2c,gaps};
}
return {monthCoverage,performance,US_CHANNELS};
});
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `node --test tests/sales-overview-model.test.cjs`
Expected: PASS (4 tests)

국내 B2C 테스트 자료의 판매처 유형 `A`가 합계에 들어가는지(`IN_TOTAL`) 확인한다. 실패하면 `kr-b2c-model.js`의 `IN_TOTAL`을 다시 보고 테스트 자료의 `type`을 맞춘다(모델 코드는 고치지 않는다).

- [ ] **Step 5: package.json check에 추가하고 커밋**

`package.json`의 `check` 문자열에서 `node --check sales-overview.js` 앞에 `node --check sales-overview-model.js && `를 넣는다.

Run: `npm run -s check`
Expected: 출력 없이 종료 코드 0

```bash
git add sales-overview-model.js tests/sales-overview-model.test.cjs package.json
git commit -m "영업 전체: 영역별 월 실적·적재 상태 계산 모델"
```

---

### Task 2: 점검 11칸 (모델)

**Files:**
- Modify: `sales-overview-model.js`
- Test: `tests/sales-overview-model.test.cjs` (테스트 추가)

**Interfaces:**
- Consumes: `DashboardModel.summarizeSupply`, `DashboardModel.customerRegion`; `ConsignmentSettlement.checkRows(rows)` → `[{status:'ok'|'needs'|'fail',...}]`; `Contracts.alerts(row,today)` → `[{kind,days,label}]`; `SheetSyncStatus.describe(data)` → `{kind,title,data}`.
- Produces: `SalesOverviewModel.checks(input)`
  - input: `{invoices,items,customers,today,shipMissingEvidence:(invoice)=>boolean, b2c:{kr:coverage|null, us:coverage|null}|null, consign:{status,rows}|null, contracts:{status,rows}|null, docs:[{customer,type,exp_date}]|null, approvals:{status,requests,isAdmin}|null, sheet:data|null}`
    - 각 자료 칸: `null`이면 '불러오는 중', `{status:'error'}`면 '불러오지 못함', `{status:'denied'}`면 '권한 없음'.
  - output: `[{key,label,state:'ok'|'alert'|'loading'|'error'|'denied',count,amount?,split?:{kr,global},detail?:string,go:{page,region?,preset?}}]` 순서 고정:
    `b2b-unpaid, b2b-ship-wait, b2b-no-evidence, b2c-stale, tax-pending, provisional, consign, contracts, docs, approvals, sheet`

- [ ] **Step 1: 실패하는 테스트 추가**

`tests/sales-overview-model.test.cjs` 끝에 붙인다:

```js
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
  const c=byKey(M.checks({...base,b2c:null,consign:null,contracts:null,docs:[],approvals:null,sheet:null}));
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
  const c=byKey(M.checks({...base,b2c,consign:null,contracts:null,docs:[],approvals:null,sheet:null}));
  // 국내 06-27은 3일 전 → 지연 아님, Amazon 06-26은 4일 전 → 지연, Shopify는 적재 기록 없음 → 지연
  assert.equal(c['b2c-stale'].count,2);
  assert.match(c['b2c-stale'].detail,/Amazon/);assert.match(c['b2c-stale'].detail,/Shopify/);assert.doesNotMatch(c['b2c-stale'].detail,/국내/);
});

test('checks: 서류 30일, 계약은 Contracts.alerts, 면세점은 확인 필요 줄, 승인 대기, 시트 오류',()=>{
  const docs=[{customer:'국내사',type:'인증서',exp_date:'2026-07-30'},{customer:'국내사',type:'인증서',exp_date:'2026-07-31'},{customer:'해외사',type:'계약',exp_date:'2026-06-01'},{customer:'해외사',type:'기타',exp_date:null}];
  const contracts={status:'ready',rows:[{status:'유효',end_date:'2026-09-28'},{status:'유효',end_date:'2026-09-29'},{status:'해지',end_date:'2026-07-01'}]};
  const approvals={status:'ready',isAdmin:true,requests:[{status:'pending'},{status:'approved'},{status:'pending'}]};
  const sheet={enabled:true,pending_count:5,failed_count:1,delayed_count:2,missing_count:0,checked_at:'2026-06-30T00:00:00Z',last_synced_at:null,problems:[]};
  const c=byKey(M.checks({...base,b2c:null,consign:{status:'error',rows:[]},contracts,docs,approvals,sheet}));
  assert.equal(c['docs'].count,2,'30일째(07-30)와 지난 서류');
  assert.equal(c['contracts'].count,1,'90일째(09-28)만, 해지 제외');
  assert.equal(c['consign'].state,'error');
  assert.equal(c['approvals'].count,2);
  assert.equal(c['sheet'].count,3);assert.equal(c['sheet'].state,'alert');
});

test('checks: 권한 없음과 없음 상태',()=>{
  const sheet={enabled:true,pending_count:0,failed_count:0,delayed_count:0,missing_count:0,checked_at:'2026-06-30T00:00:00Z',last_synced_at:'2026-06-30T00:00:00Z',problems:[]};
  const c=byKey(M.checks({...base,invoices:[],items:[],b2c:{kr:[{start:'2026-01-01',end:today}],us:M.US_CHANNELS.map(([channel])=>({channel,start:'2026-01-01',end:today}))},
    consign:{status:'ready',rows:[]},contracts:{status:'ready',rows:[]},docs:[],approvals:{status:'denied'},sheet}));
  assert.equal(c['approvals'].state,'denied');
  for(const k of ['b2b-unpaid','b2c-stale','consign','contracts','docs','sheet'])assert.equal(c[k].state,'ok',k);
});
```

참고: 면세점 칸의 '확인 필요' 판정 경계(`checkRows` 결과 `status!=='ok'`)는 `consignment-settlement.js`에 이미 테스트가 있으므로 여기서는 오류 상태만 본다. `CS`는 `require`로 불러 모듈이 Node에서 로드되는지만 확인한다(`assert.equal(typeof CS.checkRows,'function')`를 첫 테스트에 넣어도 된다).

- [ ] **Step 2: 테스트가 실패하는지 확인**

Run: `node --test tests/sales-overview-model.test.cjs`
Expected: FAIL — `M.checks is not a function`

- [ ] **Step 3: 구현**

`sales-overview-model.js` factory 인자에 `CS`, `CT`(Contracts), `SS`(SheetSyncStatus)를 더한다:

```js
  const deps=isNode?{DM:require('./dashboard-model.js'),KM:require('./kr-b2c-model.js'),UM:require('./us-b2c-model.js'),
      CS:require('./consignment-settlement.js'),CT:require('./contracts.js'),SS:require('./sheet-sync-status.js')}
    :{DM:root.DashboardModel,KM:root.KrB2cModel,UM:root.UsB2cModel,CS:root.ConsignmentSettlement,CT:root.Contracts,SS:root.SheetSyncStatus};
```

`function({DM,KM,UM,CS,CT,SS})`로 바꾸고 `return` 앞에 추가한다:

```js
const STALE_DAYS=3,DOC_DAYS=30;
const daysBetween=(from,to)=>Math.round((ms(to)-ms(from))/DAY);
function cell(key,label,go,extra){return {key,label,go,state:'ok',count:0,...extra};}
function fromState(c,src){
  if(src==null)return {...c,state:'loading'};
  if(src.status==='error')return {...c,state:'error'};
  if(src.status==='denied')return {...c,state:'denied'};
  return null;
}
function counted(c,count,extra={}){return {...c,...extra,count,state:count?'alert':'ok'};}
function b2bCell(key,label,go,list,amountOf,customers,withAmount){
  const split={kr:0,global:0};let amount=0;
  for(const v of list){split[DM.customerRegion(customers,v.customer)]++;amount+=amountOf(v);}
  return counted(cell(key,label,go),list.length,withAmount?{split,amount}:{split});
}
function checks({invoices,items,customers,today,shipMissingEvidence,b2c,consign,contracts,docs,approvals,sheet}){
  const paidOf=v=>items.filter(i=>i.invoice_id===v.id&&i.sales_type==='Paid').reduce((a,i)=>a+(Number(i.qty)||0)*(Number(i.price)||0),0);
  const supply=DM.summarizeSupply(invoices,items,{start:'1900-01-01',end:'2999-12-31'},customers);
  const recordedById=new Map(supply.rows.map(r=>[r.invoice.id,r.recordedRevenue]));
  const recOf=v=>recordedById.get(v.id)??paidOf(v);
  const unpaid=invoices.filter(v=>!['Paid','Closed','Provisional','Cancelled'].includes(v.status));
  const shipWait=invoices.filter(v=>v.status==='Paid'&&(v.ship_status||'준비중')==='준비중');
  const noEvidence=invoices.filter(v=>v.status!=='Cancelled'&&shipMissingEvidence(v));
  const provisional=invoices.filter(v=>v.status==='Provisional');
  const pendingRows=supply.rows.filter(r=>r.pendingRevenue>0);
  const out=[];
  out.push(b2bCell('b2b-unpaid','B2B 미입금',{page:'invoices',preset:{pay:'미입금'}},unpaid,recOf,customers,true));
  out.push(b2bCell('b2b-ship-wait','B2B 출고 대기',{page:'invoices',preset:{pay:'입금완료',ship:'준비중'}},shipWait,recOf,customers,true));
  out.push(b2bCell('b2b-no-evidence','출고완료(증빙없음)',{page:'invoices',preset:{ship:'출고완료(증빙없음)'}},noEvidence,recOf,customers,false));
  // B2C 적재 지연
  {
    const c=cell('b2c-stale','B2C 자료 적재 지연',{page:'kr-b2c'});
    if(b2c==null)out.push({...c,state:'loading'});
    else{
      const sources=[['국내 B2C','kr-b2c',b2c.kr],...US_CHANNELS.map(([code,label])=>[label,code==='AMAZON'?'b2c-amazon':code==='TIKTOK'?'b2c-tiktok':'b2c-shopify',(b2c.us||[]).filter(r=>r.channel===code)])];
      const stale=[];
      for(const [label,page,ranges] of sources){
        if(ranges==null)continue;
        const end=(ranges||[]).map(r=>r.end).filter(Boolean).sort().pop()||null;
        if(!end||daysBetween(end,today)>STALE_DAYS)stale.push({label,page,end});
      }
      out.push(counted(c,stale.length,{detail:stale.map(s=>`${s.label} ${s.end?s.end+'까지':'적재 기록 없음'}`).join(' · '),go:{page:stale[0]?.page||'kr-b2c'}}));
    }
  }
  // 세금 기준 확인 필요 (전체 기간)
  {
    const list=pendingRows.map(r=>r.invoice);
    const split={kr:0,global:0};for(const v of list)split[DM.customerRegion(customers,v.customer)]++;
    out.push(counted(cell('tax-pending','세금 기준 확인 필요',{page:'dash'}),supply.pendingCount,{split,amount:supply.pendingRevenue}));
  }
  out.push(b2bCell('provisional','가발주',{page:'invoices',preset:{pay:'가발주'}},provisional,paidOf,customers,true));
  // 면세점 정산
  {
    const c=cell('consign','면세점 정산 확인 필요',{page:'consign'});
    out.push(fromState(c,consign)||counted(c,CS.checkRows(consign.rows||[]).filter(r=>r.status!=='ok').length));
  }
  // 계약
  {
    const c=cell('contracts','계약 갱신·만료 임박',{page:'contracts'});
    out.push(fromState(c,contracts)||counted(c,(contracts.rows||[]).filter(r=>CT.alerts(r,today).length).length));
  }
  // 거래처 서류
  {
    const c=cell('docs','거래처 서류 만료 임박',{page:'docs'});
    out.push(docs==null?{...c,state:'loading'}:counted(c,docs.filter(d=>d.exp_date&&daysBetween(today,d.exp_date)<=DOC_DAYS).length));
  }
  // 변경 요청
  {
    const c=cell('approvals','변경 요청 승인 대기',{href:'admin.html'});
    out.push(fromState(c,approvals)||counted(c,(approvals.requests||[]).filter(r=>r.status==='pending').length,{detail:approvals.isAdmin?'전체 요청':'내 요청'}));
  }
  // 시트 반영
  {
    const c=cell('sheet','Google 시트 반영 오류',{page:'invoices'});
    if(sheet==null)out.push({...c,state:'loading'});
    else if(sheet.status==='error')out.push({...c,state:'error'});
    else{
      const view=SS.describe(sheet);
      if(view.kind==='unavailable')out.push({...c,state:'error'});
      else{const d=view.data;const x=counted(c,d.failed_count+d.delayed_count+d.missing_count,{detail:view.kind==='paused'?view.title:''});if(view.kind==='paused')x.state='alert';out.push(x);}
    }
  }
  return out;
}
```

`return {monthCoverage,performance,US_CHANNELS};`를 `return {monthCoverage,performance,checks,US_CHANNELS,STALE_DAYS,DOC_DAYS};`로 바꾼다.

주의:
- `summarizeSupply`의 행은 `{invoice,recordedRevenue,revenue,pendingRevenue,foc,...}`이다. 칸의 `count`는 `supply.pendingCount`(대시보드 카드와 같은 값), 국내/해외 나눔은 `pendingRevenue>0`인 행으로 센다.
- `contracts.js`는 `tests/contracts.test.cjs`가 이미 Node에서 `require`하므로 그대로 불러도 된다.
- 시트 자동 반영이 중지(`paused`)되면 건수가 0이어도 칸을 강조한다(위 코드의 `x.state='alert'`).

- [ ] **Step 4: 테스트 통과 확인**

Run: `node --test tests/sales-overview-model.test.cjs`
Expected: PASS (8 tests)

- [ ] **Step 5: 커밋**

```bash
git add sales-overview-model.js tests/sales-overview-model.test.cjs
git commit -m "영업 전체: 점검 11칸 계산"
```

---

### Task 3: 주문·인보이스를 필터를 고른 채 열기

**Files:**
- Modify: `app.js` (`renderInvoices` 근처, 현재 `function renderInvoices(){` 행)
- Test: `tests/invoice-preset.test.cjs`

**Interfaces:**
- Consumes: 기존 `go(page,region)`, `renderInvoices()`, 필터 요소 id `fi-pay`, `fi-sh`.
- Produces: `openInvoices(region,preset)` — `region`: `'kr'|'global'`, `preset`: `{pay?:string, ship?:string}`. 주문·인보이스 화면을 열고 필터 값을 넣은 뒤 `filterInv()`를 부른다.

- [ ] **Step 1: 실패하는 테스트**

`tests/invoice-preset.test.cjs`:

```js
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');

test('openInvoices: 고른 쪽 주문·인보이스를 열고 필터를 넣는다',()=>{
  const els={'fi-pay':{value:''},'fi-sh':{value:''}};
  const log=[];
  const c={document:{getElementById:id=>els[id]||null},go:(p,r)=>log.push(['go',p,r]),filterInv:()=>log.push(['filter',els['fi-pay'].value,els['fi-sh'].value])};
  vm.createContext(c);
  const start=app.indexOf('function openInvoices(');
  assert.ok(start>0,'openInvoices가 있어야 한다');
  vm.runInContext(app.slice(start,app.indexOf('\n}\n',start)+3),c);
  c.openInvoices('global',{pay:'입금완료',ship:'준비중'});
  assert.deepEqual(log,[['go','invoices','global'],['filter','입금완료','준비중']]);
  log.length=0;els['fi-pay'].value='x';els['fi-sh'].value='y';
  c.openInvoices('kr',{});
  assert.deepEqual(log,[['go','invoices','kr'],['filter','','']]);
});
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/invoice-preset.test.cjs`
Expected: FAIL — `openInvoices가 있어야 한다`

- [ ] **Step 3: 구현**

`app.js`에서 `function renderInvoices(){` 바로 위에 추가:

```js
// 영업 전체 대시보드 점검 칸에서 온 이동: 고른 쪽 주문·인보이스를 열고 입금·출고 필터를 미리 고른다.
function openInvoices(region,preset={}){
  go('invoices',region);
  const pay=document.getElementById('fi-pay'),sh=document.getElementById('fi-sh');
  if(pay)pay.value=preset.pay||'';
  if(sh)sh.value=preset.ship||'';
  filterInv();
}
```

`index.html`의 `app.js?v=`를 새 해시로 바꾼다:

Run: `node -e "console.log(require('crypto').createHash('sha256').update(require('fs').readFileSync('app.js')).digest('hex').slice(0,12))"`
그 값으로 `index.html`의 `<script src="app.js?v=…"></script>`를 바꾼다.

- [ ] **Step 4: 통과 확인**

Run: `node --test tests/invoice-preset.test.cjs tests/asset-cache.test.cjs`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add app.js index.html tests/invoice-preset.test.cjs
git commit -m "주문·인보이스: 필터를 고른 채 여는 openInvoices"
```

---

### Task 4: 영업 전체 화면 다시 쓰기 (자료 읽기·HTML·그래프)

**Files:**
- Modify (전체 교체): `sales-overview.js`
- Modify (전체 교체): `tests/sales-overview.test.cjs`
- Modify: `style.css` (점검 칸 스타일 추가, 파일 끝)

**Interfaces:**
- Consumes: `SalesOverviewModel.performance`, `SalesOverviewModel.checks`, `openInvoices(region,preset)`, `go(page,region)`, `loadDashboardConsignment()`·`_consignmentState`(dashboard-ui.js), `_docs`, `sb.rpc('get_kr_b2c_sales'|'get_us_b2c_sales'|'list_change_requests'|'get_invoice_sheet_status')`, `sb.from('contracts')`, `shipMissingEvidence(v)`, `UsB2cModel.usd(cents)`, Chart.js `Chart`.
- Produces: 전역 `renderSalesOverview()`, `setSalesOverviewYear(y)`, `retrySalesOverview(key)`, `openSalesOverviewCheck(key,region)`, `resetSalesOverview()`(기존 이름 유지, `app.js`의 `resetApplicationData`가 부름). Node용 `module.exports={renderPerformance,renderChecks}`.

- [ ] **Step 1: 화면 HTML 테스트 작성 (기존 파일 교체)**

`tests/sales-overview.test.cjs`:

```js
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
});

test('점검: 칸 상태별 표시와 이동',()=>{
  const list=M.checks({invoices,items,customers,today:'2026-06-30',shipMissingEvidence:()=>false,b2c:null,consign:{status:'error'},contracts:{status:'ready',rows:[]},docs:[],approvals:{status:'denied'},sheet:null});
  const html=V.renderChecks(list);
  assert.match(html,/B2B 미입금/);assert.match(html,/국내 1/);
  assert.match(html,/openSalesOverviewCheck\('b2b-unpaid','kr'\)/);
  assert.match(html,/불러오지 못함/);assert.match(html,/retrySalesOverview\('consign'\)/);
  assert.match(html,/권한 없음/);
  assert.match(html,/불러오는 중/);
  assert.match(html,/없음/);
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
```

- [ ] **Step 2: 실패 확인**

Run: `node --test tests/sales-overview.test.cjs`
Expected: FAIL — `V.renderPerformance is not a function`

- [ ] **Step 3: `sales-overview.js` 전체 교체**

```js
// 사이드바 맨 위 '대시보드 · 영업 전체'. 위: 고른 연도의 영역별 월 실적, 아래: 지금 기준 점검 11칸.
// 계산은 sales-overview-model.js, 이 파일은 자료 읽기·화면·그래프만 한다.
// 설계: docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md
(function(root){
'use strict';
const isNode=typeof module==='object'&&module.exports;
const M=isNode?require('./sales-overview-model.js'):root.SalesOverviewModel;
const UM=isNode?require('./us-b2c-model.js'):root.UsB2cModel;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const won=n=>'₩'+Math.round(Number(n)||0).toLocaleString('ko-KR');
const STATUS_LABEL={none:'미적재',partial:'일부 미적재'};

function card(label,value,sub,onclick){
  const a=onclick?` role="button" tabindex="0" style="cursor:pointer" onclick="${onclick}" onkeydown="if(event.key==='Enter'){${onclick}}"`:'';
  return `<div class="kpi"${a}><div class="lbl">${label}</div><div class="val">${value}</div><div class="sub">${sub}</div></div>`;
}
function retry(key,msg){return `<span class="so-error">${esc(msg)} <button type="button" class="btn" onclick="retrySalesOverview('${key}')">다시 시도</button></span>`;}
function renderPerformance(p,{years,loading,errors}){
  const kb=p.krB2c,ub=p.usB2c;
  const krVal=kb?won(kb.total):loading.kr?'불러오는 중…':'—';
  const usVal=ub?UM.usd(ub.totalCents):loading.us?'불러오는 중…':'—';
  const krSub=errors.kr?retry('kr',errors.kr):kb?'주문일 기준 관리 실적 · B2C 매출 실적 →':'B2C 매출 실적 →';
  const usSub=errors.us?retry('us',errors.us):ub?ub.channels.map(c=>`${esc(c.label)} ${UM.usd(c.totalCents)}`).join(' · ')+' →':'Amazon →';
  const krwSub=['국내 B2B + 해외 B2B + 국내 B2C',p.krwTotalExcludesKrB2c?'(국내 B2C 제외)':'',p.gaps.length?'일부 미적재: '+esc(p.gaps.join(', ')):''].filter(Boolean).join('<br>');
  return `<section class="card dash-filters" aria-label="영업 전체 조회 연도">
    <form onsubmit="event.preventDefault()"><label>연도<select id="so-year" onchange="setSalesOverviewYear(this.value)">${years.map(y=>`<option ${y===p.year?'selected':''}>${esc(y)}</option>`).join('')}</select></label></form>
    <p class="dash-period-summary">${esc(p.year)}년 · B2B는 발주일 기준 등록금액(취소·가발주 제외), 국내/해외는 거래처 마스터 국가 기준. 국내 B2C는 주문일 기준 관리 실적(결산 매출 아님), 해외 B2C는 취소 제외 순매출(USD, 환산 안 함).</p>
  </section>
  <section aria-label="영업 실적">
  <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">
    ${card('원화 합계',won(p.krwTotal),krwSub)}
    ${card('국내 B2B',won(p.krB2b.total),'등록금액 · B2B 대시보드 →',"go('dash','kr')")}
    ${card('해외 B2B',won(p.globalB2b.total),'등록금액 · B2B 대시보드 →',"go('dash','global')")}
    ${card('국내 B2C',krVal,krSub,"go('kr-b2c')")}
    ${card('해외 B2C (USD)',usVal,usSub,"go('b2c-amazon')")}
  </div>
  <div class="card"><div class="card-hd"><h3>월별 매출 — 원화, 영역별 누적</h3></div><div style="padding:10px;height:260px"><canvas id="so-krw-chart" role="img" aria-label="월별 원화 매출"></canvas></div></div>
  <div class="card"><div class="card-hd"><h3>해외 B2C 월별 — USD, 채널별 누적</h3></div><div style="padding:10px;height:200px"><canvas id="so-usd-chart" role="img" aria-label="해외 B2C 월별 매출"></canvas></div></div>
  </section>`;
}
function renderChecks(list){
  const body=c=>{
    if(c.state==='loading')return '<div class="val so-muted">불러오는 중…</div>';
    if(c.state==='error')return `<div class="val so-muted">불러오지 못함</div>${retry(c.key,'')}`;
    if(c.state==='denied')return '<div class="val so-muted">권한 없음</div>';
    if(!c.count)return '<div class="val so-muted">없음</div>';
    const split=c.split?`<div class="sub">${['kr','global'].filter(r=>c.split[r]).map(r=>`<a href="#" onclick="event.preventDefault();event.stopPropagation();openSalesOverviewCheck('${c.key}','${r}')">${r==='kr'?'국내':'해외'} ${c.split[r]}</a>`).join(' · ')}</div>`:'';
    return `<div class="val">${c.count}건${c.amount!=null?` · ${won(c.amount)}`:''}</div>${split}${c.detail?`<div class="sub">${esc(c.detail)}</div>`:''}`;
  };
  const click=c=>c.split||c.state!=='alert'?'':` role="button" tabindex="0" onclick="openSalesOverviewCheck('${c.key}')" onkeydown="if(event.key==='Enter')openSalesOverviewCheck('${c.key}')"`;
  return `<section aria-label="점검"><h3 class="dash-section-title">점검 <small>(오늘 기준)</small></h3>
  <div class="so-checks">${list.map(c=>`<div class="kpi so-check so-${c.state}"${click(c)}><div class="lbl">${esc(c.label)}</div>${body(c)}</div>`).join('')}</div></section>`;
}
if(isNode){module.exports={renderPerformance,renderChecks};return;}

// ── 브라우저 ──
// app.js의 _invoices·_items·_customers·_docs(let), sb(const), dashboard-ui.js의 _consignmentState(let)는 globalThis 속성이 아니다.
// 이름으로 직접 읽는다(PR #142에서 globalThis로 읽어 첫 화면이 깨졌던 실수). 최상위 function(go, today 등)도 이름으로 부른다.
let year=null,epoch=0,perf={},src={},charts=[];
function years(){
  const ys=new Set([today().slice(0,4),..._invoices.map(v=>String(v.order_date||'').slice(0,4)).filter(y=>/^\d{4}$/.test(y))]);
  return [...ys].sort().reverse();
}
const active=()=>!!root.document.getElementById('sales-overview');
async function rpc(name,args){const {data,error}=await sb.rpc(name,args);if(error)throw error;return data;}
function yearRange(y){const end=y+'-12-31'<today()?y+'-12-31':today();return {p_start:y+'-01-01',p_end:end<y+'-01-01'?y+'-01-01':end};}
// 실적 B2C 자료: 연도별 캐시
async function loadPerf(kind,y){
  const my=epoch,slot=perf[y]||(perf[y]={});
  slot[kind]={loading:true};paint();
  try{const data=await rpc(kind==='kr'?'get_kr_b2c_sales':'get_us_b2c_sales',yearRange(y));if(my!==epoch)return;slot[kind]={data};}
  catch(e){if(my!==epoch)return;slot[kind]={error:(kind==='kr'?'국내 B2C':'해외 B2C')+' 자료를 불러오지 못했어요.'};}
  paint();
}
// 점검 자료: 칸별
const loaders={
  async b2c(){const t=today();const [kr,us]=await Promise.all([rpc('get_kr_b2c_sales',{p_start:t,p_end:t}),rpc('get_us_b2c_sales',{p_start:t,p_end:t})]);return {kr:kr.coverage||[],us:us.coverage||[]};},
  async consign(){await loadDashboardConsignment();return _consignmentState;},
  async contracts(){let rows=[];for(let from=0;;from+=1000){const {data,error}=await sb.from('contracts').select('*').order('id').range(from,from+999);if(error)throw error;rows.push(...data);if(data.length<1000)return {status:'ready',rows};}},
  async approvals(){
    const requests=[];let isAdmin=false;
    for(let offset=0;offset<2000;offset+=100){
      const {data,error}=await sb.rpc('list_change_requests',{p_limit:100,p_offset:offset});
      if(error){if(/권한|permission|denied|42501/i.test(error.message||error.code||''))return {status:'denied'};throw error;}
      isAdmin=data.is_admin===true;requests.push(...data.requests);if(data.requests.length<100)break;
    }
    return {status:'ready',requests,isAdmin};
  },
  async sheet(){return rpc('get_invoice_sheet_status');}
};
async function loadSrc(key){
  const my=epoch;src[key]=null;paint();
  try{const v=await loaders[key]();if(my!==epoch)return;src[key]=v;}
  catch(e){if(my!==epoch)return;src[key]={status:'error'};}
  paint();
}
function paint(){
  if(!active())return;
  const slot=perf[year]||{};
  const p=M.performance({invoices:_invoices,items:_items,customers:_customers,year,today:today(),krData:slot.kr?.data||null,usData:slot.us?.data||null});
  const list=M.checks({invoices:_invoices,items:_items,customers:_customers,today:today(),
    shipMissingEvidence:v=>shipMissingEvidence(v),b2c:src.b2c??null,consign:src.consign??null,contracts:src.contracts??null,
    docs:_docs,approvals:src.approvals??null,sheet:src.sheet??null});
  root.document.getElementById('sales-overview').innerHTML=renderPerformance(p,{years:years(),loading:{kr:!!slot.kr?.loading,us:!!slot.us?.loading},errors:{kr:slot.kr?.error,us:slot.us?.error}})+renderChecks(list);
  drawCharts(p);
}
function drawCharts(p){
  for(const c of charts)c.destroy();charts=[];
  if(typeof root.Chart!=='function')return;
  const labels=p.months.map(m=>+m.slice(5)+'월');
  const krw=root.document.getElementById('so-krw-chart');
  const kbStatus=m=>p.krB2c?.status[m];
  if(krw)charts.push(new root.Chart(krw,{type:'bar',data:{labels,datasets:[
    {label:'국내 B2B',data:p.months.map(m=>p.krB2b.byMonth[m]||0),backgroundColor:'#1D4ED8',stack:'w'},
    {label:'해외 B2B',data:p.months.map(m=>p.globalB2b.byMonth[m]||0),backgroundColor:'#60A5FA',stack:'w'},
    {label:'국내 B2C',data:p.months.map(m=>kbStatus(m)==='none'||kbStatus(m)==='future'?null:(p.krB2c?.byMonth[m]||0)),backgroundColor:'#93C5FD',stack:'w'}]},
    options:{responsive:true,maintainAspectRatio:false,scales:{x:{stacked:true},y:{stacked:true,ticks:{callback:v=>won(v)}}},
      plugins:{tooltip:{callbacks:{label:c=>{const m=p.months[c.dataIndex];const s=c.dataset.label==='국내 B2C'?STATUS_LABEL[kbStatus(m)]:'';return `${c.dataset.label}: ${won(c.raw)}${s?' ('+s+')':''}`;}}}}}}));
  const usd=root.document.getElementById('so-usd-chart');
  const colors={AMAZON:'#1D4ED8',TIKTOK:'#60A5FA',SHOPIFY:'#BFDBFE'};
  if(usd&&p.usB2c)charts.push(new root.Chart(usd,{type:'bar',data:{labels,datasets:p.usB2c.channels.map(c=>({label:c.label,stack:'u',backgroundColor:colors[c.code],
    data:p.months.map(m=>c.status[m]==='none'||c.status[m]==='future'?null:(c.byMonth[m]||0)/100)}))},
    options:{responsive:true,maintainAspectRatio:false,scales:{x:{stacked:true},y:{stacked:true,ticks:{callback:v=>'$'+Number(v).toLocaleString('en-US')}}},
      plugins:{tooltip:{callbacks:{label:c=>{const ch=p.usB2c.channels[c.datasetIndex],m=p.months[c.dataIndex],s=STATUS_LABEL[ch.status[m]];return `${ch.label}: ${UM.usd(Math.round(c.raw*100))}${s?' ('+s+')':''}`;}}}}}}));
}
function ensurePerf(y){const s=perf[y]||{};for(const k of ['kr','us'])if(!s[k]||s[k].error)loadPerf(k,y);}
root.renderSalesOverview=function(){
  root.document.getElementById('topbar-actions').innerHTML='';
  if(!year)year=today().slice(0,4);
  root.document.getElementById('content').innerHTML='<div id="sales-overview"></div>';
  ensurePerf(year);
  for(const k of Object.keys(loaders))if(!src[k]||src[k].status==='error')loadSrc(k);
  paint();
};
root.setSalesOverviewYear=function(y){year=y;ensurePerf(y);paint();};
root.retrySalesOverview=function(key){if(key==='kr'||key==='us')loadPerf(key,year);else if(key==='b2b'||key==='tax-pending'||key==='provisional')paint();else{const map={'b2c-stale':'b2c',consign:'consign',contracts:'contracts',approvals:'approvals',sheet:'sheet'};loadSrc(map[key]||key);}};
root.openSalesOverviewCheck=function(key,region){
  const list=M.checks({invoices:_invoices,items:_items,customers:_customers,today:today(),shipMissingEvidence:v=>shipMissingEvidence(v),
    b2c:src.b2c??null,consign:src.consign??null,contracts:src.contracts??null,docs:_docs,approvals:src.approvals??null,sheet:src.sheet??null});
  const c=list.find(x=>x.key===key);if(!c)return;
  const g=c.go;
  if(g.href){root.location.href=g.href;return;}
  if(g.page==='invoices'){openInvoices(region||'global',g.preset||{});return;}
  if(g.page==='dash'){go('dash',region||'global');return;}
  go(g.page);
};
// 로그아웃·계정 전환 때 이전 계정 자료를 지운다.
root.resetSalesOverview=function(){epoch++;year=null;perf={};src={};for(const c of charts)c.destroy();charts=[];};
})(typeof globalThis!=='undefined'?globalThis:this);
```

주의:
- `retrySalesOverview`에 넘기는 키: 실적은 `'kr'`·`'us'`, 점검 칸은 `renderChecks`가 `c.key`를 넘긴다. 위 `map`이 칸 키를 로더 키로 바꾼다.
- 브라우저 부분은 `app.js`·`dashboard-ui.js`의 `let`·`const` 전역을 이름으로 읽는다. `root.`는 `root.Chart`·`root.document`·`root.location`과, 이 파일이 내보내는 전역 함수(`root.renderSalesOverview` 등)에만 쓴다.

- [ ] **Step 4: 점검 칸 스타일 추가**

`style.css` 끝에:

```css
.so-checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin-bottom:12px}
.so-check[role=button]{cursor:pointer}
.so-check.so-alert{border-left:3px solid var(--amber,#b45309)}
.so-check.so-error .val,.so-check .so-muted{color:var(--text3);font-size:14px}
.so-check .sub a{color:inherit;text-decoration:underline}
.so-error{color:var(--red,#dc2626);font-size:11px}
```

`index.html`의 `style.css?v=` 값을 `20261210-overview-1`로 바꾼다.

- [ ] **Step 5: 테스트 통과 확인**

Run: `node --test tests/sales-overview.test.cjs tests/sales-overview-model.test.cjs`
Expected: PASS (12 tests)

- [ ] **Step 6: 커밋**

```bash
git add sales-overview.js tests/sales-overview.test.cjs style.css index.html
git commit -m "영업 전체: 실적 그래프와 점검 11칸 화면"
```

---

### Task 5: 연결·문서·전체 검증

**Files:**
- Modify: `index.html` (스크립트 태그·캐시 쿼리)
- Modify: `DASHBOARD-CHANGE.md`

**Interfaces:**
- Consumes: Task 1~4 결과.
- Produces: 배포 가능한 상태.

- [ ] **Step 1: 스크립트 연결**

`index.html`에서 `<script src="sales-overview.js?v=…"></script>` 바로 위에 넣는다(모델이 먼저 로드되어야 한다. `contracts.js`, `sheet-sync-status.js`, `consignment-settlement.js`, `dashboard-model.js`, `kr-b2c-model.js`, `us-b2c-model.js`는 이미 그 앞에 있다):

```html
<script src="sales-overview-model.js?v=20261210-overview-1"></script>
```

`sales-overview.js?v=`도 `20261210-overview-1`로 바꾼다.

Run: `grep -n "contracts.js\|sheet-sync-status.js\|sales-overview" index.html`
Expected: `contracts.js`와 `sheet-sync-status.js` 행 번호가 `sales-overview-model.js`보다 작다.

- [ ] **Step 2: 변경 기록**

`DASHBOARD-CHANGE.md` 끝에 추가:

```markdown
## 영업 전체 대시보드 (2026-12-10)

설계: `docs/superpowers/specs/2026-12-09-sales-overview-dashboard-design.md`, 계획: `docs/superpowers/plans/2026-12-09-sales-overview-dashboard.md`.

- 위: 연도 선택, 카드 5개(원화 합계·국내 B2B·해외 B2B·국내 B2C·해외 B2C USD), 원화 월별 누적 그래프, 해외 B2C USD 채널별 누적 그래프. 목표 없음.
- B2C 적재 기간 밖의 달은 0이 아니라 막대 없음, 툴팁과 원화 합계 카드에 '미적재·일부 미적재' 표시.
- 아래: 오늘 기준 점검 11칸(B2B 미입금·출고 대기·증빙없음, B2C 적재 지연 3일 초과, 세금 기준 확인 필요, 가발주, 면세점 정산 확인 필요, 계약 갱신·만료 90일, 거래처 서류 만료 30일, 변경 요청 승인 대기, Google 시트 반영 오류). B2B 칸은 국내/해외로 나눠 이동.
- B2B 미입금 칸은 취소 주문을 뺀다(주문·인보이스 '미입금' 필터는 여전히 취소를 포함).
- 계산 `sales-overview-model.js`, 화면 `sales-overview.js`, 이동 `openInvoices(region,preset)`(app.js). 운영 DB 변경 없음.
- 검증: `tests/sales-overview-model.test.cjs`, `tests/sales-overview.test.cjs`, `tests/invoice-preset.test.cjs`. 운영 로그인 화면에서 카드 금액이 각 메뉴 화면 숫자와 같은지 직접 확인 필요.
```

- [ ] **Step 3: 전체 검증**

Run: `npm run -s check && npm test`
Expected: check 출력 없음, 테스트 `fail 0`.

실패하는 기존 테스트가 있으면 원인을 고친다. 특히 `tests/asset-cache.test.cjs`(app.js 해시)와, 임시 화면을 전제로 한 기존 단언이 있는지 `grep -rn "sales-overview\|SalesOverview" tests/`로 확인한다.

- [ ] **Step 4: 커밋**

```bash
git add index.html DASHBOARD-CHANGE.md
git commit -m "영업 전체 대시보드 연결과 변경 기록"
```

---

## 실행 후 사용자 확인 항목 (계획 밖, 보고에 포함)

- 운영 로그인 화면에서 원화 합계·각 카드 금액이 국내/해외 B2B 대시보드, B2C 매출 실적, Amazon 화면 숫자와 같은지.
- 점검 칸을 눌렀을 때 주문·인보이스 필터가 맞게 골라지는지.
- 변경 요청 칸이 직원 계정에서 '내 요청'으로 보이는지.
