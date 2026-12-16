// tools/tax-issuance-import-core.cjs
'use strict';
const digits=v=>String(v??'').replace(/\D/g,'');
const RESELLER_WORDS=['에이엘케이','리셀','STCR'];
function pickSharedCustomer(matches,item){
  const codes=matches.map(c=>c.code).sort().join(',');
  if(codes!=='STC,STCR')return null;
  const reseller=RESELLER_WORDS.some(w=>String(item||'').includes(w));
  return matches.find(c=>c.code===(reseller?'STCR':'STC'))||null;
}
function customerFor(customers,bizNo,item){
  const m=customers.filter(c=>digits(c.biz)&&digits(c.biz)===bizNo);
  if(m.length===1)return {customer:m[0]};
  if(m.length>1){const c=pickSharedCustomer(m,item);return c?{customer:c}:{ambiguous:true};}
  return {};
}
function buildImport({invoices=[],confirmations=[],customers=[],existing={},existingInvoices=[],supplierBizNo,now}){
  const haveInv=new Set([...(existing.approvalNumbers||[]),...existingInvoices.map(i=>i.approval_number)]),haveDoc=new Set(existing.docNumbers||[]);
  const report={added:{invoices:0,confirmations:0},byCustomer:{},skippedNotCustomer:0,skippedExisting:0,invalid:[],ambiguous:[],linkedConfirmations:0,skippedCanceled:0};
  const invOps=[],pcOps=[],known=[...existingInvoices];
  for(const r of invoices){
    if(r.type!=='매출')continue;
    const bizNo=digits(r.partnerRegNo),found=customerFor(customers,bizNo,r.item);
    if(found.ambiguous){report.ambiguous.push({id:r.id,bizNo});continue;}
    if(!found.customer){report.skippedNotCustomer++;continue;}
    const supply=Number(r.supply),tax=Number(r.tax),total=Number(r.total);
    if(![supply,tax,total].every(Number.isFinite)||supply+tax!==total){report.invalid.push({id:r.id,reason:'공급가액+세액≠합계'});continue;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(r.writeDate||'')||!/^\d{4}-\d{2}-\d{2}$/.test(r.issueDate||'')){report.invalid.push({id:r.id,reason:'날짜 형식'});continue;}
    if(haveInv.has(r.id)){report.skippedExisting++;continue;}
    const kind=String(r.kind||'');
    invOps.push({table:'tax_invoice_amounts',action:'insert',values:{approval_number:r.id,supplier_business_number:digits(supplierBizNo),buyer_business_number:bizNo,customer_id:found.customer.id,written_date:r.writeDate,issued_date:r.issueDate,record_kind:kind.includes('수정')?'correction':'original',currency:'KRW',supply_amount:supply,vat_amount:tax,gross_amount:total,
      evidence:{source:'clobe',tax_kind:kind.startsWith('영세')?'영세율':'일반',item:r.item||'',reason:r.reason||'',note:r.note||'',imported_at:now}}});
    haveInv.add(r.id);
    known.push({approval_number:r.id,customer_id:found.customer.id,gross_amount:total});
    report.added.invoices++;report.byCustomer[found.customer.code]=(report.byCustomer[found.customer.code]||0)+1;
  }
  for(const p of confirmations){
    if(String(p.status||'').includes('취소')){report.skippedCanceled++;continue;}
    const currency=String(p.currency||'KRW').toUpperCase();
    if(currency!=='KRW'){report.invalid.push({id:p.number,reason:`원화 아님(${currency})`});continue;}
    if(haveDoc.has(p.number)){report.skippedExisting++;continue;}
    const bizNo=digits(p.buyerRegNo),amountNum=Number(p.amount);
    const matches=customers.filter(c=>digits(c.biz)&&digits(c.biz)===bizNo);
    let found;
    if(matches.length>1){
      const withOne=matches.filter(c=>known.filter(k=>k.customer_id===c.id&&Number(k.gross_amount)===amountNum).length===1);
      found=withOne.length===1?{customer:withOne[0]}:{ambiguous:true};
    }else found=customerFor(customers,bizNo,'');
    if(found.ambiguous){report.ambiguous.push({id:p.number,bizNo});continue;}
    if(!found.customer){report.skippedNotCustomer++;continue;}
    const amount=Number(p.amount);
    if(!Number.isFinite(amount)||!/^\d{4}-\d{2}-\d{2}$/.test(p.date||'')){report.invalid.push({id:p.number,reason:'금액·날짜 형식'});continue;}
    const cands=known.filter(k=>k.customer_id===found.customer.id&&Number(k.gross_amount)===amount);
    const link=cands.length===1?cands[0].approval_number:null;
    if(link)report.linkedConfirmations++;
    haveDoc.add(p.number);
    pcOps.push({table:'purchase_confirmations',action:'insert',values:{doc_number:p.number,customer_id:found.customer.id,buyer_business_number:bizNo,issued_date:p.date,amount_krw:amount,qty_text:String(p.qty||''),tax_invoice_approval_number:link,
      evidence:{source:'utradehub',invoice_text:p.invoice||'',imported_at:now}}});
    report.added.confirmations++;
  }
  return {operations:[...invOps,...pcOps],report};
}
module.exports={buildImport,pickSharedCustomer,digits};
