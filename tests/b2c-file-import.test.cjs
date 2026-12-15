const {test}=require('node:test');const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const F=require('../tools/b2c-file-core.cjs');
const I=require('../tools/b2c-file-import.cjs');

// 가상 주문만 쓴다. 구매자 열은 일부러 넣어 두고, 결과에 섞이지 않는지 본다.
const csv=rows=>rows.map(r=>r.map(v=>/[",\n]/.test(v)?`"${String(v).replaceAll('"','""')}"`:v).join(',')).join('\r\n')+'\r\n';
const SH=[...F.SHOPIFY_COLS,'Email','Billing Name'];
const shRow=o=>SH.map(h=>o[h]??'');
const shHead={'Financial Status':'paid','Fulfillment Status':'fulfilled','Currency':'USD','Shipping':'5.00','Taxes':'2.10','Discount Amount':'2.00','Refunded Amount':'0.00','Source':'web','Email':'buyer@example.com','Billing Name':'Test Buyer'};
function shopifyCsv(){
 return csv([SH,
  shRow({...shHead,Name:'#1001',Id:'9001','Created at':'2026-10-22 01:30:00 -0700',Subtotal:'27.00',Total:'34.10','Lineitem quantity':'2','Lineitem name':'Tint, "Rose"','Lineitem price':'10.00','Lineitem sku':'A','Lineitem discount':'2.00','Refunded Amount':'3.00','Financial Status':'partially_refunded'}),
  shRow({Name:'#1001','Created at':'2026-10-22 01:30:00 -0700','Lineitem quantity':'1','Lineitem name':'Balm','Lineitem price':'10.00','Lineitem sku':'B','Lineitem discount':'0.00'}),
  shRow({...shHead,Name:'#1002',Id:'9002','Created at':'2026-10-23 23:30:00 -0700',Subtotal:'15.00',Total:'15.00','Lineitem quantity':'1','Lineitem name':'Gloss','Lineitem price':'15.00','Lineitem sku':'C','Cancelled at':'2026-10-24 08:00:00 -0700','Financial Status':'refunded'}),
  shRow({...shHead,Name:'#1003',Id:'9003','Created at':'2026-10-24 09:00:00 -0700',Subtotal:'8.00',Total:'8.00','Lineitem quantity':'1','Lineitem name':'Mini','Lineitem price':'8.00','Lineitem sku':'D','Financial Status':'voided'}),
 ]);
}
const TT=['Order ID',...F.TIKTOK_COLS.filter(c=>c!=='Order ID'),'Recipient','Phone #'];
const ttRow=o=>TT.map(h=>o[h]??'');
const ttBase={'Order Substatus':'Delivered','Order Status':'Completed','Shipping Fee After Discount':'0','Taxes':'1.20','Order Amount':'21.20','Created Time':'10/22/2026 11:15:00 PM','Recipient':'Test Buyer','Phone #':'(+1)555'};
function tiktokCsv(){
 return csv([TT,
  ttRow({'Order ID':'Platform unique order ID.'}),
  ttRow({...ttBase,'Order ID':'5770001','SKU ID':'1701','Seller SKU':'A','Product Name':'Tint','Quantity':'2','SKU Subtotal Before Discount':'24.00','SKU Platform Discount':'2.00','SKU Seller Discount':'2.00','SKU Subtotal After Discount':'20.00','Order Refund Amount':'5.00'}),
  ttRow({...ttBase,'Order ID':'5770001','SKU ID':'1702','Seller SKU':'B','Product Name':'Balm','Quantity':'1','SKU Subtotal Before Discount':'5.00','SKU Platform Discount':'0','SKU Seller Discount':'0','SKU Subtotal After Discount':'5.00','Cancelled Time':'10/23/2026 9:00:00 AM'}),
  ttRow({...ttBase,'Order ID':'5770002','Order Status':'Canceled','Order Amount':'9.00','Taxes':'0','Created Time':'10/24/2026 12:05:00 AM','SKU ID':'1703','Seller SKU':'C','Product Name':'Gloss','Quantity':'1','SKU Subtotal Before Discount':'9.00','SKU Platform Discount':'0','SKU Seller Discount':'0','SKU Subtotal After Discount':'9.00','Cancelled Time':'10/24/2026 1:00:00 AM'}),
 ]);
}
// 테스트용 ZIP(파일 하나, deflate).
function zipOne(name,content){
 const data=Buffer.from(content),comp=zlib.deflateRawSync(data),nm=Buffer.from(name);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(comp.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nm.length,26);
 const cd=Buffer.alloc(46);cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(20,4);cd.writeUInt16LE(20,6);cd.writeUInt16LE(8,10);cd.writeUInt32LE(comp.length,20);cd.writeUInt32LE(data.length,24);cd.writeUInt16LE(nm.length,28);cd.writeUInt32LE(0,42);
 const cdOff=30+nm.length+comp.length,eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(1,8);eocd.writeUInt16LE(1,10);eocd.writeUInt32LE(46+nm.length,12);eocd.writeUInt32LE(cdOff,16);
 return Buffer.concat([local,nm,comp,cd,nm,eocd]);
}

test('Shopify 내보내기: 주문별 묶기, Subtotal 배분, 환불은 첫 품목, voided·Cancelled at은 취소, PT 날짜',()=>{
 const rows=F.readRows('orders_export_1.csv',Buffer.from(shopifyCsv()));
 const r=F.normalizeFile(rows);
 assert.equal(r.channel,'SHOPIFY');assert.equal(r.errors.length,0);assert.equal(r.orders.length,3);
 const o=r.orders[0];
 assert.equal(o.externalOrderNumber,'#1001');assert.equal(o.salesOn,'2026-10-22');assert.equal(o.orderStatusText,'partially_refunded');assert.equal(o.isCanceled,false);
 assert.deepEqual(o.lines.map(l=>[l.sku,l.gross,l.net,l.discount,l.refund]),[['A',2000n,1736n,264n,300n],['B',1000n,964n,36n,0n]]);
 assert.equal(o.lines[0].name,'Tint, "Rose"');assert.equal(o.shipping,500n);assert.equal(o.tax,210n);
 assert.equal(r.orders[1].salesOn,'2026-10-23','PT 23:30은 그날');assert.equal(r.orders[1].isCanceled,true);
 assert.equal(r.orders[2].isCanceled,true,'voided');
 assert.doesNotMatch(JSON.stringify(r.orders,(k,v)=>typeof v==='bigint'?String(v):v),/buyer@example|Test Buyer/);
});

test('Shopify ZIP: 안의 CSV 하나를 읽는다',()=>{
 const r=F.normalizeFile(F.readRows('orders_export_1.zip',zipOne('orders_export_1.csv',shopifyCsv())));
 assert.equal(r.orders.length,3);
 assert.throws(()=>F.readRows('a.zip',zipOne('notes.txt','x')),/ZIP_NEEDS_ONE_CSV/);
 assert.throws(()=>F.readRows('a.xlsx',Buffer.from('x')),/NEEDS_CSV_OR_ZIP/);
});

test('Shopify ZIP64: 크기가 추가 칸(0x0001)에 있는 내보내기 파일도 읽는다',()=>{
 const content=shopifyCsv(),data=Buffer.from(content),comp=zlib.deflateRawSync(data),nm=Buffer.from('orders_export.csv');
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(45,4);local.writeUInt16LE(8,8);local.writeUInt32LE(comp.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nm.length,26);
 const ex=Buffer.alloc(20);ex.writeUInt16LE(1,0);ex.writeUInt16LE(16,2);ex.writeBigUInt64LE(BigInt(data.length),4);ex.writeBigUInt64LE(BigInt(comp.length),12);
 const cd=Buffer.alloc(46);cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(45,4);cd.writeUInt16LE(45,6);cd.writeUInt16LE(8,10);cd.writeUInt32LE(0xFFFFFFFF,20);cd.writeUInt32LE(0xFFFFFFFF,24);cd.writeUInt16LE(nm.length,28);cd.writeUInt16LE(ex.length,30);cd.writeUInt32LE(0,42);
 const cdOff=30+nm.length+comp.length,eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(1,8);eocd.writeUInt16LE(1,10);eocd.writeUInt32LE(46+nm.length+ex.length,12);eocd.writeUInt32LE(cdOff,16);
 const zip=Buffer.concat([local,nm,comp,cd,nm,ex,eocd]);
 assert.equal(F.unzipSingleCsv(zip).toString(),content);
 assert.equal(F.normalizeFile(F.readRows('orders_export.zip',zip)).orders.length,3);
});

test('TikTok 주문: 설명 행 건너뜀, 품목 할인·환불, 취소 시각 있는 품목은 품목 취소, Canceled는 주문 취소',()=>{
 const r=F.normalizeFile(F.readRows('All order-2026-10-25.csv',Buffer.from(tiktokCsv())));
 assert.equal(r.channel,'TIKTOK');assert.equal(r.errors.length,0);assert.equal(r.orders.length,2);
 const o=r.orders[0];
 assert.equal(o.salesOn,'2026-10-22','Created Time은 이미 PT');assert.equal(o.orderedAt,'2026-10-23T06:15:00.000Z');
 assert.deepEqual(o.lines.map(l=>[l.sku,l.gross,l.discount,l.net,l.refund,l.isCanceled]),[['A',2400n,400n,2000n,500n,false],['B',500n,0n,500n,0n,true]]);
 assert.deepEqual(o.lines[0].extra,{sku_id:'1701'});assert.equal(o.tax,120n);
 assert.equal(r.orders[1].isCanceled,true);assert.equal(r.orders[1].salesOn,'2026-10-24');
 assert.doesNotMatch(JSON.stringify(r.orders,(k,v)=>typeof v==='bigint'?String(v):v),/Test Buyer|555/);
});

test('형식 오류: 주문 값 불일치, 다른 통화, 모르는 파일',()=>{
 const bad=tiktokCsv().replace('5770001,Completed,Delivered,,1702','5770001,Shipped,Delivered,,1702');
 assert.throws(()=>F.normalizeFile(F.parseCsv(bad)),/ORDER_LEVEL_MISMATCH/);
 assert.throws(()=>F.normalizeFile(F.parseCsv(shopifyCsv().replace(/,USD,/,',CAD,'))),/UNSUPPORTED_CURRENCY/);
 assert.throws(()=>F.normalizeFile([['a','b'],['1','2']]),/UNKNOWN_FILE/);
});

test('넣기 전 확인: 입력한 기간 밖 주문·중복은 거부, 날짜별 요약은 취소 제외 순매출',()=>{
 const {orders}=F.normalizeFile(F.parseCsv(shopifyCsv()));
 assert.doesNotThrow(()=>F.checkOrders(orders,'2026-10-22','2026-10-24'));
 assert.throws(()=>F.checkOrders(orders,'2026-10-22','2026-10-23'),/OUTSIDE_RANGE:1건\(2026-10-24~2026-10-24\)/);
 assert.throws(()=>F.checkOrders([...orders,orders[0]],'2026-10-22','2026-10-24'),/DUPLICATE_ORDER/);
 assert.deepEqual(F.dailySummary(orders),{'2026-10-22':{orders:1,canceled:0,net:'27.00'},'2026-10-23':{orders:1,canceled:1,net:'0.00'},'2026-10-24':{orders:1,canceled:1,net:'0.00'}});
});

test('넣기 도구: 기간 묶음을 만들어 b2c_sync_ingest로 보내고 결과를 기록한다(시험 실행은 DB에 안 씀)',async()=>{
 const calls=[];
 const rpc=async(fn,args)=>{calls.push([fn,args]);return fn==='b2c_sync_ingest'?{new:args.p_input.orders.length,changed:0,same:0,skipped:0}:null;};
 const file={name:'orders_export_1.csv',bytes:Buffer.from(shopifyCsv())};
 const dry=await I.importFile({file,start:'2026-10-22',end:'2026-10-24',dryRun:true,rpc,key:'k',nowMs:Date.parse('2026-12-10T00:00:00Z')});
 assert.equal(calls.length,0);assert.equal(dry.channel,'SHOPIFY');assert.equal(dry.orders,3);assert.equal(dry.days['2026-10-22'].net,'27.00');
 const done=await I.importFile({file,start:'2026-10-22',end:'2026-10-24',dryRun:false,rpc,key:'k',nowMs:Date.parse('2026-12-10T00:00:00Z')});
 const ingest=calls.filter(c=>c[0]==='b2c_sync_ingest');
 assert.equal(ingest.length,1);
 const inp=ingest[0][1].p_input;
 assert.equal(inp.channel,'SHOPIFY');assert.equal(inp.coverage_start_on,'2026-10-22');assert.equal(inp.coverage_end_on,'2026-10-24');
 assert.match(inp.source_file_name,/^파일 orders_export_1\.csv 2026-10-22~2026-10-24 #1\/1$/);
 assert.equal(inp.orders[0].lines[0].net_amount,'17.36');
 assert.equal(calls.at(-1)[0],'b2c_sync_report');assert.equal(calls.at(-1)[1].p_channel,'SHOPIFY');
 assert.equal(done.new,3);
 await assert.rejects(I.importFile({file,start:'2026-10-22',end:'2026-12-10',dryRun:true,rpc,key:'k',nowMs:Date.parse('2026-12-10T00:00:00Z')}),/어제까지/);
});
