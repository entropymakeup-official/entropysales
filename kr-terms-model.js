(function(root){
  'use strict';
  // 국내 영업관리 2단계: 계약·거래조건 (KR-SALES.md). 화면 없는 순수 함수만 둔다.
  // DB 규칙은 sql/kr-terms.sql과 같게 맞춘다. 실제 수수료율·조건 값은 DB에만 있다(공개 레포).
  const SALES_BASIS=['구매확정','배송완료','정산일','결제일','판매일','입고일'];
  const CLOSE_CYCLES=['월','주','일','건별'];
  const INVOICE_TYPES=['정발행','역발행','위수탁','플랫폼 발행','없음'];
  const VERIFIED=['계약서','정산화면','추정'];
  const PAY_BASES=['마감월 말일','계산서 작성일','판매확정일'];
  const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
  const URL_RE=/^https?:\/\/\S+$/i;
  const RATE_RE=/^\d{1,3}(\.\d{1,3})?$/;
  const TERM_FIELDS=['store_id','contract_id','effective_from','effective_to','sales_basis','close_cycle','fee_rate','supply_rate','invoice_issue_type','invoice_due_rule','discount_share','return_terms','late_interest_rate','verified_by','evidence_url','note'];
  const RATE_FIELDS=['fee_rate','supply_rate','late_interest_rate'];
  const RULE_FIELDS=['seq','share_pct','base','month_offset','pay_day','day_offset'];

  const text=v=>v==null?'':String(v).trim();
  const list=v=>Array.isArray(v)?v:[];
  const dateOf=v=>v instanceof Date?v.toISOString().slice(0,10):text(v).slice(0,10);
  function validDate(v){if(!DATE_RE.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;}
  function prevDay(date){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);}
  const sameStore=(a,b)=>(text(a)||null)===(text(b)||null);
  const overlaps=(a,b)=>dateOf(a.effective_from)<=(dateOf(b.effective_to)||'9999-12-31')&&dateOf(b.effective_from)<=(dateOf(a.effective_to)||'9999-12-31');

  function emptyRule(seq=1){return {seq,share_pct:'100',base:'마감월 말일',month_offset:'1',pay_day:'',day_offset:''};}
  function emptyTerm(channelId,from=''){
    return {channel_id:channelId,store_id:'',contract_id:'',effective_from:from,effective_to:'',sales_basis:'구매확정',close_cycle:'월',fee_rate:'',supply_rate:'',invoice_issue_type:'플랫폼 발행',invoice_due_rule:'',discount_share:'',return_terms:'',late_interest_rate:'',verified_by:'추정',evidence_url:'',note:'',rules:[emptyRule()]};
  }
  // DB 행을 화면 임시 값으로(수정 창용).
  function draftFrom(term,rules){
    const d={id:term.id,channel_id:term.channel_id};
    TERM_FIELDS.forEach(k=>{const v=term[k];d[k]=v==null?'':(DATE_RE.test(dateOf(v))&&k.startsWith('effective')?dateOf(v):String(v));});
    d.rules=list(rules).filter(r=>r.term_id===term.id).sort((a,b)=>a.seq-b.seq).map(r=>{const o={id:r.id};RULE_FIELDS.forEach(k=>{o[k]=r[k]==null?'':String(r[k]);});return o;});
    return d;
  }

  // 저장할 값 모양으로: 글자는 공백 제거, 빈 칸은 null(날짜·숫자·연결), 비율은 숫자.
  function termValues(d){
    const out={channel_id:text(d?.channel_id)};
    TERM_FIELDS.forEach(k=>{
      const v=text(d?.[k]);
      if(RATE_FIELDS.includes(k))out[k]=v===''?null:Number(v);
      else if(['store_id','contract_id','effective_to'].includes(k))out[k]=v||null;
      else out[k]=v;
    });
    return out;
  }
  function ruleValues(r,i){
    const n=v=>{const t=text(v);return t===''?null:Number(t);};
    return {seq:i+1,share_pct:n(r?.share_pct),base:text(r?.base),month_offset:n(r?.month_offset)??0,pay_day:n(r?.pay_day),day_offset:n(r?.day_offset)};
  }

  // ctx: terms = DB 거래조건 전체, stores = 점포, contracts = 계약서, replacing = 이번 요청에서 끝낼 조건 id(겹침 검사에서 뺌).
  function validateTerm(d,ctx={}){
    const errors=[];
    const v=termValues(d);
    if(!v.channel_id)errors.push('채널을 골라 주세요.');
    if(!validDate(v.effective_from))errors.push('적용 시작일을 2026-01-31 형식으로 입력해 주세요.');
    if(v.effective_to&&!validDate(v.effective_to))errors.push('적용 종료일을 2026-12-31 형식으로 입력해 주세요.');
    else if(v.effective_to&&v.effective_from&&v.effective_to<v.effective_from)errors.push('적용 종료일이 시작일보다 빠릅니다.');
    if(!SALES_BASIS.includes(v.sales_basis))errors.push('매출 기준을 골라 주세요.');
    if(!CLOSE_CYCLES.includes(v.close_cycle))errors.push('정산 주기를 골라 주세요.');
    if(!INVOICE_TYPES.includes(v.invoice_issue_type))errors.push('계산서 발행 방식을 골라 주세요.');
    if(!VERIFIED.includes(v.verified_by))errors.push('확인 근거를 골라 주세요.');
    RATE_FIELDS.forEach(k=>{
      const raw=text(d?.[k]);const label={fee_rate:'수수료율',supply_rate:'공급가율',late_interest_rate:'지연이자'}[k];
      if(raw&&(!RATE_RE.test(raw)||Number(raw)>100))errors.push(`${label}은 0~100 사이 숫자(소수 셋째 자리까지)로 입력해 주세요.`);
    });
    if(v.evidence_url&&(!URL_RE.test(v.evidence_url)||v.evidence_url.length>500))errors.push('근거 링크는 http:// 또는 https://로 시작해야 합니다.');
    if(v.verified_by==='계약서'&&!v.contract_id)errors.push('근거가 계약서면 연결할 계약서를 골라 주세요.');
    if(v.verified_by!=='추정'&&!v.evidence_url&&!v.contract_id)errors.push('계약서·정산화면 근거면 근거 링크를 넣어 주세요.');
    if(v.invoice_due_rule.length>200||v.discount_share.length>1000||v.return_terms.length>1000||v.note.length>2000)errors.push('입력이 너무 깁니다.');
    if(v.store_id&&ctx.stores&&!list(ctx.stores).some(s=>s.id===v.store_id&&s.channel_id===v.channel_id))errors.push('점포는 이 채널의 점포만 고를 수 있습니다.');
    if(v.contract_id&&ctx.contracts&&!list(ctx.contracts).some(c=>c.id===v.contract_id))errors.push('연결할 계약서를 다시 골라 주세요.');
    // 지급 규칙
    const rules=list(d?.rules);
    if(!rules.length)errors.push('지급 규칙을 한 줄 이상 넣어 주세요.');
    let total=0;
    rules.forEach((r,i)=>{
      const rv=ruleValues(r,i);const label=`지급 규칙 ${i+1}번째`;
      if(!Number.isFinite(rv.share_pct)||rv.share_pct<=0||rv.share_pct>100)errors.push(`${label}: 지급 비율은 0보다 크고 100 이하여야 합니다.`);
      else total+=rv.share_pct;
      if(!PAY_BASES.includes(rv.base))errors.push(`${label}: 기준일을 골라 주세요.`);
      if(!Number.isInteger(rv.month_offset)||rv.month_offset<0||rv.month_offset>12)errors.push(`${label}: 몇 달 뒤는 0~12로 입력해 주세요.`);
      const hasDay=rv.pay_day!==null,hasOffset=rv.day_offset!==null;
      if(hasDay===hasOffset)errors.push(`${label}: 지급일(예: 10일)과 며칠 뒤(예: 40일) 중 하나만 입력해 주세요.`);
      if(hasDay&&(!Number.isInteger(rv.pay_day)||rv.pay_day<1||rv.pay_day>31))errors.push(`${label}: 지급일은 1~31로 입력해 주세요(31은 말일).`);
      if(hasOffset&&(!Number.isInteger(rv.day_offset)||rv.day_offset<0||rv.day_offset>365))errors.push(`${label}: 며칠 뒤는 0~365로 입력해 주세요.`);
    });
    if(rules.length&&Math.abs(total-100)>0.0005)errors.push(`지급 비율 합이 100%가 아닙니다(지금 ${Math.round(total*1000)/1000}%).`);
    // 기간 겹침(같은 채널·같은 점포)
    if(validDate(v.effective_from)&&!errors.some(e=>e.includes('종료일'))){
      const replacing=new Set(list(ctx.replacing));
      const clash=list(ctx.terms).find(t=>t.id!==d?.id&&!replacing.has(t.id)&&t.channel_id===v.channel_id&&sameStore(t.store_id,v.store_id)&&overlaps(t,v));
      if(clash)errors.push(`같은 채널·점포에 기간이 겹치는 조건이 있습니다(${dateOf(clash.effective_from)}~${dateOf(clash.effective_to)||'현재'}).`);
    }
    return errors;
  }

  // 새 조건(또는 잘못 넣은 조건 고치기)을 변경 요청 작업 [표, 동작, 키, 값, 변경 전] 목록으로 만든다.
  // 새 조건: 같은 채널·점포의 '현재 적용 중' 조건이 새 시작일 전에 시작했으면 그 조건의 종료일을 새 시작일 전날로 먼저 채운다.
  function planChanges({draft,before={},newId}={}){
    const makeId=typeof newId==='function'?newId:()=>root.crypto.randomUUID();
    const terms=list(before.terms),rules=list(before.rules),scopes=list(before.scopes);
    const v=termValues(draft);
    const editing=draft?.id?terms.find(t=>t.id===draft.id):null;
    if(draft?.id&&!editing)return {errors:['고칠 조건을 찾을 수 없습니다. 새로고침해 주세요.'],changes:[]};
    let closing=null;
    if(!editing&&validDate(v.effective_from)){
      closing=terms.find(t=>t.channel_id===v.channel_id&&sameStore(t.store_id,v.store_id)&&!t.effective_to&&dateOf(t.effective_from)<v.effective_from)||null;
    }
    const errors=validateTerm(draft,{...before,replacing:closing?[closing.id]:[]});
    if(!errors.length&&!editing&&!v.effective_to){
      const later=terms.find(t=>t.channel_id===v.channel_id&&sameStore(t.store_id,v.store_id)&&dateOf(t.effective_from)>=v.effective_from);
      if(later)errors.push(`이 시작일 뒤에 시작하는 조건(${dateOf(later.effective_from)})이 이미 있습니다. 종료일을 넣거나 시작일을 확인해 주세요.`);
    }
    if(errors.length)return {errors,changes:[]};
    const changes=[];
    const termId=editing?editing.id:makeId();
    if(closing)changes.push(['kr_trade_terms','update',{id:closing.id},{effective_to:prevDay(v.effective_from)},closing]);
    if(editing){
      const patch={};
      Object.keys(v).forEach(k=>{const a=v[k],b=editing[k];const norm=x=>x==null?'':(x instanceof Date?dateOf(x):String(x));
        if(RATE_FIELDS.includes(k)?(a==null?b!=null:(b==null||Number(b)!==a)):norm(a)!==(k.startsWith('effective')?dateOf(b):norm(b)))patch[k]=a;});
      if(Object.keys(patch).length)changes.push(['kr_trade_terms','update',{id:editing.id},patch,editing]);
      const oldRules=rules.filter(r=>r.term_id===editing.id).sort((a,b)=>a.seq-b.seq);
      const newRules=list(draft.rules).map(ruleValues);
      const key=r=>JSON.stringify(RULE_FIELDS.map(k=>k==='base'?text(r[k]):(r[k]==null||r[k]===''?null:Number(r[k]))));
      const same=oldRules.length===newRules.length&&oldRules.every((r,i)=>key(r)===key(newRules[i]));
      if(!same){
        oldRules.forEach(r=>changes.push(['kr_payment_rules','delete',{id:r.id},{},r]));
        newRules.forEach(r=>changes.push(['kr_payment_rules','insert',{},{id:makeId(),term_id:editing.id,...r},null]));
      }
    }else{
      changes.push(['kr_trade_terms','insert',{},{id:termId,...v},null]);
      list(draft.rules).map(ruleValues).forEach(r=>changes.push(['kr_payment_rules','insert',{},{id:makeId(),term_id:termId,...r},null]));
    }
    if(v.contract_id&&!scopes.some(s=>s.contract_id===v.contract_id&&s.channel_id===v.channel_id&&sameStore(s.store_id,v.store_id)))
      changes.push(['kr_contract_scopes','insert',{},{id:makeId(),contract_id:v.contract_id,channel_id:v.channel_id,store_id:v.store_id},null]);
    return {errors:[],changes,closing};
  }

  // 지급 규칙을 한 줄 글로: "마감월 말일 기준 1달 뒤 10일 60% · 계산서 작성일 기준 40일 뒤 40%"
  function paymentText(rules){
    const rows=list(rules).slice().sort((a,b)=>a.seq-b.seq);
    if(!rows.length)return '지급 규칙 없음';
    return rows.map(r=>{
      const when=r.pay_day!=null&&r.pay_day!==''?`${Number(r.month_offset)?Number(r.month_offset)+'달 뒤 ':'당월 '}${Number(r.pay_day)===31?'말일':Number(r.pay_day)+'일'}`:`${Number(r.month_offset)?Number(r.month_offset)+'달 뒤 ':''}${Number(r.day_offset)}일 뒤`;
      return `${r.base} 기준 ${when}${rows.length>1?' '+Number(r.share_pct)+'%':''}`;
    }).join(' · ');
  }
  const rate=v=>v==null||v===''?'':`${Number(v)}%`;
  function termSummary(t){
    return [t.sales_basis+' 기준',t.close_cycle+' 정산',t.fee_rate!=null&&t.fee_rate!==''?'수수료 '+rate(t.fee_rate):'',t.supply_rate!=null&&t.supply_rate!==''?'공급가율 '+rate(t.supply_rate):'',t.invoice_issue_type].filter(Boolean).join(' · ');
  }

  // 계약 기한 알림(contracts.js와 같은 기준: 90일 안).
  function contractAlerts(c,today){
    if(!c||c.status!=='유효')return [];
    const days=d=>d?Math.round((Date.parse(dateOf(d)+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000):null;
    const out=[];const end=days(c.end_date),notice=days(c.notice_date);
    if(end!==null&&end<0)out.push('기간 지남');
    else if(end!==null&&end<=90)out.push(end===0?'오늘 만료':`만료 D-${end}`);
    if(notice!==null&&notice<=90&&(end===null||end>=0))out.push(notice<0?'통보기한 지남':`통보 D-${notice}`);
    return out;
  }

  // 목록 화면: 채널마다 현재 조건(채널 전체 + 점포별), 지난 조건, 연결된 계약.
  function groupForList({customers,channels,stores,terms,rules,scopes,contracts}={},filters={},today){
    const f={q:text(filters.q).toLowerCase(),settle_model:text(filters.settle_model),show:text(filters.show)};
    const customerName=new Map(list(customers).map(c=>[c.id,c.name]));
    const storeName=new Map(list(stores).map(s=>[s.id,s.store_name]));
    const contractById=new Map(list(contracts).map(c=>[c.id,c]));
    const rulesOf=id=>list(rules).filter(r=>r.term_id===id);
    const rows=list(channels).filter(c=>c.close_scope!=='제외'||f.show==='all').map(c=>{
      const own=list(terms).filter(t=>t.channel_id===c.id).map(t=>({...t,store_name:t.store_id?(storeName.get(t.store_id)||'점포 확인 필요'):'',contract:t.contract_id?contractById.get(t.contract_id)||null:null,rules:rulesOf(t.id)}))
        .sort((a,b)=>String(a.store_name).localeCompare(String(b.store_name),'ko')||dateOf(b.effective_from).localeCompare(dateOf(a.effective_from)));
      const isCurrent=t=>dateOf(t.effective_from)<=today&&(!t.effective_to||dateOf(t.effective_to)>=today);
      const current=own.filter(isCurrent);
      const upcoming=own.filter(t=>dateOf(t.effective_from)>today);
      const past=own.filter(t=>t.effective_to&&dateOf(t.effective_to)<today);
      const linked=[...new Set([...list(scopes).filter(s=>s.channel_id===c.id).map(s=>s.contract_id),...own.map(t=>t.contract_id).filter(Boolean)])].map(id=>contractById.get(id)).filter(Boolean)
        .map(k=>({...k,alerts:contractAlerts(k,today)}));
      const flags=[];
      if(!current.length)flags.push('현재 조건 없음');
      if(current.some(t=>t.verified_by==='추정'))flags.push('추정 조건');
      if(!linked.length)flags.push('계약 미연결');
      if(linked.some(k=>k.alerts.length))flags.push('계약 기한 확인');
      return {channel:c,customer_name:customerName.get(c.customer_id)||'',current,upcoming,past,contracts:linked,flags};
    }).filter(r=>(!f.settle_model||r.channel.settle_model===f.settle_model)
      &&(!f.q||[r.channel.channel_name,r.channel.channel_code,r.customer_name].some(v=>String(v||'').toLowerCase().includes(f.q)))
      &&(!f.show||f.show==='all'||(f.show==='flag'?r.flags.length>0:f.show==='estimate'?r.flags.includes('추정 조건'):f.show==='none'?r.flags.includes('현재 조건 없음'):true)))
      .sort((a,b)=>(a.channel.sort_order-b.channel.sort_order)||String(a.channel.channel_name).localeCompare(String(b.channel.channel_name),'ko'));
    const counts={channels:rows.length,noTerms:rows.filter(r=>r.flags.includes('현재 조건 없음')).length,estimated:rows.filter(r=>r.flags.includes('추정 조건')).length,noContract:rows.filter(r=>r.flags.includes('계약 미연결')).length,contractAlerts:rows.filter(r=>r.flags.includes('계약 기한 확인')).length};
    return {rows,counts};
  }

  // 채널의 거래처(또는 운영대행사) 계약만 고를 수 있게 한다.
  function contractsForChannel(contracts,channel){
    if(!channel)return [];
    const ids=new Set([channel.customer_id,channel.operator_customer_id].filter(Boolean));
    return list(contracts).filter(c=>ids.has(c.customer_id)).sort((a,b)=>dateOf(b.start_date).localeCompare(dateOf(a.start_date)));
  }

  const api={SALES_BASIS,CLOSE_CYCLES,INVOICE_TYPES,VERIFIED,PAY_BASES,TERM_FIELDS,
    emptyTerm,emptyRule,draftFrom,termValues,ruleValues,validateTerm,planChanges,paymentText,termSummary,contractAlerts,groupForList,contractsForChannel,prevDay};
  root.KrTerms=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:window);
