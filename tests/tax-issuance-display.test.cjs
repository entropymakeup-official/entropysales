const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

// tax-period-filter.test.cjs 와 같은 방식: app.js 의 세금 화면 함수만 잘라 가짜 DOM 에서 실행한다.
function setup({ledger,confirmations,customers,status}={}){
  const nodes=Object.fromEntries(['content','topbar-actions','tax-kpis','tax-content','tax-issued-kpi','tax-unmatched','ft-y','ft-m','ft-st','ft-tax'].map(id=>[id,{innerHTML:'',textContent:'',value:''}]));
  const invoices=[{id:'j',no:'JAN',customer:'Zero',order_date:'2026-01-05'}];
  const items=[{invoice_id:'j',sales_type:'Paid',qty:1,price:1000}];
  const custs=customers||[{id:'c-a',name:'Zero',mgr:'Raye',tax:'영세'}];
  const context={
    _invoices:invoices,_items:items,_customers:custs,DashboardModel:require('../dashboard-model.js'),TaxIssuance:require('../tax-issuance.js'),
    esc:s=>String(s??''),_taxRecords:[],
    _taxLedgerState:{status:status||'ready',rows:ledger||[]},_purchaseConfirmations:confirmations===undefined?[]:confirmations,
    document:{getElementById:id=>nodes[id]||null},window:{},
    today:()=> '2026-09-12',TAX_ST:['발행예정','발행완료','취소'],
    custByName:name=>custs.find(c=>c.name===name),
    getInvItems:id=>items.filter(i=>i.invoice_id===id),
    itemsRev:xs=>xs.filter(i=>i.sales_type==='Paid').reduce((sum,i)=>sum+i.qty*i.price,0),
    fmt:value=>'₩'+Number(value).toLocaleString('en-US')
  };
  vm.createContext(context);
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const start=app.indexOf('function renderTax(){');
  const end=app.indexOf('\nasync function updTaxSt2',start);
  vm.runInContext(app.slice(start,end),context);
  return {context,nodes};
}
const led=(o={})=>({approval_number:'AP-0001',customer_id:'c-a',written_date:'2026-01-20',issued_date:'2026-01-21',record_kind:'original',supply_amount:900,vat_amount:0,gross_amount:900,evidence:{tax_kind:'영세'},...o});

test('issued tax invoice and its purchase confirmation show on the matching customer-month row with a difference badge',()=>{
  const {context,nodes}=setup({ledger:[led(),led({approval_number:'AP-0002',written_date:'2026-03-02'})],confirmations:[{doc_number:'PC-0001',tax_invoice_approval_number:'AP-0001'}]});
  context.renderTax();
  const html=nodes['tax-content'].innerHTML;
  assert.match(html,/AP-0001/);
  assert.match(html,/발행 확인\(계산서 1건\)/);
  assert.match(html,/차이 ₩100/);
  assert.match(html,/PC-0001/);
  assert.match(nodes['tax-issued-kpi'].textContent,/계산서 확인 1건/);
  assert.match(nodes['tax-unmatched'].innerHTML,/AP-0002/);
  assert.doesNotMatch(nodes['tax-unmatched'].innerHTML,/AP-0001/);
});

test('unmatched invoices without a customer or date stay visible even when a year filter is active',()=>{
  const {context,nodes}=setup({ledger:[led({approval_number:'AP-0009',customer_id:null,written_date:null})]});
  context.renderTax();
  assert.equal(nodes['ft-y'].value,'2026');
  assert.match(nodes['tax-unmatched'].innerHTML,/AP-0009/);
});

test('failed purchase confirmation read still renders the page and tells the user',()=>{
  const {context,nodes}=setup({ledger:[led()],confirmations:null});
  context.renderTax();
  assert.match(nodes['tax-issued-kpi'].textContent,/발급내역을 읽지 못했어요/);
  assert.match(nodes['tax-content'].innerHTML,/2026-01/);
  assert.match(nodes['tax-content'].innerHTML,/AP-0001/);
});

test('ledger read error shows the failure notice, not 0건',()=>{
  const {context,nodes}=setup({ledger:[],status:'error'});
  context.renderTax();
  assert.match(nodes['tax-issued-kpi'].textContent,/발급내역을 읽지 못했어요/);
  assert.doesNotMatch(nodes['tax-issued-kpi'].textContent,/0건/);
});

test('ledger still loading shows the loading notice',()=>{
  for(const status of ['loading','idle']){
    const {context,nodes}=setup({ledger:[],status});
    context.renderTax();
    assert.match(nodes['tax-issued-kpi'].textContent,/발급내역을 불러오는 중이에요/);
    assert.doesNotMatch(nodes['tax-issued-kpi'].textContent,/읽지 못했어요/);
  }
});

test('app.js loads purchase_confirmations and index.html loads tax-issuance.js after tax-ledger.js',()=>{
  const app=fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  assert.match(app,/from\('purchase_confirmations'\)\.select\('doc_number,customer_id,issued_date,amount_krw,qty_text,tax_invoice_approval_number'\)/);
  assert.match(app,/_purchaseConfirmations=pcs&&!pcs\.error\?\(pcs\.data\|\|\[\]\):null/);
  assert.ok(html.indexOf('tax-ledger.js')<html.indexOf('<script src="tax-issuance.js?v=20261127-tax-issuance-1"></script>'));
});
