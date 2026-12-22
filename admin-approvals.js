(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.AdminApprovals=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={kr_line_types:'장부 항목 기준표',kr_ledgers:'국내 월 장부',kr_ledger_lines:'장부 세부 항목',kr_ledger_invoices:'장부 계산서 확인',kr_offsets:'상계·보증금',kr_ledger_files:'장부 근거 파일',ledger_id:'장부 식별번호',line_code:'항목 코드',settle_model:'거래 방식',item_name:'세부 이름',settle_amount:'정산서 정산액',settle_status:'정산 상태',settle_note:'정산 메모',sales_note:'판매액 메모',deduct_note:'수수료·공제 메모',invoice_basis:'계산서 발행 기준',ref_sales_amount:'결산 참고액',ref_diff_note:'결산과 다른 이유',diff_note:'검산 차이 사유',invoice_required:'계산서 대상',deposit_required:'입금 확인 대상',invoice_exempt_note:'계산서 없는 이유',deposit_exempt_note:'입금 없는 이유',handover_needed:'넘길 항목',handover_note:'넘길 내용',close_scope:'마감 대상',scope_note:'제외 사유',direction:'구분',planned_amount:'예정 금액',due_date:'기한',allocated_amount:'배분 금액',no_approval_reason:'승인번호 없는 이유',step:'마감 단계',file_url:'드라이브 링크',captured_on:'자료 받은 날',offset_type:'상계 종류',occurred_on:'발생일',original_amount:'처음 금액',source_ledger_id:'음수 정산 장부',agreed_note:'합의 내용',closed_on:'정리 완료일',settle_sign:'정산 방향',invoice_sign:'계산서 방향',pay_sign:'입금 방향',label:'화면 이름',sort_order:'표시 순서',kr_contract_scopes:'계약 적용 범위',kr_trade_terms:'국내 거래조건',kr_payment_rules:'지급 규칙',channel_id:'채널 식별번호',store_id:'점포 식별번호',contract_id:'계약 식별번호',term_id:'거래조건 식별번호',effective_from:'적용 시작일',effective_to:'적용 종료일',sales_basis:'매출 기준',close_cycle:'정산 주기',fee_rate:'수수료율(%)',supply_rate:'공급가율(%)',invoice_issue_type:'계산서 발행 방식',invoice_due_rule:'계산서 발행 기한',discount_share:'할인·쿠폰 분담',return_terms:'반품·교환 조건',late_interest_rate:'지연이자(연 %)',verified_by:'확인 근거',seq:'지급 순서',share_pct:'지급 비율(%)',base:'기준일',month_offset:'몇 달 뒤',pay_day:'지급일',day_offset:'며칠 뒤',term_type:'기간 구분',contract_form:'계약 형태',original_status:'원본 보유',original_location:'원본 위치',terms_agreed_on:'약관 동의일',kr_groupbuys:'공구',kr_groupbuy_products:'공구 대상 상품',kr_groupbuy_gifts:'공구 사은품',kr_groupbuy_sources:'공구 실적 출처',groupbuy_id:'공구 식별번호',partner:'진행사·인플루언서',sale_mode:'판매 방식',start_on:'시작일',end_on:'종료일',commission_rate:'수수료율(%)',owner:'담당자',evidence_url:'합의서·결정 기록 링크',no_gift:'사은품 없음',close_state:'진행 상태',sale_price:'공구 판매가',expected_qty:'예상 수량',gift_text:'사은품 이름',source_kind:'출처 종류',source_ref:'출처 번호',customers:'거래처',products:'제품',invoices:'주문',invoice_items:'주문 품목',stocks:'재고',documents:'서류',schedules:'일정',app_settings:'설정',tax_records:'세금계산서',tax_invoice_amounts:'홈택스 계산서 금액',approval_number:'승인번호',buyer_business_number:'공급받는자 사업자번호',supply_amount:'공급가액',invoice_drive_documents:'주문 연결 문서',invoice:'주문 정보',items:'품목',id:'식별번호',name:'이름',customer_id:'거래처 식별번호',product_id:'제품 식별번호',invoice_id:'주문 식별번호',invoice_no:'주문번호',qty:'수량',quantity:'수량',price:'단가',unit_price:'단가',amount:'금액',total:'합계',currency:'통화',status:'상태',order_date:'주문일',ship_date:'출고일',ship_status:'출고 상태',tracking_num:'운송장번호',sales_type:'판매 유형',sku:'제품 코드',barcode:'바코드',date:'날짜',month:'월',email:'이메일',phone:'전화번호',country:'국가',manager:'담당자',note:'메모',notes:'메모',memo:'메모',reason:'사유',title:'제목',type:'유형',url:'주소',file_name:'파일명',file_id:'파일 식별번호',value:'설정값',key:'설정 항목',created_at:'등록 시각',updated_at:'수정 시각',tax_status:'세금계산서 상태',address:'주소',brand:'브랜드',discount:'할인',shipping:'배송비',payment_date:'입금일',payment_method:'결제 방식',paid_amount:'입금액',description:'설명',contact:'연락처',contact_name:'연락 담당자'};
  Object.assign(labels,{amount_override:'증빙 금액',amount_reference:'증빙 근거',ship_mode:'운송 방식',ref_invoice_id:'참고 인보이스',ref_kind:'참고 유형'});
  const summaryApi=()=>typeof module==='object'&&module.exports?require('./change-summary.js'):globalThis.ChangeSummary;
  // Readable before→after summary; the full row diff stays in the collapsed section.
  function changeSummary(operations,state){
    const api=summaryApi();if(!api)return '';
    return api.render(operations,{invoiceNo:id=>state?.invoiceNos?.[id]});
  }
  Object.assign(labels,{contacts:'연락처',company:'업체명',person:'담당자 이름',person_en:'영문 이름',duty:'담당 업무',department:'부서',mobile:'휴대전화',fax:'팩스',messenger:'메신저',website:'웹사이트',tags:'태그',customer_retail_prices:'거래처 기준 소비자가',retail_price:'기준 소비자가'});
  Object.assign(labels,{contracts:'계약서',contract_type:'계약유형',counterparty_contact:'거래처 담당자',start_date:'계약 시작일',end_date:'계약 종료일',notice_date:'갱신거절 통보기한',auto_renewal:'자동갱신',renewal_terms:'갱신 조건',previous_contract_id:'이전 계약',territory:'대상 국가',channels:'판매채널',exclusive:'독점 여부',price_terms:'공급가격 기준',minimum_order:'최소발주',incoterms:'인도조건',annual_commitment:'연간 구매약정',exclusivity_terms:'독점 유지 조건',payment_type:'수금 방식',deposit_pct:'선금 비율 (%)',balance_pct:'잔금 비율 (%)',deposit_due:'선금 지급 기준·기한',balance_due:'잔금·후불 지급 기준·기한',bank_fee:'송금수수료 부담',payment_terms:'수금 특약',foc_status:'FOC 유무',foc_terms:'FOC 제공 조건',foc_products:'FOC 대상 제품',foc_limit:'FOC 한도',document_id:'계약서 서명본',amendment_document_id:'부속합의서',special_terms:'주요 특약'});
  const statusLabels={pending:'승인 대기',approved:'승인 완료',rejected:'반려'};
  Object.assign(labels,{no:'주문번호',mgr:'담당자',pay_date:'입금일',product_details:'제품 상세',before_items:'함께 삭제되는 주문 품목',before_drive_documents:'함께 삭제되는 연결 문서'});
  const field=key=>labels[key]||`기타 항목 (${key})`;
  function valueText(value){
    if(value==null)return '—';
    if(Array.isArray(value))return value.length?value.map((v,i)=>`${i+1}. ${valueText(v)}`).join('\n'):'(없음)';
    if(typeof value==='object')return Object.entries(value).map(([k,v])=>`${field(k)}: ${valueText(v)}`).join('\n')||'(없음)';
    if(typeof value==='boolean')return value?'예':'아니요';
    return String(value);
  }
  function renderDiff(operation){
    const op=operation||{};
    const cleanItems=items=>Array.isArray(items)?items.map(item=>Object.fromEntries(Object.entries(item).filter(([key])=>!['id','created_at','invoice_id','invoice_no'].includes(key)))):items;
    const before=op.action==='invoice'?{...op.before,items:cleanItems(op.before?.items)}:{...op.before};
    if(op.action==='delete'&&op.table==='invoices'){
      before.before_items=op.before_items||[];
      before.before_drive_documents=op.before_drive_documents||[];
    }
    const after=op.action==='invoice'?{invoice:{...before.invoice,...op.invoice},items:cleanItems(op.items)}:op.action==='delete'?{}:{...before,...op.values};
    const keys=Array.from(new Set([...Object.keys(before),...Object.keys(after)]));
    const rows=keys.map(key=>{
      const old=before[key],next=after[key],changed=JSON.stringify(old)!==JSON.stringify(next);
      return `<tr${changed?' class="changed"':''}><th scope="row">${escape(op.table==='contacts'&&key==='title'?'직책':field(key))}${changed?' <span class="changed-label">변경</span>':''}</th><td><pre>${escape(valueText(old))}</pre></td><td><pre>${escape(valueText(next))}</pre></td></tr>`;
    }).join('');
    const action={insert:'추가',update:'수정',delete:'삭제',invoice:'주문 및 품목 저장'}[op.action]||'변경';
    return `<section class="operation"><h4>${escape(op.action==='invoice'?'주문':field(op.table||''))} · ${escape(action)}</h4>${op.key?`<p class="muted">대상: ${escape(valueText(op.key))}</p>`:''}<div class="diff-scroll" tabindex="0" role="region" aria-label="변경 전후 비교"><table class="diff"><thead><tr><th scope="col">항목</th><th scope="col">변경 전</th><th scope="col">변경 후</th></tr></thead><tbody>${rows||'<tr><td colspan="3">변경 상세가 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  // 서버 approval_private.has_settlement_change와 같은 기준. 버튼 안내용이며 차단은 서버가 한다.
  function hasSettlementChange(operations){
    const paid=s=>s==='Paid'||s==='Closed';
    return (Array.isArray(operations)?operations:[]).some(op=>{
      const next=op?.action==='invoice'?op.invoice:op?.table==='invoices'&&['update','insert'].includes(op.action)?op.values:null;
      const prev=op?.action==='invoice'?op.before?.invoice:op?.before;
      return !!next&&((paid(next.status)&&!paid(prev?.status))||(next.ship_status==='출고완료'&&prev?.ship_status!=='출고완료'));
    });
  }
  function ownSettlement(r){return r?.can_edit===true&&hasSettlementChange(r.operations);}
  // A change request is open until the owner saves a newer revision.
  const changesOpen=r=>r.status==='pending'&&!!r.change_request_note&&r.change_requested_revision===(r.revision||1);
  function changeRequestNotice(r){
    if(!r.change_request_note||r.status!=='pending')return '';
    const who=`${escape(r.change_requested_by_email||'관리자')} · ${escape(time(r.change_requested_at))}`;
    return changesOpen(r)
      ?`<div class="change-request open" role="note"><strong>수정 요청됨</strong> ${who}<p>${escape(r.change_request_note)}</p>${r.can_edit===true?'<p class="muted">아래 "내 요청 수정"으로 내용을 고치면 다시 승인 대기로 돌아갑니다.</p>':'<p class="muted">요청자가 수정하면 새 버전으로 다시 검토할 수 있습니다.</p>'}</div>`
      :`<div class="change-request" role="note"><strong>버전 ${escape(r.change_requested_revision)} 수정 요청 반영됨</strong> ${who}<p>${escape(r.change_request_note)}</p></div>`;
  }
  function time(value){const d=new Date(value);return Number.isNaN(d.getTime())?'시각 미확인':d.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' KST';}
  function requestTitle(r,state){
    const ops=Array.isArray(r.operations)?r.operations:[],op=ops[0]||{};
    const value={...op.before,...op.values,...op.invoice};
    if(op.table==='contacts')return {customer:value.company||'',title:`${value.company||'업체 미확인'} · ${value.person||'담당자 미확인'}${ops.length>1?` 외 ${ops.length-1}건`:''}`,kind:'연락처',count:ops.length};
    const customer=state.customerNames?.[value.customer_id]||value.customer||'';
    if(op.table==='customer_retail_prices')return {customer,title:`기준 소비자가 ${value.barcode||'바코드 미확인'} · ${Number(value.retail_price).toLocaleString('ko-KR')}원${ops.length>1?` 외 ${ops.length-1}건`:''}`,kind:'거래처 기준 소비자가',count:ops.length};
    const title=value.name||value.no||value.invoice_no||value.title||r.reason||'변경 요청';
    return {customer,title:typeof title==='string'?title:valueText(title),kind:op.action==='invoice'?'주문':field(op.table||''),count:ops.length};
  }
  Object.assign(labels,{"kol_support_status":"KOL 비용지원 조항","kol_support_terms":"KOL 비용지원 조건·근거","vmd_support_status":"집기·VMD 비용지원 조항","vmd_support_terms":"집기·VMD 비용지원 조건·근거","logistics_status":"물류·선적 조항","logistics_terms":"물류·선적 조건·근거","certification_status":"수출 인증 조항","certification_terms":"수출 인증 조건·근거","document_handover_status":"공식 서류·인증 이관 조항","document_handover_terms":"공식 서류·인증 이관 조건·근거","sns_handover_status":"공식 SNS·계정 이관 조항","sns_handover_terms":"공식 SNS·계정 이관 조건·근거"});
  Object.assign(labels,{"returns_status":"교환·반품 조항","returns_terms":"교환·반품 조건·근거","defect_liability_status":"하자 책임 조항","defect_liability_terms":"하자 책임 조건·근거","unclear_cause_status":"원인 불명 처리 조항","unclear_cause_terms":"원인 불명 처리 조건·근거"});
  function contractOverview(operations){
    return (Array.isArray(operations)?operations:[]).filter(op=>op.table==='contracts').map(op=>{
      const v={...op.before,...op.values};
      const groups=[['계약기간',[['기간',`${v.start_date||'시작일 미확정'} ~ ${v.end_date||'종료일 미확정'}`],['상태',v.status],['자동갱신',v.auto_renewal],['통보기한',v.notice_date],['갱신 조건',v.renewal_terms]]],['계약조건',['territory','channels','exclusive','price_terms','minimum_order','incoterms','annual_commitment','exclusivity_terms'].map(k=>[field(k),v[k]])],['수금조건',['payment_type','currency','payment_method','deposit_pct','balance_pct','deposit_due','balance_due','bank_fee','payment_terms'].map(k=>[field(k),v[k]])],['FOC',['foc_status','foc_terms','foc_products','foc_limit'].map(k=>[field(k),v[k]])],['KOL 비용지원',['kol_support_status','kol_support_terms'].map(k=>[field(k),v[k]])],['집기·VMD 비용지원',['vmd_support_status','vmd_support_terms'].map(k=>[field(k),v[k]])],['물류·선적',['logistics_status','logistics_terms'].map(k=>[field(k),v[k]])],['수출 인증',['certification_status','certification_terms'].map(k=>[field(k),v[k]])],['공식 서류·인증 이관',['document_handover_status','document_handover_terms'].map(k=>[field(k),v[k]])],['공식 SNS·계정 이관',['sns_handover_status','sns_handover_terms'].map(k=>[field(k),v[k]])],['교환·반품',['returns_status','returns_terms'].map(k=>[field(k),v[k]])],['하자 책임',['defect_liability_status','defect_liability_terms'].map(k=>[field(k),v[k]])],['원인 불명 처리',['unclear_cause_status','unclear_cause_terms'].map(k=>[field(k),v[k]])],['주요 특약 · 원문',[['특약',v.special_terms]]]];
      return `<section class="contract-overview"><h3>${escape(v.name||'계약 정보')}${op.action==='delete'?' · 삭제 대상':''}</h3><div class="contract-groups">${groups.map(([title,items])=>`<section><h4>${escape(title)}</h4><dl>${items.filter(([,value])=>value!==null&&value!==undefined&&value!=='').map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')||'<div><dd>미확정</dd></div>'}</dl></section>`).join('')}</div></section>`;
    }).join('');
  }
  function contactsOverview(operations){
    const contacts=(Array.isArray(operations)?operations:[]).filter(op=>op.table==='contacts');
    if(!contacts.length)return '';
    return `<section class="contacts-overview"><h3>연락처 ${contacts.length}건</h3><div class="diff-scroll" tabindex="0" role="region" aria-label="연락처 일괄 변경 요약"><table class="diff"><thead><tr><th>변경</th><th>업체 · 담당자</th><th>연락수단</th><th>상태</th></tr></thead><tbody>${contacts.map(op=>{const v={...op.before,...op.values};return `<tr><td>${escape({insert:'추가',update:'수정',delete:'삭제'}[op.action]||'변경')}</td><td>${escape(v.company||'')} · ${escape(v.person||'')}</td><td><pre>${escape(['mobile','phone','email','messenger'].filter(k=>v[k]).map(k=>`${field(k)}: ${v[k]}`).join('\n')||'—')}</pre></td><td>${escape(v.status||'활성')}</td></tr>`;}).join('')}</tbody></table></div></section>`;
  }
  function render(state){
    const all=state.requests||[],pending=all.filter(r=>r.status==='pending').length;
    const rows=all.filter(r=>!state.filter||state.filter==='all'||r.status===state.filter);
    const disabled=state.loading||state.reviewing?' disabled':'';
    return `<div class="queue-toolbar"><div><strong>${state.isAdmin===true?'전체 변경 요청':'내 변경 요청'}</strong><p class="muted">현재 페이지 ${all.length}건 · 대기 ${pending}건</p></div><div class="toolbar-controls"><label>현재 페이지 상태 <select data-filter${disabled}>${Object.entries({all:'전체',...statusLabels}).map(([k,v])=>`<option value="${k}"${state.filter===k?' selected':''}>${v}</option>`).join('')}</select></label><button type="button" data-refresh${disabled}>새로고침</button></div></div>
      ${state.error?`<p class="message error" role="alert">${escape(state.error)}</p>`:''}${state.message?`<p class="message success" role="status">${escape(state.message)}</p>`:''}
      ${state.loading?'<p role="status">요청을 불러오는 중입니다…</p>':''}
      ${!state.isAdmin?'<p class="muted">본인이 제출한 승인 대기 요청을 수정할 수 있습니다. 승인·반려 권한은 서버에서 확인합니다.</p>':''}
      <div class="requests">${rows.map(r=>{
        const id=escape(r.id),knownStatus=Object.hasOwn(statusLabels,r.status)?r.status:'unknown',info=requestTitle(r,state);
        return `<details class="request" data-request="${id}"${state.expanded?.[r.id]?' open':''}><summary class="request-summary"><span class="request-chevron" aria-hidden="true">›</span><span class="request-label"><span class="request-kind">${escape(info.customer||info.kind)} · ${info.count}개 변경</span><span class="request-title">${escape(info.title)}</span></span><span class="badge ${knownStatus}">${escape(statusLabels[r.status]||'상태 미확인')}</span>${changesOpen(r)?'<span class="badge changes">수정 요청됨</span>':''}<span class="request-date">${escape(time(r.created_at))}</span></summary><div class="request-body"><p class="request-reason"><strong>변경 사유</strong> ${escape(r.reason||'사유 없음')}</p><p class="request-meta">요청자 ${escape(r.requester_email||r.requester_id)} · ${escape(time(r.created_at))}</p><p class="request-id">요청 번호 ${id} · 버전 ${escape(r.revision||1)}${r.updated_at?' · 수정 '+escape(time(r.updated_at)):''}</p>${changeRequestNotice(r)}${r.can_edit===true&&r.status==='pending'?`<button type="button" data-edit="${id}"${disabled}>내 요청 수정</button>`:''}${r.history?.length?`<details><summary>수정 이력 ${r.history.length}건</summary>${r.history.map(h=>`<section><p>이전 버전 ${escape(h.revision)} · ${escape(time(h.changed_at))} · ${escape(h.reason)}</p>${h.operations.map(renderDiff).join('')}</section>`).join('')}</details>`:''}${changeSummary(r.operations,state)?`<section class="request-changes"><h3>변경 내역</h3>${changeSummary(r.operations,state)}</section>`:''}${contractOverview(r.operations)}${contactsOverview(r.operations)}<details class="raw-diff"><summary>변경 전후 상세 확인</summary>${(Array.isArray(r.operations)?r.operations:[]).map(renderDiff).join('')}</details>${r.status!=='pending'?`<p class="review-result">처리자 ${escape(r.reviewer_email||'미확인')}${r.status==='approved'&&r.reviewer_email&&r.reviewer_email===r.requester_email?' (본인 승인)':''} · ${escape(time(r.reviewed_at))}<br>검토 메모: ${escape(r.review_note||'없음')}</p>`:''}${state.isAdmin===true&&r.status==='pending'?`<div class="review-controls"><label>검토 메모 <span class="muted">(반려·수정 요청 시 필수)</span><textarea data-note="${id}" maxlength="2000" rows="2"${disabled}>${escape(state.notes?.[r.id]||'')}</textarea></label><div class="review-buttons"><button type="button" class="reject" data-review="reject" data-id="${id}"${disabled}>반려</button><button type="button" class="request-changes" data-review="changes" data-id="${id}"${disabled}>수정 요청</button><button type="button" class="approve" data-review="approve" data-id="${id}"${disabled}>승인하여 반영</button></div>${ownSettlement(r)?'<p class="muted">본인이 요청한 입금완료·출고완료입니다. 승인하려면 검토 메모에 확인한 증빙을 적어 주세요.</p>':''}</div>`:''}</div></details>`;
      }).join('')||(!state.loading?'<div class="empty">현재 페이지에 해당 상태의 요청이 없습니다.</div>':'')}</div>
      <nav class="pagination" aria-label="요청 목록 페이지"><button type="button" data-page="prev"${disabled||(!state.offset?' disabled':'')}>이전</button><span>${Math.floor((state.offset||0)/(state.pageSize||50))+1}페이지 · 페이지당 ${state.pageSize||50}건</span><button type="button" data-page="next"${disabled||(all.length<(state.pageSize||50)?' disabled':'')}>다음</button></nav>`;
  }
  function createController({rpc,onChange=()=>{},pageSize=50}){
    const state={requests:[],isAdmin:false,notes:Object.create(null),expanded:Object.create(null),customerNames:Object.create(null),invoiceNos:Object.create(null),filter:'all',offset:0,pageSize,loading:false,reviewing:false,error:'',message:''};
    let generation=0,sessionEpoch=0;
    const notify=()=>onChange(state);
    async function load(offset=state.offset){
      const ticket=++generation;state.loading=true;state.error='';notify();
      try{
        const {data,error}=await rpc('list_change_requests',{p_limit:pageSize,p_offset:Math.max(0,offset)});
        if(ticket!==generation)return false;
        if(error)throw error;
        if(!data||!Array.isArray(data.requests)||typeof data.is_admin!=='boolean')throw new Error('요청 목록 응답을 확인할 수 없습니다. 새로고침해 주세요.');
        state.requests=data.requests;state.isAdmin=data.is_admin===true;state.offset=Math.max(0,offset);return true;
      }catch(error){if(ticket===generation){state.error='목록 조회 실패: '+(error.message||String(error));state.isAdmin=false;}return false;}
      finally{if(ticket===generation){state.loading=false;notify();}}
    }
    async function review(id,approve,note='',expectedRevision){
      state.error='';state.message='';
      if(!state.isAdmin||state.loading||state.reviewing||!state.requests.some(r=>r.id===id&&r.status==='pending')){state.error='현재 승인할 수 없습니다. 권한과 최신 요청 상태를 새로고침해 주세요.';notify();return false;}
      note=String(note).trim();
      if(!approve&&!note){state.error='반려 사유를 검토 메모에 입력해 주세요.';notify();return false;}
      if(approve&&!note&&ownSettlement(state.requests.find(r=>r.id===id))){state.error='본인이 요청한 입금완료·출고완료를 승인하려면 검토 메모에 확인한 증빙을 적어 주세요.';notify();return false;}
      const epoch=sessionEpoch;
      state.reviewing=true;notify();
      try{
        const {data,error}=await rpc('review_change_request_versioned',{p_id:id,p_approve:approve===true,p_note:note,p_revision:expectedRevision??state.requests.find(r=>r.id===id)?.revision??1});
        if(epoch!==sessionEpoch)return false;
        if(error)throw error;
        if(data?.id!==id||data?.status!==(approve?'approved':'rejected'))throw new Error('처리 응답을 확인할 수 없습니다. 새로고침하여 상태를 확인해 주세요.');
        state.requests=state.requests.map(r=>r.id===id?{...r,status:data.status,review_note:note}:r);
        delete state.notes[id];state.message=approve?'승인되어 확정 자료에 반영되었습니다.':'반려되었습니다. 확정 자료는 변경하지 않았습니다.';
        await load();return true;
      }catch(error){if(epoch===sessionEpoch)state.error='처리 실패: '+(error.message||String(error))+' 요청 상태를 새로고침하여 확인해 주세요.';return false;}
      finally{if(epoch===sessionEpoch){state.reviewing=false;notify();}}
    }
    // Leaves the request pending; only the note and its revision are recorded.
    async function requestChanges(id,note='',expectedRevision){
      state.error='';state.message='';
      if(!state.isAdmin||state.loading||state.reviewing||!state.requests.some(r=>r.id===id&&r.status==='pending')){state.error='현재 수정 요청을 보낼 수 없습니다. 권한과 최신 요청 상태를 새로고침해 주세요.';notify();return false;}
      note=String(note).trim();
      if(!note){state.error='고칠 내용을 검토 메모에 입력해 주세요.';notify();return false;}
      const epoch=sessionEpoch;
      state.reviewing=true;notify();
      try{
        const {data,error}=await rpc('request_change_request_revision',{p_id:id,p_note:note,p_revision:expectedRevision??state.requests.find(r=>r.id===id)?.revision??1});
        if(epoch!==sessionEpoch)return false;
        if(error)throw error;
        if(data?.id!==id||data?.status!=='pending')throw new Error('처리 응답을 확인할 수 없습니다. 새로고침하여 상태를 확인해 주세요.');
        delete state.notes[id];state.message='수정 요청을 보냈습니다. 요청자가 고치면 새 버전으로 다시 검토할 수 있습니다.';
        await load();return true;
      }catch(error){if(epoch===sessionEpoch)state.error='수정 요청 실패: '+(error.message||String(error))+' 요청 상태를 새로고침하여 확인해 주세요.';return false;}
      finally{if(epoch===sessionEpoch){state.reviewing=false;notify();}}
    }
    function reset(){generation++;sessionEpoch++;Object.assign(state,{requests:[],isAdmin:false,loading:false,reviewing:false,notes:Object.create(null),expanded:Object.create(null),customerNames:Object.create(null),invoiceNos:Object.create(null),error:'',message:''});notify();}
    return {state,load,review,requestChanges,reset};
  }
  function confirmReview(document,message,detail=''){
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog'),previous=document.activeElement;
      dialog.setAttribute('aria-label','변경 요청 처리 확인');
      dialog.style.cssText='border:1px solid #d1d5db;border-radius:12px;padding:24px;max-width:'+(detail?'760px':'480px')+';width:calc(100% - 48px)';
      // detail is HTML built by ChangeSummary.render, which escapes every value.
      dialog.innerHTML='<h2>변경 요청 처리 확인</h2>'+(detail?'<div class="confirm-changes" style="max-height:55vh;overflow:auto;margin:12px 0;padding-right:4px">'+detail+'</div>':'')+'<p>'+escape(message)+'</p><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" data-cancel>취소</button><button type="button" data-confirm>확인 후 처리</button></div>';
      let settled=false;
      const finish=value=>{if(settled)return;settled=true;dialog.close();dialog.remove();previous?.focus?.();resolve(value);};
      dialog.querySelector('[data-cancel]').addEventListener('click',()=>finish(false));
      dialog.querySelector('[data-confirm]').addEventListener('click',()=>finish(true));
      dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
      document.body.appendChild(dialog);dialog.showModal();dialog.querySelector('[data-cancel]').focus();
    });
  }
  function mount({document,client,confirm=(message,detail)=>confirmReview(document,message,detail)}){
    const css=summaryApi()?.css;
    if(css&&document.head?.appendChild){const style=document.createElement('style');style.textContent=css+'.request-changes h3{font-size:15px;margin:4px 0 10px}';document.head.appendChild(style);}
    const host=document.getElementById('approval-queue'),sessionPanel=document.getElementById('approval-session');
    const controller=createController({rpc:(...args)=>client.rpc(...args),onChange:state=>{host.innerHTML=render(state);}});
    host.addEventListener('toggle',event=>{const el=event.target;if(el.matches('[data-request]')&&host.contains(el))controller.state.expanded[el.dataset.request]=el.open;},true);
    host.addEventListener('input',event=>{if(event.target.matches('[data-note]'))controller.state.notes[event.target.dataset.note]=event.target.value;});
    host.addEventListener('change',event=>{if(event.target.matches('[data-filter]')){controller.state.filter=event.target.value;host.innerHTML=render(controller.state);}});
    let confirming=false;
    host.addEventListener('click',async event=>{
      const button=event.target.closest('button');if(!button||button.disabled)return;
      if(button.hasAttribute('data-refresh'))await controller.load();
      else if(button.dataset.page)await controller.load(controller.state.offset+(button.dataset.page==='next'?1:-1)*controller.state.pageSize);
      else if(button.dataset.edit){
        const request=controller.state.requests.find(r=>r.id===button.dataset.edit);
        if(!request?.can_edit||request.status!=='pending')return;
        try{await globalThis.RequestEditor.open({document,client,request,label:field,onSaved:async()=>{await controller.load();controller.state.message='요청을 수정했습니다. 관리자 승인 대기 중입니다.';host.innerHTML=render(controller.state);}});}
        catch(error){controller.state.error='수정 화면을 열지 못했습니다. '+(error.message||String(error));host.innerHTML=render(controller.state);}
      }
      else if(button.dataset.review){
        if(confirming)return;
        const approve=button.dataset.review==='approve',changes=button.dataset.review==='changes',id=button.dataset.id,note=controller.state.notes[id]||'';
        if(changes&&!note.trim()){await controller.requestChanges(id,note);return;}
        if(!note.trim()&&(!approve||ownSettlement(controller.state.requests.find(r=>r.id===id)))){await controller.review(id,approve,note);return;}
        const generation=sessionGeneration,revision=controller.state.requests.find(r=>r.id===id)?.revision??1;confirming=true;
        try{
          const request=controller.state.requests.find(r=>r.id===id);
          const accepted=await confirm(approve?'위 변경 내역과 증빙을 확인했습니까? 승인하면 확정 자료에 반영됩니다. 본인 요청도 같은 검증을 거칩니다.':changes?'요청자에게 수정을 요청하시겠습니까? 요청은 승인 대기로 남고 확정 자료는 바뀌지 않습니다.':'이 요청을 반려하시겠습니까?',approve?changeSummary(request?.operations,controller.state):'');
          if(accepted&&generation===sessionGeneration)await (changes?controller.requestChanges(id,note,revision):controller.review(id,approve,note,revision));
        }finally{confirming=false;}
      }
    });
    let sessionGeneration=0;
    async function start(){
      const ticket=++sessionGeneration;
      try{
        const {data,error}=await client.auth.getSession();if(ticket!==sessionGeneration)return;if(error)throw error;
        if(!data?.session){controller.reset();host.hidden=true;sessionPanel.hidden=false;return;}
        host.hidden=false;sessionPanel.hidden=true;await controller.load();
        // Resolve names only after authentication; a failed lookup must not hide requests.
        if(client.from){try{const result=await client.from('customers').select('id,name');if(ticket===sessionGeneration&&!result.error&&Array.isArray(result.data)){controller.state.customerNames=Object.fromEntries(result.data.map(c=>[c.id,c.name]));host.innerHTML=render(controller.state);}}catch{ /* Request titles remain available without names. */ }
          // Reference-invoice links display the invoice number instead of a raw id.
          try{const result=await client.from('invoices').select('id,no');if(ticket===sessionGeneration&&!result.error&&Array.isArray(result.data)){controller.state.invoiceNos=Object.fromEntries(result.data.map(i=>[i.id,i.no]));host.innerHTML=render(controller.state);}}catch{ /* Links fall back to a short id. */ }}
      }catch(error){controller.reset();host.hidden=true;sessionPanel.hidden=false;document.getElementById('session-message').textContent='로그인을 확인할 수 없습니다. 대시보드에서 다시 로그인해 주세요. '+(error.message||'');}
    }
    client.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){sessionGeneration++;controller.reset();host.hidden=true;sessionPanel.hidden=false;}else if(event==='SIGNED_IN'){setTimeout(start,0);}});
    start();return controller;
  }
  return {escape,valueText,renderDiff,render,changeSummary,createController,mount,hasSettlementChange};
});
