const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {harness,code,source}=require('./helpers/approvals.cjs');
const cutoffLine=source.match(/const RAW_HISTORY_PRICE_CUTOFF='[0-9-]+';/)[0];
const MGR_HELPERS=['rawKnownManagers','rawUploadManagerIssue'];

// --- upload parsing: optional manager column ---
const row=(patch={},index=1)=>Object.defineProperty({'바코드':'00123','발주일':'2025-10-13','수량':10,'단가':3000,'유형':'Paid',...patch},'__rowNum__',{value:index});
function upload(rows){
 const nodes={'raw-upload-cust':{value:'Test'},'raw-upload-errors':{innerHTML:'',hidden:true}};
 const c={window:{},_savingRawUpload:false,_customers:[{id:'t',name:'Test',supply_rate:30,mgr:'MgrA'}],_invoices:[{mgr:'MgrB'}],_products:[{barcode:'00123',name:'Product A',price:10000}],_customerRetailPrices:[],
  CustomerPrices:require('../customer-prices.js'),InvoiceAmounts:require('../invoice-amounts.js'),document:{getElementById:id=>nodes[id]||null},toast(){},om(){},esc:s=>String(s??''),
  FileReader:class{readAsBinaryString(){this.onload({target:{result:'x'}});}},XLSX:{read:()=>({SheetNames:['S'],Sheets:{S:{}}}),utils:{sheet_to_json:()=>rows}}};
 vm.createContext(c);vm.runInContext(cutoffLine,c);
 vm.runInContext(source.slice(source.indexOf('function handleRawUpload(input)'),source.indexOf('function discardRawUpload')),c);
 for(const name of ['isShipModeHeader','customerSupplyPrice',...MGR_HELPERS])vm.runInContext(code(name),c);
 c._showRawPreviewModal=()=>{};c.handleRawUpload({files:[{}],value:'f'});return {c,errors:nodes['raw-upload-errors']};
}
test('a past-order manager column is kept when the name is already used in the dashboard',()=>{
 const {c,errors}=upload([row({'담당자':'MgrB'}),row({'담당자':'MgrB','바코드':'00123'},2)]);
 assert.equal(errors.hidden,true);
 assert.equal(c.window._rawUploadData[0].mgr,'MgrB');
});
test('no manager column leaves the order manager empty (the customer manager is used on submit)',()=>{
 const {c}=upload([row()]);
 assert.equal(c.window._rawUploadData[0].mgr,'');
});
test('an unknown manager name is rejected',()=>{
 const {c,errors}=upload([row({'담당자':'Mgrb'})]);
 assert.equal(c.window._rawUploadData,undefined);
 assert.match(errors.innerHTML,/기존 주문·거래처에 없는 이름/);
});
test('a different manager is refused on or after the cutoff, but the customer manager is fine',()=>{
 const late=upload([row({'발주일':'2026-09-01','담당자':'MgrB'})]);
 assert.equal(late.c.window._rawUploadData,undefined);
 assert.match(late.errors.innerHTML,/과거 기록에만/);
 const same=upload([row({'발주일':'2026-11-02','담당자':'MgrA'})]);
 assert.equal(same.c.window._rawUploadData[0].mgr,'MgrA');
});
test('two managers in the same order are rejected',()=>{
 const {c,errors}=upload([row({'담당자':'MgrB'}),row({'담당자':'MgrA'},2)]);
 assert.equal(c.window._rawUploadData,undefined);
 assert.match(errors.innerHTML,/담당자가 다릅니다/);
});

// --- submission: manager and Drive evidence ---
const group=(orderDate,extra={})=>({customer:'Demo',orderDate,mgr:'',notes:[],items:[{name:'Product A',barcode:'1',qty:10,price:3000,salesType:'Paid',_priceAlert:false,_excelPrice:3000,_calcPrice:3000}],...extra});
const DOC={type:'입금증빙',name:'bank.csv',drive_file_id:'abc',resource_key:null};
function submitter(groups,docs=[]){
 const h=harness({reason:'증빙 대조'});vm.runInContext(cutoffLine,h.ctx);
 h.load('genInvNo','rawHistoryPriceEligible','rawHistoryPriceReasonPrefix',...MGR_HELPERS,'confirmRawUpload','renderRawUploadStatus');
 h.ctx._invoices.push({mgr:'MgrB'});h.ctx.readNewDocs=()=>docs;
 h.ctx.window._rawUploadData=groups;h.ctx.window._rawKeepExcelPrice=false;return h;
}
test('the file manager and single-order Drive evidence go into the change request',async()=>{
 const h=submitter([group('2025-10-13',{mgr:'MgrB'})],[DOC]);
 await h.ctx.confirmRawUpload();
 assert.equal(h.calls.length,1);
 const op=h.calls[0].args.p_operations[0];
 assert.equal(op.invoice.mgr,'MgrB');
 assert.deepEqual(op.documents,[DOC]);
});
test('without a file manager the customer manager is used and no documents key is sent',async()=>{
 const h=submitter([group('2025-10-13')]);
 await h.ctx.confirmRawUpload();
 const op=h.calls[0].args.p_operations[0];
 assert.equal(op.invoice.mgr,'M');
 assert.equal('documents' in op,false);
});
test('Drive evidence with several orders, or a tampered manager, is never submitted',async()=>{
 const many=submitter([group('2025-10-13'),group('2025-10-14')],[DOC]);
 await many.ctx.confirmRawUpload();
 assert.equal(many.calls.length,0);
 assert.match(many.notices.at(-1),/주문 1건짜리/);
 const late=submitter([group('2026-10-13',{mgr:'MgrB'})]);
 await late.ctx.confirmRawUpload();
 assert.equal(late.calls.length,0);
 assert.match(late.notices.at(-1),/과거 기록에만/);
});
test('an invalid Drive link stops the submit with the parser message',async()=>{
 const h=submitter([group('2025-10-13')]);h.ctx.readNewDocs=()=>{throw Error('Google Drive 링크를 확인해 주세요.');};
 await h.ctx.confirmRawUpload();
 assert.equal(h.calls.length,0);
 assert.match(h.notices.at(-1),/Drive 링크/);
});
