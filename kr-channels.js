(function(root){
  'use strict';
  // 국내 영업관리 > 거래처·채널 목록 화면과, 거래처 창의 '국내 채널' 칸·채널 입력 창 (KR-SALES.md).
  // 저장은 거래처 창의 [변경 요청 제출]이 거래처 변경과 함께 한 건으로 올린다(app.js saveCust).
  const K=root.KrChannels;
  const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const opts=(values,current)=>values.map(v=>`<option${v===current?' selected':''}>${esc(v)}</option>`).join('');
  const badge=(text,cls)=>`<span class="badge ${cls}">${esc(text)}</span>`;
  const statusCls={운영:'bg-green',준비:'bg-blue',휴점:'bg-amber',종료:'bg-gray'};

  function mount({document,getData,onNewCustomer,onEditCustomer}){
    const state={filters:{},customerId:null,draft:[],editing:null};
    const data=()=>{const d=getData()||{};return {customers:d.customers||[],channels:d.channels||[],stores:d.stores||[],links:d.links||[],sellers:d.sellers||[],sellersLoaded:Array.isArray(d.sellers)};};

    // ─── 목록 화면 ───
    function render(content,topbar){
      if(topbar)topbar.innerHTML='<button class="btn btn-primary" type="button" data-kr="new-customer"><i class="ti ti-plus"></i> 거래처 등록</button>';
      const f=state.filters;
      content.innerHTML=`
      <div class="fb">
        <input data-kr-filter="q" placeholder="채널·거래처 검색" value="${esc(f.q||'')}" style="width:170px"/>
        <select data-kr-filter="brand"><option value="">브랜드 전체</option>${opts(K.BRANDS,f.brand)}</select>
        <select data-kr-filter="settle_model"><option value="">거래 방식 전체</option>${opts(K.SETTLE_MODELS,f.settle_model)}</select>
        <select data-kr-filter="status"><option value="">상태 전체</option>${opts(K.CHANNEL_STATUS,f.status)}</select>
      </div>
      <div id="kr-channel-list"></div>`;
      content.onclick=onListClick;topbar&&(topbar.onclick=onListClick);
      content.oninput=content.onchange=event=>{const k=event.target?.dataset?.krFilter;if(!k)return;state.filters[k]=event.target.value;paintList(document.getElementById('kr-channel-list'));};
      paintList(document.getElementById('kr-channel-list'));
    }
    function channelRow(c,{showCustomer=false}={}){
      const sellers=c.sellers.map(s=>`<span title="${esc(s.seller_name)}">${esc(s.seller_code)}</span>`).join(', ')||'<span style="color:var(--text3)">없음</span>';
      const stores=c.stores.length?`<details><summary>점포 ${c.stores.length}곳</summary>${c.stores.map(s=>`<div style="font-size:11px">${esc(s.store_name)} ${badge(s.status,statusCls[s.status]||'bg-gray')}${s.invoice_branch_text?` <span style="color:var(--text3)">계산서: ${esc(s.invoice_branch_text)}</span>`:''}</div>`).join('')}</details>`:'-';
      return `<tr>
        ${showCustomer?`<td>${esc(c.customer_name)}</td>`:''}
        <td><strong>${esc(c.channel_name)}</strong><div style="font-size:11px;color:var(--text3)">${esc(c.channel_code)}${c.operator_name?' · 운영대행 '+esc(c.operator_name):''}</div></td>
        <td>${esc(c.brand)}</td><td>${esc(c.settle_model)}</td>
        <td>${badge(c.status,statusCls[c.status]||'bg-gray')}</td>
        <td>${c.close_scope==='제외'?esc('제외: '+c.scope_note):'대상'}</td>
        <td>${esc(c.owner||'-')}</td>
        <td style="font-size:11px">${sellers}</td>
        <td>${stores}</td>
        <td>${c.admin_url?`<a href="${esc(c.admin_url)}" target="_blank" rel="noopener">열기</a>`:'-'}</td>
      </tr>`;
    }
    const head=(showCustomer=false)=>`<thead><tr>${showCustomer?'<th>거래처</th>':''}<th>채널</th><th>브랜드</th><th>거래 방식</th><th>상태</th><th>마감</th><th>담당</th><th>B2C 판매처</th><th>점포</th><th>판매자센터</th></tr></thead>`;
    function paintList(host){
      if(!host)return;
      const d=data();
      const r=K.groupForList(d,state.filters);
      const groups=r.groups.map(g=>`
        <div class="card" style="margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <strong style="font-size:13px">${esc(g.customer.name)}</strong>
            <span style="font-size:11px;color:var(--text3)">채널 ${g.channels.length}개${g.excludedCount?` · 마감 제외 ${g.excludedCount}개`:''}</span>
            <button class="btn btn-sm" type="button" data-kr="edit-customer" data-id="${esc(g.customer.id)}" style="margin-left:auto"><i class="ti ti-edit"></i> 거래처·채널 수정</button>
          </div>
          ${g.channels.length?`<div class="tw"><table>${head()}<tbody>${g.channels.map(c=>channelRow(c)).join('')}</tbody></table></div>`:'<div style="font-size:12px;color:var(--text3)">등록된 마감 대상 채널이 없습니다.</div>'}
        </div>`).join('');
      const excluded=r.excluded.length?`<div class="card" style="margin-top:14px"><div style="margin-bottom:8px"><strong style="font-size:13px">마감 제외 채널</strong> <span style="font-size:11px;color:var(--text3)">합계에 넣지 않습니다</span></div><div class="tw"><table>${head(true)}<tbody>${r.excluded.map(c=>channelRow(c,{showCustomer:true})).join('')}</tbody></table></div></div>`:'';
      const unlinked=d.sellersLoaded?(r.unlinkedSellers.length?`<details class="card" style="margin-top:14px"><summary><strong style="font-size:13px">채널에 연결 안 된 B2C 판매처 ${r.unlinkedSellers.length}곳</strong> <span style="font-size:11px;color:var(--text3)">(비매출·제외 유형 빼고)</span></summary><div style="font-size:12px;margin-top:6px">${r.unlinkedSellers.map(s=>`${esc(s.seller_code)} ${esc(s.seller_name)}`).join('<br>')}</div></details>`:'<div style="font-size:12px;color:var(--text3);margin-top:14px">모든 B2C 판매처가 채널에 연결돼 있습니다.</div>'):'<div style="font-size:12px;color:var(--text3);margin-top:14px">B2C 판매처 목록을 불러오지 못했습니다.</div>';
      host.innerHTML=(groups||'<div class="card" style="font-size:12px;color:var(--text3)">국내 거래처가 없습니다. [거래처 등록]으로 시작하세요.</div>')+excluded+unlinked;
    }
    function onListClick(event){
      const el=event.target.closest?.('[data-kr]');if(!el)return;
      if(el.dataset.kr==='new-customer')onNewCustomer?.();
      if(el.dataset.kr==='edit-customer')onEditCustomer?.(el.dataset.id);
    }

    // ─── 거래처 창의 '국내 채널' 칸 ───
    function section(){return document.getElementById('c-kr-channels');}
    function openFor(customer){
      const d=data();
      state.customerId=customer?.id||null;
      state.draft=customer?.id?K.draftFor(customer.id,d):[];
      setVisible(K.isDomestic(customer?.country));
      paintSection();
    }
    function setVisible(show){
      const wrap=document.getElementById('c-kr-channels-wrap');
      if(wrap)wrap.style.display=show?'':'none';
      state.visible=Boolean(show);
    }
    function paintSection(){
      const host=section();if(!host)return;
      const rows=state.draft.map((c,i)=>`<tr>
        <td><strong>${esc(c.channel_name||'(이름 없음)')}</strong><div style="font-size:11px;color:var(--text3)">${esc(c.channel_code)}</div></td>
        <td>${esc(c.settle_model)}</td><td>${badge(c.status,statusCls[c.status]||'bg-gray')}</td>
        <td>${c.close_scope==='제외'?'제외':'대상'}</td>
        <td style="font-size:11px">${esc((c.sellerCodes||[]).join(', ')||'-')}</td>
        <td>${(c.stores||[]).length}</td>
        <td style="white-space:nowrap"><button class="btn btn-sm" type="button" data-krc="edit" data-i="${i}">수정</button> <button class="btn btn-sm" type="button" data-krc="remove" data-i="${i}" title="채널 삭제(점포·판매처 연결도 함께 지움)"><i class="ti ti-trash"></i></button></td>
      </tr>`).join('');
      host.innerHTML=`${state.draft.length?`<div class="tw"><table><thead><tr><th>채널</th><th>거래 방식</th><th>상태</th><th>마감</th><th>판매처</th><th>점포</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`:'<div style="font-size:11px;color:var(--text3)">등록된 채널이 없습니다.</div>'}
        <button class="btn btn-sm" type="button" data-krc="add" style="margin-top:6px"><i class="ti ti-plus"></i> 채널 추가</button>
        <div style="font-size:11px;color:var(--text3);margin-top:4px">채널 변경은 [변경 요청 제출]을 눌러야 거래처 변경과 함께 요청됩니다.</div>`;
      host.onclick=event=>{
        const el=event.target.closest?.('[data-krc]');if(!el)return;
        const i=Number(el.dataset.i);
        if(el.dataset.krc==='add')openEditor(null);
        if(el.dataset.krc==='edit')openEditor(i);
        if(el.dataset.krc==='remove'){const c=state.draft[i];if(c&&root.confirm(`'${c.channel_name||c.channel_code}' 채널을 지울까요? 점포와 판매처 연결도 함께 지워집니다(제출 후 승인돼야 반영).`)){state.draft.splice(i,1);paintSection();}}
      };
    }

    // ─── 채널 입력 창 ───
    function modal(){
      let el=document.getElementById('m-kr-channel');
      if(!el){el=document.createElement('div');el.className='modal-bg';el.id='m-kr-channel';document.body.appendChild(el);}
      return el;
    }
    function openEditor(index){
      const base=index==null?K.emptyChannel():state.draft[index];
      state.editing={index,value:JSON.parse(JSON.stringify(base))};
      if(index==null)state.editing.value.sort_order=(state.draft.reduce((m,c)=>Math.max(m,Number(c.sort_order)||0),0)||0)+1;
      paintEditor();modal().classList.add('open');
    }
    function closeEditor(){modal().classList.remove('open');state.editing=null;}
    function paintEditor(){
      const v=state.editing.value,d=data();
      const others=d.customers.filter(c=>c.id!==state.customerId).sort((a,b)=>String(a.name).localeCompare(String(b.name),'ko'));
      const sellerOptions=d.sellers.map(s=>`<option value="${esc(s.seller_code)}">${esc(s.seller_name)} (${esc(s.type_code||'')})</option>`).join('');
      const field=(k,label,extra='')=>`<div class="fg"><label>${label}</label><input data-ch="${k}" value="${esc(v[k]??'')}" ${extra}/></div>`;
      const select=(k,label,values)=>`<div class="fg"><label>${label}</label><select data-ch="${k}">${opts(values,v[k])}</select></div>`;
      const stores=(v.stores||[]).map((s,i)=>`<tr>
        <td><input data-st="${i}" data-k="store_name" value="${esc(s.store_name)}" style="width:120px"/></td>
        <td><input data-st="${i}" data-k="store_code" value="${esc(s.store_code)}" style="width:80px"/></td>
        <td><input data-st="${i}" data-k="invoice_branch_text" value="${esc(s.invoice_branch_text)}" style="width:120px"/></td>
        <td><select data-st="${i}" data-k="status">${opts(K.STORE_STATUS,s.status)}</select></td>
        <td><input data-st="${i}" data-k="opened_on" type="date" value="${esc(s.opened_on||'')}"/></td>
        <td><input data-st="${i}" data-k="closed_on" type="date" value="${esc(s.closed_on||'')}"/></td>
        <td><button class="btn btn-sm" type="button" data-ed="store-remove" data-i="${i}"><i class="ti ti-trash"></i></button></td></tr>`).join('');
      const links=(v.sellerCodes||[]).map((code,i)=>{const s=d.sellers.find(x=>x.seller_code===code);return `<span class="badge bg-gray" style="margin:2px">${esc(code)} ${esc(s?.seller_name||'')} <a href="#" data-ed="seller-remove" data-i="${i}" title="연결 해제">×</a></span>`;}).join('');
      modal().innerHTML=`<div class="modal wide">
        <div class="mhd"><h2>${state.editing.index==null?'채널 추가':'채널 수정'}</h2><button class="btn btn-sm" type="button" data-ed="close"><i class="ti ti-x"></i></button></div>
        <div class="mbody">
          <div class="frow c3">${field('channel_name','채널명 *')}${field('channel_code','채널 코드 *','placeholder="영문 소문자·숫자·하이픈 (예: zigzag)"')}<div class="fg"><label>운영대행사</label><select data-ch="operator_customer_id"><option value="">없음</option>${others.map(c=>`<option value="${esc(c.id)}"${c.id===v.operator_customer_id?' selected':''}>${esc(c.name)}</option>`).join('')}</select></div></div>
          <div class="frow c4">${select('brand','브랜드',K.BRANDS)}${select('settle_model','거래 방식',K.SETTLE_MODELS)}${select('status','운영 상태',K.CHANNEL_STATUS)}${select('close_scope','마감 대상',K.SCOPES)}</div>
          <div class="frow c1">${field('scope_note','마감 제외 사유','placeholder="마감 제외일 때 필수"')}</div>
          <div class="frow c4">${field('opened_on','거래 시작일','type="date"')}${field('closed_on','거래 종료일','type="date"')}${field('owner','우리 쪽 담당자')}${field('sort_order','표시 순서','type="number" min="0" step="1"')}</div>
          <div class="frow">${field('admin_url','판매자센터 주소','placeholder="https://... (비밀번호는 적지 않습니다)"')}${field('invoice_receive_email','계산서 수신 메일')}</div>
          <div class="frow c1"><div class="fg"><label>비고</label><textarea data-ch="note" rows="2">${esc(v.note||'')}</textarea></div></div>
          <div class="sdiv">B2C 판매처 연결</div>
          <div>${links||'<span style="font-size:11px;color:var(--text3)">연결된 판매처가 없습니다.</span>'}</div>
          ${d.sellers.length?`<div style="display:flex;gap:6px;margin-top:6px"><input list="kr-seller-options" data-ed-input="seller" placeholder="판매처 코드 (예: 10031)" style="width:200px"/><datalist id="kr-seller-options">${sellerOptions}</datalist><button class="btn btn-sm" type="button" data-ed="seller-add">연결 추가</button></div>`:'<div style="font-size:11px;color:var(--text3)">판매처 목록을 불러오지 못했습니다.</div>'}
          <div class="sdiv">오프라인 점포 <span style="font-weight:400;font-size:11px;color:var(--text3)">(시코르·무신사 오프라인 등)</span></div>
          ${(v.stores||[]).length?`<div class="tw"><table><thead><tr><th>점포명 *</th><th>점포 코드</th><th>계산서 점포명</th><th>상태</th><th>입점일</th><th>철수일</th><th></th></tr></thead><tbody>${stores}</tbody></table></div>`:''}
          <button class="btn btn-sm" type="button" data-ed="store-add" style="margin-top:6px"><i class="ti ti-plus"></i> 점포 추가</button>
          <div id="kr-channel-errors" style="color:var(--red,#dc2626);font-size:12px;margin-top:8px"></div>
        </div>
        <div class="mft"><button class="btn" type="button" data-ed="close">취소</button><button class="btn btn-primary" type="button" data-ed="ok">확인</button></div>
      </div>`;
      const el=modal();
      el.oninput=el.onchange=event=>{
        const t=event.target;
        if(t.dataset.ch){state.editing.value[t.dataset.ch]=t.value;}
        else if(t.dataset.st!==undefined&&t.dataset.k){state.editing.value.stores[Number(t.dataset.st)][t.dataset.k]=t.value;}
      };
      el.onclick=event=>{
        const t=event.target.closest?.('[data-ed]');if(!t)return;
        const act=t.dataset.ed,ed=state.editing.value;
        if(act==='close'){closeEditor();return;}
        if(act==='store-add'){ed.stores=[...(ed.stores||[]),K.emptyStore()];paintEditor();return;}
        if(act==='store-remove'){ed.stores.splice(Number(t.dataset.i),1);paintEditor();return;}
        if(act==='seller-remove'){event.preventDefault();ed.sellerCodes.splice(Number(t.dataset.i),1);paintEditor();return;}
        if(act==='seller-add'){
          const input=el.querySelector('[data-ed-input="seller"]');const code=String(input?.value||'').trim();
          if(!code)return;
          if(!(ed.sellerCodes||[]).includes(code))ed.sellerCodes=[...(ed.sellerCodes||[]),code];
          paintEditor();return;
        }
        if(act==='ok'){
          const d=data();
          const siblings=state.draft.filter((_,i)=>i!==state.editing.index);
          const ownIds=new Set(d.channels.filter(c=>c.customer_id===state.customerId).map(c=>c.id));
          const errors=K.validateChannel(ed,{channels:d.channels,links:d.links,sellers:d.sellersLoaded?d.sellers:undefined,ownIds,siblings});
          if(errors.length){document.getElementById('kr-channel-errors').innerHTML=errors.map(esc).join('<br>');return;}
          if(state.editing.index==null)state.draft.push(ed);else state.draft[state.editing.index]=ed;
          closeEditor();paintSection();
        }
      };
    }

    // 저장할 변경 작업. customerId는 새 거래처면 화면이 만든 uuid.
    function plan(customerId){
      if(!state.visible&&!state.draft.length&&!K.draftFor(state.customerId,data()).length)return {errors:[],changes:[]};
      const d=data();
      return K.planChanges({customerId,before:{channels:d.channels,stores:d.stores,links:d.links},draft:state.draft,sellers:d.sellersLoaded?d.sellers:undefined});
    }
    return {render,paintList,openFor,setVisible,plan,get draft(){return state.draft;}};
  }
  root.KrChannelsPage={mount};
})(typeof globalThis!=='undefined'?globalThis:window);
