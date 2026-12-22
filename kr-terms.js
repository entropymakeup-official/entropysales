(function(root){
  'use strict';
  // 국내 영업관리 > 계약·거래조건 화면 (KR-SALES.md). 계산·검사는 kr-terms-model.js.
  // 저장은 변경 요청(본부장 승인)으로만 한다. 조건이 바뀌면 고치지 않고 새 적용일로 한 줄을 더한다.
  const K=root.KrTerms;
  const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const opts=(values,current)=>values.map(v=>`<option${v===current?' selected':''}>${esc(v)}</option>`).join('');
  const badge=(t,cls)=>`<span class="badge ${cls}">${esc(t)}</span>`;
  const kstToday=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const day=v=>v instanceof Date?v.toISOString().slice(0,10):String(v||'').slice(0,10);
  const SETTLE=['위탁','판매분매입','특약매입','사입'];
  const FLAG_CLS={'현재 조건 없음':'bg-red','추정 조건':'bg-amber','계약 미연결':'bg-gray','계약 기한 확인':'bg-amber'};

  function mount({document,sb,getData,submit,openContracts,onMessage=()=>{}}){
    const state={active:false,filters:{},loading:false,error:'',terms:[],rules:[],scopes:[],contracts:[],editing:null,errors:[],saving:false,generation:0};
    const base=()=>{const d=getData()||{};return {customers:d.customers||[],channels:d.channels||[],stores:d.stores||[]};};
    const all=()=>({...base(),terms:state.terms,rules:state.rules,scopes:state.scopes,contracts:state.contracts});

    async function readAll(table,order){
      const rows=[];
      for(let from=0;;from+=1000){
        const {data,error}=await sb.from(table).select('*').order(order).order('id').range(from,from+999);
        if(error)throw error;rows.push(...data);if(data.length<1000)return rows;
      }
    }
    async function load(){
      const ticket=++state.generation;state.loading=true;state.error='';paint();
      try{
        const [terms,rules,scopes,contracts]=await Promise.all([readAll('kr_trade_terms','effective_from'),readAll('kr_payment_rules','seq'),readAll('kr_contract_scopes','created_at'),readAll('contracts','created_at')]);
        if(ticket!==state.generation)return;
        Object.assign(state,{terms,rules,scopes,contracts});
      }catch(e){if(ticket===state.generation)state.error='계약·거래조건을 불러오지 못했습니다: '+(e?.message||e);}
      finally{if(ticket===state.generation){state.loading=false;paint();}}
    }

    function show(){
      state.active=true;
      const top=document.getElementById('topbar-actions');
      if(top){top.innerHTML='<button class="btn" type="button" data-kt="reload">새로고침</button> <button class="btn" type="button" data-kt="contracts"><i class="ti ti-file-text"></i> 계약서 등록·수정</button>';top.onclick=onClick;}
      const content=document.getElementById('content');
      const f=state.filters;
      content.innerHTML=`<div class="fb">
        <input data-kt-filter="q" placeholder="채널·거래처 검색" value="${esc(f.q||'')}" style="width:170px"/>
        <select data-kt-filter="settle_model"><option value="">거래 방식 전체</option>${opts(SETTLE,f.settle_model)}</select>
        <select data-kt-filter="show"><option value="">마감 대상 채널</option><option value="flag"${f.show==='flag'?' selected':''}>확인할 곳만</option><option value="none"${f.show==='none'?' selected':''}>현재 조건 없음</option><option value="estimate"${f.show==='estimate'?' selected':''}>추정 조건</option><option value="all"${f.show==='all'?' selected':''}>마감 제외 채널 포함</option></select>
      </div>
      <p style="font-size:11px;color:var(--text3);margin:0 0 10px">조건이 바뀌면 [조건 변경]으로 새 적용일부터 한 줄을 더합니다. 지금 조건의 종료일은 새 적용일 전날로 함께 요청됩니다. 계약서가 없으면 근거를 '추정'으로 넣고, 계약서를 찾으면 고쳐 주세요. 모든 저장은 본부장 승인 후 반영됩니다.</p>
      <div id="kr-terms-list"></div>`;
      content.onclick=onClick;
      content.oninput=content.onchange=e=>{const k=e.target?.dataset?.ktFilter;if(!k)return;state.filters[k]=e.target.value;paint();};
      load();
    }
    function hide(){state.active=false;closeEditor();}

    function termRow(t,{past=false}={}){
      const k=t.contract;
      return `<tr${past?' style="color:var(--text3)"':''}>
        <td>${t.store_name?esc(t.store_name):'채널 전체'}</td>
        <td style="white-space:nowrap">${esc(day(t.effective_from))} ~ ${esc(day(t.effective_to)||'현재')}</td>
        <td>${esc(K.termSummary(t))}</td>
        <td style="font-size:11px">${esc(K.paymentText(t.rules))}</td>
        <td>${badge(t.verified_by,t.verified_by==='추정'?'bg-amber':'bg-green')}${t.evidence_url?` <a href="${esc(t.evidence_url)}" target="_blank" rel="noopener">근거</a>`:''}${k?`<div style="font-size:10px;color:var(--text3)">${esc(k.name)}</div>`:''}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm" type="button" data-kt="edit" data-id="${esc(t.id)}" title="잘못 넣은 값 고치기">고치기</button></td>
      </tr>`;
    }
    function paint(){
      if(!state.active)return;
      const host=document.getElementById('kr-terms-list');if(!host)return;
      if(state.loading&&!state.terms.length){host.innerHTML='<p role="status" style="font-size:12px">불러오는 중입니다…</p>';return;}
      if(state.error){host.innerHTML=`<div class="card" style="color:var(--red,#dc2626);font-size:12px">${esc(state.error)}</div>`;return;}
      const today=kstToday();
      const r=K.groupForList(all(),state.filters,today);
      const c=r.counts;
      const kpi=(l,v)=>`<div class="kpi"><div class="lbl">${esc(l)}</div><div class="val">${v}</div></div>`;
      const head='<thead><tr><th>점포</th><th>적용 기간</th><th>조건</th><th>지급</th><th>근거</th><th></th></tr></thead>';
      const cards=r.rows.map(row=>{
        const ch=row.channel;
        const contracts=row.contracts.map(k=>`<div style="font-size:11px">${esc(k.name)} · ${badge(k.status,k.status==='유효'?'bg-green':'bg-gray')} ${esc(k.contract_type)} · ${esc(day(k.start_date)||'시작일 미정')} ~ ${k.term_type==='기간 없음'?'기간 없음':esc(day(k.end_date)||'종료일 미정')}${k.notice_date?' · 통보기한 '+esc(day(k.notice_date)):''} · 원본 ${esc(k.original_status||'미입력')}${k.original_location?' ('+esc(k.original_location)+')':''}${k.alerts.map(a=>' '+badge(a,'bg-amber')).join('')}</div>`).join('')||'<div style="font-size:11px;color:var(--text3)">연결된 계약서가 없습니다. 조건을 넣을 때 계약서를 고르면 연결됩니다.</div>';
        const rows=[...row.current,...row.upcoming].map(t=>termRow(t)).join('');
        const past=row.past.length?`<details style="margin-top:4px"><summary style="font-size:11px">지난 조건 ${row.past.length}건</summary><div class="tw"><table>${head}<tbody>${row.past.map(t=>termRow(t,{past:true})).join('')}</tbody></table></div></details>`:'';
        return `<div class="card" style="margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
            <strong style="font-size:13px">${esc(ch.channel_name)}</strong>
            <span style="font-size:11px;color:var(--text3)">${esc(row.customer_name)} · ${esc(ch.settle_model)}${ch.close_scope==='제외'?' · 마감 제외':''}</span>
            ${row.flags.map(f=>badge(f,FLAG_CLS[f]||'bg-gray')).join(' ')}
            <button class="btn btn-sm" type="button" data-kt="new" data-channel="${esc(ch.id)}" style="margin-left:auto"><i class="ti ti-plus"></i> ${row.current.length?'조건 변경':'조건 추가'}</button>
          </div>
          ${rows?`<div class="tw"><table>${head}<tbody>${rows}</tbody></table></div>`:'<div style="font-size:12px;color:var(--text3)">지금 적용 중인 거래조건이 없습니다.</div>'}
          ${past}
          <div style="margin-top:6px">${contracts}</div>
        </div>`;
      }).join('');
      host.innerHTML=`<div class="kpi-grid">${kpi('채널',c.channels+'개')}${kpi('현재 조건 없음',c.noTerms+'개')}${kpi('추정 조건',c.estimated+'개')}${kpi('계약 미연결',c.noContract+'개')}${kpi('계약 기한 확인',c.contractAlerts+'개')}</div>`
        +(cards||'<div class="card" style="font-size:12px;color:var(--text3)">보여 줄 채널이 없습니다. 거래처·채널 화면에서 채널을 먼저 등록해 주세요.</div>');
    }

    function onClick(e){
      const el=e.target.closest?.('[data-kt]');if(!el)return;
      const act=el.dataset.kt;
      if(act==='reload')load();
      if(act==='contracts')openContracts?.();
      if(act==='new')openEditor(K.emptyTerm(el.dataset.channel,kstToday()));
      if(act==='edit'){const t=state.terms.find(x=>x.id===el.dataset.id);if(t)openEditor(K.draftFrom(t,state.rules));}
    }

    // ─── 입력 창 ───
    function modal(){let el=document.getElementById('m-kr-terms');if(!el){el=document.createElement('div');el.className='modal-bg';el.id='m-kr-terms';document.body.appendChild(el);}return el;}
    function openEditor(draft){state.editing=JSON.parse(JSON.stringify(draft));state.errors=[];paintEditor();modal().classList.add('open');}
    function closeEditor(){if(state.saving)return;const el=document.getElementById('m-kr-terms');if(el)el.classList.remove('open');state.editing=null;}
    function paintEditor(){
      const d=state.editing,b=base();
      const channel=b.channels.find(c=>c.id===d.channel_id);
      const stores=b.stores.filter(s=>s.channel_id===d.channel_id);
      const contracts=K.contractsForChannel(state.contracts,channel);
      const field=(k,label,extra='')=>`<div class="fg"><label>${label}</label><input data-kf="${k}" value="${esc(d[k]??'')}" ${extra}/></div>`;
      const select=(k,label,values)=>`<div class="fg"><label>${label}</label><select data-kf="${k}">${opts(values,d[k])}</select></div>`;
      const ruleRows=d.rules.map((r,i)=>`<tr>
        <td>${i+1}</td>
        <td><input data-kr-rule="${i}" data-k="share_pct" value="${esc(r.share_pct)}" inputmode="decimal" style="width:60px"/></td>
        <td><select data-kr-rule="${i}" data-k="base">${opts(K.PAY_BASES,r.base)}</select></td>
        <td><input data-kr-rule="${i}" data-k="month_offset" value="${esc(r.month_offset)}" inputmode="numeric" style="width:50px"/></td>
        <td><input data-kr-rule="${i}" data-k="pay_day" value="${esc(r.pay_day)}" inputmode="numeric" placeholder="예: 10" style="width:60px"/></td>
        <td><input data-kr-rule="${i}" data-k="day_offset" value="${esc(r.day_offset)}" inputmode="numeric" placeholder="예: 40" style="width:60px"/></td>
        <td>${d.rules.length>1?`<button class="btn btn-sm" type="button" data-ke="rule-remove" data-i="${i}"><i class="ti ti-trash"></i></button>`:''}</td></tr>`).join('');
      modal().innerHTML=`<div class="modal wide">
        <div class="mhd"><h2>${d.id?'거래조건 고치기':'거래조건 추가·변경'} · ${esc(channel?.channel_name||'')}</h2><button class="btn btn-sm" type="button" data-ke="close"><i class="ti ti-x"></i></button></div>
        <div class="mbody">
          ${d.id?'<p style="font-size:11px;color:var(--amber,#b45309);margin:0 0 8px">잘못 넣은 값을 고칠 때만 씁니다. 조건이 실제로 바뀐 것이면 닫고 [조건 변경]으로 새 줄을 더해 주세요.</p>':''}
          <div class="frow c3">
            <div class="fg"><label>점포</label><select data-kf="store_id"><option value="">채널 전체</option>${stores.map(s=>`<option value="${esc(s.id)}"${s.id===d.store_id?' selected':''}>${esc(s.store_name)}</option>`).join('')}</select></div>
            ${field('effective_from','적용 시작일 *','type="date"')}${field('effective_to','적용 종료일 (비우면 현재 적용 중)','type="date"')}
          </div>
          <div class="frow c3">${select('sales_basis','매출 기준 *',K.SALES_BASIS)}${select('close_cycle','정산 주기 *',K.CLOSE_CYCLES)}${select('invoice_issue_type','계산서 발행 방식 *',K.INVOICE_TYPES)}</div>
          <div class="frow c3">${field('fee_rate','수수료율·마진율 (%)','inputmode="decimal"')}${field('supply_rate','공급가율·매입률 (%)','inputmode="decimal"')}${field('late_interest_rate','지연이자 (연 %)','inputmode="decimal"')}</div>
          <div class="frow">${field('invoice_due_rule','계산서 발행 기한','placeholder="예: 익월 10일"')}${field('discount_share','할인·쿠폰 분담')}</div>
          <div class="frow c1">${field('return_terms','반품·교환 조건')}</div>
          <div class="sdiv">근거</div>
          <div class="frow c3">${select('verified_by','확인 근거 *',K.VERIFIED)}
            <div class="fg"><label>계약서</label><select data-kf="contract_id"><option value="">연결 안 함</option>${contracts.map(k=>`<option value="${esc(k.id)}"${k.id===d.contract_id?' selected':''}>${esc(k.name)} · ${esc(k.status)}</option>`).join('')}</select></div>
            ${field('evidence_url','근거 링크 (드라이브 등)','placeholder="https://..."')}</div>
          ${contracts.length?'':'<div style="font-size:11px;color:var(--text3)">이 채널 거래처의 계약서가 없습니다. 계약서 화면에서 먼저 등록하거나 근거를 \'추정\'으로 넣어 주세요.</div>'}
          <div class="frow c1"><div class="fg"><label>비고</label><textarea data-kf="note" rows="2">${esc(d.note||'')}</textarea></div></div>
          <div class="sdiv">지급 규칙 <span style="font-weight:400;font-size:11px;color:var(--text3)">(나눠 주는 곳은 줄을 더하고 비율 합을 100%로. 지급일과 며칠 뒤 중 하나만)</span></div>
          <div class="tw"><table><thead><tr><th>#</th><th>비율 %</th><th>기준일</th><th>몇 달 뒤</th><th>지급일 (31=말일)</th><th>며칠 뒤</th><th></th></tr></thead><tbody>${ruleRows}</tbody></table></div>
          <button class="btn btn-sm" type="button" data-ke="rule-add" style="margin-top:6px"><i class="ti ti-plus"></i> 지급 규칙 추가</button>
          <div id="kr-terms-errors" style="color:var(--red,#dc2626);font-size:12px;margin-top:8px">${state.errors.map(esc).join('<br>')}</div>
        </div>
        <div class="mft"><button class="btn" type="button" data-ke="close">취소</button><button class="btn btn-primary" type="button" data-ke="submit"${state.saving?' disabled':''}>변경 요청 제출</button></div>
      </div>`;
      const el=modal();
      el.oninput=el.onchange=e=>{
        const t=e.target;
        if(t.dataset.kf)state.editing[t.dataset.kf]=t.value;
        else if(t.dataset.krRule!==undefined)state.editing.rules[Number(t.dataset.krRule)][t.dataset.k]=t.value;
      };
      el.onclick=async e=>{
        const t=e.target.closest?.('[data-ke]');if(!t)return;
        const act=t.dataset.ke;
        if(act==='close')closeEditor();
        if(act==='rule-add'){state.editing.rules.push({...K.emptyRule(state.editing.rules.length+1),share_pct:''});paintEditor();}
        if(act==='rule-remove'){state.editing.rules.splice(Number(t.dataset.i),1);paintEditor();}
        if(act==='submit')await save();
      };
    }
    async function save(){
      if(state.saving)return;
      const plan=K.planChanges({draft:state.editing,before:{terms:state.terms,rules:state.rules,scopes:state.scopes,stores:base().stores,contracts:state.contracts}});
      if(plan.errors.length){state.errors=plan.errors;paintEditor();return;}
      if(!plan.changes.length){state.errors=['바뀐 내용이 없습니다.'];paintEditor();return;}
      if(plan.closing&&!root.confirm(`지금 조건(${day(plan.closing.effective_from)}~)의 종료일을 ${K.prevDay(state.editing.effective_from)}로 함께 요청합니다. 계속할까요?`))return;
      state.saving=true;state.errors=[];paintEditor();
      try{
        const result=await submit(plan.changes);
        state.saving=false;
        if(result){onMessage('변경 요청이 접수됐습니다. 본부장 승인 후 반영됩니다.');closeEditor();}
        else paintEditor();
      }catch(err){state.saving=false;state.errors=['요청 실패: '+(err?.message||err)+' — 입력을 유지했습니다. 변경 요청 목록을 확인해 주세요.'];paintEditor();}
    }
    sb?.auth?.onAuthStateChange?.(()=>{state.generation++;Object.assign(state,{terms:[],rules:[],scopes:[],contracts:[],error:''});state.saving=false;closeEditor();});
    return {show,hide,load,get state(){return state;}};
  }
  root.KrTermsPage={mount};
})(typeof globalThis!=='undefined'?globalThis:window);
