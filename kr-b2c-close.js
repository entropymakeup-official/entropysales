(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.KrB2cClosePage=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
// 국내 B2C 결산 매출 탭(읽기 전용). 자료: get_kr_b2c_close(월) RPC, 계산·엑셀 표: kr-b2c-close-model.js.
// 월 마감·스냅샷은 다음 단계다. 지금은 모든 달이 '마감 전'이고 원본에서 다시 계산한 값이다.
const M=root.KrB2cCloseModel||(typeof require==='function'?require('./kr-b2c-close-model.js'):null);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const BADGE={'확정':['#16a34a','#16a34a1a'],'임시':['#b45309','#f59e0b26'],'자료 없음':['#64748b','#64748b1a'],'해당 없음':['#94a3b8','#94a3b814']};
function badge(st){const [c,b]=BADGE[st]||BADGE['해당 없음'];return `<span class="badge" style="background:${b};color:${c}">${esc(st||'—')}</span>`;}
const num=v=>`<td class="num">${M.int(v)}</td>`;

function renderCards(s){
 const t=s.total;
 const kpi=(l,v,sub)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div>${sub?`<div class="sub">${sub}</div>`:''}</div>`;
 return `<div class="kpi-grid">${kpi('결산 매출(VAT 포함)',M.won(t.total),`임시 ${s.provisional}개 채널 포함`)}${kpi('공급가',M.won(t.supply),'VAT 포함 ÷ 1.1, 계산서는 공급가')}${kpi('배송비',M.won(t.shipping),'고객 배송비, 합계에 포함')}${kpi('적립금 차감',M.won(t.points),'회사 부담 할인 '+M.won(t.discount))}${kpi('반품 차감',M.won(t.returns),'환불한 달에 차감')}</div>`;
}
function renderTable(s,open){
 const body=s.groups.map(g=>g.rows.map((r,i)=>{
  const key=r.group+'|'+r.channel,isOpen=open.has(key);
  const row=`<tr class="kc-row" data-key="${esc(key)}" style="cursor:pointer" title="눌러서 근거 보기"><td>${i?'':`<b>${esc(r.group)}</b>`}</td><td>${isOpen?'▾':'▸'} ${esc(r.name)}</td>${num(r.product)}${num(r.discount)}${num(r.points)}<td class="num">${M.int(r.shipping)} ${r.st_shipping==='확정'||r.st_shipping==='해당 없음'?'':badge(r.st_shipping)}</td><td class="num">${M.int(r.returns)} ${r.st_returns==='확정'||r.st_returns==='해당 없음'?'':badge(r.st_returns)}</td><td class="num"><b>${M.int(r.total)}</b></td>${num(r.supply)}<td>${badge(r.status)}</td></tr>`;
  const ev=isOpen?`<tr><td></td><td colspan="9" style="font-size:11px;color:var(--text2);background:var(--bg2,#f8fafc)"><div>판매처 코드 ${esc(r.channel)}</div>${M.evidence(r,s.apiOn).map(x=>`<div>· ${esc(x)}</div>`).join('')}</td></tr>`:'';
  return row+ev;
 }).join('')+`<tr style="background:var(--bg2,#f8fafc)"><td colspan="2"><b>${esc(g.name)} 소계</b></td>${num(g.total.product)}${num(g.total.discount)}${num(g.total.points)}${num(g.total.shipping)}${num(g.total.returns)}<td class="num"><b>${M.int(g.total.total)}</b></td>${num(g.total.supply)}<td></td></tr>`).join('')
  ||'<tr><td colspan="10" style="color:var(--text3)">이 달에 결산할 자료가 없어요.</td></tr>';
 const t=s.total;
 const foot=s.rows.length?`<tr><td colspan="2"><b>합계</b></td>${num(t.product)}${num(t.discount)}${num(t.points)}${num(t.shipping)}${num(t.returns)}<td class="num"><b>${M.int(t.total)}</b></td>${num(t.supply)}<td></td></tr>`:'';
 return `<div class="card"><div class="card-hd"><h3>채널별 결산</h3><span style="font-size:10px;color:var(--text3)">줄을 누르면 근거가 보여요 · 금액은 원, VAT 포함</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>묶음</th><th>채널</th><th>상품 매출</th><th>회사 부담 할인</th><th>적립금 차감</th><th>배송비</th><th>반품 차감</th><th>합계</th><th>공급가</th><th>상태</th></tr></thead><tbody>${body}${foot}</tbody></table></div></div>`;
}
function renderExcluded(s){
 if(!s.excluded.length)return '';
 return `<div class="card"><div class="card-hd"><h3>제외</h3><span style="font-size:10px;color:var(--text3)">비매출·해외·미분류 판매처. 결산 합계에 넣지 않아요</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>판매처 코드</th><th>판매처</th><th>유형</th><th>금액(VAT 포함)</th><th>행 수</th></tr></thead><tbody>`
  +s.excluded.map(e=>`<tr><td>${esc(e.code)}</td><td>${esc(e.name)}</td><td>${esc(e.type)}</td>${num(e.amount)}${num(e.lines)}</tr>`).join('')
  +`<tr><td colspan="3"><b>합계</b></td>${num(s.excludedTotal)}<td></td></tr></tbody></table></div></div>`;
}
function renderTrend(trend,status){
 const head=`<div class="card-hd"><h3>월별 추이 (${esc(M.FIRST_MONTH)} ~)</h3><span style="font-size:10px;color:var(--text3)">달마다 원본에서 다시 계산해요. 12월 결산 정정 자료용</span></div>`;
 if(!trend.length)return `<div class="card">${head}<div style="padding:10px 13px">${status?esc(status):'<button type="button" class="btn" id="kc-trend">월별 추이 불러오기</button> <span style="font-size:11px;color:var(--text3)">달 수만큼 계산해서 1분쯤 걸려요</span>'}</div></div>`;
 const rows=trend.slice().reverse().map(t=>`<tr><td>${esc(t.month)}</td>${num(t.gross)}${num(t.groupbuy)}${num(t.invoice)}<td class="num"><b>${M.int(t.total)}</b></td>${num(t.supply)}<td class="num">${t.provisional||''}</td><td class="num">${t.missing||''}</td><td>열림</td></tr>`).join('');
 return `<div class="card">${head}${status?`<div style="padding:6px 13px;font-size:11px;color:var(--text3)">${esc(status)}</div>`:''}<div class="tw"><table class="monthly-table"><thead><tr><th>월</th><th>위탁(총액)</th><th>공구(총액)</th><th>역발행·직매입(순액)</th><th>합계</th><th>공급가</th><th>임시 채널</th><th>자료 없음 채널</th><th>마감</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
function render(data,{open=new Set(),trend=[],trendStatus=''}={}){
 const s=M.summarize(data);
 const note=`<p style="font-size:10px;color:var(--text3);margin:0 0 10px"><b>출고월 기준 결산 매출</b>이에요(관리 실적과 다름). 위탁·판매대행·공구는 소비자 구매가 총액, 역발행·직매입은 세금계산서 금액이에요. 회사 부담 쿠폰·적립금은 빼고 고객 배송비는 넣어요. 임시(정산 전·출고일 없음)도 합계에 넣고, 자료 없음은 0원이에요. <b>마감 전</b>: 월 마감 기능은 다음 단계에서 붙어요. 지금 숫자는 원본이 바뀌면 같이 바뀌어요.${s.apiOn?'':' 이 달은 지난 기간 보충 전이라 스마트스토어·자사몰도 이지어드민 금액이에요.'}</p>`;
 return {html:note+renderCards(s)+renderTable(s,open)+renderExcluded(s)+renderTrend(trend,trendStatus),summary:s};
}

function mountTab({client,doc=root.document,XLSX=root.XLSX,download=(wb,name)=>root.xlsxDownload?.(wb,name),now=()=>new Date(),concurrency=3}={}){
 const $=id=>doc.getElementById(id);
 const state={active:false,month:null,data:null,loading:false,error:'',gen:0,open:new Set(),trend:[],trendStatus:'',trendGen:0,cache:new Map()};
 async function fetchMonth(m){
  if(state.cache.has(m))return state.cache.get(m);
  const {data,error}=await client.rpc('get_kr_b2c_close',{p_month:m});if(error)throw error;
  state.cache.set(m,data);return data;
 }
 function controls(){
  const months=M.monthsFrom(M.FIRST_MONTH,now()).reverse();
  $('topbar-actions').innerHTML=`<div class="fb" style="margin:0"><select id="kc-month" aria-label="결산 월">${months.map(m=>`<option value="${m}"${m===state.month?' selected':''}>${m}</option>`).join('')}</select>`
   +`<span class="badge" style="background:#64748b1a;color:#475569">마감 전</span>`
   +`<button type="button" class="btn" id="kc-reload"><i class="ti ti-refresh"></i> 다시 계산</button><button type="button" class="btn" id="kc-export"${state.data?'':' disabled'}><i class="ti ti-file-spreadsheet"></i> 엑셀</button></div>`;
  $('kc-month').onchange=e=>{state.month=e.target.value;state.open=new Set();load();};
  $('kc-reload').onclick=()=>{state.cache.clear();state.trend=[];state.trendStatus='';state.trendGen++;load();};
  $('kc-export').onclick=()=>exportXlsx();
 }
 function exportXlsx(){
  if(!state.data||!XLSX)return false;
  const sheets=M.exportSheets(state.data,state.trend),wb=XLSX.utils.book_new();
  for(const [name,aoa] of Object.entries(sheets)){const ws=XLSX.utils.aoa_to_sheet(aoa);if(name==='결산 매출')ws['!cols']=[14,12,24,...new Array(7).fill({wch:14}),10,10,10,10,10,60].map(w=>typeof w==='number'?{wch:w}:w);XLSX.utils.book_append_sheet(wb,ws,name);}
  download(wb,M.exportFileName(state.data.month||state.month));
  return true;
 }
 async function loadTrend(){
  const my=++state.trendGen,months=M.monthsFrom(M.FIRST_MONTH,now());
  const got=new Map();let done=0,failed=[];
  state.trendStatus=`계산 중 0/${months.length}`;paint();
  const queue=months.slice();
  async function worker(){
   while(queue.length){
    const m=queue.shift();
    try{got.set(m,M.trendRow(await fetchMonth(m)));}catch(e){failed.push(m);}
    done++;if(my!==state.trendGen)return;
    state.trendStatus=`계산 중 ${done}/${months.length}`;paint();
   }
  }
  await Promise.all(new Array(Math.max(1,concurrency)).fill(0).map(worker));
  if(my!==state.trendGen)return;
  state.trend=months.filter(m=>got.has(m)).map(m=>got.get(m));
  state.trendStatus=failed.length?`못 불러온 달: ${failed.join(', ')} (다시 계산을 눌러 주세요)`:'';
  paint();
 }
 function paint(){
  if(!state.active)return;
  const c=$('content');
  if(state.loading){c.innerHTML='<div class="loading"><i class="ti ti-loader"></i>결산 매출을 계산하는 중...</div>';return;}
  const err=state.error?`<div class="card" style="padding:10px 13px;color:var(--red,#c0392b)">${esc(state.error)}</div>`:'';
  if(!state.data){c.innerHTML=err||'<div class="loading">자료가 없어요.</div>';return;}
  const out=render(state.data,{open:state.open,trend:state.trend,trendStatus:state.trendStatus});
  c.innerHTML=err+out.html;
  for(const tr of c.querySelectorAll?.('.kc-row')||[])tr.onclick=()=>{const k=tr.getAttribute('data-key');state.open.has(k)?state.open.delete(k):state.open.add(k);paint();};
  const tb=$('kc-trend');if(tb)tb.onclick=()=>loadTrend();
 }
 async function load(){
  const my=++state.gen;state.loading=true;state.error='';paint();
  try{
   if(!M.validMonth(state.month))state.month=M.defaultMonth(now());
   const data=await fetchMonth(state.month);
   if(my!==state.gen)return;
   state.data=data;
  }catch(e){if(my!==state.gen)return;state.data=null;state.error='계산하지 못했어요: '+(e?.message||e);}
  finally{if(my===state.gen){state.loading=false;if(state.active){controls();paint();}}}
 }
 function show(){state.active=true;if(!state.month)state.month=M.defaultMonth(now());controls();if(state.data&&!state.loading){paint();return;}return load();}
 function hide(){
  if(!state.active)return;state.active=false;
  const tb=$('topbar-actions');if(tb&&String(tb.innerHTML||'').includes('id="kc-month"'))tb.innerHTML='';
 }
 client.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT'){hide();state.gen++;state.trendGen++;state.cache.clear();Object.assign(state,{data:null,month:null,error:'',loading:false,open:new Set(),trend:[],trendStatus:''});}});
 return {show,hide,load,loadTrend,exportXlsx,state};
}
return {render,mountTab};
});
