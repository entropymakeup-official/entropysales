// tax-issuance.js
(function(root){
  'use strict';
  const num=v=>Number(v)||0;
  function attach(taxRows,issued,confirmations){
    const pcBy=new Map();
    for(const p of confirmations||[]){if(!p?.tax_invoice_approval_number)continue;const k=p.tax_invoice_approval_number;if(!pcBy.has(k))pcBy.set(k,[]);pcBy.get(k).push(p.doc_number);}
    const byKey=new Map(),orphans=[];
    for(const t of issued||[]){
      if(!t)continue;
      if(!t.customer_id||typeof t.written_date!=='string'){orphans.push({approval_number:t.approval_number,customer_id:t.customer_id||null,month:'',written_date:typeof t.written_date==='string'?t.written_date:'',gross:num(t.gross_amount),taxKind:t.evidence?.tax_kind||'',confirmations:pcBy.get(t.approval_number)||[]});continue;}
      const key=t.customer_id+'|'+t.written_date.slice(0,7);
      if(!byKey.has(key))byKey.set(key,[]);
      byKey.get(key).push({approval_number:t.approval_number,written_date:t.written_date,issued_date:t.issued_date,kind:t.record_kind,taxKind:t.evidence?.tax_kind||'',
        supply:num(t.supply_amount),vat:num(t.vat_amount),gross:num(t.gross_amount),confirmations:pcBy.get(t.approval_number)||[]});
    }
    const used=new Set(),totals={count:0,gross:0};
    const rows=(taxRows||[]).map(r=>{
      const key=r.custId?r.custId+'|'+r.month:null,list=key&&byKey.get(key)||[];
      if(key&&list.length)used.add(key);
      const supply=list.reduce((a,x)=>a+x.supply,0),gross=list.reduce((a,x)=>a+x.gross,0);
      totals.count+=list.length;totals.gross+=gross;
      return {...r,issued:{list:[...list].sort((a,b)=>b.written_date.localeCompare(a.written_date)||String(a.approval_number).localeCompare(String(b.approval_number))),supply,gross,count:list.length,diff:list.length?num(r.supplyAmt)-supply:null}};
    });
    const unmatched=[...orphans];
    for(const [key,list] of byKey){if(used.has(key))continue;const [customer_id,month]=key.split('|');for(const x of list)unmatched.push({approval_number:x.approval_number,customer_id,month,written_date:x.written_date,gross:x.gross,taxKind:x.taxKind,confirmations:x.confirmations});}
    unmatched.sort((a,b)=>b.written_date.localeCompare(a.written_date)||String(a.approval_number).localeCompare(String(b.approval_number)));
    return {rows,unmatched,totals};
  }
  const api={attach};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TaxIssuance=api;
})(typeof globalThis!=='undefined'?globalThis:this);
