const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {harness,code,source}=require('./helpers/approvals.cjs');
const cutoffLine=source.match(/const RAW_HISTORY_PRICE_CUTOFF='[0-9-]+';/)[0];
const HELPERS=['rawHistoryPriceEligible','applyRawHistoryPrice','rawHistoryPriceReasonPrefix'];

test('the history cutoff is the join date 2026-09-01',()=>{assert.equal(cutoffLine,"const RAW_HISTORY_PRICE_CUTOFF='2026-09-01';");});

// --- upload parsing: alert rows are flagged and default to the calculated price ---
const row=(patch={},index=1)=>Object.defineProperty({'바코드':'00123','발주일':'2025-10-13','수량':10,'단가':4000,'유형':'Paid',...patch},'__rowNum__',{value:index});
function upload(rows){
 const nodes={'raw-upload-cust':{value:'Test'},'raw-upload-errors':{innerHTML:'',hidden:true}};
 const c={window:{_rawKeepExcelPrice:true},_savingRawUpload:false,_customers:[{id:'t',name:'Test',supply_rate:30}],_products:[{barcode:'00123',name:'Product A',price:10000},{barcode:'00999',name:'Product B',price:20000}],_customerRetailPrices:[],
  CustomerPrices:require('../customer-prices.js'),InvoiceAmounts:require('../invoice-amounts.js'),document:{getElementById:id=>nodes[id]||null},toast(){},om(){},esc:s=>String(s??''),
  FileReader:class{readAsBinaryString(){this.onload({target:{result:'x'}});}},XLSX:{read:()=>({SheetNames:['S'],Sheets:{S:{}}}),utils:{sheet_to_json:()=>rows}}};
 vm.createContext(c);vm.runInContext(source.slice(source.indexOf('function handleRawUpload(input)'),source.indexOf('function discardRawUpload')),c);
 for(const name of ['isShipModeHeader','customerSupplyPrice'])vm.runInContext(code(name),c);
 c._showRawPreviewModal=()=>{};c.handleRawUpload({files:[{}],value:'f'});return c;
}
test('price-alert rows are flagged, stored at the calculated price, and a new file resets the keep option',()=>{
 const c=upload([row(),row({'바코드':'00999','단가':6000},2)]);
 const items=c.window._rawUploadData[0].items;
 assert.equal(items[0]._priceAlert,true);assert.equal(items[0].price,3000);assert.equal(items[0]._excelPrice,4000);
 assert.equal(items[1]._priceAlert,false);assert.equal(items[1].price,6000);
 assert.equal(c.window._rawKeepExcelPrice,false);
});

// --- eligibility and toggling ---
function helpers(){const h=harness();h.ctx.window._rawUploadData=null;vm.runInContext(cutoffLine,h.ctx);h.load(...HELPERS);return h;}
const group=(orderDate,extra={})=>({customer:'Demo',orderDate,items:[{name:'Product A',barcode:'1',qty:10,price:3000,salesType:'Paid',_priceAlert:true,_excelPrice:4000,_calcPrice:3000},{name:'Product B',barcode:'2',qty:5,price:6000,salesType:'Paid',_priceAlert:false,_excelPrice:6000,_calcPrice:6000}],...extra});

test('only uploads whose every order date is before 2026-09-01 are eligible',()=>{
 const {ctx}=helpers();
 assert.equal(ctx.rawHistoryPriceEligible([group('2025-10-13'),group('2026-08-31')]),true);
 assert.equal(ctx.rawHistoryPriceEligible([group('2025-10-13'),group('2026-09-01')]),false);
 assert.equal(ctx.rawHistoryPriceEligible([group('2026-11-24')]),false);
 assert.equal(ctx.rawHistoryPriceEligible([group('')]),false);
 assert.equal(ctx.rawHistoryPriceEligible([]),false);
});

test('keeping Excel prices switches only alert rows and is refused after the cutoff or once submitted',()=>{
 const {ctx}=helpers();
 const groups=[group('2025-10-13')];
 assert.equal(ctx.applyRawHistoryPrice(groups,true),true);
 assert.deepEqual(groups[0].items.map(i=>i.price),[4000,6000]);assert.equal(ctx.window._rawKeepExcelPrice,true);
 assert.equal(ctx.applyRawHistoryPrice(groups,false),true);
 assert.deepEqual(groups[0].items.map(i=>i.price),[3000,6000]);assert.equal(ctx.window._rawKeepExcelPrice,false);
 const late=[group('2026-09-15')];
 assert.equal(ctx.applyRawHistoryPrice(late,true),false);assert.equal(late[0].items[0].price,3000);
 const sent=[group('2025-10-13',{_saveInvoice:{no:'X'}})];
 assert.equal(ctx.applyRawHistoryPrice(sent,true),false);assert.equal(sent[0].items[0].price,3000);
});

test('the reason prefix states the exception, line count and Paid difference against the calculated price',()=>{
 const {ctx}=helpers();
 const groups=[group('2025-10-13')];ctx.applyRawHistoryPrice(groups,true);
 assert.equal(ctx.rawHistoryPriceReasonPrefix(groups),'[과거 기록 복원 · 엑셀 단가 유지] 발주일 2026-09-01 이전 주문 1건 · 계산가와 다른 단가 1줄 · Paid 차이 +10,000원(계산가 대비)');
});

// --- submission ---
function submitter(groups,keep){
 const h=harness({reason:'세금계산서·입금 대조'});vm.runInContext(cutoffLine,h.ctx);h.load(...HELPERS,'confirmRawUpload','renderRawUploadStatus');
 h.ctx.window._rawUploadData=groups;h.ctx.window._rawKeepExcelPrice=keep;return h;
}
test('a kept-price upload sends Excel prices with the exception tag in front of the typed reason',async()=>{
 const groups=[group('2025-10-13')];const h=submitter(groups,false);h.ctx.applyRawHistoryPrice(groups,true);
 await h.ctx.confirmRawUpload();
 assert.equal(h.calls.length,1);
 const args=h.calls[0].args;
 assert.deepEqual(args.p_operations[0].items.map(i=>i.price),[4000,6000]);
 assert.match(args.p_reason,/^\[과거 기록 복원 · 엑셀 단가 유지\] 발주일 2026-09-01 이전 주문 1건[^\n]*\n세금계산서·입금 대조$/);
});
test('a normal upload keeps calculated prices and an untouched reason',async()=>{
 const h=submitter([group('2026-11-24')],false);
 await h.ctx.confirmRawUpload();
 assert.equal(h.calls.length,1);
 assert.deepEqual(h.calls[0].args.p_operations[0].items.map(i=>i.price),[3000,6000]);
 assert.equal(h.calls[0].args.p_reason,'세금계산서·입금 대조');
});
test('a kept-price flag on a post-cutoff upload or a tampered price is never submitted',async()=>{
 const late=submitter([group('2026-09-15')],true);
 await late.ctx.confirmRawUpload();assert.equal(late.calls.length,0);
 const tampered=[group('2026-11-24')];tampered[0].items[0].price=4000;
 const h=submitter(tampered,false);await h.ctx.confirmRawUpload();assert.equal(h.calls.length,0);
});

// --- change-requests reason prefix ---
function client(reason){const ctx={crypto:require('node:crypto').webcrypto,TextEncoder};vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../change-requests.js'),'utf8'),ctx);const calls=[],prompts=[];
 const c=ctx.ChangeRequests.createClient({sb:{rpc:async(n,a)=>{calls.push(a);return{data:{id:'r',status:'pending'}};}},promptReason:(ops,opts)=>{prompts.push(opts);return reason;}});return{c,calls,prompts};}
test('reasonPrefix is shown to the dialog, and joined before the typed reason',async()=>{
 const {c,calls,prompts}=client('근거');
 await c.submit([{action:'insert'}],{reasonPrefix:'[예외]'});
 assert.equal(prompts[0].prefix,'[예외]');assert.equal(calls[0].p_reason,'[예외]\n근거');
});
test('a cancelled dialog sends nothing and an over-long joined reason is rejected',async()=>{
 const none=client(null);assert.equal(await none.c.submit([{action:'insert'}],{reasonPrefix:'[예외]'}),null);assert.equal(none.calls.length,0);
 const blank=client('   ');assert.equal(await blank.c.submit([{action:'insert'}],{reasonPrefix:'[예외]'}),null);assert.equal(blank.calls.length,0);
 const long=client('가'.repeat(1999));await assert.rejects(long.c.submit([{action:'insert'}],{reasonPrefix:'[예외]'}),/2000자/);assert.equal(long.calls.length,0);
});
