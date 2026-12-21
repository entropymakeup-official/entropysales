(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.KrGroupbuysPage=api;})(typeof globalThis!=='undefined'?globalThis:this,function(root){
'use strict';
// 국내 B2C > 공구 관리. 공구를 확정 시점에 등록(변경 요청 → 관리자 승인)하고 공구별 실적을 본다.
// 자료: kr_groupbuys·kr_groupbuy_products·kr_groupbuy_gifts·kr_groupbuy_sources 표, get_kr_groupbuy_stats·get_kr_groupbuy_candidates RPC.
// 계산·검사: kr-groupbuys-model.js. 자사몰 합계·관리 실적 숫자는 바꾸지 않는다(공구 실적은 별도).
const M=root.KrGroupbuys||(typeof require==='function'?require('./kr-groupbuys-model.js'):null);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STATUS_CLS={진행:'bg-green',준비:'bg-blue','정산 대기':'bg-amber',종료:'bg-gray',취소:'bg-gray'};
const kstToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);

function productName(products,id){return (products||[]).find(p=>p.id===id)?.name||'';}

function renderList(s,data){
 const t=s.total;
 const kpi=(l,v,sub)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div>${sub?`<div class="sub">${sub}</div>`:''}</div>`;
 const head=`<div class="kpi-grid">${kpi('공구',M.count(t.count)+'건','아래 목록 기준')}${kpi('판매가 총액',M.won(t.gross),'취소된 공구 제외')}${kpi('예상 수수료',M.won(t.commission),'판매가 총액 × 수수료율')}${kpi('확인할 점',M.count(t.warnings)+'건','경고 합계')}</div>`;
 const rows=s.rows.map(r=>{
  const g=r.groupbuy;
  const warn=r.warnings.length?`<div style="color:var(--amber,#b45309);font-size:10px;margin-top:2px">${r.warnings.map(esc).join('<br>')}</div>`:'';
  const items=r.perf?.products?.length?`<div style="font-size:10px;color:var(--text3)">${r.perf.products.map(p=>`${esc(p.product_no)}번 ${esc(p.name||'(이름 없음)')} ${M.count(p.units)}개`).join(' · ')}</div>`:'';
  return `<tr data-gb="${esc(g.id)}" style="cursor:pointer"><td><span class="badge ${STATUS_CLS[r.status]||''}">${esc(r.status)}</span></td>`
   +`<td><b>${esc(g.name)}</b><div style="font-size:10px;color:var(--text3)">${esc(g.partner)} · ${esc(g.brand)} · 담당 ${esc(g.owner)}</div>${items}${warn}</td>`
   +`<td>${esc(g.sale_mode)}</td><td>${esc(g.start_on)} ~ ${esc(g.end_on)}</td><td class="num">${esc(Number(g.commission_rate))}%</td>`
   +`<td class="num">${M.won(r.gross)}</td><td class="num">${M.count(r.units)} / ${M.count(r.expected)}</td><td class="num">${M.won(r.returns)}</td><td class="num">${M.won(r.commission)}</td></tr>`;
 }).join('')||'<tr><td colspan="9" style="color:var(--text3)">등록된 공구가 없어요. [공구 등록]으로 확정된 공구를 넣어 주세요.</td></tr>';
 const through=data.stats?.cafe24_through||{};
 const note=`<p style="font-size:10px;color:var(--text3);margin:0 0 10px">공구가 확정되면 등록해요(변경 요청 → 관리자 승인). 자사몰 링크 공구는 연결한 카페24 상품번호의 공구 기간 주문(취소 제외)을 (상품가+옵션가)×수량으로 계산하고, 공구사 몰 공구는 연결한 공동구매 보완 행 금액을 보여 줘요. 자사몰·판매처별 매출 숫자에는 영향이 없어요. 카페24 자료: 엔트로피 ${esc(through.pshsh0801||'없음')}, 모란디파크 ${esc(through.pshsh0821||'없음')}까지.</p>`;
 return note+head+`<div class="card"><div class="card-hd"><h3>공구 목록</h3><span style="font-size:10px;color:var(--text3)">줄을 누르면 수정 창이 열려요</span></div><div class="tw"><table class="monthly-table"><thead><tr><th>상태</th><th>공구</th><th>방식</th><th>기간</th><th>수수료율</th><th>판매가 총액</th><th>수량(실제/예상)</th><th>반품</th><th>예상 수수료</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

// 등록·수정 창 본문. draft는 화면 임시 자료(kr-groupbuys-model.js emptyDraft/draftFrom).
function renderForm(d,{products=[],candidates=null,errors=[]}={}){
 const opt=(values,cur)=>values.map(v=>`<option${v===cur?' selected':''}>${esc(v)}</option>`).join('');
 const productOpts=cur=>`<option value="">상품 고르기</option>`+products.map(p=>`<option value="${esc(p.id)}"${p.id===cur?' selected':''}>${esc(p.name)}</option>`).join('');
 const field=(label,html)=>`<label style="display:flex;flex-direction:column;gap:2px;font-size:11px">${esc(label)}${html}</label>`;
 const input=(k,attrs='')=>`<input data-f="${k}" value="${esc(d[k])}" ${attrs}>`;
 const prodRows=d.products.map((p,i)=>`<tr><td><select data-p="${i}" data-k="product_id">${productOpts(p.product_id)}</select></td><td><input data-p="${i}" data-k="sale_price" inputmode="numeric" value="${esc(p.sale_price)}" style="width:90px"></td><td><input data-p="${i}" data-k="expected_qty" inputmode="numeric" value="${esc(p.expected_qty)}" style="width:70px"></td><td><button type="button" class="btn" data-del-p="${i}">빼기</button></td></tr>`).join('');
 const giftRows=d.no_gift?'':d.gifts.map((g,i)=>`<tr><td><select data-g="${i}" data-k="product_id">${productOpts(g.product_id)}</select></td><td><input data-g="${i}" data-k="gift_text" value="${esc(g.gift_text)}" placeholder="마스터에 없으면 이름"></td><td><input data-g="${i}" data-k="qty" inputmode="numeric" value="${esc(g.qty)}" style="width:70px"></td><td><button type="button" class="btn" data-del-g="${i}">빼기</button></td></tr>`).join('');
 const kind=M.SOURCE_KIND[d.sale_mode];
 const mall=d.brand==='모란디파크'?'pshsh0821':'pshsh0801';
 const refs=new Set(d.sources.map(s=>String(s.source_ref).trim()));
 const srcChips=d.sources.map((s,i)=>`<span class="badge" style="margin:2px">${esc(s.source_ref)} <button type="button" data-del-s="${i}" aria-label="출처 빼기" style="border:0;background:none;cursor:pointer">×</button></span>`).join('')||'<span style="font-size:10px;color:var(--text3)">아직 없음(링크를 만든 뒤 넣어도 돼요)</span>';
 let cand='';
 if(candidates&&kind==='카페24 상품'){
  const list=(candidates.cafe24||[]).filter(c=>c.mall===mall&&!refs.has(c.product_no)).slice(0,30);
  cand=list.length?`<div style="max-height:140px;overflow:auto;font-size:10px;margin-top:4px">${list.map(c=>`<div><button type="button" class="btn" data-add-s="${esc(c.product_no)}">추가</button> ${c.flagged?'<b>공구 후보</b> ':''}${esc(c.product_no)}번 ${esc(c.name||'(이름 없음: 상품명 수집 전)')} · ${esc(c.first_on)}~${esc(c.last_on)} · ${M.count(c.units)}개</div>`).join('')}</div>`:'';
 }else if(candidates&&kind==='매출 보완행'){
  const list=(candidates.ext||[]).filter(c=>!refs.has(c.order_id)).slice(0,30);
  cand=list.length?`<div style="max-height:140px;overflow:auto;font-size:10px;margin-top:4px">${list.map(c=>`<div><button type="button" class="btn" data-add-s="${esc(c.order_id)}">추가</button> ${esc(c.order_id)} · ${esc(c.first_on)}${c.last_on!==c.first_on?'~'+esc(c.last_on):''} · ${M.won(c.gross)}</div>`).join('')}</div>`:'';
 }
 const err=errors.length?`<div style="color:var(--red,#c0392b);font-size:11px;margin:6px 0">${errors.map(esc).join('<br>')}</div>`:'';
 return `<h3 style="margin-top:0">${d.id?'공구 수정':'공구 등록'}</h3>${err}
 <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px">
  ${field('공구명 *',input('name','maxlength="200"'))}${field('진행사·인플루언서 *',input('partner','maxlength="200"'))}
  ${field('브랜드 *',`<select data-f="brand">${opt(M.BRANDS,d.brand)}</select>`)}${field('판매 방식 *',`<select data-f="sale_mode">${opt(M.SALE_MODES,d.sale_mode)}</select>`)}
  ${field('시작일 *',input('start_on','type="date"'))}${field('종료일 *',input('end_on','type="date"'))}
  ${field('수수료율(%) *',input('commission_rate','inputmode="decimal"'))}${field('담당자 *',input('owner','maxlength="100"'))}
  ${field('합의서·결정 기록 링크 *',input('evidence_url','placeholder="https://drive.google.com/..."'))}${field('진행 상태',`<select data-f="close_state">${opt(M.CLOSE_STATES,d.close_state)}</select>`)}
 </div>
 <h4 style="margin:12px 0 4px">대상 상품 *</h4>
 <table class="monthly-table"><thead><tr><th>상품(제품 마스터)</th><th>공구 판매가</th><th>예상 수량</th><th></th></tr></thead><tbody>${prodRows}</tbody></table>
 <button type="button" class="btn" data-add-p>상품 줄 추가</button>
 <h4 style="margin:12px 0 4px">사은품 * <label style="font-weight:normal;font-size:11px"><input type="checkbox" data-f="no_gift"${d.no_gift?' checked':''}> 사은품 없음</label></h4>
 ${d.no_gift?'':`<table class="monthly-table"><thead><tr><th>상품</th><th>이름(마스터에 없을 때)</th><th>수량</th><th></th></tr></thead><tbody>${giftRows}</tbody></table><button type="button" class="btn" data-add-g>사은품 줄 추가</button>`}
 <h4 style="margin:12px 0 4px">실적 출처: ${esc(kind==='카페24 상품'?'카페24 상품번호':'공동구매 보완 행 주문번호')}</h4>
 <div>${srcChips}</div>
 <div style="display:flex;gap:4px;margin-top:4px"><input data-new-s placeholder="${kind==='카페24 상품'?'상품번호(숫자)':'주문번호'}" style="width:160px"><button type="button" class="btn" data-add-s-input>넣기</button></div>
 ${cand}
 ${field('메모',`<textarea data-f="note" rows="2" maxlength="2000">${esc(d.note)}</textarea>`)}
 <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn" data-cancel>닫기</button><button type="button" class="btn btn-primary" data-submit>변경 요청 제출</button></div>`;
}

function mountTab({client,requests,doc=root.document,notify=()=>{}}={}){
 const $=id=>doc.getElementById(id);
 const state={active:false,loading:false,error:'',gen:0,filter:'열림',data:null,dialog:null,draft:null,before:null,formErrors:[]};
 async function q(p){const {data,error}=await p;if(error)throw error;return data;}
 async function load(){
  const my=++state.gen;state.loading=true;state.error='';paint();
  try{
   const [groupbuys,products,gifts,sources,master,stats,candidates]=await Promise.all([
    q(client.from('kr_groupbuys').select('*').order('start_on',{ascending:false})),
    q(client.from('kr_groupbuy_products').select('*')),
    q(client.from('kr_groupbuy_gifts').select('*')),
    q(client.from('kr_groupbuy_sources').select('*')),
    q(client.from('products').select('id,name,status').order('name')),
    q(client.rpc('get_kr_groupbuy_stats')),
    q(client.rpc('get_kr_groupbuy_candidates'))]);
   if(my!==state.gen)return;
   state.data={groupbuys,products,gifts,sources,master,stats,candidates};
  }catch(e){if(my!==state.gen)return;state.error='불러오지 못했어요: '+(e?.message||e);}
  finally{if(my===state.gen){state.loading=false;if(state.active){controls();paint();}}}
 }
 function controls(){
  const opts=[['열림','진행·준비·정산 대기'],['','전체'],['진행','진행'],['준비','준비'],['정산 대기','정산 대기'],['종료','종료'],['취소','취소']];
  $('topbar-actions').innerHTML=`<div class="fb" style="margin:0"><select id="kg-filter" aria-label="상태">${opts.map(([v,l])=>`<option value="${esc(v)}"${state.filter===v?' selected':''}>${esc(l)}</option>`).join('')}</select>`
   +`<button type="button" class="btn" id="kg-reload"><i class="ti ti-refresh"></i> 새로고침</button><button type="button" class="btn btn-primary" id="kg-new"><i class="ti ti-plus"></i> 공구 등록</button></div>`;
  $('kg-filter').onchange=e=>{state.filter=e.target.value;paint();};
  $('kg-reload').onclick=()=>load();
  $('kg-new').onclick=()=>openForm(null);
 }
 function paint(){
  if(!state.active)return;
  const c=$('content');
  if(state.loading){c.innerHTML='<div class="loading"><i class="ti ti-loader"></i>공구 자료를 불러오는 중...</div>';return;}
  const err=state.error?`<div class="card" style="padding:10px 13px;color:var(--red,#c0392b)">${esc(state.error)}</div>`:'';
  if(!state.data){c.innerHTML=err||'<div class="loading">자료가 없어요.</div>';return;}
  const d=state.data;
  const s=M.summarize({groupbuys:d.groupbuys,products:d.products,gifts:d.gifts,sources:d.sources,stats:d.stats,today:kstToday(),filter:state.filter});
  c.innerHTML=err+renderList(s,d);
  c.onclick=e=>{const tr=e.target.closest?.('tr[data-gb]');if(tr)openForm(tr.dataset.gb);};
 }
 function openForm(id){
  const d=state.data;if(!d)return;
  const g=id?d.groupbuys.find(x=>x.id===id):null;
  state.before=g?{groupbuy:g,products:d.products,gifts:d.gifts,sources:d.sources}:null;
  state.draft=g?M.draftFrom(g,d):M.emptyDraft();
  if(g&&!state.draft.products.length)state.draft.products.push(M.emptyProduct());
  if(g&&!state.draft.no_gift&&!state.draft.gifts.length)state.draft.gifts.push(M.emptyGift());
  state.formErrors=[];
  const dialog=doc.createElement('dialog');dialog.setAttribute('aria-label','공구 등록');
  dialog.style.cssText='width:min(860px,94vw);max-height:90vh;overflow:auto;margin:auto;border:1px solid #ddd;border-radius:12px;padding:20px;background:white;color:#222;';
  doc.body.appendChild(dialog);state.dialog=dialog;
  dialog.addEventListener('click',onFormClick);dialog.addEventListener('change',onFormInput);dialog.addEventListener('input',onFormInput);
  dialog.addEventListener('cancel',e=>{e.preventDefault();closeForm();});
  paintForm();dialog.showModal?.();
 }
 function closeForm(){if(state.dialog){state.dialog.close?.();state.dialog.remove();state.dialog=null;}}
 function paintForm(){if(state.dialog)state.dialog.innerHTML=renderForm(state.draft,{products:state.data.master,candidates:state.data.candidates,errors:state.formErrors});}
 function onFormInput(e){
  const el=e.target,d=state.draft;
  if(el.dataset.f){
   const k=el.dataset.f;const before=d[k];
   d[k]=k==='no_gift'?el.checked:el.value;
   // 판매 방식·브랜드·사은품 없음이 바뀌면 창을 다시 그린다(출처 종류·후보·사은품 칸이 달라짐).
   if(['sale_mode','brand','no_gift'].includes(k)&&before!==d[k]){
    if(k==='sale_mode')d.sources=[];
    if(k==='no_gift'&&!d.no_gift&&!d.gifts.length)d.gifts.push(M.emptyGift());
    paintForm();
   }
   return;
  }
  if(el.dataset.p!==undefined)d.products[+el.dataset.p][el.dataset.k]=el.value;
  else if(el.dataset.g!==undefined)d.gifts[+el.dataset.g][el.dataset.k]=el.value;
 }
 function addSource(ref){
  const v=String(ref||'').trim();if(!v)return;
  if(!state.draft.sources.some(s=>String(s.source_ref).trim()===v))state.draft.sources.push({source_kind:M.SOURCE_KIND[state.draft.sale_mode],source_ref:v});
  paintForm();
 }
 async function onFormClick(e){
  const b=e.target.closest?.('button');if(!b)return;const d=state.draft;
  if(b.hasAttribute('data-cancel')){closeForm();return;}
  if(b.hasAttribute('data-add-p')){d.products.push(M.emptyProduct());paintForm();return;}
  if(b.hasAttribute('data-add-g')){d.gifts.push(M.emptyGift());paintForm();return;}
  if(b.dataset.delP!==undefined){d.products.splice(+b.dataset.delP,1);paintForm();return;}
  if(b.dataset.delG!==undefined){d.gifts.splice(+b.dataset.delG,1);paintForm();return;}
  if(b.dataset.delS!==undefined){d.sources.splice(+b.dataset.delS,1);paintForm();return;}
  if(b.dataset.addS!==undefined){addSource(b.dataset.addS);return;}
  if(b.hasAttribute('data-add-s-input')){addSource(state.dialog.querySelector('[data-new-s]')?.value);return;}
  if(b.hasAttribute('data-submit'))await submit();
 }
 async function submit(){
  const plan=M.planChanges({before:state.before,draft:state.draft,products:state.data.master});
  if(plan.errors.length){state.formErrors=plan.errors;paintForm();return;}
  if(!plan.changes.length){state.formErrors=['바뀐 내용이 없어요.'];paintForm();return;}
  try{
   const ops=[];for(const [table,action,key,values,before] of plan.changes)ops.push(await requests.row(table,action,key,values,before));
   const result=await requests.submit(ops);
   if(result===null)return;
   closeForm();notify('공구 변경 요청을 올렸어요. 관리자 페이지에서 승인하면 목록에 반영돼요.');load();
  }catch(err){state.formErrors=['제출하지 못했어요: '+(err?.message||err)];paintForm();}
 }
 function show(){state.active=true;controls();if(state.data&&!state.loading){paint();return;}return load();}
 function hide(){
  if(!state.active)return;state.active=false;closeForm();
  const tb=$('topbar-actions');if(tb&&String(tb.innerHTML||'').includes('id="kg-new"'))tb.innerHTML='';
 }
 client.auth?.onAuthStateChange?.(ev=>{if(ev==='SIGNED_OUT'){hide();state.gen++;Object.assign(state,{data:null,error:'',loading:false});}});
 return {show,hide,load,state,openForm,submit};
}
return {renderList,renderForm,mountTab};
});
