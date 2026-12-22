(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.ProductSalesPage=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
// 상품 판매(판매수량) 화면. 자료: get_product_sales RPC, 계산: product-sales-model.js. 금액은 보여 주지 않는다.
const M=root.ProductSalesModel||(typeof require==='function'?require('./product-sales-model.js'):null);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TABS=[['summary','요약'],['best','채널별 베스트'],['detail','품목 상세'],['data','채널·자료 상태']];
const KIND_COLOR={consumer:'#2563eb',order:'#b45309',free:'#7c3aed',excluded:'#64748b'};
const n=v=>M.int(v);
const num=v=>`<td class="num">${v==null?'<span style="color:var(--text3)">미적재</span>':n(v)}</td>`;
function move(v){
 if(v==null)return '';
 if(v==='NEW')return '<span class="badge" style="background:#16a34a1a;color:#16a34a">NEW</span>';
 if(v>0)return `<span style="color:#16a34a">▲${v}</span>`;if(v<0)return `<span style="color:#dc2626">▼${-v}</span>`;return '<span style="color:var(--text3)">–</span>';
}
function change(v){if(v==null)return '<span style="color:var(--text3)">—</span>';const c=v>0?'#16a34a':v<0?'#dc2626':'var(--text3)';return `<span style="color:${c}">${v>0?'+':''}${(v*100).toFixed(1)}%</span>`;}
const bar=(share,color='#2563eb')=>`<div style="background:#e2e8f0;border-radius:3px;height:6px;min-width:60px"><div style="background:${color};height:6px;border-radius:3px;width:${Math.max(0,Math.min(100,share*100)).toFixed(1)}%"></div></div>`;
const kindBadge=k=>`<span class="badge" style="background:${KIND_COLOR[k]}1a;color:${KIND_COLOR[k]}">${esc(M.KIND_LABEL[k])}</span>`;
const card=(title,sub,body)=>`<div class="card"><div class="card-hd"><h3>${esc(title)}</h3>${sub?`<span style="font-size:10px;color:var(--text3)">${sub}</span>`:''}</div>${body}</div>`;

function renderSources(P){
 const src=M.sources(P);if(!src.length)return '';
 const stale=src.filter(s=>s.stale);
 const chip=s=>`<span title="${esc(s.label)} · 처음 ${esc(s.first||'')} · 마지막 ${esc(s.last||'')}" style="display:inline-block;margin:2px 6px 2px 0;padding:2px 7px;border-radius:10px;font-size:10px;background:${s.stale?'#f59e0b26':s.ended?'#64748b1a':'#16a34a14'};color:${s.stale?'#b45309':s.ended?'#475569':'#166534'}">${esc(s.label)} ${esc(s.last||'자료 없음')}${s.ended?' (종료)':''}</span>`;
 const at=v=>v?esc(M.kst(v)):'—';
 return `<div class="card" style="padding:8px 13px"><div style="font-size:11px;margin-bottom:4px"><b>자료 상태</b> · 요약표 갱신 ${at(P.meta.refreshed_at)} · ${stale.length?`<span style="color:#b45309">기간 끝(${esc(P.range?.end)})보다 자료가 늦은 원본 ${stale.length}곳 — 그 뒤 수량은 빠져 있어요</span>`:'모든 원본이 기간 끝까지 있어요'}</div>${src.map(chip).join('')}</div>`;
}
function renderFilters(st,P){
 const sel=(id,opts,val,label)=>`<label style="font-size:11px;color:var(--text2)">${label} <select id="${id}">${opts.map(([v,l])=>`<option value="${esc(v)}"${v===val?' selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
 const grps=[['all','전체']].concat(M.GROUPS.filter(g=>g!=='제외'&&P.channels.some(c=>c.grp===g&&c.kind===st.kind)).map(g=>[g,g]));
 const tabs=TABS.map(([k,l])=>`<button type="button" class="btn ps-tab" data-tab="${k}" style="${st.tab===k?'background:var(--accent,#2563eb);color:#fff;border-color:transparent':''}">${l}</button>`).join(' ');
 return `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px">${tabs}<span style="flex:1"></span>
  ${sel('ps-kind',M.KINDS.map(k=>[k,M.KIND_LABEL[k]]),st.kind,'수량')}${sel('ps-grp',grps,st.grp,'채널 묶음')}
  ${sel('ps-brand',[['all','전체'],['엔트로피','엔트로피'],['모란디파크','모란디파크']],st.brand,'브랜드')}${sel('ps-unit',[['line','제품 라인'],['color','색상까지']],st.unit,'단위')}${sel('ps-goods',[['off','빼고 보기'],['on','함께 세기']],st.goods?'on':'off','부자재·굿즈')}</div>`;
}

function renderSummary(P,f){
 const s=M.summary(P,f);
 const kpi=c=>`<div class="kpi"${c.kind===f.kind?' style="outline:2px solid '+KIND_COLOR[c.kind]+'33"':''}><div class="lbl">${esc(c.label)}</div><div class="val">${n(c.qty)}<span style="font-size:11px;font-weight:400"> 개</span></div><div class="sub">${P.compare?`비교 ${n(c.cmpQty)} · ${change(c.change)}`:'비교 안 함'}${c.nomapPct>0.0005?` · 미연결 ${M.pct(c.nomapPct,1)}`:''}${c.noitemPct>0.0005?` · 품목 구분 없음 ${M.pct(c.noitemPct,1)}`:''}</div></div>`;
 const cards=`<div class="kpi-grid">${s.cards.map(kpi).join('')}<div class="kpi"><div class="lbl">팔린 품목 수</div><div class="val">${n(s.itemCount)}</div><div class="sub">${esc(M.KIND_LABEL[f.kind])} · ${f.unit==='color'?'색상':'제품 라인'} 단위, 미연결 제외</div></div></div>`;
 const top=s.top.slice(0,20).map(t=>`<tr class="ps-line" data-line="${esc(t.line)}" style="cursor:pointer" title="눌러서 품목 상세 보기"><td class="num">${t.rank}</td><td>${esc(t.key)}${t.mapped?'':' <span class="badge" style="background:#f59e0b26;color:#b45309">미연결</span>'}</td><td class="num"><b>${n(t.qty)}</b></td><td>${bar(t.share,KIND_COLOR[f.kind])}</td><td class="num">${M.pct(t.share,1)}</td>${P.compare?`<td class="num">${change(t.change)}</td><td class="num">${move(t.rankMove)}</td>`:''}<td class="num">${t.channels}</td></tr>`).join('')||'<tr><td colspan="8" style="color:var(--text3)">이 기간에 수량이 없어요.</td></tr>';
 const topCard=card(`${f.unit==='color'?'색상':'제품 라인'} TOP 20`,`${esc(M.KIND_LABEL[f.kind])} · 줄을 누르면 품목 상세`,`<div class="tw"><table class="monthly-table"><thead><tr><th>순위</th><th>품목</th><th>수량</th><th style="width:110px">비중</th><th></th>${P.compare?'<th>증감률</th><th>순위 변화</th>':''}<th>채널 수</th></tr></thead><tbody>${top}</tbody></table></div>`);
 const mon=s.monthly.length?card('채널 묶음별 월별 수량',`${esc(M.KIND_LABEL[f.kind])} · 원본 자료가 끝난 뒤 달은 '미적재'`,`<div class="tw"><table class="monthly-table"><thead><tr><th>묶음</th>${s.months.map(m=>`<th>${esc(m)}</th>`).join('')}<th>합계</th></tr></thead><tbody>${s.monthly.map(r=>`<tr><td>${esc(r.grp)}</td>${r.vals.map(num).join('')}<td class="num"><b>${n(r.total)}</b></td></tr>`).join('')}</tbody></table></div>`):'';
 const cat=s.cat.length?card('카테고리 비중',esc(M.KIND_LABEL[f.kind]),`<div class="tw"><table class="monthly-table"><tbody>${s.cat.map(c=>`<tr><td>${esc(c.cat)}</td><td class="num">${n(c.qty)}</td><td style="width:40%">${bar(c.share,KIND_COLOR[f.kind])}</td><td class="num">${M.pct(c.share,1)}</td></tr>`).join('')}</tbody></table></div>`):'';
 const g=s.goods;
 const goods=g.list.length?card('부자재·굿즈',`키링·케이스·바디캡·쇼핑백·시딩박스·협업 상품 · ${f.goods?'위 합계·순위에 함께 셌어요':'위 합계·순위에서 뺐어요'} · 수량 종류 모두`,`<div class="tw"><table class="monthly-table"><thead><tr><th>묶음</th><th>품목</th><th>소비자 판매</th><th>거래처 발주</th><th>무상 출고</th><th>합계</th></tr></thead><tbody>${g.list.map(o=>`<tr><td style="white-space:nowrap">${esc(o.grp)}</td><td>${esc(o.name)}</td><td class="num">${o.consumer?n(o.consumer):''}</td><td class="num">${o.order?n(o.order):''}</td><td class="num">${o.free?n(o.free):''}</td><td class="num"><b>${n(o.total)}</b></td></tr>`).join('')}<tr style="background:var(--bg2,#f8fafc)"><td colspan="2"><b>합계</b></td><td class="num"><b>${n(g.consumer)}</b></td><td class="num"><b>${n(g.order)}</b></td><td class="num"><b>${n(g.free)}</b></td><td class="num"><b>${n(g.total)}</b></td></tr></tbody></table></div><div style="padding:6px 13px;font-size:10px;color:var(--text3)">'협업·타사(추정)'은 우리 제품이 아닌 것으로 보이는 상품이에요(확인 전).</div>`):'';
 return cards+`<div style="display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px">${topCard}${cat}</div>`+mon+goods;
}

function renderBest(P,f){
 const b=M.best(P,f);
 if(!b.cards.length)return card('채널별 베스트','','<div style="padding:10px 13px;color:var(--text3)">이 조건에 수량이 있는 채널이 없어요.</div>');
 const one=c=>`<div class="card" style="margin:0;padding:9px 11px"><div style="display:flex;justify-content:space-between;gap:6px;align-items:baseline"><b style="font-size:12px">${esc(c.name)}</b><span style="font-size:11px;color:var(--text2)">${n(c.qty)}개</span></div><div style="font-size:10px;color:var(--text3);margin-bottom:5px">${esc(c.grp)}${c.note?' · '+esc(c.note):''}${c.last&&P.range&&c.last<P.range.end?` · 마지막 자료 ${esc(c.last)}`:''}</div>`
  +(c.top.length?c.top.map((t,i)=>`<div class="ps-line" data-line="${esc(t.key.split(' · ')[0])}" style="cursor:pointer;display:grid;grid-template-columns:16px minmax(0,1fr) 52px 40px 30px;gap:4px;align-items:center;font-size:11px;padding:2px 0"><span style="color:var(--text3)">${i+1}</span><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(t.key)}">${esc(t.key)}</span><span class="num" style="text-align:right">${n(t.qty)}</span><span style="text-align:right;color:var(--text2)">${M.pct(t.share)}</span><span style="text-align:right">${move(t.rankMove)}</span></div>`).join('')
   :`<div style="font-size:11px;color:var(--text3)">${esc(M.NO_ITEM)} — 채널 합계만 있어요</div>`)+'</div>';
 const grid=`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px;margin-bottom:10px">${b.cards.map(one).join('')}</div>`;
 const heat=s=>`background:rgba(37,99,235,${Math.min(0.85,s*1.6).toFixed(2)});color:${s>0.3?'#fff':'inherit'}`;
 const matrix=b.matrix.length?card('채널 × 제품 라인 (채널 안 비중)','진할수록 그 채널에서 비중이 커요 · 위 12개 라인',`<div class="tw"><table class="monthly-table"><thead><tr><th>채널</th><th>수량</th>${b.cols.map(l=>`<th style="font-size:10px;max-width:80px;white-space:normal">${esc(l)}</th>`).join('')}</tr></thead><tbody>${b.matrix.map(r=>`<tr><td style="white-space:nowrap">${esc(r.name)}</td><td class="num">${n(r.total)}</td>${r.cells.map(c=>`<td class="num" style="${c.share?heat(c.share):''}" title="${esc(c.line)} ${n(c.qty)}개">${c.share?M.pct(c.share):''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`):'';
 return grid+matrix;
}

function renderDetail(P,f,line){
 const opts=M.lines(P,f);
 const pick=`<label style="font-size:11px">제품 라인 <select id="ps-line">${opts.length?'':'<option>—</option>'}${opts.map(o=>`<option value="${esc(o.line)}"${o.line===line?' selected':''}>${esc(o.line)} (${n(o.qty)})</option>`).join('')}</select></label>`;
 const d=M.detail(P,line,f);
 if(!d)return `<div class="card" style="padding:10px 13px">${pick}</div>`;
 const kpi=(l,v,sub)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div>${sub?`<div class="sub">${sub}</div>`:''}</div>`;
 const at=P.stockAt?esc(M.kst(P.stockAt)):'—';
 const head=`<div class="card" style="padding:10px 13px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">${pick}<span style="font-size:11px;color:var(--text3)">${esc(d.cat)}</span></div>`
  +`<div class="kpi-grid">${d.kinds.map(k=>kpi(k.label,n(k.qty)+'<span style="font-size:11px;font-weight:400"> 개</span>')).join('')}${kpi('파스토 가용 재고',n(d.stock),`기준 ${at}`)}${kpi('소진 예상',d.weeksLeft==null?'—':d.weeksLeft.toFixed(1)+'주',d.perWeek==null?'기간이 1주보다 짧아요':`우리 창고 출고 주평균 ${n(d.perWeek)}개(기간 끝 4주)`)}</div>`;
 const tbl=d.table.length?card(`색상 × 채널 (${M.KIND_LABEL[f.kind]})`,'채널마다 1위 색상을 칠했어요',`<div class="tw"><table class="monthly-table"><thead><tr><th>색상</th>${d.chs.map(c=>`<th style="font-size:10px;white-space:normal;max-width:90px">${esc(c.name)}</th>`).join('')}<th>합계</th></tr></thead><tbody>${d.table.map(r=>`<tr><td style="white-space:nowrap">${esc(r.color)}</td>${r.cells.map(c=>`<td class="num" style="${c.qty&&d.topColor.get(c.ch)===r.color?'background:#2563eb26;font-weight:600':''}">${c.qty?n(c.qty):''}</td>`).join('')}<td class="num"><b>${n(r.total)}</b></td></tr>`).join('')}<tr style="background:var(--bg2,#f8fafc)"><td><b>합계</b></td>${d.chs.map(c=>`<td class="num"><b>${n(c.total)}</b></td>`).join('')}<td class="num"><b>${n(d.table.reduce((s,r)=>s+r.total,0))}</b></td></tr></tbody></table></div>`):card('색상 × 채널','',`<div style="padding:10px 13px;color:var(--text3)">${esc(M.KIND_LABEL[f.kind])} 수량이 없어요.</div>`);
 const wk=d.weekly.weeks.length?card(`주별 추이 (${M.KIND_LABEL[f.kind]})`,'주 시작일(월요일) 기준',`<div class="tw"><table class="monthly-table"><thead><tr><th>묶음</th>${d.weekly.weeks.map(w=>`<th style="font-size:10px">${esc(w.slice(5))}</th>`).join('')}</tr></thead><tbody>${d.weekly.rows.map(r=>`<tr><td style="white-space:nowrap">${esc(r.grp)}</td>${r.vals.map(v=>`<td class="num">${v?n(v):''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`):'';
 const stock=d.stockByColor.length?card('색상별 파스토 가용 재고',`기준 ${at}`,`<div class="tw"><table class="monthly-table"><tbody>${d.stockByColor.map(s=>`<tr><td>${esc(s.color)}</td><td class="num">${n(s.qty)}</td></tr>`).join('')}</tbody></table></div>`):'';
 return head+tbl+wk+stock;
}

function renderData(P){
 const groups=M.channelTable(P);
 const body=groups.map(g=>g.rows.map((c,i)=>`<tr><td>${i?'':`<b>${esc(g.grp)}</b>`}</td><td>${esc(c.name)}</td><td>${kindBadge(c.kind)}</td><td class="num">${n(c.qty)}</td><td class="num">${c.nomap?n(c.nomap):''}</td><td class="num">${c.noitem?n(c.noitem):''}</td><td>${esc(c.first||'')}</td><td>${esc(c.last||'')}</td><td style="font-size:10px;color:var(--text2)">${esc(c.note||'')}</td></tr>`).join('')).join('');
 const chTable=card('채널 전체 목록',`요약표에 있는 모든 채널(제외 포함). 기간 수량은 ${esc(P.range?.start)}~${esc(P.range?.end)}`,`<div class="tw"><table class="monthly-table"><thead><tr><th>묶음</th><th>채널</th><th>수량 종류</th><th>기간 수량</th><th>미연결</th><th>품목 구분 없음</th><th>처음 자료</th><th>마지막 자료</th><th>메모</th></tr></thead><tbody>${body}</tbody></table></div>`);
 const um=P.unmapped.slice(0,100).map(u=>`<tr><td>${esc(M.SRC_LABEL[u.src]||u.src)}</td><td>${esc(P.info(u.kind,u.ch).name)}</td><td style="font-size:10px">${esc(u.code)}</td><td>${esc(u.raw)}</td><td>${esc(u.line)}</td><td class="num">${n(u.qty)}</td></tr>`).join('')||'<tr><td colspan="6" style="color:var(--text3)">이 기간에 미연결 코드가 없어요.</td></tr>';
 const umTable=card('미연결 상품코드 (수량 큰 순 100개)','제품표 바코드와 안 맞아 상품명으로 라인만 추정했어요. 연결 등록은 다음 단계에서 변경 요청으로 해요',`<div class="tw"><table class="monthly-table"><thead><tr><th>자료</th><th>채널</th><th>상품코드</th><th>상품명(원본)</th><th>추정 라인</th><th>수량</th></tr></thead><tbody>${um}</tbody></table></div>`);
 return chTable+umTable;
}

function render(data,st){
 const P=M.prepare(data);
 const f={kind:st.kind,grp:st.grp,brand:st.brand,unit:st.unit,goods:!!st.goods};
 const note=`<p style="font-size:10px;color:var(--text3);margin:0 0 8px"><b>수량(개) 화면</b>이에요. 소비자 판매·거래처 발주·무상 출고는 따로 세고 섞지 않아요. 날짜는 주문일(매장 셀아웃은 판매일, 거래처는 발주일), 취소는 빼요. 세트는 1개로 세요. 재고 이동은 판매가 아니라 세지 않아요(채널·자료 상태 탭에만 보여요).</p>`;
 let body='';
 if(st.tab==='best')body=renderBest(P,f);
 else if(st.tab==='detail'){const line=st.line||M.lines(P,f)[0]?.line||null;body=renderDetail(P,f,line);}
 else if(st.tab==='data')body=renderData(P);
 else body=renderSummary(P,f);
 return {html:note+renderSources(P)+renderFilters(st,P)+body,P};
}

function mountTab({client,doc=root.document,XLSX=root.XLSX,download=(wb,name)=>root.xlsxDownload?.(wb,name),now=()=>new Date()}={}){
 const $=id=>doc.getElementById(id);
 const state={active:false,preset:'last-month',custom:{},cmp:'prev',tab:'summary',kind:'consumer',grp:'all',brand:'all',unit:'line',goods:false,line:null,data:null,loading:false,error:'',gen:0,busy:false,msg:''};
 const curRange=()=>M.range(state.preset,now(),state.custom);
 function controls(){
  const r=curRange();
  $('topbar-actions').innerHTML=`<div class="fb" style="margin:0"><select id="ps-preset" aria-label="기간">${M.PRESETS.map(([v,l])=>`<option value="${v}"${v===state.preset?' selected':''}>${l}</option>`).join('')}</select>`
   +(state.preset==='custom'?`<input type="date" id="ps-start" value="${esc(state.custom.start||r.start)}"><input type="date" id="ps-end" value="${esc(state.custom.end||r.end)}">`:`<span style="font-size:11px;color:var(--text2)">${esc(r.start)}~${esc(r.end)}</span>`)
   +`<select id="ps-cmp" aria-label="비교 기간">${M.COMPARES.map(([v,l])=>`<option value="${v}"${v===state.cmp?' selected':''}>${l}</option>`).join('')}</select>`
   +`<button type="button" class="btn" id="ps-refresh"${state.busy?' disabled':''} title="최근 120일 요약표를 원본에서 다시 만들어요"><i class="ti ti-refresh"></i> 다시 계산</button><button type="button" class="btn" id="ps-export"${state.data?'':' disabled'}><i class="ti ti-file-spreadsheet"></i> 엑셀</button></div>`;
  $('ps-preset').onchange=e=>{state.preset=e.target.value;if(state.preset==='custom'&&!state.custom.start){const x=M.range('last-month',now());state.custom={...x};}controls();load();};
  const s=$('ps-start'),e=$('ps-end');
  if(s)s.onchange=()=>{state.custom.start=s.value;load();};if(e)e.onchange=()=>{state.custom.end=e.value;load();};
  $('ps-cmp').onchange=e2=>{state.cmp=e2.target.value;load();};
  $('ps-refresh').onclick=()=>refresh();
  $('ps-export').onclick=()=>exportXlsx();
 }
 function exportXlsx(){
  if(!state.data||!XLSX)return false;
  const P=M.prepare(state.data);const sheets=M.exportSheets(P,{kind:state.kind,grp:state.grp,brand:state.brand,unit:state.unit,goods:state.goods},{line:state.line});
  const wb=XLSX.utils.book_new();for(const [name,aoa] of Object.entries(sheets))XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(aoa),name);
  download(wb,`ENTP_상품판매수량_${P.range?.start}_${P.range?.end}.xlsx`);return true;
 }
 async function refresh(){
  state.busy=true;state.msg='';controls();
  try{const {data,error}=await client.rpc('refresh_product_sales');if(error)throw error;state.msg=data?.skipped?'10분 안에 이미 다시 계산했어요. 지금 값을 다시 불러왔어요.':'최근 120일을 다시 계산했어요.';await load();}
  catch(e){state.error='다시 계산하지 못했어요: '+(e?.message||e);paint();}
  finally{state.busy=false;if(state.active)controls();}
 }
 function paint(){
  if(!state.active)return;
  const c=$('content');
  if(state.loading){c.innerHTML='<div class="loading"><i class="ti ti-loader"></i>판매수량을 불러오는 중...</div>';return;}
  const err=state.error?`<div class="card" style="padding:10px 13px;color:var(--red,#c0392b)">${esc(state.error)}</div>`:'';
  const msg=state.msg?`<div class="card" style="padding:8px 13px;font-size:11px">${esc(state.msg)}</div>`:'';
  if(!state.data){c.innerHTML=err||'<div class="loading">자료가 없어요.</div>';return;}
  const out=render(state.data,state);
  c.innerHTML=err+msg+out.html;
  for(const b of c.querySelectorAll?.('.ps-tab')||[])b.onclick=()=>{state.tab=b.getAttribute('data-tab');paint();};
  for(const r of c.querySelectorAll?.('.ps-line')||[])r.onclick=()=>{state.line=r.getAttribute('data-line');state.tab='detail';paint();};
  const bind=(id,key)=>{const el=$(id);if(el)el.onchange=()=>{state[key]=el.value;if(key==='kind')state.grp='all';paint();};};
  bind('ps-kind','kind');bind('ps-grp','grp');bind('ps-brand','brand');bind('ps-unit','unit');bind('ps-line','line');
  const ge=$('ps-goods');if(ge)ge.onchange=()=>{state.goods=ge.value==='on';paint();};
 }
 async function load(){
  const my=++state.gen;state.loading=true;state.error='';paint();
  try{
   const r=curRange(),c=M.compareRange(r,state.cmp);
   const {data,error}=await client.rpc('get_product_sales',{p_start:r.start,p_end:r.end,p_cmp_start:c?.start??null,p_cmp_end:c?.end??null});
   if(error)throw error;if(my!==state.gen)return;
   state.data=data;
  }catch(e){if(my!==state.gen)return;state.data=null;state.error='불러오지 못했어요: '+(e?.message||e);}
  finally{if(my===state.gen){state.loading=false;if(state.active){controls();paint();}}}
 }
 function show(){state.active=true;controls();if(state.data&&!state.loading){paint();return;}return load();}
 function hide(){
  if(!state.active)return;state.active=false;
  const tb=$('topbar-actions');if(tb&&String(tb.innerHTML||'').includes('id="ps-preset"'))tb.innerHTML='';
 }
 client.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT'){hide();state.gen++;Object.assign(state,{data:null,error:'',loading:false,msg:''});}});
 return {show,hide,load,refresh,exportXlsx,state};
}
return {render,mountTab};
});
