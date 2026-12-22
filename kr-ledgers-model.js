(function(root){
  'use strict';
  // 국내 영업관리 > 월 장부 계산·검사 (KR-SALES.md 3단계). DB approval_private.kr_ledger_calc와 같은 규칙.
  const SALES_CODES={'위탁':['SALE'],'판매분매입':['SALE'],'특약매입':['SUPPLY','NET'],'사입':['SUPPLY','NET']};
  const num=v=>v===null||v===undefined||v===''?null:Number(String(v).replace(/,/g,''));
  const typeKey=(m,c)=>m+'|'+c;

  function calc(lines,types,ledger){
    const map=new Map(types.map(t=>[typeKey(t.settle_model,t.line_code),t]));
    let settle=0,invoice=0,pay=0,unknown=false;
    for(const l of lines){
      const t=map.get(typeKey(l.settle_model,l.line_code));if(!t)continue;
      const a=num(l.amount);if(a===null){unknown=true;continue;}
      settle+=a*t.settle_sign;invoice+=a*t.invoice_sign;pay+=a*t.pay_sign;
    }
    const s=num(ledger?.settle_amount);
    return {settle,invoice,pay,unknown,lineCount:lines.length,diff:unknown||s===null?null:settle-s};
  }

  function closeProblems(g,c,invoices){
    const out=[];
    if(g.closed_at)return ['이미 마감된 장부입니다.'];
    if(g.close_scope!=='대상')out.push('이 달은 마감 대상이 아닙니다.');
    if(g.settle_status!=='확인')out.push('정산 상태를 "확인"으로 바꿔 주세요.');
    if(c.unknown&&!String(g.settle_note||'').trim())out.push('금액을 모르는 항목이 있습니다. 정산 메모에 이유를 적어 주세요.');
    if(c.diff!==null&&c.diff!==0&&!String(g.diff_note||'').trim())out.push('검산 차이가 있습니다. 검산 차이 사유를 적어 주세요.');
    if(g.invoice_required!==false&&(!invoices.length||invoices.some(i=>i.status!=='완료')))out.push('계산서 확인이 끝나지 않았습니다. 모두 "완료"로 하거나 계산서 없음으로 표시해 주세요.');
    return out;
  }

  const ERRORS={
    KR_LEDGER_CLOSED:'마감된 장부라 바꿀 수 없습니다. 본부장이 마감을 해제한 뒤 다시 요청해 주세요.',
    KR_LINE_MODEL_MISMATCH:'이 채널의 거래 방식에 없는 항목입니다.',
    KR_LEDGER_STORE_MISMATCH:'이 채널의 점포만 고를 수 있습니다.',
    KR_LEDGER_NOT_ADMIN:'마감과 해제는 본부장만 할 수 있습니다.',
    KR_LEDGER_ALREADY_CLOSED:'이미 마감된 장부입니다.',
    KR_LEDGER_NOT_CLOSED:'마감되지 않은 장부입니다.',
    KR_LEDGER_NOT_TARGET:'이 달은 마감 대상이 아닙니다.',
    KR_LEDGER_SETTLE_UNCONFIRMED:'정산 상태를 "확인"으로 바꿔 주세요.',
    KR_LEDGER_DIFF_NOTE:'검산 차이 사유를 적어 주세요.',
    KR_LEDGER_UNKNOWN_NOTE:'금액을 모르는 항목이 있습니다. 정산 메모에 이유를 적어 주세요.',
    KR_LEDGER_INVOICE_OPEN:'계산서 확인이 끝나지 않았습니다.',
    KR_LEDGER_REOPEN_REASON:'해제 사유를 적어 주세요(500자 이하).',
    APPROVAL_REQUIRED:'변경 요청으로 올려 본부장 승인을 받아야 합니다.',
    INVALID_MONTH:'월은 YYYY-MM 형식이어야 합니다.'
  };
  function errorText(e){const m=String(e?.message||e||'');const k=Object.keys(ERRORS).find(k=>m.includes(k));return k?ERRORS[k]:m;}

  function stageOf(g,c,invoices){
    const salesDone=c.lineCount>0&&!c.unknown;
    return {sales:salesDone?'완료':'남음',settle:g.settle_status==='확인'?'완료':'남음',
      invoice:g.invoice_required===false?'해당 없음':(invoices.length&&invoices.every(i=>i.status==='완료')?'완료':'남음')};
  }

  function board(month,channels,ledgers,lines,types,invoices){
    const out={target:0,excluded:0,closed:0,salesConsign:0,salesBuy:0,settledTotal:0,remaining:{sales:0,settle:0,invoice:0},handover:[],rows:[]};
    const byChannel=new Map(channels.map(c=>[c.id,c]));
    const mine=ledgers.filter(g=>g.month===month&&byChannel.has(g.channel_id));
    for(const g of mine){
      if(g.close_scope!=='대상'){out.excluded++;continue;}
      const ch=byChannel.get(g.channel_id);
      const ls=lines.filter(l=>l.ledger_id===g.id),inv=invoices.filter(i=>i.ledger_id===g.id);
      const c=calc(ls,types,g),st=stageOf(g,c,inv);
      const sales=ls.filter(l=>(SALES_CODES[ch.settle_model]||[]).includes(l.line_code)).reduce((s,l)=>s+(num(l.amount)||0),0);
      const consign=ch.settle_model==='위탁';
      out.target++;if(g.closed_at)out.closed++;
      if(consign)out.salesConsign+=sales;else out.salesBuy+=sales;
      if(g.settle_status==='확인')out.settledTotal+=num(g.settle_amount)||0;
      for(const k of ['sales','settle','invoice'])if(st[k]==='남음')out.remaining[k]++;
      if(g.handover_needed)out.handover.push({ledger:g,channel:ch,note:g.handover_note});
      const fee=ls.filter(l=>l.line_code==='FEE').reduce((s,l)=>s+(num(l.amount)||0),0);
      out.rows.push({ledger:g,channel:ch,group:consign?'위탁':'매입·사입',calc:c,stage:st,sales,
        feeRate:consign&&sales?Math.round(fee/sales*1000)/10:null,
        settleRate:!consign&&sales&&num(g.settle_amount)!==null?Math.round(num(g.settle_amount)/sales*1000)/10:null});
    }
    out.rows.sort((a,b)=>(a.group===b.group?0:a.group==='위탁'?-1:1)||(a.channel.sort_order||0)-(b.channel.sort_order||0));
    return out;
  }

  function lineChange(g,draft,model){
    const values={ledger_id:g.id,settle_model:model,line_code:draft.line_code,amount:num(draft.amount),
      item_name:String(draft.item_name||'').trim(),note:String(draft.note||'').trim(),store_id:draft.store_id||null};
    if(!draft.id)return ['kr_ledger_lines','insert',null,values,null];
    const before=draft._before||draft;const changed={};
    for(const k of ['line_code','amount','item_name','note','store_id'])if(values[k]!==(before[k]??(k==='store_id'||k==='amount'?null:'')))changed[k]=values[k];
    return ['kr_ledger_lines','update',{id:draft.id},changed,before];
  }

  const api={SALES_CODES,calc,closeProblems,errorText,stageOf,board,lineChange};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.KrLedgers=api;
})(typeof globalThis!=='undefined'?globalThis:this);
