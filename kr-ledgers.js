(function(root){
  'use strict';
  // 국내 영업관리 > 월 장부, 마감 현황판 (KR-SALES.md 3단계). 계산은 kr-ledgers-model.js.
  // 장부 입력은 변경 요청(본부장 승인)으로만 한다. 마감·해제는 본부장 버튼(RPC)으로 바로 한다.
  const M=root.KrLedgers;
  const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const won=v=>v===null||v===undefined||v===''?'<span style="color:var(--text3)">미확인</span>':Number(v).toLocaleString('ko-KR');
  const badge=(t,cls)=>`<span class="badge ${cls}">${esc(t)}</span>`;
  const STAGE_CLS={'완료':'bg-green','남음':'bg-amber','해당 없음':'bg-gray'};
  const prevMonth=()=>{const d=new Date(Date.now()+9*3600000);d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-1);return d.toISOString().slice(0,7);};

  function mount({document,sb,getData,submit,onMessage=()=>{}}){
    const state={active:false,view:'board',month:prevMonth(),channelId:'',loading:false,error:'',admin:false,
      types:[],ledgers:[],lines:[],invoices:[],files:[],logs:[],editing:null,generation:0};
    const channels=()=>((getData()||{}).channels||[]).slice().sort((a,b)=>(a.sort_order||0)-(b.sort_order||0));

    // 기준표는 id 칸이 없어 (거래 방식, 항목 코드)로 정렬한다.
    async function readAll(table,filter,order=['id']){
      const rows=[];
      for(let from=0;;from+=1000){
        let q=sb.from(table).select('*');if(filter)q=filter(q);
        for(const k of order)q=q.order(k);
        const {data,error}=await q.range(from,from+999);
        if(error)throw error;rows.push(...data);if(data.length<1000)return rows;
      }
    }
    async function load(){
      const ticket=++state.generation;state.loading=true;state.error='';paint();
      try{
        const [types,ledgers,admin]=await Promise.all([readAll('kr_line_types',null,['settle_model','line_code']),readAll('kr_ledgers',q=>q.eq('month',state.month)),sb.rpc('kr_ledger_is_admin')]);
        const ids=ledgers.map(g=>g.id);
        const by=table=>ids.length?readAll(table,q=>q.in('ledger_id',ids)):Promise.resolve([]);
        const [lines,invoices,files,logs]=await Promise.all([by('kr_ledger_lines'),by('kr_ledger_invoices'),by('kr_ledger_files'),by('kr_ledger_logs')]);
        if(ticket!==state.generation)return;
        Object.assign(state,{types,ledgers,lines,invoices,files,logs,admin:!!admin.data});
      }catch(e){if(ticket===state.generation)state.error='월 장부를 불러오지 못했습니다: '+M.errorText(e);}
      finally{if(ticket===state.generation){state.loading=false;paint();}}
    }

    function show(view){
      state.active=true;state.view=view;
      const top=document.getElementById('topbar-actions');
      if(top){top.innerHTML='<button class="btn" type="button" data-kl="reload">새로고침</button>';top.onclick=onClick;}
      const content=document.getElementById('content');
      content.innerHTML=`<div class="fb">
        <input type="month" data-kl-filter="month" value="${esc(state.month)}"/>
        ${view==='ledger'?`<select data-kl-filter="channel"><option value="">채널 선택</option>${channels().map(c=>`<option value="${esc(c.id)}"${c.id===state.channelId?' selected':''}>${esc(c.channel_name)}</option>`).join('')}</select>`:''}
        <span id="kl-admin"></span></div><div id="kr-ledgers-body"></div>`;
      content.onclick=onClick;
      content.onchange=e=>{const k=e.target?.dataset?.klFilter;if(!k)return;if(k==='month'){state.month=e.target.value;load();}else{state.channelId=e.target.value;paint();}};
      load();
    }
    function hide(){state.active=false;state.editing=null;}

    function paint(){
      if(!state.active)return;
      const body=document.getElementById('kr-ledgers-body');if(!body)return;
      const adm=document.getElementById('kl-admin');
      if(adm)adm.innerHTML=state.admin?`<button class="btn btn-sm" type="button" data-kl="create">이 달 빈 장부 만들기</button>`:'';
      if(state.loading){body.innerHTML='<div class="empty">불러오는 중…</div>';return;}
      if(state.error){body.innerHTML=`<div class="empty">${esc(state.error)}</div>`;return;}
      body.innerHTML=state.view==='board'?boardHtml():ledgerHtml();
    }

    function boardHtml(){
      const b=M.board(state.month,channels(),state.ledgers,state.lines,state.types,state.invoices);
      const kpi=(label,v)=>`<div class="kpi"><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${v}</div></div>`;
      const row=r=>`<tr data-kl="open" data-id="${esc(r.channel.id)}" style="cursor:pointer">
        <td>${esc(r.channel.channel_name)}</td><td style="text-align:right">${won(r.sales)}</td>
        <td style="text-align:right">${r.feeRate!==null?r.feeRate+'%':r.settleRate!==null?r.settleRate+'%':'-'}</td>
        <td style="text-align:right">${won(r.ledger.settle_amount)}</td>
        <td>${badge(r.stage.sales,STAGE_CLS[r.stage.sales])} ${badge(r.stage.settle,STAGE_CLS[r.stage.settle])} ${badge(r.stage.invoice,STAGE_CLS[r.stage.invoice])}</td>
        <td>${r.ledger.closed_at?badge('마감','bg-green'):badge('열림','bg-gray')}</td></tr>`;
      const group=g=>{const rows=b.rows.filter(r=>r.group===g);return rows.length?`<tr><th colspan="6">${esc(g)}</th></tr>${rows.map(row).join('')}`:'';};
      return `<div class="kpis">${kpi('마감 완료',`${b.closed} / ${b.target}${b.excluded?` (제외 ${b.excluded})`:''}`)}
        ${kpi('판매액 위탁',won(b.salesConsign))}${kpi('판매액 매입·사입',won(b.salesBuy))}${kpi('정산 확인 합계',won(b.settledTotal))}
        ${kpi('남은 채널',`판매 ${b.remaining.sales} · 정산 ${b.remaining.settle} · 계산서 ${b.remaining.invoice}`)}${kpi('넘길 항목',b.handover.length)}</div>
        <table class="tbl"><thead><tr><th>채널</th><th>판매액</th><th>수수료율·정산율</th><th>정산액</th><th>판매·정산·계산서</th><th>마감</th></tr></thead>
        <tbody>${group('위탁')}${group('매입·사입')}</tbody></table>
        ${b.rows.length?'':'<div class="empty">이 달 장부가 없습니다.</div>'}
        <h4>경영지원에 넘길 항목</h4>${b.handover.length?`<ul>${b.handover.map(h=>`<li>${esc(h.channel.channel_name)}: ${esc(h.note)}</li>`).join('')}</ul>`:'<div class="empty">없음</div>'}
        <p style="font-size:11px;color:var(--text3)">입금 칸과 계산서·입금 확인할 곳은 4단계에서 더합니다.</p>`;
    }

    function ledgerHtml(){
      const ch=channels().find(c=>c.id===state.channelId);
      if(!ch)return '<div class="empty">채널을 고르세요.</div>';
      const g=state.ledgers.find(x=>x.channel_id===ch.id);
      if(!g)return `<div class="empty">${esc(state.month)} 장부가 없습니다.${state.admin?' 위의 [이 달 빈 장부 만들기]로 만들 수 있습니다.':''}</div>`;
      const lines=state.lines.filter(l=>l.ledger_id===g.id),inv=state.invoices.filter(i=>i.ledger_id===g.id);
      const c=M.calc(lines,state.types,g),problems=M.closeProblems(g,c,inv);
      const typeOf=l=>state.types.find(t=>t.settle_model===l.settle_model&&t.line_code===l.line_code);
      const locked=!!g.closed_at;
      return `<div class="card">
        <div><b>${esc(ch.channel_name)}</b> ${esc(state.month)} ${locked?badge('마감 '+String(g.closed_at).slice(0,10),'bg-green'):badge('열림','bg-gray')}</div>
        <table class="tbl"><thead><tr><th>항목</th><th>세부 이름</th><th>금액</th><th>메모</th><th></th></tr></thead><tbody>
        ${lines.map(l=>`<tr><td>${esc(typeOf(l)?.label||l.line_code)}</td><td>${esc(l.item_name)}</td><td style="text-align:right">${won(l.amount)}</td><td>${esc(l.note)}</td>
          <td>${locked?'':`<button class="btn btn-sm" type="button" data-kl="edit-line" data-id="${esc(l.id)}">고치기</button>`}</td></tr>`).join('')}
        </tbody></table>
        ${locked?'':'<button class="btn btn-sm" type="button" data-kl="add-line">항목 추가</button>'}
        <div class="kpis">
          <div class="kpi"><div class="kpi-l">계산 정산액</div><div class="kpi-v">${won(c.settle)}</div></div>
          <div class="kpi"><div class="kpi-l">정산서 정산액</div><div class="kpi-v">${won(g.settle_amount)}</div></div>
          <div class="kpi"><div class="kpi-l">검산 차이</div><div class="kpi-v">${c.unknown?'미확인 항목 있음':c.diff===null?'-':won(c.diff)}</div></div>
          <div class="kpi"><div class="kpi-l">예상 계산서</div><div class="kpi-v">${won(c.invoice)}</div></div>
          <div class="kpi"><div class="kpi-l">입금 예정</div><div class="kpi-v">${won(c.pay)}</div></div></div>
        <div>정산 상태 ${badge(g.settle_status,g.settle_status==='확인'?'bg-green':'bg-amber')} · 계산서 ${inv.map(i=>badge(i.direction+' '+i.status,i.status==='완료'?'bg-green':'bg-amber')).join(' ')||(g.invoice_required?badge('없음','bg-red'):badge('계산서 없음: '+g.invoice_exempt_note,'bg-gray'))}</div>
        ${locked?'':'<button class="btn btn-sm" type="button" data-kl="edit-ledger">장부 칸 고치기</button> <button class="btn btn-sm" type="button" data-kl="add-invoice">계산서 확인 추가</button>'}
        <button class="btn btn-sm" type="button" data-kl="add-file">근거 파일 추가</button>
        ${state.admin?(locked?'<button class="btn btn-sm" type="button" data-kl="reopen">마감 해제</button>'
          :`<button class="btn btn-sm btn-p" type="button" data-kl="close"${problems.length?' disabled':''}>마감</button>${problems.length?`<ul style="font-size:11px;color:var(--text3)">${problems.map(p=>`<li>${esc(p)}</li>`).join('')}</ul>`:''}`):''}
        <h4>근거 파일</h4>${state.files.filter(f=>f.ledger_id===g.id).map(f=>`<div><a href="${esc(f.file_url)}" target="_blank" rel="noopener">${esc(f.file_name)}</a> (${esc(f.step)})</div>`).join('')||'<div class="empty">없음</div>'}
        <h4>마감 기록</h4>${state.logs.filter(x=>x.ledger_id===g.id).map(x=>`<div style="font-size:11px">${esc(String(x.acted_at).slice(0,16))} ${esc(x.action)} ${esc(x.actor)} ${esc(x.reason)}</div>`).join('')||'<div class="empty">없음</div>'}
      </div>`;
    }

    // 입력 창: 하나의 모달에 필드 목록을 그리고, 확인하면 변경 요청 1건으로 올린다.
    function modal(){let el=document.getElementById('m-kr-ledgers');if(!el){el=document.createElement('div');el.className='modal-bg';el.id='m-kr-ledgers';document.body.appendChild(el);}return el;}
    function openForm(title,fields,values,onSave){
      state.editing={onSave};
      const el=modal();
      el.innerHTML=`<div class="modal"><h3>${esc(title)}</h3>${fields.map(f=>`<label class="fl">${esc(f.label)}${
        f.options?`<select data-kl-field="${f.key}">${f.options.map(o=>`<option value="${esc(o.value??o)}"${String(values[f.key]??'')===String(o.value??o)?' selected':''}>${esc(o.label??o)}</option>`).join('')}</select>`
        :f.area?`<textarea data-kl-field="${f.key}">${esc(values[f.key]??'')}</textarea>`
        :`<input data-kl-field="${f.key}" value="${esc(values[f.key]??'')}"/>`}</label>`).join('')}
        <div id="kr-ledgers-errors" style="color:var(--red)"></div>
        <div class="mf"><button class="btn" type="button" data-kl="cancel">취소</button> <button class="btn btn-p" type="button" data-kl="save">변경 요청 제출</button></div></div>`;
      el.onclick=onClick;el.classList.add('open');
    }
    function formValues(){const out={};document.querySelectorAll('#m-kr-ledgers [data-kl-field]').forEach(x=>{out[x.dataset.klField]=x.value;});return out;}
    function closeForm(){const el=document.getElementById('m-kr-ledgers');if(el)el.classList.remove('open');state.editing=null;}
    async function send(changes){
      try{await submit(changes);closeForm();onMessage('변경 요청을 올렸습니다. 승인 후 반영됩니다.');}
      catch(e){const box=document.getElementById('kr-ledgers-errors');if(box)box.textContent=M.errorText(e);}
    }
    const current=()=>{const ch=channels().find(c=>c.id===state.channelId);return {ch,g:ch&&state.ledgers.find(x=>x.channel_id===ch.id)};};
    const nul=v=>v===''?null:Number(String(v).replace(/,/g,''));

    async function onClick(e){
      const t=e.target.closest('[data-kl]');if(!t)return;const a=t.dataset.kl;const {ch,g}=current();
      if(a==='reload')return load();
      if(a==='cancel')return closeForm();
      if(a==='save')return state.editing?.onSave(formValues());
      if(a==='open'){state.channelId=t.dataset.id;return (root.go||(()=>{}))('kr-ledgers');}
      if(a==='create'){
        const {data,error}=await sb.rpc('create_kr_ledgers',{p_month:state.month});
        onMessage(error?M.errorText(error):`${data}개 장부를 만들었습니다.`);return load();
      }
      if(a==='close'||a==='reopen'){
        let reason='';
        if(a==='reopen'){reason=root.prompt?root.prompt('마감 해제 사유'):'';if(!reason)return;}
        const {error}=a==='close'?await sb.rpc('close_kr_ledger',{p_id:g.id}):await sb.rpc('reopen_kr_ledger',{p_id:g.id,p_reason:reason});
        onMessage(error?M.errorText(error):a==='close'?'마감했습니다.':'마감을 해제했습니다.');return load();
      }
      if(!g)return;
      const codes=state.types.filter(x=>x.settle_model===ch.settle_model).sort((x,y)=>x.sort_order-y.sort_order).map(x=>({value:x.line_code,label:x.label}));
      if(a==='add-line'||a==='edit-line'){
        const before=a==='edit-line'?state.lines.find(l=>l.id===t.dataset.id):null;
        return openForm(before?'항목 고치기':'항목 추가',[{key:'line_code',label:'항목',options:codes},{key:'item_name',label:'세부 이름'},{key:'amount',label:'금액(모르면 비움)'},{key:'note',label:'메모',area:true}],
          before||{line_code:codes[0]?.value},v=>send([M.lineChange(g,{...v,id:before?.id,_before:before},ch.settle_model)]));
      }
      if(a==='edit-ledger'){
        const keys=[['sales_basis','금액 기준·기간'],['sales_note','판매액 메모',1],['deduct_note','수수료·공제 메모',1],['invoice_basis','계산서 발행 기준'],['settle_amount','정산서 정산액'],['settle_status','정산 상태',0,['미확인','확인']],['settle_note','정산 메모',1],['ref_sales_amount','결산 참고액'],['ref_diff_note','결산과 다른 이유'],['diff_note','검산 차이 사유'],['invoice_required','계산서 대상',0,[{value:'true',label:'대상'},{value:'false',label:'계산서 없음'}]],['invoice_exempt_note','계산서 없는 이유'],['handover_needed','경영지원에 넘길 항목',0,[{value:'false',label:'없음'},{value:'true',label:'있음'}]],['handover_note','넘길 내용',1],['close_scope','이 달 마감',0,['대상','제외']],['scope_note','제외 사유']];
        return openForm('장부 칸 고치기',keys.map(([key,label,area,options])=>({key,label,area,options})),Object.fromEntries(keys.map(([k])=>[k,g[k]===null||g[k]===undefined?'':String(g[k])])),v=>{
          const values={};
          for(const [k] of keys){let x=v[k];if(['settle_amount','ref_sales_amount'].includes(k))x=nul(x);else if(['invoice_required','handover_needed'].includes(k))x=x==='true';else x=String(x).trim();
            if(x!==(g[k]??(typeof x==='string'?'':null)))values[k]=x;}
          if(!Object.keys(values).length)return closeForm();
          return send([['kr_ledgers','update',{id:g.id},values,g]]);
        });
      }
      if(a==='add-invoice')return openForm('계산서 확인 추가',[{key:'direction',label:'구분',options:['매출','매입']},{key:'status',label:'상태',options:['예정','기안중','완료']},{key:'planned_amount',label:'예정 금액'},{key:'due_date',label:'기한(YYYY-MM-DD)'},{key:'no_approval_reason',label:'완료인데 승인번호가 없는 이유(4단계 전까지 필수)'},{key:'note',label:'메모',area:true}],
        {direction:ch.settle_model==='위탁'?'매입':'매출',status:'예정'},v=>send([['kr_ledger_invoices','insert',null,{ledger_id:g.id,direction:v.direction,status:v.status,planned_amount:nul(v.planned_amount),due_date:v.due_date||null,no_approval_reason:v.no_approval_reason.trim(),note:v.note.trim()},null]]));
      if(a==='add-file')return openForm('근거 파일 추가',[{key:'step',label:'단계',options:['판매','정산','계산서','입금','기타']},{key:'file_name',label:'파일명'},{key:'file_url',label:'드라이브 링크'},{key:'captured_on',label:'자료 받은 날(YYYY-MM-DD)'}],
        {step:'정산'},v=>send([['kr_ledger_files','insert',null,{ledger_id:g.id,step:v.step,file_name:v.file_name.trim(),file_url:v.file_url.trim(),captured_on:v.captured_on||null},null]]));
    }
    return {show,hide};
  }
  root.KrLedgersPage={mount};
})(typeof globalThis!=='undefined'?globalThis:this);
