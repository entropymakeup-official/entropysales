const {test}=require('node:test');const assert=require('node:assert/strict');
const M=require('../kr-b2c-close-model.js');
const Page=require('../kr-b2c-close.js');

// get_kr_b2c_close 결과 모양(가짜 숫자)
const row=(o)=>({group:'위탁(총액)',channel:'10051',name:'스마트스토어',product:0,discount:0,points:0,shipping:0,returns:0,total:0,supply:0,status:'확정',st_shipping:'확정',st_returns:'확정',lines:1,provisional:0,...o});
const DATA={month:'2026-11',api_on:true,rows:[
 row({channel:'10051',name:'스마트스토어',product:34000,shipping:3000,returns:12000,total:25000,supply:22727,status:'임시',st_shipping:'임시',lines:5,provisional:2}),
 row({channel:'10052',name:'무신사',product:19000,discount:2000,total:17000,supply:15455,status:'임시',st_shipping:'자료 없음',st_returns:'자료 없음',lines:3,provisional:1}),
 row({group:'공구(총액)',channel:'10096',name:'공동구매',product:10000,total:10000,supply:9091,lines:1}),
 row({group:'역발행·직매입(순액)',channel:'EXT_SICOR',name:'시코르',product:55000,total:55000,supply:50000,st_shipping:'해당 없음',st_returns:'해당 없음',lines:2}),
 row({group:'역발행·직매입(순액)',channel:'10184',name:'올리브영',status:'자료 없음',st_shipping:'해당 없음',st_returns:'해당 없음',lines:4}),
],excluded:[{code:'10093',name:'샘플',type:'N',amount:7000,lines:2}]};

test('결산 모델: 묶음 순서·소계·합계·임시/자료 없음 수',()=>{
 const s=M.summarize(DATA);
 assert.deepEqual(s.groups.map(g=>[g.name,g.rows.length,g.total.total]),[['위탁(총액)',2,42000],['공구(총액)',1,10000],['역발행·직매입(순액)',2,55000]]);
 assert.deepEqual([s.total.total,s.total.supply,s.total.shipping,s.total.returns,s.total.discount],[107000,97273,3000,12000,2000]);
 assert.equal(s.provisional,2);assert.equal(s.missing,1);assert.equal(s.excludedTotal,7000);
 assert.deepEqual(M.trendRow(DATA),{month:'2026-11',gross:42000,groupbuy:10000,invoice:55000,total:107000,supply:97273,provisional:2,missing:1});
 assert.deepEqual(M.summarize({}).groups,[]);
});

test('결산 모델: 기본 월은 지난달, 월 목록은 2025-04부터 이번 달까지',()=>{
 assert.equal(M.defaultMonth(new Date(2026,11,16)),'2026-11');
 assert.equal(M.defaultMonth(new Date(2027,0,5)),'2026-12');
 const ms=M.monthsFrom(M.FIRST_MONTH,new Date(2026,11,16));
 assert.equal(ms[0],'2025-04');assert.equal(ms.at(-1),'2026-12');assert.equal(ms.length,21);
 assert.equal(M.validMonth('2026-11'),true);assert.equal(M.validMonth('2026-13'),false);
});

test('결산 모델: 근거 설명',()=>{
 const [ss,mu,,sicor,oy]=DATA.rows;
 assert.match(M.evidence(ss,true).join('\n'),/임시 2개/);
 const e=M.evidence(mu,true).join('\n');
 assert.match(e,/배송비: .*0원/);assert.match(e,/반품: .*0원/);
 assert.match(M.evidence(sicor,true).join('\n'),/세금계산서 합계/);
 assert.match(M.evidence(oy,true).join('\n'),/세금계산서가 아직 없어요/);
 assert.match(M.evidence(ss,false).join('\n'),/지난 기간 보충 전/);
 assert.doesNotMatch(M.evidence(sicor,false).join('\n'),/지난 기간 보충 전/,'계산서 채널은 해당 없음');
});

test('결산 엑셀: 채널 줄·소계·합계·제외·기준 시트, 금액은 숫자',()=>{
 const sh=M.exportSheets(DATA,[M.trendRow(DATA)]);
 assert.deepEqual(Object.keys(sh),['결산 매출','제외','기준','월별 추이']);
 const main=sh['결산 매출'];
 const head=main.findIndex(r=>r[0]==='묶음');assert.ok(head>0);
 const body=main.slice(head+1);
 assert.deepEqual(body.map(r=>r[0]),['위탁(총액)','위탁(총액)','위탁(총액) 소계','공구(총액)','공구(총액) 소계','역발행·직매입(순액)','역발행·직매입(순액)','역발행·직매입(순액) 소계','합계']);
 assert.deepEqual(body.at(-1).slice(3,10),[118000,2000,0,3000,12000,107000,97273]);
 assert.equal(typeof body[0][8],'number');assert.match(body[0][15],/임시 2개/);
 assert.deepEqual(sh['제외'].at(-1),['합계','','',7000,2]);
 assert.equal(M.exportFileName('2026-11'),'ENTP_국내B2C_결산매출_2026-11.xlsx');
 assert.equal(M.exportSheets(DATA)['월별 추이'],undefined,'추이를 안 불렀으면 시트 없음');
});

test('결산 화면: 표·배지·제외·근거 펼침, 이스케이프',()=>{
 const out=Page.render({...DATA,rows:[...DATA.rows,row({channel:'X<1>',name:'<b>위험</b>'})]},{open:new Set(['위탁(총액)|10052'])});
 assert.match(out.html,/채널별 결산/);assert.match(out.html,/제외/);assert.match(out.html,/위탁\(총액\) 소계/);
 assert.match(out.html,/판매처 코드 10052/,'펼친 줄은 근거가 보인다');
 assert.doesNotMatch(out.html,/판매처 코드 10051/,'안 펼친 줄은 근거가 없다');
 assert.match(out.html,/&lt;b&gt;위험&lt;\/b&gt;/);assert.doesNotMatch(out.html,/<b>위험<\/b>/);
 assert.match(out.html,/월별 추이 불러오기/);
 assert.match(Page.render({...DATA,api_on:false}).html,/지난 기간 보충 전/);
});

function fakeDoc(){
 const nodes={};
 const node=id=>nodes[id]||(nodes[id]={id,innerHTML:'',value:'',onclick:null,onchange:null,querySelectorAll:()=>[]});
 return {nodes,getElementById:id=>{if(['content','topbar-actions'].includes(id))return node(id);const m=String(nodes['topbar-actions']?.innerHTML||'')+String(nodes.content?.innerHTML||'');return m.includes(`id="${id}"`)?node(id):null;}};
}

test('결산 탭: 지난달을 불러오고, 월 바꾸기·엑셀·월별 추이·로그아웃',async()=>{
 const calls=[];let authCb;
 const client={rpc:async(fn,args)=>{calls.push([fn,args.p_month]);if(args.p_month==='2025-05')return {data:null,error:{message:'시간 초과'}};return {data:{...DATA,month:args.p_month},error:null};},auth:{onAuthStateChange:cb=>{authCb=cb;}}};
 const doc=fakeDoc();const saved=[];
 const XLSX={utils:{book_new:()=>({sheets:[]}),aoa_to_sheet:a=>({a}),book_append_sheet:(wb,ws,n)=>wb.sheets.push(n)}};
 const tab=Page.mountTab({client,doc,XLSX,download:(wb,name)=>saved.push([name,wb.sheets]),now:()=>new Date(2026,11,16)});
 await tab.show();
 assert.deepEqual(calls,[['get_kr_b2c_close','2026-11']]);
 assert.match(doc.nodes.content.innerHTML,/결산 매출\(VAT 포함\)/);
 assert.match(doc.nodes['topbar-actions'].innerHTML,/<option value="2025-04">/);
 assert.equal(tab.exportXlsx(),true);
 assert.deepEqual(saved,[['ENTP_국내B2C_결산매출_2026-11.xlsx',['결산 매출','제외','기준']]]);
 doc.getElementById('kc-month').onchange({target:{value:'2026-10'}});await new Promise(r=>setImmediate(r));
 assert.deepEqual(calls.at(-1),['get_kr_b2c_close','2026-10']);
 await tab.loadTrend();
 assert.equal(tab.state.trend.length,20,'실패한 한 달만 빠진다');
 assert.match(tab.state.trendStatus,/2025-05/);
 assert.equal(calls.filter(c=>c[1]==='2026-11').length,1,'이미 계산한 달은 다시 부르지 않는다');
 tab.exportXlsx();assert.deepEqual(saved.at(-1)[1],['결산 매출','제외','기준','월별 추이']);
 authCb('SIGNED_OUT');
 assert.equal(tab.state.data,null);assert.equal(doc.nodes['topbar-actions'].innerHTML,'');
});

test('결산 탭: 오류는 화면에 보여 준다',async()=>{
 const doc=fakeDoc();
 const tab=Page.mountTab({client:{rpc:async()=>({data:null,error:{message:'NOT_ALLOWED'}})},doc,now:()=>new Date(2026,11,16)});
 await tab.show();
 assert.match(doc.nodes.content.innerHTML,/계산하지 못했어요: NOT_ALLOWED/);
});
