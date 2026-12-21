const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const M=require('../kr-groupbuys-model.js');
const P=require('../kr-groupbuys.js');
// 공구 관리 화면·모델. 이름·금액·수수료율은 모두 가짜 값이다(공개 레포).
const root=path.join(__dirname,'..');
const PR=[{id:'p1',name:'가상 브로우'},{id:'p2',name:'가상 파우치'}];
const ids=()=>{let n=0;return ()=>'new-'+(++n);};
const draft=patch=>({...M.emptyDraft(),name:'가상 공구',partner:'가상 인플루언서',start_on:'2026-12-01',end_on:'2026-12-07',commission_rate:'12.5',owner:'담당자',
 evidence_url:'https://drive.google.com/file/d/fake',products:[{product_id:'p1',sale_price:'19,000',expected_qty:'100'}],gifts:[{product_id:'p2',gift_text:'',qty:'100'}],...patch});

test('연결: 메뉴·스크립트 순서·화면 전환·검사 목록',()=>{
 const index=fs.readFileSync(path.join(root,'index.html'),'utf8'),app=fs.readFileSync(path.join(root,'app.js'),'utf8');
 assert.match(index,/onclick="go\('kr-b2c-close'\)"[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-groupbuys'\)" id="nav-kr-groupbuys">/);
 const order=['kr-groupbuys-model.js','kr-groupbuys.js','app.js?v=','globalThis.krGroupbuys=KrGroupbuysPage.mountTab({doc:document,client:sb,requests:changeRequests'].map(n=>index.indexOf(n));
 assert.ok(order.every(i=>i>0)&&order[0]<order[1]&&order[1]<order[2]&&order[2]<order[3],'model → page → app → mount');
 assert.match(app,/if\(page!=='kr-groupbuys'\)globalThis\.krGroupbuys\?\.hide\(\);/);
 assert.match(app,/if\(page==='kr-groupbuys'\)\{[^\n]*globalThis\.krGroupbuys\?\.show\(\);return;\}/);
 assert.match(fs.readFileSync(path.join(root,'package.json'),'utf8'),/node --check kr-groupbuys-model\.js && node --check kr-groupbuys\.js/);
 assert.match(fs.readFileSync(path.join(root,'admin-approvals.js'),'utf8'),/kr_groupbuys:'공구'/);
});

test('입력 검사: 확정 등록 필수 항목',()=>{
 assert.deepEqual(M.validate(draft(),{products:PR}),[]);
 const has=(patch,re)=>assert.ok(M.validate(draft(patch),{products:PR}).some(e=>re.test(e)),JSON.stringify(patch));
 has({name:' '},/공구명/);has({partner:''},/진행사/);has({sale_mode:'라이브'},/판매 방식/);has({end_on:'2026-11-30'},/시작일이 종료일보다/);
 has({start_on:''},/시작일과 종료일/);has({commission_rate:''},/수수료율/);has({commission_rate:'101'},/수수료율/);has({commission_rate:'1.234'},/수수료율/);
 has({owner:''},/담당자/);has({evidence_url:'http://x.com/a'},/https/);has({evidence_url:''},/https/);
 has({products:[]},/대상 상품을 1개 이상/);has({products:[M.emptyProduct()]},/대상 상품을 1개 이상/);
 has({products:[{product_id:'zz',sale_price:'1',expected_qty:'1'}]},/제품 마스터에서/);
 has({products:[{product_id:'p1',sale_price:'1',expected_qty:'1'},{product_id:'p1',sale_price:'1',expected_qty:'1'}]},/두 번/);
 has({products:[{product_id:'p1',sale_price:'1.5',expected_qty:'1'}]},/공구 판매가/);has({products:[{product_id:'p1',sale_price:'1',expected_qty:'0'}]},/예상 수량/);
 has({gifts:[]},/사은품 없음/);has({gifts:[M.emptyGift()]},/사은품 없음/);has({no_gift:true},/사은품 줄을 비워/);
 has({gifts:[{product_id:'',gift_text:'',qty:'1'}]},/상품을 고르거나/);has({gifts:[{product_id:'',gift_text:'가상 거울',qty:''}]},/수량/);
 has({sources:[{source_ref:'A1'}]},/숫자만/);has({sale_mode:'공구사 몰',sources:[{source_ref:'가!'}]},/주문번호/);
 assert.deepEqual(M.validate(draft({no_gift:true,gifts:[M.emptyGift()],sources:[{source_ref:'410'}]}),{products:PR}),[]);
 assert.deepEqual(M.validate(draft({gifts:[{product_id:'',gift_text:'가상 거울',qty:'5'}]}),{products:PR}),[]);
});

test('요청 작업: 새 공구는 공구 → 상품·사은품·출처 순서로 한 요청',()=>{
 const r=M.planChanges({draft:draft({sources:[{source_ref:' 410 '},{source_ref:'410'}]}),products:PR,newId:ids()});
 assert.deepEqual(r.errors,[]);
 assert.deepEqual(r.changes.map(c=>c[0]+':'+c[1]),['kr_groupbuys:insert','kr_groupbuy_products:insert','kr_groupbuy_gifts:insert','kr_groupbuy_sources:insert']);
 const [g,p,gi,s]=r.changes.map(c=>c[3]);
 assert.equal(g.id,'new-1');assert.equal(g.commission_rate,12.5);assert.equal(g.no_gift,false);assert.equal(g.close_state,'열림');
 assert.deepEqual(p,{id:'new-2',groupbuy_id:'new-1',product_id:'p1',sale_price:19000,expected_qty:100});
 assert.deepEqual(gi,{id:'new-3',groupbuy_id:'new-1',product_id:'p2',gift_text:'',qty:100});
 assert.deepEqual(s,{id:'new-4',groupbuy_id:'new-1',source_kind:'카페24 상품',source_ref:'410'});
 assert.equal(M.planChanges({draft:draft({name:''}),products:PR}).changes.length,0);
});

test('요청 작업: 수정은 바뀐 것만, 지우기가 먼저, 판매 방식을 바꾸면 옛 출처를 지운다',()=>{
 const g={id:'g1',name:'가상 공구',partner:'가상 인플루언서',brand:'엔트로피',sale_mode:'자사몰 링크',start_on:'2026-12-01',end_on:'2026-12-07',commission_rate:'12.50',owner:'담당자',
  evidence_url:'https://drive.google.com/file/d/fake',no_gift:false,close_state:'열림',note:'',created_at:'x',updated_at:'y'};
 const before={groupbuy:g,products:[{id:'gp1',groupbuy_id:'g1',product_id:'p1',sale_price:19000,expected_qty:100},{id:'other',groupbuy_id:'g2',product_id:'p1',sale_price:1,expected_qty:1}],
  gifts:[{id:'gg1',groupbuy_id:'g1',product_id:'p2',gift_text:'',qty:100}],sources:[{id:'gs1',groupbuy_id:'g1',source_kind:'카페24 상품',source_ref:'410'}]};
 const d=M.draftFrom(g,before);
 assert.deepEqual(d.products,[{id:'gp1',product_id:'p1',sale_price:'19000',expected_qty:'100'}]);assert.equal(d.commission_rate,'12.5');
 assert.deepEqual(M.planChanges({before,draft:d,products:PR}).changes,[],'그대로면 작업 없음');
 // 상품 바꿔 끼우기 + 출처 추가 + 상태 종료
 const d2={...d,close_state:'종료',products:[{product_id:'p2',sale_price:'1000',expected_qty:'5'}],sources:[...d.sources,{source_ref:'411'}]};
 const r=M.planChanges({before,draft:d2,products:PR,newId:ids()});
 assert.deepEqual(r.changes.map(c=>c[0]+':'+c[1]),['kr_groupbuy_products:delete','kr_groupbuys:update','kr_groupbuy_products:insert','kr_groupbuy_sources:insert']);
 assert.deepEqual(r.changes[1][3],{close_state:'종료'});assert.equal(r.changes[1][4],g);
 // 공구사 몰로 바꾸면 카페24 출처는 지워지고 새 출처는 보완 행
 const r2=M.planChanges({before,draft:{...d,sale_mode:'공구사 몰',sources:[{source_ref:'GB-1'}]},products:PR,newId:ids()});
 assert.deepEqual(r2.changes.map(c=>c[0]+':'+c[1]),['kr_groupbuy_sources:delete','kr_groupbuys:update','kr_groupbuy_sources:insert']);
 assert.equal(r2.changes[2][3].source_kind,'매출 보완행');
 // 사은품 없음으로 바꾸면 사은품 줄을 지운다
 const r3=M.planChanges({before,draft:{...d,no_gift:true,gifts:[]},products:PR});
 assert.deepEqual(r3.changes.map(c=>c[0]+':'+c[1]),['kr_groupbuy_gifts:delete','kr_groupbuys:update']);
});

test('상태·실적·경고',()=>{
 const base={id:'g1',name:'가',partner:'나',brand:'엔트로피',sale_mode:'자사몰 링크',start_on:'2026-12-01',end_on:'2026-12-07',commission_rate:'10',owner:'다',no_gift:false,close_state:'열림'};
 assert.equal(M.displayStatus(base,'2026-11-30'),'준비');assert.equal(M.displayStatus(base,'2026-12-07'),'진행');assert.equal(M.displayStatus(base,'2026-12-08'),'정산 대기');
 assert.equal(M.displayStatus({...base,close_state:'종료'},'2026-12-03'),'종료');
 const products=[{groupbuy_id:'g1',expected_qty:30},{groupbuy_id:'g1',expected_qty:20}],gifts=[{groupbuy_id:'g1'}];
 const stat={groupbuy_id:'g1',cafe24:{orders:3,units:40,gross:820000,returns:20000,outside_orders:2,products:[]}};
 const r=M.summarizeOne(base,{products,gifts,sources:[{groupbuy_id:'g1'}],stat,today:'2026-12-05',cafe24Through:{pshsh0801:'2026-12-04'}});
 assert.equal(r.status,'진행');assert.equal(r.gross,820000);assert.equal(r.units,40);assert.equal(r.expected,50);assert.equal(r.commission,82000);
 assert.deepEqual(r.warnings,['같은 상품번호로 공구 기간 앞뒤 30일에 주문 2건이 있습니다(실적에서 뺌).','카페24 자료가 2026-12-04까지라 실적이 아직 다 들어오지 않았습니다.']);
 const empty=M.summarizeOne(base,{today:'2026-12-02'});
 assert.deepEqual(empty.warnings,['대상 상품이 없습니다.',"사은품이 없습니다('사은품 없음' 표시도 없음).",'시작일이 지났는데 카페24 상품번호가 연결되지 않았습니다.']);
 assert.deepEqual(M.summarizeOne({...base,no_gift:true},{products,today:'2026-11-01'}).warnings,[],'시작 전에는 상품번호 경고 없음');
 const mall=M.summarizeOne({...base,sale_mode:'공구사 몰',no_gift:true},{products,today:'2026-12-20',stat:{ext:{gross:100,units:1,returns:0,missing:['GB-X']}},sources:[{groupbuy_id:'g1'}]});
 assert.equal(mall.status,'정산 대기');assert.equal(mall.gross,100);assert.deepEqual(mall.warnings,['보완 행 주문번호 GB-X를 찾지 못했습니다.']);
 assert.deepEqual(M.summarizeOne({...base,sale_mode:'공구사 몰',no_gift:true},{products,today:'2027-03-01'}).warnings,
  ['정산 금액(공동구매 보완 행)이 아직 연결되지 않았습니다.','종료 후 60일이 지났습니다. 정산을 확인하고 종료로 닫아 주세요.']);
 assert.deepEqual(M.summarizeOne({...base,close_state:'취소'},{today:'2026-12-05'}).warnings,[],'취소된 공구는 경고 없음');
 const s=M.summarize({groupbuys:[{...base,id:'a',close_state:'취소'},{...base,id:'b'},{...base,id:'c',start_on:'2027-01-01',end_on:'2027-01-02'}],
  stats:{stats:[{groupbuy_id:'a',cafe24:{gross:999}},{groupbuy_id:'b',cafe24:{gross:1000}}]},today:'2026-12-03'});
 assert.deepEqual(s.rows.map(r=>r.groupbuy.id+':'+r.status),['b:진행','c:준비','a:취소']);
 assert.equal(s.total.gross,1000,'취소된 공구는 합계에서 뺀다');assert.equal(s.total.commission,100);
 assert.deepEqual(M.summarize({groupbuys:[{...base,id:'a',close_state:'취소'},{...base,id:'b'}],today:'2026-12-03',filter:'열림'}).rows.map(r=>r.groupbuy.id),['b']);
});

test('화면: 목록과 등록 창은 값을 이스케이프하고 후보를 보여 준다',()=>{
 const g={id:'g1',name:'<b>가상</b>',partner:'나',brand:'엔트로피',sale_mode:'자사몰 링크',start_on:'2026-12-01',end_on:'2026-12-07',commission_rate:'10',owner:'다',no_gift:true,close_state:'열림'};
 const s=M.summarize({groupbuys:[g],products:[{groupbuy_id:'g1',expected_qty:5}],sources:[{groupbuy_id:'g1'}],
  stats:{cafe24_through:{pshsh0801:'2026-12-20'},stats:[{groupbuy_id:'g1',cafe24:{gross:1000,units:1,returns:0,outside_orders:0,products:[{product_no:'410',name:'[히든링크] 가상',units:1,gross:1000}]}}]},today:'2026-12-03'});
 const html=P.renderList(s,{stats:{cafe24_through:{pshsh0801:'2026-12-20'}}});
 assert.doesNotMatch(html,/<b>가상<\/b>/);assert.match(html,/&lt;b&gt;가상/);assert.match(html,/410번 \[히든링크\] 가상 1개/);assert.match(html,/1 \/ 5/);
 const form=P.renderForm(draft({sources:[{source_ref:'410'}]}),{products:PR,candidates:{cafe24:[{mall:'pshsh0801',product_no:'410',name:'이미',first_on:'a',last_on:'b',units:1,flagged:true},
  {mall:'pshsh0801',product_no:'500',name:'<i>공구</i>',first_on:'2026-12-01',last_on:'2026-12-02',units:3,flagged:true},{mall:'pshsh0821',product_no:'600',name:'다른 몰',first_on:'a',last_on:'b',units:1,flagged:false}],ext:[]}});
 assert.match(form,/data-add-s="500"/);assert.doesNotMatch(form,/data-add-s="410"/,'이미 넣은 출처는 후보에서 뺀다');assert.doesNotMatch(form,/data-add-s="600"/,'다른 몰 후보는 뺀다');
 assert.doesNotMatch(form,/<i>공구<\/i>/);assert.match(form,/value="p1" selected/);
 const mallForm=P.renderForm(draft({sale_mode:'공구사 몰'}),{products:PR,candidates:{cafe24:[],ext:[{order_id:'GB-1',first_on:'2026-11-30',last_on:'2026-11-30',gross:5000}]}});
 assert.match(mallForm,/data-add-s="GB-1"/);assert.match(mallForm,/공동구매 보완 행 주문번호/);
 assert.doesNotMatch(P.renderForm(draft({no_gift:true}),{products:PR}),/data-add-g/,'사은품 없음이면 사은품 줄 없음');
});

test('화면: 제출하면 변경 요청 한 건을 올리고 다시 불러온다',async()=>{
 const calls=[];
 const table=rows=>({select(){return this;},order(){return this;},then(res){return Promise.resolve({data:rows,error:null}).then(res);}});
 const client={from:name=>table(name==='products'?PR:[]),rpc:name=>Promise.resolve({data:name==='get_kr_groupbuy_stats'?{stats:[],cafe24_through:{}}:{cafe24:[],ext:[]},error:null})};
 const requests={row:async(table,action,key,values,before)=>({table,action,key,values,before}),submit:async ops=>{calls.push(ops);return {id:'r1',status:'pending'};}};
 const els={};const doc={getElementById:id=>els[id]||(els[id]={innerHTML:''}),body:{appendChild(){}},
  createElement:()=>({style:{},setAttribute(){},addEventListener(){},showModal(){},close(){},remove(){},querySelector:()=>null,innerHTML:''})};
 const notes=[];
 const page=P.mountTab({client,requests,doc,notify:m=>notes.push(m)});
 await page.load();
 page.openForm(null);
 Object.assign(page.state.draft,draft());
 await page.submit();
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].map(o=>o.table+':'+o.action),['kr_groupbuys:insert','kr_groupbuy_products:insert','kr_groupbuy_gifts:insert']);
 assert.match(notes[0],/승인하면/);
 // 검사에 걸리면 제출하지 않는다
 page.openForm(null);page.state.draft.name='';await page.submit();
 assert.equal(calls.length,1);assert.ok(page.state.formErrors.some(e=>/공구명/.test(e)));
});
