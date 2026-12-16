(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.KrB2cPage=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
// 국내 B2C 관리 실적 탭. 자료: get_kr_b2c_sales(시작,끝) RPC(이지어드민 상품행 + 쿠팡 로켓그로스 ERP 일별 + 네이버 정산·무신사 MFS 보완), 계산: kr-b2c-model.js.
// 결산 매출(출고일·정산 기준)이 아니라 주문일 기준 관리 실적이다. 화면 상단에 기준과 적재 기간을 항상 보여 준다.
const M=root.KrB2cModel||(typeof require==='function'?require('./kr-b2c-model.js'):null);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PALETTE=['#2563eb','#16a34a','#f59e0b','#db2777','#7c3aed','#0891b2','#dc2626','#65a30d','#ea580c','#475569','#0d9488','#9333ea'];
function colors(data){const c={};(data.sellers||[]).forEach((s,i)=>{c[s.code]=PALETTE[i%PALETTE.length];});return c;}

function renderCards(s,col){
 const t=s.total;
 const kpi=(l,v,sub)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div>${sub?`<div class="sub">${sub}</div>`:''}</div>`;
 const head=`<div class="kpi-grid">${kpi('매출(VAT 포함)',M.won(t.rev),'취소 제외 상품별판매금액')}${kpi('순매출',M.won(t.net),'매출 − 환불 '+M.won(t.refund))}${kpi('주문 수',M.int(t.orders),`0원 주문 ${M.int(t.zero)}건 별도`)}${kpi('객단가',M.won(t.aov),'매출 ÷ 주문 수')}${kpi('판매 수량',M.int(t.units),'취소 주문 '+M.int(t.canceled)+'건')}</div>`;
 const badge=r=>`<span class="badge" style="background:${col[r.code]}1a;color:${col[r.code]}">${esc(r.name)}</span>`;
 const rows=s.included.map(r=>`<tr><td>${badge(r)}</td><td>${esc(r.brand)}</td><td>${esc(r.typeLabel)}</td><td class="num">${M.won(r.metrics.rev)}</td><td class="num">${r.sharePct==null?'—':r.sharePct+'%'}</td><td class="num">${M.int(r.metrics.orders)}</td><td class="num">${M.won(r.metrics.aov)}</td><td class="num">${M.int(r.metrics.units)}</td><td class="num">${M.int(r.metrics.canceled)}</td><td class="num">${M.won(r.metrics.refund)}</td></tr>`).join('')
  ||'<tr><td colspan="10" style="color:var(--text3)">이 기간에 주문이 없어요.</td></tr>';
 const table=`<div class="card"><div class="card-hd"><h3>판매처별</h3></div><div class="tw"><table class="monthly-table"><thead><tr><th>판매처</th><th>브랜드</th><th>유형</th><th>매출</th><th>비중</th><th>주문</th><th>객단가</th><th>수량</th><th>취소</th><th>환불</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
 const ex=s.excluded.length?`<div class="card"><div class="card-hd"><h3>합계 제외</h3><span style="font-size:10px;color:var(--text3)">판매처 분류표의 유형에 따라 위 합계에 넣지 않은 이지어드민 행</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>판매처</th><th>유형</th><th>이유</th><th>판매금액</th><th>주문</th><th>수량</th></tr></thead><tbody>`
  +s.excluded.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.typeLabel)}</td><td>${esc(r.reason)}</td><td class="num">${M.won(r.metrics.rev)}</td><td class="num">${M.int(r.metrics.orders+r.metrics.zero)}</td><td class="num">${M.int(r.metrics.units)}</td></tr>`).join('')+'</tbody></table></div></div>':'';
 return head+table+ex;
}
function renderMonthly(s,col){
 const ch=s.included;if(!ch.length)return '';
 const rows=s.monthly.slice().reverse().map(m=>`<tr><td>${esc(m.key)}</td>${ch.map(c=>`<td class="num">${M.int(m.bySeller[c.code])}</td>`).join('')}${ch.length>1?`<td class="num"><b>${M.int(m.total)}</b></td>`:''}</tr>`).join('');
 return `<div class="card"><div class="card-hd"><h3>월별 매출(원)</h3><span style="font-size:10px;color:var(--text3)">첫·마지막 달은 조회 기간 안의 날짜만</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>월</th>${ch.map(c=>`<th style="color:${col[c.code]}">${esc(c.name)}</th>`).join('')}${ch.length>1?'<th>합계</th>':''}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function renderProducts(s){
 if(!s.products.length)return '';
 const rows=s.products.map((p,i)=>`<tr><td>${i+1}</td><td>${esc(p.code)}</td><td>${esc(p.name||'')}</td><td>${esc(p.sellers.join(', '))}</td><td class="num">${M.won(p.rev)}</td><td class="num">${M.int(p.units)}</td><td class="num">${M.int(p.orders)}</td></tr>`).join('');
 return `<div class="card"><div class="card-hd"><h3>상품 상위 20</h3><span style="font-size:10px;color:var(--text3)">이지어드민 상품코드 기준 · 취소 제외 · 합계 판매처만 · 쿠팡 로켓그로스(ERP) 제외 · 네이버 정산 보완분은 'N:네이버 상품번호', 무신사 보완분은 'M:무신사 상품번호', 카카오 선물하기 보완분은 'K:카카오 상품코드'</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>#</th><th>상품코드</th><th>상품명</th><th>판매처</th><th>매출</th><th>수량</th><th>주문</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function render(data,scope,grain){
 const s=M.summarize(data,scope,grain),col=colors(data);
 const cov=s.coverageEnd?`${esc(s.coverageStart)} ~ ${esc(s.coverageEnd)}`:'없음';
 const warn=s.covered?'':`<div class="card" style="padding:8px 13px;color:var(--amber,#b45309);font-size:11px">조회 기간 일부가 적재 기간(${cov}) 밖이에요. 그 날짜의 주문은 빠져 있어요.</div>`;
 const note=`<p style="font-size:10px;color:var(--text3);margin:0 0 10px">이지어드민 주문 상품행의 <b>주문일 기준 관리 실적</b>이에요(결산 매출 아님). 적재 기간(이지어드민 발주일): ${cov}${data.loaded_at?` · 마지막 반영 ${esc(String(data.loaded_at).slice(0,16).replace('T',' '))}`:''}. 금액은 VAT 포함, 배송비 제외. 합계는 유형 A·B 판매처만. 쿠팡 로켓그로스(2025-04~2026-08)는 이지어드민에 주문이 없어 ERP 쿠팡 일별 매출에서 이지어드민 쿠팡(판매자배송)을 뺀 값이에요. 스마트스토어(네이버 정산 보완)는 이지어드민에 없는 엔트로피 스마트스토어 주문을 네이버 정산대상금액으로 채운 거예요. 무신사 MFS는 무신사 창고에서 바로 나가 이지어드민에 없는 주문을, 무신사_모란디파크(파트너센터 보완)는 2026-09-19부터 이지어드민에 없는 모란디파크 무신사 주문을 파트너센터 주문내역(판매가×수량)으로 채운 거예요. 카카오 선물하기(거래내역서 보완)는 2026-09-18부터 이지어드민에 없는 선물하기 판매를 에스엘라이프 월 거래내역서 매출(판매가)로 채웠고, 9/18~30은 9월 세금계산서로 거꾸로 계산한 9/30 한 줄, 10월은 월말 하루에 몰려 있어요. 성수팝업(매출 현황 보완)은 2025-09-28~10-14 팝업 판매를 매출 현황 마스터 일별 합계(부가세 포함)로 채운 거라 상품·수량은 없어요. 공동구매(매출 현황 보완)는 2025년 5·9월 이지어드민 공동구매에 0원으로 들어갔거나 빠진 공구 판매를 매출 현황 마스터와의 차액으로 채운 거예요.</p>`;
 return {html:note+warn+renderCards(s,col)+`<div class="card"><div class="card-hd"><h3>매출 추이 (${grain==='week'?'주':grain==='day'?'일':'월'})</h3></div><div style="padding:10px;height:240px"><canvas id="kb-chart"></canvas></div></div>`+renderMonthly(s,col)+renderProducts(s),summary:s,colors:col};
}

function mountTab({client,doc=root.document,Chart=root.Chart}={}){
 const $=id=>doc.getElementById(id);
 const state={active:false,scope:'ALL',grain:'month',range:null,coverage:null,data:null,loading:false,error:'',gen:0,chart:null};
 async function fetchRange(start,end){const {data,error}=await client.rpc('get_kr_b2c_sales',{p_start:start,p_end:end});if(error)throw error;return data;}
 function scopeOptions(){
  const d=state.data;if(!d)return '<option value="ALL">전체</option>';
  const opt=(v,l)=>`<option value="${esc(v)}"${state.scope===v?' selected':''}>${esc(l)}</option>`;
  return opt('ALL','전체(합계 판매처)')+M.brands(d).map(b=>opt('BRAND:'+b,'브랜드: '+b)).join('')
   +(d.sellers||[]).map(s=>opt('SELLER:'+s.code,'판매처: '+s.name+(s.type?'':' (미분류)'))).join('');
 }
 function controls(){
  const r=state.range||{start:'',end:''};
  $('topbar-actions').innerHTML=`<div class="fb" style="margin:0"><select id="kb-scope" aria-label="보기 범위">${scopeOptions()}</select><input type="date" id="kb-start" value="${esc(r.start)}" aria-label="시작일"><span>~</span><input type="date" id="kb-end" value="${esc(r.end)}" aria-label="종료일">`
   +`<select id="kb-grain" aria-label="추이 단위">${[['day','일'],['week','주'],['month','월']].map(([v,l])=>`<option value="${v}"${state.grain===v?' selected':''}>${l}</option>`).join('')}</select>`
   +`<button type="button" class="btn" id="kb-apply"><i class="ti ti-search"></i> 조회</button><button type="button" class="btn" id="kb-default">기본 기간</button></div>`;
  $('kb-scope').onchange=e=>{state.scope=e.target.value;paint();};
  $('kb-grain').onchange=e=>{state.grain=e.target.value;paint();};
  $('kb-apply').onclick=()=>{const s=$('kb-start').value,e=$('kb-end').value;if(!M.validDate(s)||!M.validDate(e)||s>e){state.error='시작일과 종료일을 확인해 주세요.';paint();return;}state.range={start:s,end:e};load();};
  $('kb-default').onclick=()=>{state.range=null;load();};
 }
 function drawChart(out){
  if(state.chart){state.chart.destroy?.();state.chart=null;}
  const canvas=$('kb-chart');if(!canvas||typeof Chart!=='function')return;
  const s=out.summary;
  state.chart=new Chart(canvas,{type:'bar',data:{labels:s.trend.map(t=>t.key),datasets:s.included.map(c=>({label:c.name,data:s.trend.map(t=>t.bySeller[c.code]||0),backgroundColor:out.colors[c.code]}))},
   options:{responsive:true,maintainAspectRatio:false,scales:{x:{stacked:true},y:{stacked:true,ticks:{callback:v=>Number(v).toLocaleString('ko-KR')}}},plugins:{tooltip:{callbacks:{label:ctx=>ctx.dataset.label+': '+Number(ctx.raw).toLocaleString('ko-KR')+'원'}}}}});
 }
 function paint(){
  if(!state.active)return;
  const c=$('content');
  if(state.loading){c.innerHTML='<div class="loading"><i class="ti ti-loader"></i>국내 B2C 매출을 불러오는 중...</div>';return;}
  const err=state.error?`<div class="card" style="padding:10px 13px;color:var(--red,#c0392b)">${esc(state.error)}</div>`:'';
  if(!state.data){c.innerHTML=err||'<div class="loading">자료가 없어요.</div>';return;}
  const out=render(state.data,state.scope,state.grain);
  c.innerHTML=err+out.html;drawChart(out);
 }
 async function load(){
  const my=++state.gen;state.loading=true;state.error='';paint();
  try{
   if(!state.range){
    // 적재 기간은 날짜와 상관없이 같이 오므로, 하루짜리 조회로 먼저 받아 기본 기간을 정한다.
    if(!state.coverage){const probe=await fetchRange('2026-01-01','2026-01-01');if(my!==state.gen)return;state.coverage=probe.coverage||[];}
    state.range=M.defaultRange(state.coverage);
    if(!state.range)throw new Error('적재된 국내 B2C 자료가 없어요.');
   }
   const data=await fetchRange(state.range.start,state.range.end);
   if(my!==state.gen)return;
   state.data=data;state.coverage=data.coverage||state.coverage;
  }catch(e){if(my!==state.gen)return;state.error='불러오지 못했어요: '+(e?.message||e);}
  finally{if(my===state.gen){state.loading=false;if(state.active){controls();paint();}}}
 }
 function show(){state.active=true;controls();if(state.data&&!state.loading){paint();return;}return load();}
 function hide(){
  if(!state.active)return;state.active=false;
  if(state.chart){state.chart.destroy?.();state.chart=null;}
  const tb=$('topbar-actions');if(tb&&String(tb.innerHTML||'').includes('id="kb-start"'))tb.innerHTML='';
 }
 client.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT'){hide();state.gen++;Object.assign(state,{data:null,coverage:null,range:null,error:'',loading:false});}});
 return {show,hide,load,state};
}
return {render,mountTab};
});
