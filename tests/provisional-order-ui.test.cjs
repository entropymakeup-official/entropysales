const test=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./helpers/approvals.cjs');const A=require('../invoice-amounts.js');
const E=require('../request-editor.js');const M=require('../dashboard-model.js');const C=require('../consignment-settlement.js');

// 가발주(Provisional): 확정 전 주문이라 매출·미수 집계에서 빼고 따로 표시한다.
const invoices=[
 {id:'open',no:'O-1',customer:'Demo',mgr:'M',order_date:'2026-12-01',status:'Ordered',ship_status:'준비중',foc:0},
 {id:'prov',no:'V-1',customer:'Demo',mgr:'M',order_date:'2026-12-02',status:'Provisional',ship_status:'준비중',foc:0},
 {id:'gone',no:'X-1',customer:'Demo',mgr:'M',order_date:'2026-12-03',status:'Cancelled',ship_status:'준비중',foc:0}];
const items=[
 {id:'1',invoice_id:'open',name:'Paid item',sales_type:'Paid',qty:2,price:50},
 {id:'2',invoice_id:'prov',name:'Paid item',sales_type:'Paid',qty:10,price:100},
 {id:'3',invoice_id:'prov',name:'Free item',sales_type:'FOC',qty:1,price:30},
 {id:'4',invoice_id:'gone',name:'Paid item',sales_type:'Paid',qty:1,price:7}];
const customers=[{id:'c',name:'Demo',tax:'영세'}];
const year={start:'2026-01-01',end:'2026-12-31'};

test('dashboard revenue leaves provisional orders out and reports them separately',()=>{
 const s=M.summarizeSupply(invoices,items,year,customers);
 assert.equal(s.recordedRevenue,100);
 assert.equal(s.foc,0);
 assert.equal(s.cancelledCount,1);
 assert.equal(s.provisionalCount,1);
 assert.equal(s.provisionalRevenue,1000);
 assert.deepEqual(s.rows.map(r=>r.invoice.no),['O-1']);
 const tax=M.summarizeTax(invoices,items,year,customers,[]);
 assert.equal(tax.taxRows.reduce((a,r)=>a+r.amt,0),100);
});

test('consignment order totals skip provisional orders',()=>{
 const totals=C.orderTotals(invoices,items,i=>A.amount(i));
 assert.deepEqual([...totals],[['Demo|2026-12-01',100]]);
});

function fixture(){
 const h=harness();h.ctx.invoiceSheetStatus.refresh=()=>{};Object.assign(h.ctx,{InvoiceAmounts:A,SALES_TYPES:['Paid','FOC','Sample'],MGRS:['Tester'],stBadge:s=>s,statusBadge:s=>s,shipBadge:s=>s,shipModeBadge:()=>'',_invFileCache:{},_invoiceStatusPending:new Set(),invoiceAmounts:{open(){}},updateInvFileIcon(){},loadInvFileIcons(){},loadInvDocs(){},renderDriveDocs(){}});
 h.ctx._invoices=invoices.map(v=>({...v}));h.ctx._items=items.map(i=>({...i}));
 h.load('fmt','fmtExact','fmtN','itemsByType','itemsQtyByType','verificationMarkup','payStatusLabel','payFilterMatch','invoicePaymentMarkup');
 h.ctx.itemsRev=list=>list.filter(i=>i.sales_type==='Paid').reduce((a,i)=>a+A.amount(i),0);
 return h;
}

test('provisional orders show a 가발주 badge, not 미입금',()=>{
 const h=fixture();
 const html=h.ctx.invoicePaymentMarkup(h.ctx._invoices[1],1000);
 assert.match(html,/가발주/);assert.doesNotMatch(html,/미입금|입금완료/);
 assert.equal(h.ctx.payStatusLabel('Provisional'),'가발주');
 assert.equal(h.ctx.payStatusLabel('Ordered'),'미입금');
});

test('payment filter keeps provisional orders out of 미입금',()=>{
 const h=fixture();h.load('filterInv');h.ctx.filterInv();
 const pick=v=>{h.element('fi-pay').value=v;h.ctx.filterInv();return h.ctx.window._inv_filtered.map(x=>x.no);};
 assert.deepEqual(pick('미입금'),['O-1','X-1']);
 assert.deepEqual(pick('가발주'),['V-1']);
 assert.deepEqual(pick(''),['O-1','V-1','X-1']);
});

test('product sales leave out provisional order lines',()=>{
 const h=fixture();h.ctx._items.forEach(i=>{i.barcode='880';});h.load('pdBase','pdSales');
 const s=h.ctx.pdSales('880');
 assert.equal(s.rev,107);assert.equal(s.focQty,0);assert.equal(s.lines,2);
});

test('request editor blocks dates or shipping on a provisional order',()=>{
 const inv={id:'i',no:'INV',status:'Ordered',pay_date:null,ship_status:'준비중',ship_date:null};
 const draft=E.prepareInvoice(inv,[]);draft.operations[0].values.status='Provisional';
 assert.equal(E.provisionalProblem(draft),'');
 draft.operations[0].values.pay_date='2026-12-07';
 assert.match(E.provisionalProblem(draft),/가발주/);
 const shipped=E.prepareInvoice({...inv,status:'Provisional'},[]);shipped.operations[0].values.ship_status='출고완료';
 assert.match(E.provisionalProblem(shipped),/가발주/);
 const confirmed=E.prepareInvoice({...inv,status:'Provisional'},[]);confirmed.operations[0].values.status='Ordered';confirmed.operations[0].values.pay_date='2026-12-07';
 assert.equal(E.provisionalProblem(confirmed),'');
});
