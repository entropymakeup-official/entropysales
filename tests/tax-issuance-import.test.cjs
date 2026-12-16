const {test}=require('node:test');const assert=require('node:assert/strict');
const {buildImport,pickSharedCustomer}=require('../tools/tax-issuance-import-core.cjs');
const {execFileSync}=require('node:child_process');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const customers=[{id:'c-a',code:'AA',name:'가짜거래처A',biz:'100-00-00001'},{id:'c-s',code:'STC',name:'가짜S',biz:'2222222222'},{id:'c-r',code:'STCR',name:'가짜S(리셀러)',biz:'2222222222'},{id:'c-x',code:'XX',name:'가짜X',biz:'3333333333'},{id:'c-y',code:'YY',name:'가짜Y',biz:'3333333333'}];
const row=(o)=>({id:'20260131-1',type:'매출',issueDate:'2026-02-01',writeDate:'2026-01-31',partner:'p',partnerRegNo:'1000000001',item:'가짜_1월',supply:1000,tax:0,total:1000,kind:'영세율',reason:'',note:'',...o});
const base={customers,existing:{approvalNumbers:[],docNumbers:[]},supplierBizNo:'9990000000',now:'2026-11-27T00:00:00Z',confirmations:[]};
test('매출만, 거래처 사업자번호로 연결', ()=>{
 const r=buildImport({...base,invoices:[row(),row({id:'b',type:'매입'}),row({id:'c',partnerRegNo:'4444444444'})]});
 assert.equal(r.operations.length,1);
 const v=r.operations[0].values;
 assert.deepEqual([r.operations[0].table,r.operations[0].action,v.approval_number,v.customer_id,v.buyer_business_number,v.record_kind,v.currency,v.supply_amount,v.vat_amount,v.gross_amount,v.written_date,v.issued_date,v.supplier_business_number],
  ['tax_invoice_amounts','insert','20260131-1','c-a','1000000001','original','KRW',1000,0,1000,'2026-01-31','2026-02-01','9990000000']);
 assert.deepEqual(v.evidence,{source:'clobe',tax_kind:'영세율',item:'가짜_1월',reason:'',note:'',imported_at:'2026-11-27T00:00:00Z'});
 assert.equal(r.report.skippedNotCustomer,1);assert.deepEqual(r.report.byCustomer,{AA:1});
});
test('수정 계산서는 correction, 일반(수정)은 tax_kind 일반', ()=>{
 const r=buildImport({...base,invoices:[row({kind:'일반(수정)',supply:-100,tax:-10,total:-110})]});
 assert.equal(r.operations[0].values.record_kind,'correction');assert.equal(r.operations[0].values.evidence.tax_kind,'일반');
});
test('같은 사업자번호 STC/STCR는 품목명으로', ()=>{
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜 에이엘케이_4월').code,'STCR');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜 리셀 3월').code,'STCR');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='2222222222'),'가짜_10월 발주').code,'STC');
 assert.equal(pickSharedCustomer(customers.filter(c=>c.biz==='3333333333'),'아무거나'),null);
 const r=buildImport({...base,invoices:[row({id:'s',partnerRegNo:'2222222222'}),row({id:'y',partnerRegNo:'3333333333'})]});
 assert.deepEqual(r.operations.map(o=>o.values.customer_id),['c-s']);assert.deepEqual(r.report.ambiguous,[{id:'y',bizNo:'3333333333'}]);
});
test('이미 있는 승인번호 제외, 금액 합 불일치는 invalid', ()=>{
 const r=buildImport({...base,existing:{approvalNumbers:['20260131-1'],docNumbers:[]},invoices:[row(),row({id:'z',total:999})]});
 assert.equal(r.operations.length,0);assert.equal(r.report.skippedExisting,1);assert.deepEqual(r.report.invalid,[{id:'z',reason:'공급가액+세액≠합계'}]);
});
test('구매확인서: 거래처 연결, 금액이 유일하게 같은 계산서에 연결', ()=>{
 const pc={number:'PKT-1',date:'2026-01-20',buyer:'b',buyerRegNo:'1000000001',amount:1000,qty:'10 EA',invoice:'매출 2026-02-01 발급 1,000원',side:'수신(공급자)'};
 const r=buildImport({...base,invoices:[row()],confirmations:[pc,{...pc,number:'PKT-2',buyerRegNo:'4444444444'}]});
 const p=r.operations.find(o=>o.table==='purchase_confirmations').values;
 assert.deepEqual([p.doc_number,p.customer_id,p.buyer_business_number,p.issued_date,p.amount_krw,p.qty_text,p.tax_invoice_approval_number],['PKT-1','c-a','1000000001','2026-01-20',1000,'10 EA','20260131-1']);
 assert.deepEqual(p.evidence,{source:'utradehub',invoice_text:'매출 2026-02-01 발급 1,000원',imported_at:'2026-11-27T00:00:00Z'});
 assert.equal(r.report.linkedConfirmations,1);assert.equal(r.report.added.confirmations,1);
 // 같은 금액 계산서가 둘이면 연결하지 않음
 const r2=buildImport({...base,invoices:[row(),row({id:'20260131-2'})],confirmations:[pc]});
 assert.equal(r2.operations.find(o=>o.table==='purchase_confirmations').values.tax_invoice_approval_number,null);
 // 계산서가 DB에 이미 있어도 연결 후보로 쓴다
 const r3=buildImport({...base,existing:{approvalNumbers:['20260131-1'],docNumbers:[]},existingInvoices:[{approval_number:'20260131-1',customer_id:'c-a',gross_amount:1000}],invoices:[row()],confirmations:[pc]});
 assert.equal(r3.operations[0].values.tax_invoice_approval_number,'20260131-1');
});
test('계산서 op가 구매확인서 op보다 먼저', ()=>{
 const pc={number:'PKT-1',date:'2026-01-20',buyer:'b',buyerRegNo:'1000000001',amount:1000,qty:'',invoice:'',side:''};
 const r=buildImport({...base,invoices:[row()],confirmations:[pc]});
 assert.deepEqual(r.operations.map(o=>o.table),['tax_invoice_amounts','purchase_confirmations']);
});
test('CLI: 파일을 읽어 ops 파일과 보고를 쓴다', ()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tii-'));
 const w=(n,v)=>{const p=path.join(dir,n);fs.writeFileSync(p,JSON.stringify(v));return p;};
 const inv=w('inv.json',[row()]),inv2=w('inv2.json',[row({id:'20251231-1',writeDate:'2025-12-31',issueDate:'2026-01-02'})]);
 const cus=w('cus.json',customers),ex=w('ex.json',{approvalNumbers:[],docNumbers:[],invoices:[]}),out=path.join(dir,'ops.json');
 const stdout=execFileSync(process.execPath,[path.join(__dirname,'../tools/tax-issuance-import.cjs'),'--invoices',inv+','+inv2,'--customers',cus,'--existing',ex,'--supplier','000-00-00000','--out',out],{encoding:'utf8'});
 const saved=JSON.parse(fs.readFileSync(out,'utf8'));
 assert.equal(saved.operations.length,2);assert.equal(saved.operations[0].values.supplier_business_number,'0000000000');
 assert.match(stdout,/새 계산서 2건/);
});
test('CLI: 필수 인자가 없으면 종료 코드 1', ()=>{
 assert.throws(()=>execFileSync(process.execPath,[path.join(__dirname,'../tools/tax-issuance-import.cjs')],{stdio:'pipe'}),e=>e.status===1);
});
test('DB에만 있는 계산서(existingInvoices)도 건너뛴다', ()=>{
 const r=buildImport({...base,existingInvoices:[{approval_number:'20260131-1',customer_id:'c-a',gross_amount:1000}],invoices:[row()]});
 assert.equal(r.operations.length,0);assert.equal(r.report.skippedExisting,1);assert.equal(r.report.added.invoices,0);
});
test('같은 입력 안의 중복 계산서·구매확인서는 한 번만 낸다', ()=>{
 const pc={number:'PKT-1',date:'2026-01-20',buyerRegNo:'1000000001',amount:1000,qty:'10 EA',invoice:''};
 const r=buildImport({...base,invoices:[row(),row()],confirmations:[pc,pc]});
 assert.equal(r.operations.filter(o=>o.table==='tax_invoice_amounts').length,1);
 assert.equal(r.operations.filter(o=>o.table==='purchase_confirmations').length,1);
 assert.equal(r.report.skippedExisting,2);
 // 중복이 후보 목록에 두 번 들어가 연결이 막히지 않는다
 assert.equal(r.operations.find(o=>o.table==='purchase_confirmations').values.tax_invoice_approval_number,'20260131-1');
});
test('STC/STCR 공유 사업자번호 구매확인서는 금액이 유일하게 맞는 거래처로, 아니면 ambiguous', ()=>{
 const pc={number:'PKT-9',date:'2026-01-20',buyerRegNo:'2222222222',amount:5000,qty:'1 EA',invoice:''};
 const inv=o=>row({partnerRegNo:'2222222222',item:'가짜_일반',supply:5000,total:5000,...o});
 // STCR 계산서만 5000원
 const r=buildImport({...base,existingInvoices:[{approval_number:'X-1',customer_id:'c-r',gross_amount:5000},{approval_number:'X-2',customer_id:'c-s',gross_amount:7000}],confirmations:[pc]});
 assert.equal(r.operations[0].values.customer_id,'c-r');assert.equal(r.operations[0].values.tax_invoice_approval_number,'X-1');
 // 이번 입력에서 내보내는 계산서도 후보
 const r2=buildImport({...base,invoices:[inv({id:'N-1',item:'가짜 리셀'})],confirmations:[pc]});
 assert.equal(r2.operations.find(o=>o.table==='purchase_confirmations').values.customer_id,'c-r');
 // 양쪽 모두 같은 금액이면 ambiguous, 방출 안 함
 const r3=buildImport({...base,existingInvoices:[{approval_number:'X-1',customer_id:'c-r',gross_amount:5000},{approval_number:'X-2',customer_id:'c-s',gross_amount:5000}],confirmations:[pc]});
 assert.equal(r3.operations.length,0);assert.deepEqual(r3.report.ambiguous,[{id:'PKT-9',bizNo:'2222222222'}]);
 // 어느 쪽에도 없으면 ambiguous
 const r4=buildImport({...base,confirmations:[pc]});
 assert.equal(r4.operations.length,0);assert.equal(r4.report.ambiguous.length,1);
});
test('취소통보 구매확인서는 넣지 않고, 같은 번호의 살아 있는 건을 막지 않는다', ()=>{
 const pc={number:'PKT-C',date:'2026-01-20',buyerRegNo:'1000000001',amount:1000,qty:'10 EA',invoice:'',currency:'KRW'};
 const r=buildImport({...base,confirmations:[{...pc,status:'취소통보'},{...pc,status:'수신'}]});
 assert.equal(r.operations.length,1);assert.equal(r.report.skippedCanceled,1);
 const r2=buildImport({...base,confirmations:[{...pc,number:'PKT-D',status:'취소통보'}]});
 assert.equal(r2.operations.length,0);assert.equal(r2.report.skippedCanceled,1);assert.equal(r2.report.added.confirmations,0);
});
test('원화가 아닌 구매확인서는 amount_krw로 넣지 않고 오류로 보고한다', ()=>{
 const pc={number:'PKT-U',date:'2025-10-01',buyerRegNo:'1000000001',amount:2304,qty:'390 EA',invoice:'',status:'수신',currency:'USD'};
 const r=buildImport({...base,confirmations:[pc]});
 assert.equal(r.operations.length,0);assert.deepEqual(r.report.invalid,[{id:'PKT-U',reason:'원화 아님(USD)'}]);
 // 통화 칸이 없으면 기존처럼 원화로 본다
 const r2=buildImport({...base,confirmations:[{...pc,number:'PKT-K',currency:undefined}]});
 assert.equal(r2.operations.length,1);
});
