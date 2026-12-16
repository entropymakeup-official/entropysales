#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const {buildImport}=require('./tax-issuance-import-core.cjs');
function arg(name){const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:undefined;}
function readJson(p){const v=JSON.parse(fs.readFileSync(p,'utf8'));return Array.isArray(v)?v:(Array.isArray(v?.rows)?v.rows:v);}
function main(){
  const invoicesArg=arg('invoices'),customersArg=arg('customers'),existingArg=arg('existing'),supplier=arg('supplier'),out=arg('out');
  if(!invoicesArg||!customersArg||!existingArg||!supplier||!out){
    console.error('사용법: --invoices a.json[,b.json] --customers c.json --existing e.json --supplier 사업자번호 --out ops.json [--confirmations pc.json]');
    process.exit(1);
  }
  const invoices=invoicesArg.split(',').flatMap(p=>readJson(p));
  const confirmations=arg('confirmations')?readJson(arg('confirmations')):[];
  const existing=JSON.parse(fs.readFileSync(existingArg,'utf8'));
  const result=buildImport({invoices,confirmations,customers:readJson(customersArg),existing:{approvalNumbers:existing.approvalNumbers||[],docNumbers:existing.docNumbers||[]},existingInvoices:existing.invoices||[],supplierBizNo:supplier,now:new Date().toISOString()});
  fs.writeFileSync(out,JSON.stringify(result,null,1));
  const r=result.report;
  console.log(`새 계산서 ${r.added.invoices}건 · 새 구매확인서 ${r.added.confirmations}건(계산서 연결 ${r.linkedConfirmations}) · 이미 있음 ${r.skippedExisting} · 해외영업 거래처 아님 ${r.skippedNotCustomer} · 취소 제외 ${r.skippedCanceled} · 연결 보류 ${r.ambiguous.length} · 오류 ${r.invalid.length}`);
  console.log(JSON.stringify(r,null,1));
}
try{main();}catch(e){console.error('입력 파일을 확인해야 합니다: '+e.message);process.exit(1);}
