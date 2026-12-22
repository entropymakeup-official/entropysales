const {test}=require('node:test');const assert=require('node:assert/strict');
const M=require('../product-sales-model.js');
const Page=require('../product-sales.js');

// get_product_sales 결과 모양(가짜 숫자)
const ch=(o)=>({kind:'consumer',grp:'국내 온라인',note:'',first:'2025-04-07',last:'2026-11-30',qty:0,nomap:0,noitem:0,...o});
const DATA={range:{start:'2026-11-01',end:'2026-11-30'},compare:{start:'2026-10-01',end:'2026-10-31'},meta:{refreshed_at:'2026-12-16T07:00:00+00'},stock_at:'2026-12-16T01:00:00+00',
 channels:[ch({ch:'10072',name:'자사몰',qty:130,nomap:10}),ch({ch:'ERP:OLIVEYOUNG',name:'올리브영 매장 판매',grp:'국내 매장',last:'2026-10-29',qty:0}),
  ch({ch:'CONSIGN:면세',name:'면세 판매',grp:'국내 매장',qty:15,noitem:15}),ch({ch:'AMAZON',name:'Amazon(미국)',grp:'해외 B2C',qty:40}),
  ch({ch:'INV:해외상사',name:'해외상사',kind:'order',grp:'해외 B2B',qty:500,last:'2026-11-15'}),ch({ch:'10094',name:'시딩',kind:'free',grp:'무상 출고',qty:6}),
  ch({ch:'10091',name:'재고이동_FBA',kind:'excluded',grp:'제외',qty:50,note:'재고 이동(판매 아님)'}),ch({ch:'ERP_COUPANG_RG',name:'쿠팡 로켓그로스',last:'2026-08-31',first:'2025-04-01'})],
 items:[['consumer','10072','참 틴트','2340C 루비참','틴트','엔트로피',60,true],['consumer','10072','참 틴트','2341C 오팔참','틴트','엔트로피',30,true],
  ['consumer','10072','브로우 컬러','애쉬 브라운','브로우','엔트로피',30,true],['consumer','10072','(미연결) 버블클렌저','','','엔트로피',10,false],
  ['consumer','AMAZON','브로우 컬러','애쉬 브라운','브로우','엔트로피',30,true],['consumer','AMAZON','참 틴트','2340C 루비참','틴트','엔트로피',10,true],
  ['order','INV:해외상사','참 틴트','2341C 오팔참','틴트','엔트로피',500,true],['free','10094','참 틴트','2340C 루비참','틴트','엔트로피',6,true],
  ['consumer','10072','모란디파크 막수밤','','','모란디파크',0,true]],
 cmp:[['consumer','10072','브로우 컬러','애쉬 브라운',50],['consumer','10072','참 틴트','2340C 루비참',20],['consumer','CONSIGN:면세',null,'',5],['order','INV:해외상사','참 틴트','2341C 오팔참',100]],
 monthly:[['consumer','10072','2026-11',130],['consumer','CONSIGN:면세','2026-11',15],['consumer','AMAZON','2026-11',40]],
 weekly:[['consumer','10072','참 틴트','2026-11-02',40],['consumer','10072','참 틴트','2026-11-23',50],['order','INV:해외상사','참 틴트','2026-11-09',500],['free','10094','참 틴트','2026-11-23',6],['consumer','AMAZON','참 틴트','2026-11-23',10]],
 unmapped:[{src:'ez',ch:'10072',kind:'consumer',code:'9999',raw:'버블클렌저',line:'(미연결) 버블클렌저',qty:10}],
 stock:[['참 틴트','2340C 루비참',300],['참 틴트','2341C 오팔참',100]]};
const F={kind:'consumer',grp:'all',brand:'all',unit:'line'};

test('기간: 지난달·최근 4주·직접 지정, 비교 기간: 전기·전년',()=>{
 const t=new Date(2026,11,16);
 assert.deepEqual(M.range('last-month',t),{start:'2026-11-01',end:'2026-11-30'});
 assert.deepEqual(M.range('4w',t),{start:'2026-11-19',end:'2026-12-16'});
 assert.deepEqual(M.range('12m',t),{start:'2026-01-01',end:'2026-12-16'});
 assert.deepEqual(M.range('custom',t,{start:'2026-02-30',end:'2026-03-01'}),{start:'2026-11-01',end:'2026-11-30'},'잘못된 날짜는 지난달');
 assert.deepEqual(M.compareRange({start:'2026-11-01',end:'2026-11-30'},'prev'),{start:'2026-10-01',end:'2026-10-31'});
 assert.deepEqual(M.compareRange({start:'2026-01-01',end:'2026-03-31'},'prev'),{start:'2025-10-01',end:'2025-12-31'},'달 단위 기간은 앞 달들');
 assert.deepEqual(M.compareRange({start:'2026-11-19',end:'2026-12-16'},'prev'),{start:'2026-10-22',end:'2026-11-18'});
 assert.deepEqual(M.compareRange({start:'2026-11-01',end:'2026-11-30'},'yoy'),{start:'2025-11-01',end:'2025-11-30'});
 assert.equal(M.compareRange({start:'2026-11-01',end:'2026-11-30'},'none'),null);
});

test('요약: 수량 종류를 섞지 않고, 순위·증감·미적재 달을 계산',()=>{
 const P=M.prepare(DATA);const s=M.summary(P,F);
 assert.deepEqual(s.cards.map(c=>[c.kind,c.qty]),[['consumer',185],['order',500],['free',6]],'카드 = 채널 합계(품목 구분 없는 채널 포함)');
 assert.equal(s.cards[0].cmpQty,75);assert.equal(Math.round(s.cards[0].change*100),147);
 assert.deepEqual(s.top.map(t=>[t.key,t.qty,t.rankMove]),[['참 틴트',100,1],['브로우 컬러',60,-1],['(미연결) 버블클렌저',10,'NEW']]);
 assert.equal(s.top[0].channels,2);assert.equal(s.itemCount,2,'미연결은 품목 수에서 뺀다');
 const color=M.summary(P,{...F,unit:'color'});assert.equal(color.top[0].key,'참 틴트 · 2340C 루비참');
 const mall=M.summary(P,{...F,brand:'모란디파크'});assert.equal(mall.cards[0].qty,0);
 assert.deepEqual(s.monthly.find(r=>r.grp==='국내 매장').vals,[15]);
 const q=M.summary(M.prepare({...DATA,range:{start:'2026-10-01',end:'2026-11-30'},monthly:[['consumer','ERP:OLIVEYOUNG','2026-10',11]],channels:DATA.channels.filter(c=>c.ch==='ERP:OLIVEYOUNG')}),F);
 assert.deepEqual(q.monthly[0].vals,[11,null],'원본이 끝난 뒤 달은 미적재(null)');
 assert.deepEqual(s.cat.map(c=>c.cat),['틴트','브로우']);
});

test('채널별 베스트: 채널마다 상위 품목·비중·순위 변화, 품목 구분 없는 채널도 카드',()=>{
 const b=M.best(M.prepare(DATA),F);
 const mall=b.cards.find(c=>c.ch==='10072');
 assert.deepEqual(mall.top.map(t=>[t.key,t.qty,Math.round(t.share*100),t.rankMove]),[['참 틴트',90,69,1],['브로우 컬러',30,23,-1],['(미연결) 버블클렌저',10,8,'NEW']]);
 assert.equal(b.cards.find(c=>c.ch==='CONSIGN:면세').top.length,0);
 assert.ok(!b.cards.some(c=>c.ch==='ERP:OLIVEYOUNG'),'기간에 수량 없는 채널은 카드 없음');
 assert.deepEqual(b.cols,['참 틴트','브로우 컬러']);
 const order=M.best(M.prepare(DATA),{...F,kind:'order'});assert.deepEqual(order.cards.map(c=>c.ch),['INV:해외상사']);
});

test('품목 상세: 색상 × 채널, 채널별 1위 색상, 소진 예상',()=>{
 const P=M.prepare(DATA);const d=M.detail(P,'참 틴트',F);
 assert.deepEqual(d.kinds.map(k=>k.qty),[100,500,6]);
 assert.deepEqual(d.chs.map(c=>c.ch),['10072','AMAZON']);
 assert.deepEqual(d.table.map(r=>[r.color,r.total]),[['2340C 루비참',70],['2341C 오팔참',30]]);
 assert.equal(d.topColor.get('AMAZON'),'2340C 루비참');
 assert.equal(d.stock,400);
 // 기간 끝 4주(11/02 주부터 4주): 자사몰 40+50 + 발주 500 + 시딩 6 (아마존은 미국 창고라 뺌) = 596 / 4
 assert.equal(d.perWeek,149);assert.equal(Math.round(d.weeksLeft*10)/10,2.7);
 assert.deepEqual(M.lines(P,F).map(l=>l.line),['참 틴트','브로우 컬러']);
});

test('자료 상태: 이지어드민은 합쳐서, 셀아웃은 월 단위 기준, 로켓그로스는 종료 표시',()=>{
 const src=M.sources(M.prepare(DATA));
 const by=Object.fromEntries(src.map(s=>[s.key,s]));
 assert.equal(by.EZ.last,'2026-11-30');assert.equal(by.EZ.stale,false);
 assert.equal(by['ERP:OLIVEYOUNG'].stale,false,'셀아웃은 35일까지 늦어도 정상');
 assert.equal(by.ERP_COUPANG_RG.ended,true);assert.equal(by.ERP_COUPANG_RG.stale,false);
 assert.equal(by['INV:해외상사'],undefined,'인보이스는 자료 상태에 넣지 않음');
 const late=M.sources(M.prepare({...DATA,range:{start:'2026-12-01',end:'2026-12-31'}}));
 assert.equal(late.find(s=>s.key==='ERP:OLIVEYOUNG').stale,true);
});

test('화면: 탭마다 그리고, 금액은 없고, 이름은 이스케이프',()=>{
 const st={tab:'summary',kind:'consumer',grp:'all',brand:'all',unit:'line',line:null};
 const h=Page.render(DATA,st).html;
 assert.match(h,/참 틴트/);assert.match(h,/자료 상태/);assert.match(h,/요약표 갱신 2026-12-16 16:00/,'한국 시각');assert.equal(M.kst('2026-12-16T15:30:00Z'),'2026-12-17 00:30');assert.doesNotMatch(h,/원\b|₩|\$/,'금액 표시 없음');
 assert.match(Page.render(DATA,{...st,tab:'best'}).html,/채널 × 제품 라인/);
 assert.match(Page.render(DATA,{...st,tab:'detail'}).html,/색상 × 채널/);
 const d=Page.render(DATA,{...st,tab:'data'}).html;assert.match(d,/재고이동_FBA/);assert.match(d,/미연결 상품코드/);
 const bad={...DATA,channels:[...DATA.channels,ch({ch:'X',name:'<img src=x>',qty:1})],unmapped:[{src:'ez',ch:'X',kind:'consumer',code:'"x"',raw:'<script>',line:'l',qty:1}]};
 const b=Page.render(bad,{...st,tab:'data'}).html;assert.doesNotMatch(b,/<img|<script/);
 const sheets=M.exportSheets(M.prepare(DATA),F,{line:'참 틴트'});
 assert.deepEqual(Object.keys(sheets),['요약','품목 순위','채널별 베스트','채널×라인','품목 상세','채널 목록','미연결 코드']);
});

test('mountTab: 기간·비교 기간으로 RPC를 부르고 다시 계산은 refresh RPC',async()=>{
 const calls=[];const els={};
 const el=id=>els[id]||(els[id]={id,innerHTML:'',value:'',onchange:null,onclick:null,getAttribute(){return null;},querySelectorAll:()=>[]});
 const doc={getElementById:el};
 const client={rpc:async(name,args)=>{calls.push([name,args]);return name==='refresh_product_sales'?{data:{skipped:false,rows:1},error:null}:{data:DATA,error:null};}};
 const page=Page.mountTab({client,doc,now:()=>new Date(2026,11,16)});
 await page.show();
 assert.deepEqual(calls[0],['get_product_sales',{p_start:'2026-11-01',p_end:'2026-11-30',p_cmp_start:'2026-10-01',p_cmp_end:'2026-10-31'}]);
 assert.match(el('content').innerHTML,/참 틴트/);assert.match(el('topbar-actions').innerHTML,/ps-preset/);
 page.state.cmp='none';await page.load();assert.deepEqual(calls.at(-1)[1],{p_start:'2026-11-01',p_end:'2026-11-30',p_cmp_start:null,p_cmp_end:null});
 await page.refresh();assert.equal(calls.some(c=>c[0]==='refresh_product_sales'),true);assert.equal(calls.at(-1)[0],'get_product_sales');
 page.hide();assert.equal(el('topbar-actions').innerHTML,'');
});

test('부자재·굿즈: 기본은 합계·순위에서 빼고 따로 표, 함께 세기를 고르면 넣는다',()=>{
 // 자사몰 130개 중 굿즈 12개(키링 7 + 협업 상품 5), 무상 출고 6개 중 시딩박스 2개(가짜 숫자)
 const G={...DATA,
  channels:DATA.channels.map(c=>c.ch==='10072'?{...c,goods:12}:c.ch==='10094'?{...c,goods:2}:c),
  items:[...DATA.items,['consumer','10072','부자재·굿즈','키링','우리 부자재·굿즈','엔트로피',7,false],['consumer','10072','부자재·굿즈','타사 퍼프','협업·타사(추정)','엔트로피',5,false],
   ['free','10094','부자재·굿즈','시딩박스','포장·상자','엔트로피',2,false]],
  cmp:[...DATA.cmp,['consumer','10072','부자재·굿즈','키링',4]],
  monthly:DATA.monthly.map(m=>m[1]==='10072'?[...m,12]:m)};
 const P=M.prepare(G);
 const s=M.summary(P,F);
 assert.deepEqual(s.cards.map(c=>c.qty),[173,500,4],'카드에서 굿즈를 뺀다');
 assert.equal(s.cards[0].cmpQty,75,'비교 기간도 굿즈를 뺀다');
 assert.ok(!s.top.some(t=>t.line===M.GOODS),'순위에 굿즈 없음');
 assert.deepEqual(s.monthly.find(r=>r.grp==='국내 온라인').vals,[118],'월별도 굿즈를 뺀다');
 assert.deepEqual(s.goods.list.map(o=>[o.grp,o.name,o.consumer,o.free,o.total]),[['우리 부자재·굿즈','키링',7,0,7],['포장·상자','시딩박스',0,2,2],['협업·타사(추정)','타사 퍼프',5,0,5]]);
 assert.equal(s.goods.total,14);
 assert.ok(!M.best(P,F).cards.find(c=>c.ch==='10072').top.some(t=>t.key===M.GOODS));
 assert.equal(M.best(P,F).cards.find(c=>c.ch==='10072').qty,118);
 assert.ok(!M.lines(P,F).some(l=>l.line===M.GOODS));
 const on=M.summary(P,{...F,goods:true});
 assert.deepEqual(on.cards.map(c=>c.qty),[185,500,6],'함께 세기');assert.ok(on.top.some(t=>t.line===M.GOODS));
 const h=Page.render(G,{tab:'summary',kind:'consumer',grp:'all',brand:'all',unit:'line',line:null}).html;
 assert.match(h,/부자재·굿즈/);assert.match(h,/합계·순위에서 뺐어요/);assert.match(h,/ps-goods/);
 assert.ok(Object.keys(M.exportSheets(P,F)).includes('부자재·굿즈'));
});
