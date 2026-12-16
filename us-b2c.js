(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.UsB2cPage=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
// 글로벌 B2C 채널 탭(Amazon·TikTok Shop·Shopify, 메뉴마다 채널 고정). 자료: get_us_b2c_sales(시작,끝) RPC, 계산: us-b2c-model.js.
// 자료는 2026-12-02 ERP에서 복사한 스냅샷이라 그 뒤 주문은 없다. 화면 상단에 채널별 적재 기간을 항상 보여 준다.
const M=root.UsB2cModel||(typeof require==='function'?require('./us-b2c-model.js'):null);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLOR={AMAZON:'#f59e0b',TIKTOK:'#111827',SHOPIFY:'#16a34a'};

function renderCards(s){
 const t=s.total,multi=s.channels.length>1;
 const kpi=(l,v,sub)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div>${sub?`<div class="sub">${sub}</div>`:''}</div>`;
 const head=`<div class="kpi-grid">${kpi('매출(USD)',M.usd(t.revCents),multi?`합계 채널: ${esc(s.cards.filter(c=>c.covered).map(c=>c.label).join(', ')||'없음')}`:'취소 제외 품목 순매출')}${kpi('주문 수',M.int(t.orders),`금액 0원 ${M.int(t.zero)}건 별도`)}${kpi('객단가',M.usd(s.totalAovCents),'매출 ÷ 주문 수')}${kpi('판매 수량',M.int(t.units),'취소 제외')}${kpi('취소 주문',M.int(t.canceled),'환불 '+M.usd(t.refundCents))}</div>`;
 const rows=s.cards.map(c=>`<tr><td><span class="badge" style="background:${COLOR[c.channel]}1a;color:${COLOR[c.channel]}">${esc(c.label)}</span></td>`
  +`<td>${c.coverageStart?esc(c.coverageStart)+' ~ '+esc(c.coverageEnd):'자료 없음'}</td>`
  +(c.covered?`<td class="num">${M.usd(c.metrics.revCents)}</td><td class="num">${c.sharePct==null?'—':c.sharePct+'%'}</td><td class="num">${M.int(c.metrics.orders)}</td><td class="num">${M.usd(c.aovCents)}</td><td class="num">${M.int(c.metrics.units)}</td><td class="num">${M.int(c.metrics.canceled)}</td><td class="num">${M.usd(c.metrics.refundCents)}</td>`
   :`<td colspan="7" style="color:var(--text3)">조회 기간을 다 덮는 자료가 없어 합계에서 뺐어요${c.coverageEnd?` (자료는 ${esc(c.coverageEnd)}까지)`:''}</td>`)+'</tr>').join('');
 return head+`<div class="card"><div class="card-hd"><h3>채널별</h3></div><div class="tw"><table class="monthly-table"><thead><tr><th>채널</th><th>적재 기간</th><th>매출</th><th>비중</th><th>주문</th><th>객단가</th><th>수량</th><th>취소</th><th>환불</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function renderMonthly(s){
 const chs=s.cards.filter(c=>c.covered);
 if(!chs.length)return '';
 const rows=s.monthly.slice().reverse().map(m=>`<tr><td>${esc(m.key)}</td>${chs.map(c=>`<td class="num">${M.usd(m.byChannel[c.channel])}</td>`).join('')}${chs.length>1?`<td class="num"><b>${M.usd(m.totalCents)}</b></td>`:''}</tr>`).join('');
 return `<div class="card"><div class="card-hd"><h3>월별 매출</h3><span style="font-size:10px;color:var(--text3)">첫·마지막 달은 조회 기간 안의 날짜만</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>월</th>${chs.map(c=>`<th>${esc(c.label)}</th>`).join('')}${chs.length>1?'<th>합계</th>':''}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function renderProducts(s){
 if(!s.products.length)return '';
 const multi=s.channels.length>1;
 const rows=s.products.map((p,i)=>`<tr><td>${i+1}</td>${multi?`<td>${esc(M.LABEL[p.ch]||p.ch)}</td>`:''}<td>${esc(p.sku)}</td><td>${esc(p.name||'')}</td><td class="num">${M.usd(p.revCents)}</td><td class="num">${M.int(p.units)}</td><td class="num">${M.int(p.orders)}</td></tr>`).join('');
 return `<div class="card"><div class="card-hd"><h3>상품 상위 20</h3><span style="font-size:10px;color:var(--text3)">채널 SKU 기준 · 취소 제외</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>#</th>${multi?'<th>채널</th>':''}<th>SKU</th><th>상품명</th><th>매출</th><th>수량</th><th>주문</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function render(data,channel,grain){
 const s=M.summarize(data,channel,grain);
 const note=`<p style="font-size:10px;color:var(--text3);margin:0 0 10px">ERP에서 ${esc(data.snapshot||'')}에 복사한 자료예요. 매출은 취소되지 않은 주문의 취소되지 않은 품목 순매출(USD) 합계이고, 배송비·세금은 넣지 않아요. 날짜는 채널 리포트의 주문일 기준이에요.</p>`;
 return {html:note+renderCards(s)+`<div class="card"><div class="card-hd"><h3>매출 추이 (${grain==='week'?'주':'월'})</h3></div><div style="padding:10px;height:240px"><canvas id="ub-chart"></canvas></div></div>`+renderMonthly(s)+renderProducts(s),summary:s};
}

function mountTab({client,doc=root.document,Chart=root.Chart}={}){
 const $=id=>doc.getElementById(id);
 const state={active:false,channel:'AMAZON',grain:'month',range:null,coverage:null,data:null,loading:false,error:'',gen:0,chart:null,saved:{}};
 async function fetchRange(start,end){const {data,error}=await client.rpc('get_us_b2c_sales',{p_start:start,p_end:end});if(error)throw error;return data;}
 function controls(){
  const r=state.range||{start:'',end:''};
  $('topbar-actions').innerHTML=`<div class="fb" style="margin:0"><input type="date" id="ub-start" value="${esc(r.start)}" aria-label="시작일"><span>~</span><input type="date" id="ub-end" value="${esc(r.end)}" aria-label="종료일">`
   +`<select id="ub-grain" aria-label="추이 단위"><option value="month"${state.grain==='month'?' selected':''}>월</option><option value="week"${state.grain==='week'?' selected':''}>주</option></select>`
   +`<button type="button" class="btn" id="ub-apply"><i class="ti ti-search"></i> 조회</button><button type="button" class="btn" id="ub-default">기본 기간</button></div>`;
  $('ub-grain').onchange=e=>{state.grain=e.target.value;paint();};
  $('ub-apply').onclick=()=>{const s=$('ub-start').value,e=$('ub-end').value;if(!M.validDate(s)||!M.validDate(e)||s>e){state.error='시작일과 종료일을 확인해 주세요.';paint();return;}state.range={start:s,end:e};load();};
  $('ub-default').onclick=()=>{state.range=null;load();};
 }
 function drawChart(s){
  if(state.chart){state.chart.destroy?.();state.chart=null;}
  const canvas=$('ub-chart');if(!canvas||typeof Chart!=='function')return;
  const chs=s.cards.filter(c=>c.covered);
  state.chart=new Chart(canvas,{type:'bar',data:{labels:s.trend.map(t=>t.key),datasets:chs.map(c=>({label:c.label,data:s.trend.map(t=>(t.byChannel[c.channel]||0)/100),backgroundColor:COLOR[c.channel]}))},
   options:{responsive:true,maintainAspectRatio:false,scales:{x:{stacked:true},y:{stacked:true,ticks:{callback:v=>'$'+Number(v).toLocaleString('en-US')}}},plugins:{tooltip:{callbacks:{label:ctx=>ctx.dataset.label+': $'+Number(ctx.raw).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}}}}});
 }
 function paint(){
  if(!state.active)return;
  const c=$('content');
  if(state.loading){c.innerHTML='<div class="loading"><i class="ti ti-loader"></i>미국 B2C 매출을 불러오는 중...</div>';return;}
  const err=state.error?`<div class="card" style="padding:10px 13px;color:var(--red,#c0392b)">${esc(state.error)}</div>`:'';
  if(!state.data){c.innerHTML=err||'<div class="loading">자료가 없어요.</div>';return;}
  const out=render(state.data,state.channel,state.grain);
  c.innerHTML=err+out.html;drawChart(out.summary);
 }
 async function load(){
  const my=++state.gen;state.loading=true;state.error='';paint();
  try{
   if(!state.range){
    // 적재 기간은 날짜와 상관없이 같이 오므로, 하루짜리 조회로 먼저 받아 기본 기간을 정한다.
    if(!state.coverage){const probe=await fetchRange('2026-01-01','2026-01-01');if(my!==state.gen)return;state.coverage=probe.coverage||[];}
    state.range=M.defaultRange(state.coverage,state.channel);
    if(!state.range)throw new Error('적재된 미국 B2C 자료가 없어요.');
   }
   const data=await fetchRange(state.range.start,state.range.end);
   if(my!==state.gen)return;
   state.data=data;state.coverage=data.coverage||state.coverage;
  }catch(e){if(my!==state.gen)return;state.error='불러오지 못했어요: '+(e?.message||e);}
  finally{if(my===state.gen){state.loading=false;if(state.active){controls();paint();}}}
 }
 // 채널은 왼쪽 메뉴(글로벌 B2C > Amazon·TikTok Shop·Shopify)로 고른다. 채널마다 마지막 조회 기간·결과를 기억한다.
 function show(channel){
  if(channel&&channel!==state.channel){
   state.saved[state.channel]={range:state.range,data:state.data};
   const prev=state.saved[channel]||{};
   state.gen++;Object.assign(state,{channel,range:prev.range||null,data:prev.data||null,loading:false,error:''});
  }
  state.active=true;controls();if(state.data&&!state.loading){paint();return;}return load();
 }
 function hide(){
  if(!state.active)return;state.active=false;
  if(state.chart){state.chart.destroy?.();state.chart=null;}
  const tb=$('topbar-actions');if(tb&&String(tb.innerHTML||'').includes('id="ub-start"'))tb.innerHTML='';
 }
 client.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT'){hide();state.gen++;Object.assign(state,{data:null,coverage:null,range:null,error:'',loading:false,saved:{}});}});
 return {show,hide,load,state};
}
return {render,mountTab};
});
