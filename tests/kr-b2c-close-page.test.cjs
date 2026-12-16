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
 assert.deepEqual(M.trendRow(DATA),{month:'2026-11',gross:42000,groupbuy:10000,invoice:55000,adjust:0,total:107000,supply:97273,provisional:2,missing:1,closed:false});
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
 assert.match(M.evidence(ss,false).join('\n'),/API 자료\(네이버 정산·카페24\)가 없는/);
 assert.doesNotMatch(M.evidence(sicor,false).join('\n'),/API 자료\(네이버 정산·카페24\)가 없는/,'계산서 채널은 해당 없음');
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
 assert.match(Page.render({...DATA,api_on:false}).html,/API 자료\(네이버 정산·카페24\)가 없는/);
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

test('결산 마감: 마감 달 표시, 조정 줄, 관리자 버튼과 마감·풀기 호출',async()=>{
 const adj=row({group:'이전 달 조정',channel:'EXT_SICOR',name:'시코르 (2026-10 조정)',adjust_month:'2026-10',product:11000,total:11000,supply:10000,status:'조정',st_shipping:'해당 없음',st_returns:'해당 없음',lines:0});
 const open={...DATA,rows:[...DATA.rows,adj],adjust_from:['2026-10'],close:{status:'open'},is_admin:true,log:[]};
 const s=M.summarize(open);
 assert.equal(s.groups.at(-1).name,'이전 달 조정');assert.equal(s.total.total,118000);
 assert.match(M.evidence(adj,true)[0],/2026-10 달의 원본이 마감 뒤 바뀐 차이/);
 assert.equal(M.trendRow(open).adjust,11000);
 const html=Page.render(open).html;
 assert.match(html,/마감 전/);assert.match(html,/마감한 2026-10의 조정을 이 달에 받아요/);assert.match(html,/이전 달 조정 소계/);
 const closed={...DATA,close:{status:'closed',closed_at:'2026-12-05T10:00:00+09:00',closed_by:'boss@entropymakeup.com',note:'11월 결산'},is_admin:true,log:[{action:'close',actor:'boss@entropymakeup.com',at:'2026-12-05T10:00:00',note:'11월 결산'}]};
 const ch=Page.render(closed).html;
 assert.match(ch,/마감됨<\/b> · 2026-12-05 10:00/);assert.match(ch,/· 2026-12-05 10:00 마감 boss@entropymakeup.com — 11월 결산/);
 assert.match(M.exportSheets(closed)['결산 매출'][1][0],/상태: 마감\(2026-12-05 10:00 마감, 마감 때 값 고정\) · 메모: 11월 결산/);
 assert.deepEqual(M.exportSheets(closed,[M.trendRow(closed)])['월별 추이'][1].at(-1),'마감');
 assert.equal(M.closeError({message:'LATER_MONTH_CLOSED'}),'뒤 달이 마감돼 있어 풀 수 없어요. 뒤 달부터 차례로 풀어 주세요.');

 // 탭: 관리자면 마감 버튼, 마감 뒤 이 달·뒤 달 다시 계산, 풀기는 사유 필수
 let status='open';const calls=[];const answers=[];
 const client={rpc:async(fn,args)=>{calls.push([fn,args]);
  if(fn==='close_kr_b2c_month'){status='closed';return {data:{},error:null};}
  if(fn==='reopen_kr_b2c_month'){if(args.p_month==='2026-11'&&answers.lateClosed)return {data:null,error:{message:'LATER_MONTH_CLOSED'}};status='open';return {data:{},error:null};}
  if(fn==='get_kr_b2c_close_adjust')return {data:{rows:[{...adj,total:11000}]},error:null};
  return {data:{...DATA,month:args.p_month,is_admin:true,close:args.p_month==='2026-11'?{status}:{status:'open'},adjust_from:args.p_month==='2026-11'&&status==='open'?['2026-10']:[],log:[]},error:null};}};
 const doc=fakeDoc();
 const tab=Page.mountTab({client,doc,ask:()=>answers.shift(),now:()=>new Date(2026,11,16)});
 await tab.show();
 assert.match(doc.nodes['topbar-actions'].innerHTML,/id="kc-close"/);assert.doesNotMatch(doc.nodes['topbar-actions'].innerHTML,/id="kc-reopen"/);
 answers.push(null);assert.equal(await tab.closeMonth(),false,'취소하면 마감 안 함');
 assert.equal(calls.filter(c=>c[0]==='close_kr_b2c_month').length,0);
 tab.state.cache.set('2026-12',{month:'2026-12'});tab.state.cache.set('2026-10',{month:'2026-10'});
 assert.equal(tab.state.data.rows.filter(r=>r.group==='이전 달 조정').length,1,'열린 달은 조정 줄을 따로 받아 붙인다');
 assert.deepEqual(calls.filter(c=>c[0]==='get_kr_b2c_close_adjust').map(c=>c[1]),[{p_month:'2026-11',p_from:'2026-10'}]);
 answers.push(' 11월 결산 ');assert.equal(await tab.closeMonth(),true);
 assert.equal(calls.filter(c=>c[0]==='get_kr_b2c_close_adjust').length,2,'마감 직전에 조정을 다시 계산');
 assert.deepEqual(calls.find(c=>c[0]==='close_kr_b2c_month')[1],{p_month:'2026-11',p_note:'11월 결산'});
 assert.equal(tab.state.cache.has('2026-12'),false,'뒤 달 계산은 버린다');assert.equal(tab.state.cache.has('2026-10'),true,'앞 달은 그대로');
 assert.match(doc.nodes['topbar-actions'].innerHTML,/마감됨/);assert.match(doc.nodes['topbar-actions'].innerHTML,/id="kc-reopen"/);
 answers.push('  ');assert.equal(await tab.reopenMonth(),false);assert.match(doc.nodes.content.innerHTML,/사유를 적어 주세요/);
 answers.lateClosed=true;answers.push('정정');assert.equal(await tab.reopenMonth(),false);
 assert.match(doc.nodes.content.innerHTML,/뒤 달부터 차례로/);
 answers.lateClosed=false;answers.push('계산서 정정');assert.equal(await tab.reopenMonth(),true);
 assert.deepEqual(calls.filter(c=>c[0]==='reopen_kr_b2c_month').at(-1)[1],{p_month:'2026-11',p_reason:'계산서 정정'});
 assert.match(doc.nodes['topbar-actions'].innerHTML,/마감 전/);
 // 이번 달은 마감 버튼 없음, 관리자 아니면 버튼 없음
 doc.getElementById('kc-month').onchange({target:{value:'2026-12'}});await new Promise(r=>setImmediate(r));
 assert.doesNotMatch(doc.nodes['topbar-actions'].innerHTML,/id="kc-close"/);
 const doc2=fakeDoc();
 const t2=Page.mountTab({client:{rpc:async(fn,a)=>({data:{...DATA,month:a.p_month,is_admin:false,close:{status:'open'}},error:null})},doc:doc2,now:()=>new Date(2026,11,16)});
 await t2.show();assert.doesNotMatch(doc2.nodes['topbar-actions'].innerHTML,/kc-close|kc-reopen/);
});
