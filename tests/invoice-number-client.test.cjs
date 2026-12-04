const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./helpers/approvals.cjs');

test('genInvNo proposes [code]-[yyyymmdd]-[NN] from the smallest free NN and ignores old-shape numbers',()=>{
 const h=harness();h.load('genInvNo');
 h.ctx._invoices=[{no:'AB_20261206'},{no:'AB_20261206_2'},{no:'INV_20261206_217'},{no:'AB-CD-20261207-01'}];
 assert.equal(h.ctx.genInvNo('AB-CD','2026-12-06'),'AB-CD-20261206-01');
 assert.equal(h.ctx.genInvNo('AB-CD','2026-12-07'),'AB-CD-20261207-02');
 assert.equal(h.ctx.genInvNo('AB-CD','2026-12-07',['AB-CD-20261207-02']),'AB-CD-20261207-03','same-batch numbers count');
 h.ctx._invoices=Array.from({length:99},(_,i)=>({no:'AB-CD-20261208-'+String(i+1).padStart(2,'0')}));
 assert.equal(h.ctx.genInvNo('AB-CD','2026-12-08'),'AB-CD-20261208-100');
});

test('customer code must be [country 2]-[abbr 2~4] unless it is the unchanged existing code',async()=>{
 const h=harness();h.load('saveCust','custCodeValid','custRetailChanges','renderCustRetailEditor');
 h.ctx.CustomerPrices=require('../customer-prices.js');h.ctx._customerRetailPrices=[];h.ctx.fmt=String;
 const ok=['JP-ABC','GL-XY','ME-QR','UK-MN','KR-DE'],bad=['ABC','jp-abc','JP-S','JP-ABCDE','J-ABC','JP_ABC',''];
 for(const v of ok)assert.ok(h.ctx.custCodeValid(v),v);for(const v of bad)assert.ok(!h.ctx.custCodeValid(v),v);
 h.element('c-name').value='Synthetic';h.element('c-code').value='stc';
 await h.ctx.saveCust();assert.equal(h.calls.length,0);assert.match(h.notices.at(-1),/JP-ABC/);
 h.element('c-code').value='jp-abc';await h.ctx.saveCust();
 assert.equal(h.calls[0].args.p_operations[0].values.code,'JP-ABC','input is upper-cased');
 h.ctx._editCust={id:'x',name:'Synthetic',code:'OLD'};h.ctx.renderCustRetailEditor('x');h.element('c-code').value='OLD';h.element('c-supply-rate').value='';
 const before=h.calls.length;await h.ctx.saveCust();assert.equal(h.calls.length,before+1,'unchanged legacy code stays editable');
});

test('manual invoice modal proposes the new shape once customer and date are known',()=>{
 const h=harness();h.load('genInvNo','refreshNewInvNo');
 h.ctx.custByName=n=>n==='Synthetic'?{code:'JP-ABC'}:null;h.ctx._invoices=[];
 h.element('inv-cust-ro').value='Synthetic';h.element('inv-odate').value='2026-12-06';
 h.ctx.refreshNewInvNo();assert.equal(h.element('inv-no').value,'JP-ABC-20261206-01');
 h.element('inv-cust-ro').value='';h.ctx.refreshNewInvNo();assert.equal(h.element('inv-no').value,'');
 h.element('inv-cust-ro').value='Synthetic';h.ctx._editInv={id:'e'};h.element('inv-no').value='KEEP_1';h.ctx.refreshNewInvNo();
 assert.equal(h.element('inv-no').value,'KEEP_1','editing never changes the number');
});
