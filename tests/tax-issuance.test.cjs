const {test}=require('node:test');const assert=require('node:assert/strict');
const TaxIssuance=require('../tax-issuance.js');
const rows=[{month:'2026-01',customer:'가짜A',custId:'c-a',supplyAmt:1000},{month:'2026-02',customer:'가짜A',custId:'c-a',supplyAmt:500},{month:'2026-01',customer:'미연결',custId:null,supplyAmt:9}];
const inv=(o)=>({approval_number:'T1',customer_id:'c-a',written_date:'2026-01-31',issued_date:'2026-02-01',record_kind:'original',supply_amount:1000,vat_amount:0,gross_amount:1000,evidence:{tax_kind:'영세율'},...o});
test('작성월·거래처로 줄에 붙이고 차이 계산', ()=>{
 const r=TaxIssuance.attach(rows,[inv(),inv({approval_number:'T2',written_date:'2026-01-15',supply_amount:-100,vat_amount:0,gross_amount:-100,record_kind:'correction'})],[{doc_number:'P1',tax_invoice_approval_number:'T1'}]);
 const jan=r.rows[0].issued;
 assert.equal(jan.count,2);assert.equal(jan.supply,900);assert.equal(jan.diff,100);
 assert.deepEqual(jan.list.map(x=>[x.approval_number,x.kind,x.taxKind,x.confirmations]),[['T1','original','영세율',['P1']],['T2','correction','영세율',[]]]);
 assert.equal(r.rows[1].issued.count,0);assert.equal(r.rows[1].issued.diff,null);
 assert.equal(r.rows[2].issued.count,0);
 assert.deepEqual(r.totals,{count:2,gross:900});
});
test('줄이 없는 계산서는 unmatched', ()=>{
 const r=TaxIssuance.attach(rows,[inv({approval_number:'T3',written_date:'2026-03-31'}),inv({approval_number:'T4',customer_id:'c-z'})],[]);
 assert.deepEqual(r.unmatched.map(u=>[u.approval_number,u.month]),[['T3','2026-03'],['T4','2026-01']]);
 assert.deepEqual(r.totals,{count:0,gross:0});
});
test('입력이 비어도 동작', ()=>{
 const r=TaxIssuance.attach(rows,null,null);assert.equal(r.rows.length,3);assert.deepEqual(r.unmatched,[]);
});
test('거래처 없는 계산서는 연결 안 된 목록에 월 빈 값으로', ()=>{
 const r=TaxIssuance.attach(rows,[inv({approval_number:'T5',customer_id:null,written_date:'2026-01-20',supply_amount:700,vat_amount:0,gross_amount:700})],[]);
 assert.deepEqual(r.unmatched.map(u=>[u.approval_number,u.customer_id,u.month,u.written_date,u.gross]),[['T5',null,'','2026-01-20',700]]);
 assert.deepEqual(r.totals,{count:0,gross:0});
 assert.equal(r.rows[0].issued.count,0);
});
