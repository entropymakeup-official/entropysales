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
function retry(key,msg){return `<span class="so-error">${esc(msg)} <button type="button" class="btn" onclick="event.stopPropagation();retrySalesOverview('${key}')" onkeydown="event.stopPropagation()">다시 시도</button></span>`;}
function renderPerformance(p,{years,loading,errors}){
  const kb=p.krB2c,ub=p.usB2c;
  const krVal=kb?won(kb.total):loading.kr?'불러오는 중…':'—';
  const usVal=ub?UM.usd(ub.totalCents):loading.us?'불러오는 중…':'—';
  const krSub=errors.kr?retry('kr',errors.kr):kb?'주문일 기준 관리 실적 · B2C 매출 실적 →':'B2C 매출 실적 →';
  const usGapSub=ub&&p.usGaps&&p.usGaps.length?'<br>일부 미적재: '+esc(p.usGaps.join(', ')):'';
  const usSub=errors.us?retry('us',errors.us):ub?ub.channels.map(c=>`${esc(c.label)} ${UM.usd(c.totalCents)}`).join(' · ')+usGapSub+' →':'Amazon →';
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
let year=null,epoch=0,perf={},src={},charts=[];const inFlight=new Set();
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
  // 분기씩 차례로 부른다(한 번에 1년치를 부르면 DB 시간 제한에 걸린다).
  try{const r=yearRange(y),parts=[];
    for(const part of M.splitRange(r.p_start,r.p_end)){parts.push(await rpc(kind==='kr'?'get_kr_b2c_sales':'get_us_b2c_sales',part));if(my!==epoch)return;}
    slot[kind]={data:M.mergeParts(parts,r.p_start,r.p_end)};}
  catch(e){if(my!==epoch)return;slot[kind]={error:(kind==='kr'?'국내 B2C':'해외 B2C')+' 자료를 불러오지 못했어요.'};}
  paint();
}
// 점검 자료: 칸별
const loaders={
  async b2c(){
    const t=today();
    const [kr,us]=await Promise.allSettled([rpc('get_kr_b2c_sales',{p_start:t,p_end:t}),rpc('get_us_b2c_sales',{p_start:t,p_end:t})]);
    if(kr.status==='rejected'&&us.status==='rejected')throw kr.reason;
    // 한쪽만 실패하면 그쪽은 null로 두어 모델이 건너뛴다.
    return {kr:kr.status==='fulfilled'?kr.value.coverage||[]:null,us:us.status==='fulfilled'?us.value.coverage||[]:null};
  },
  async consign(){await loadDashboardConsignment();return _consignmentState;},
  async contracts(){let rows=[];for(let from=0;;from+=1000){const {data,error}=await sb.from('contracts').select('*').order('id').range(from,from+999);if(error)throw error;rows.push(...data);if(data.length<1000)return {status:'ready',rows};}},
  async approvals(){
    const requests=[];let isAdmin=false;
    for(let offset=0;offset<2000;offset+=100){
      const {data,error}=await sb.rpc('list_change_requests',{p_limit:100,p_offset:offset});
      if(error){if(error.code==='42501'||/권한|permission|denied/i.test(error.message||''))return {status:'denied'};throw error;}
      isAdmin=data.is_admin===true;requests.push(...data.requests);if(data.requests.length<100)break;
    }
    return {status:'ready',requests,isAdmin};
  },
  async drive(){await loadDriveDocs();for(let i=0;i<10&&_driveState==='loading';i++)await new Promise(r=>setTimeout(r,300));if(_driveState!=='ready')throw new Error('drive');return {status:'ready'};},
  async sheet(){return rpc('get_invoice_sheet_status');}
};
async function loadSrc(key){
  if(inFlight.has(key))return;
  const my=epoch;inFlight.add(key);src[key]=null;paint();
  try{const v=await loaders[key]();if(my!==epoch)return;src[key]=v;}
  catch(e){if(my!==epoch)return;src[key]={status:'error'};}
  finally{if(my===epoch)inFlight.delete(key);}
  paint();
}
// 같은 순간에 여러 번 불러도 한 번만 그린다(그래프·연도 선택칸을 매번 다시 만들지 않도록).
let pending=false;
function paint(){
  if(pending)return;pending=true;
  Promise.resolve().then(()=>{pending=false;render();});
}
function render(){
  if(!active())return;
  const slot=perf[year]||{};
  const p=M.performance({invoices:_invoices,items:_items,customers:_customers,year,today:today(),krData:slot.kr?.data||null,usData:slot.us?.data||null});
  const list=M.checks({invoices:_invoices,items:_items,customers:_customers,today:today(),
    shipMissingEvidence:v=>shipMissingEvidence(v),b2c:src.b2c??null,consign:src.consign??null,contracts:src.contracts??null,
    docs:_docs,approvals:src.approvals??null,sheet:src.sheet??null,drive:src.drive??null});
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
    {label:'국내 B2C',data:p.months.map(m=>!p.krB2c||kbStatus(m)==='none'||kbStatus(m)==='future'?null:(p.krB2c.byMonth[m]||0)),backgroundColor:'#93C5FD',stack:'w'}]},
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
  for(const k of Object.keys(loaders))if(!inFlight.has(k)&&(!src[k]||src[k].status==='error'))loadSrc(k);
  paint();
};
root.setSalesOverviewYear=function(y){year=y;ensurePerf(y);paint();};
root.retrySalesOverview=function(key){if(key==='kr'||key==='us')loadPerf(key,year);else if(key==='b2b'||key==='tax-pending'||key==='provisional')paint();else{const map={'b2c-stale':'b2c',consign:'consign',contracts:'contracts',approvals:'approvals',sheet:'sheet','b2b-no-evidence':'drive'};loadSrc(map[key]||key);}};
root.openSalesOverviewCheck=function(key,region){
  const list=M.checks({invoices:_invoices,items:_items,customers:_customers,today:today(),shipMissingEvidence:v=>shipMissingEvidence(v),
    b2c:src.b2c??null,consign:src.consign??null,contracts:src.contracts??null,docs:_docs,approvals:src.approvals??null,sheet:src.sheet??null,drive:src.drive??null});
  const c=list.find(x=>x.key===key);if(!c)return;
  const g=c.go;
  if(g.href){root.location.href=g.href;return;}
  if(g.page==='invoices'){openInvoices(region||'global',g.preset||{});return;}
  if(g.page==='dash'){go('dash',region||'global');return;}
  go(g.page);
};
// 로그아웃·계정 전환 때 이전 계정 자료를 지운다.
root.resetSalesOverview=function(){epoch++;inFlight.clear();year=null;perf={};src={};for(const c of charts)c.destroy();charts=[];};
})(typeof globalThis!=='undefined'?globalThis:this);
