// 맨 위 '대시보드 · 영업 전체' 임시 화면 (2026-12-09).
// 국내 B2B·해외 B2B·국내 B2C·해외 B2C 네 영역의 연간 합계만 보여 준다. 새 영업 전체 대시보드는 다음 작업에서 다시 설계한다.
// 원화 합계 = 국내 B2B + 해외 B2B + 국내 B2C. 해외 B2C는 달러라 환산하지 않고 따로 보여 준다(사용자 결정).
(function(root){
'use strict';
const isNode=typeof module==='object'&&module.exports;
const DM=isNode?require('./dashboard-model.js'):root.DashboardModel;
const KM=isNode?require('./kr-b2c-model.js'):root.KrB2cModel;
const UM=isNode?require('./us-b2c-model.js'):root.UsB2cModel;
const B2B_GOAL_2026=5000000000;

// B2B: 대시보드와 같은 기준(발주일, 취소·가발주 제외, 등록금액). 국내/해외는 거래처 마스터 국가로 나눈다.
function b2b(invoices,items,customers,year){
  const period={start:year+'-01-01',end:year+'-12-31'};
  const kr=DM.summarizeSupply(DM.invoicesInRegion(invoices,customers,'kr'),items,period,customers);
  const global=DM.summarizeSupply(DM.invoicesInRegion(invoices,customers,'global'),items,period,customers);
  const all=DM.summarizeSupply(invoices,items,period,customers);
  return {kr,global,all};
}
// 국내 B2C: B2C 매출 실적 화면과 같은 기준(합계 판매처의 주문일 기준 관리 실적).
function krB2c(data){
  if(!data)return null;
  const s=KM.summarize(data,'ALL','month');
  return {rev:s.total.rev,covered:s.covered,coverageStart:s.coverageStart,coverageEnd:s.coverageEnd};
}
// 해외 B2C: 채널마다 적재된 날짜의 순매출(USD 센트)을 더한다. 조회 기간을 다 덮지 않은 채널도 적재된 만큼 더하고 적재 기간을 함께 보여 준다.
function usB2c(data){
  if(!data)return null;
  const s=UM.summarize(data,'ALL','month');
  const channels=s.cards.map(c=>({label:c.label,revCents:c.metrics.revCents,covered:c.covered,coverageStart:c.coverageStart,coverageEnd:c.coverageEnd}));
  return {revCents:channels.reduce((a,c)=>a+c.revCents,0),channels};
}
function summarize({invoices,items,customers,year,krData,usData}){
  const b=b2b(invoices,items,customers,year),kb=krB2c(krData),ub=usB2c(usData);
  const krwTotal=b.kr.recordedRevenue+b.global.recordedRevenue+(kb?kb.rev:0);
  const goal=year==='2026'?{goal:B2B_GOAL_2026,progress:b.all.revenue/B2B_GOAL_2026*100,pending:b.all.pendingCount}:null;
  return {year,b2b:b,krB2c:kb,usB2c:ub,krwTotal,goal};
}

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const won=n=>'₩'+Math.round(Number(n)||0).toLocaleString('ko-KR');
function card(label,value,sub,go){
  const attrs=go?` role="button" tabindex="0" style="cursor:pointer" onclick="${go}" onkeydown="if(event.key==='Enter')${go}"`:'';
  return `<div class="kpi"${attrs}><div class="lbl">${label}</div><div class="val">${value}</div><div class="sub">${sub}</div></div>`;
}
function coverageText(c){return c.coverageStart?`적재 ${esc(c.coverageStart)} ~ ${esc(c.coverageEnd)}`:'적재 자료 없음';}
function render(s,{years,loading,error}){
  const kb=s.krB2c,ub=s.usB2c;
  const krB2cVal=kb?won(kb.rev):(loading?'불러오는 중…':'—');
  const usVal=ub?UM.usd(ub.revCents):(loading?'불러오는 중…':'—');
  return `<section class="card dash-filters" aria-label="영업 전체 조회 연도">
    <form onsubmit="event.preventDefault()"><label>연도<select id="ov-year" onchange="setSalesOverviewYear(this.value)">${years.map(y=>`<option ${y===s.year?'selected':''}>${esc(y)}</option>`).join('')}</select></label></form>
    <p class="dash-period-summary">${esc(s.year)}-01-01 ~ ${esc(s.year)}-12-31 · 임시 화면: 네 영역 합계만 보여 줘요. 상세는 각 카드를 눌러 해당 메뉴에서 보세요.</p>
    ${error?`<p class="dash-tax-warning" role="alert">${esc(error)}</p>`:''}
  </section>
  <div class="kpi-grid dash-overview">
    ${card('원화 합계',won(s.krwTotal),'국내 B2B + 해외 B2B + 국내 B2C'+(kb?'':' (국내 B2C 제외)'))}
    ${s.goal?card('2026년 B2B 연간 목표',won(s.goal.goal),`B2B 공급가액 집계분 기준 ${s.goal.progress.toFixed(2)}%${s.goal.pending?' (잠정)':''}`):''}
  </div>
  <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
    ${card('국내 B2B',won(s.b2b.kr.recordedRevenue),`등록금액 · 주문 ${s.b2b.kr.rows.length}건 · 국내 B2B 대시보드 →`,"go('dash','kr')")}
    ${card('해외 B2B',won(s.b2b.global.recordedRevenue),`등록금액 · 주문 ${s.b2b.global.rows.length}건 · 해외 B2B 대시보드 →`,"go('dash','global')")}
    ${card('국내 B2C',krB2cVal,kb?`주문일 기준 관리 실적 · ${coverageText(kb)}${kb.covered?'':' (기간 일부 미적재)'} →`:'B2C 매출 실적 →',"go('kr-b2c')")}
    ${card('해외 B2C (USD, 환산 안 함)',usVal,ub?ub.channels.map(c=>`${esc(c.label)} ${UM.usd(c.revCents)}${c.covered?'':` (${coverageText(c)})`}`).join(' · ')+' →':'Amazon →',"go('b2c-amazon')")}
  </div>
  <p class="dash-basis">B2B는 발주일 기준 취소·가발주 제외 등록금액(세금 기준 확인 필요 금액 포함)이고, 국내/해외는 거래처 마스터 국가(South Korea=국내)로 나눠요. 국내 B2C는 이지어드민 주문일 기준 관리 실적(결산 매출 아님), 해외 B2C는 취소 제외 품목 순매출(USD)이에요. 해외 B2C는 원화 합계에 넣지 않아요.</p>`;
}

const api={summarize,render,B2B_GOAL_2026};
if(isNode){module.exports=api;return;}
root.SalesOverview=api;

// 브라우저: 연도별로 B2C 자료를 한 번 읽어 두고, B2B는 메모리의 주문으로 바로 계산한다.
// app.js의 _invoices·_items·_customers(let)와 sb(const)는 globalThis 속성이 아니므로 이름으로 직접 읽는다.
let year=null,cache={},epoch=0;
function years(){
  const ys=new Set([today().slice(0,4),..._invoices.map(v=>(v.order_date||'').slice(0,4)).filter(y=>/^\d{4}$/.test(y))]);
  return [...ys].sort().reverse();
}
function paint(){
  const el=root.document.getElementById('content');
  if(!el||!root.document.getElementById('sales-overview'))return;
  const c=cache[year]||{};
  const s=summarize({invoices:_invoices,items:_items,customers:_customers,year,krData:c.kr,usData:c.us});
  el.innerHTML=`<div id="sales-overview">${render(s,{years:years(),loading:c.loading,error:c.error})}</div>`;
}
async function load(y){
  const my=epoch;cache[y]={loading:true};
  const end=y+'-12-31'<today()?y+'-12-31':today();
  const rpc=async(name)=>{const {data,error}=await sb.rpc(name,{p_start:y+'-01-01',p_end:end<y+'-01-01'?y+'-01-01':end});if(error)throw error;return data;};
  const [kr,us]=await Promise.allSettled([rpc('get_kr_b2c_sales'),rpc('get_us_b2c_sales')]);
  if(my!==epoch)return;
  const errs=[kr.status==='rejected'?'국내 B2C':'',us.status==='rejected'?'해외 B2C':''].filter(Boolean);
  cache[y]={loading:false,kr:kr.value||null,us:us.value||null,error:errs.length?errs.join('·')+' 자료를 불러오지 못했어요.':''};
  if(y===year)paint();
}
root.renderSalesOverview=function(){
  root.document.getElementById('topbar-actions').innerHTML='';
  if(!year)year=today().slice(0,4);
  root.document.getElementById('content').innerHTML='<div id="sales-overview"></div>';
  if(!cache[year]||cache[year].error)load(year);
  paint();
};
root.setSalesOverviewYear=function(y){year=y;if(!cache[year]||cache[year].error)load(year);paint();};
// 로그아웃·다시 불러오기 때 이전 계정의 B2C 자료를 지운다.
root.resetSalesOverview=function(){cache={};epoch++;year=null;};
})(typeof globalThis!=='undefined'?globalThis:this);
