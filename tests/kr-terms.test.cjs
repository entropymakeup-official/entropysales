const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const K=require('../kr-terms-model.js');
const C=require('../contracts.js');
// 국내 영업관리 2단계 화면 계산(kr-terms-model.js). 값은 모두 가짜다(공개 레포).
const root=path.join(__dirname,'..');
const CH='c1',CH2='c2',ST='s1',ST2='s9',K1='k1';
let n=0;const newId=()=>'n'+(++n);
const channels=[{id:CH,channel_code:'test-mall',channel_name:'가상몰',customer_id:'u1',settle_model:'위탁',close_scope:'대상',sort_order:1},{id:CH2,channel_code:'test-store',channel_name:'가상 매장',customer_id:'u2',operator_customer_id:'u3',settle_model:'특약매입',close_scope:'대상',sort_order:2}];
const stores=[{id:ST,channel_id:CH2,store_name:'1호점'},{id:ST2,channel_id:'other',store_name:'다른 점포'}];
const contracts=[{id:K1,customer_id:'u1',name:'가상 입점 약관',status:'유효',term_type:'기간 없음',start_date:'2026-01-01'},{id:'k2',customer_id:'u3',name:'운영대행 계약',status:'유효',start_date:'2026-01-01',end_date:'2026-02-15',notice_date:'2026-01-20'},{id:'k3',customer_id:'u9',name:'남의 계약'}];
const draft=patch=>({...K.emptyTerm(CH,'2026-03-01'),fee_rate:'10',rules:[{...K.emptyRule(),pay_day:'10'}],...patch});

test('메뉴·스크립트·검사 명령 연결',()=>{
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8'),app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  assert.match(index,/id="nav-kr-channels">[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-terms'\)" id="nav-kr-terms">/);
  const order=['kr-terms-model.js','kr-terms.js','app.js?v='].map(x=>index.indexOf(x));
  assert.ok(order.every(i=>i>0)&&order[0]<order[1]&&order[1]<order[2]);
  assert.match(app,/if\(page==='kr-terms'\)\{[^\n]*globalThis\.krTerms\?\.show\(\);return;\}/);
  assert.match(app,/if\(page!=='kr-terms'\)globalThis\.krTerms\?\.hide\(\);/);
  assert.match(fs.readFileSync(path.join(root,'package.json'),'utf8'),/node --check kr-terms-model\.js && node --check kr-terms\.js/);
  assert.match(fs.readFileSync(path.join(root,'admin-approvals.js'),'utf8'),/kr_trade_terms:'국내 거래조건'/);
});

test('입력 검사: 필수값, 비율, 근거, 점포, 지급 규칙',()=>{
  const ctx={stores,contracts,terms:[]};
  assert.deepEqual(K.validateTerm(draft({}),ctx),[]);
  const bad=(patch,re)=>assert.ok(K.validateTerm(draft(patch),ctx).some(e=>re.test(e)),JSON.stringify(patch));
  bad({effective_from:'2026-02-30'},/시작일/);
  bad({effective_to:'2026-02-01'},/종료일이 시작일보다/);
  bad({sales_basis:'주문일'},/매출 기준/);
  bad({fee_rate:'101'},/수수료율/);bad({fee_rate:'1.2345'},/수수료율/);bad({supply_rate:'-1'},/공급가율/);
  bad({verified_by:'계약서'},/계약서를 골라/);
  bad({verified_by:'정산화면'},/근거 링크/);
  bad({evidence_url:'drive'},/http/);
  bad({channel_id:CH2,store_id:ST2},/이 채널의 점포/);
  bad({contract_id:'zz'},/계약서를 다시/);
  bad({rules:[]},/한 줄 이상/);
  bad({rules:[{...K.emptyRule(),pay_day:'10',day_offset:'40'}]},/하나만/);
  bad({rules:[K.emptyRule()]},/하나만/);
  bad({rules:[{...K.emptyRule(),pay_day:'32'}]},/1~31/);
  bad({rules:[{...K.emptyRule(),month_offset:'13',pay_day:'10'}]},/0~12/);
  bad({rules:[{...K.emptyRule(),share_pct:'60',pay_day:'10'}]},/합이 100%/);
  assert.deepEqual(K.validateTerm(draft({verified_by:'계약서',contract_id:K1,rules:[{...K.emptyRule(),share_pct:'60',pay_day:'10'},{...K.emptyRule(2),share_pct:'40',base:'계산서 작성일',month_offset:'0',day_offset:'40'}]}),ctx),[]);
});

test('조건 변경: 지금 조건을 새 시작일 전날로 끝내고 새 줄·지급 규칙·계약 범위를 한 요청으로',()=>{
  const current={id:'t1',channel_id:CH,store_id:null,effective_from:'2026-01-01',effective_to:null,sales_basis:'구매확정',close_cycle:'월',fee_rate:'12.000',invoice_issue_type:'플랫폼 발행',verified_by:'추정'};
  const plan=K.planChanges({draft:draft({contract_id:K1,verified_by:'계약서',rules:[{...K.emptyRule(),pay_day:'10'}]}),before:{terms:[current],rules:[],scopes:[],stores,contracts},newId});
  assert.deepEqual(plan.errors,[]);
  assert.deepEqual(plan.changes.map(c=>c[0]+':'+c[1]),['kr_trade_terms:update','kr_trade_terms:insert','kr_payment_rules:insert','kr_contract_scopes:insert']);
  assert.deepEqual(plan.changes[0][3],{effective_to:'2026-02-28'});
  assert.equal(plan.changes[0][4],current);
  const term=plan.changes[1][3];
  assert.equal(term.fee_rate,10);assert.equal(term.store_id,null);assert.equal(term.effective_to,null);
  assert.deepEqual(plan.changes[2][3],{id:plan.changes[2][3].id,term_id:term.id,seq:1,share_pct:100,base:'마감월 말일',month_offset:1,pay_day:10,day_offset:null});
  // 이미 연결된 계약 범위는 다시 넣지 않는다
  const again=K.planChanges({draft:draft({contract_id:K1}),before:{terms:[current],scopes:[{contract_id:K1,channel_id:CH,store_id:null}],stores,contracts},newId});
  assert.ok(!again.changes.some(c=>c[0]==='kr_contract_scopes'));
  // 지금 조건보다 앞선 시작일, 뒤에 이미 있는 조건, 점포가 다르면 겹치지 않음
  assert.match(K.planChanges({draft:draft({effective_from:'2025-12-01'}),before:{terms:[current],stores,contracts}}).errors.join(),/겹치는/);
  const closed={...current,effective_to:'2026-12-31'};
  assert.match(K.planChanges({draft:draft({effective_from:'2026-06-01'}),before:{terms:[closed],stores,contracts}}).errors.join(),/겹치는/);
  const future={...current,id:'t9',effective_from:'2026-09-01'};
  assert.match(K.planChanges({draft:draft({effective_from:'2026-06-01'}),before:{terms:[{...current,effective_to:'2026-05-31'},future],stores,contracts}}).errors.join(),/겹치는/);
  assert.match(K.planChanges({draft:draft({effective_from:'2026-06-01',effective_to:'2026-06-30'}),before:{terms:[future],stores,contracts},newId}).errors.join(),/^$/);
  const storeTerm={...current,id:'t5',channel_id:CH2,store_id:ST};
  assert.deepEqual(K.planChanges({draft:draft({channel_id:CH2}),before:{terms:[storeTerm],stores,contracts},newId}).changes.map(c=>c[1]),['insert','insert']);
});

test('잘못 넣은 값 고치기: 바뀐 칸만 고치고 지급 규칙은 바뀌면 다시 넣는다',()=>{
  const t={id:'t1',channel_id:CH,store_id:null,contract_id:null,effective_from:'2026-01-01',effective_to:null,sales_basis:'구매확정',close_cycle:'월',fee_rate:'12.000',supply_rate:null,invoice_issue_type:'플랫폼 발행',invoice_due_rule:'',discount_share:'',return_terms:'',late_interest_rate:null,verified_by:'추정',evidence_url:'',note:''};
  const rules=[{id:'r1',term_id:'t1',seq:1,share_pct:'100.000',base:'마감월 말일',month_offset:1,pay_day:10,day_offset:null}];
  const d=K.draftFrom(t,rules);
  assert.equal(d.fee_rate,'12.000');assert.equal(d.rules[0].pay_day,'10');
  assert.deepEqual(K.planChanges({draft:d,before:{terms:[t],rules,stores,contracts}}).changes,[]);
  const fixed=K.planChanges({draft:{...d,fee_rate:'11.5',note:'정산서 재확인'},before:{terms:[t],rules,stores,contracts}});
  assert.deepEqual(fixed.changes.map(c=>[c[0],c[1],c[3]]),[['kr_trade_terms','update',{fee_rate:11.5,note:'정산서 재확인'}]]);
  const split=K.planChanges({draft:{...d,rules:[{...d.rules[0],share_pct:'50'},{...K.emptyRule(2),share_pct:'50',pay_day:'25'}]},before:{terms:[t],rules,stores,contracts},newId});
  assert.deepEqual(split.changes.map(c=>c[0]+':'+c[1]),['kr_payment_rules:delete','kr_payment_rules:insert','kr_payment_rules:insert']);
  assert.match(K.planChanges({draft:{...d,id:'gone'},before:{terms:[t]}}).errors.join(),/찾을 수 없습니다/);
});

test('목록: 현재·예정·지난 조건, 계약 연결과 확인할 점',()=>{
  const terms=[
    {id:'a',channel_id:CH,effective_from:'2025-01-01',effective_to:'2025-12-31',sales_basis:'구매확정',close_cycle:'월',invoice_issue_type:'플랫폼 발행',verified_by:'추정',contract_id:null},
    {id:'b',channel_id:CH,effective_from:'2026-01-01',effective_to:null,sales_basis:'구매확정',close_cycle:'월',fee_rate:'10',invoice_issue_type:'플랫폼 발행',verified_by:'계약서',contract_id:K1},
    {id:'c',channel_id:CH2,store_id:ST,effective_from:'2026-03-01',effective_to:null,sales_basis:'판매일',close_cycle:'월',invoice_issue_type:'역발행',verified_by:'추정',contract_id:null}];
  const rules=[{term_id:'b',seq:1,share_pct:60,base:'마감월 말일',month_offset:1,pay_day:10},{term_id:'b',seq:2,share_pct:40,base:'계산서 작성일',month_offset:0,day_offset:40}];
  const r=K.groupForList({customers:[{id:'u1',name:'가상 법인'}],channels,stores,terms,rules,scopes:[{contract_id:'k2',channel_id:CH2}],contracts},{},'2026-02-01');
  const [mall,store]=r.rows;
  assert.deepEqual(mall.current.map(t=>t.id),['b']);assert.deepEqual(mall.past.map(t=>t.id),['a']);assert.deepEqual(mall.flags,[]);
  assert.equal(K.paymentText(mall.current[0].rules),'마감월 말일 기준 1달 뒤 10일 60% · 계산서 작성일 기준 40일 뒤 40%');
  assert.equal(K.termSummary(mall.current[0]),'구매확정 기준 · 월 정산 · 수수료 10% · 플랫폼 발행');
  assert.deepEqual(store.upcoming.map(t=>t.id),['c']);
  assert.deepEqual(store.flags,['현재 조건 없음','계약 기한 확인']);
  assert.deepEqual(store.contracts[0].alerts,['만료 D-14','통보기한 지남']);
  assert.deepEqual(r.counts,{channels:2,noTerms:1,estimated:0,noContract:0,contractAlerts:1});
  assert.deepEqual(K.groupForList({channels,stores,terms,rules,contracts},{show:'none'},'2026-02-01').rows.map(x=>x.channel.id),[CH2]);
  assert.deepEqual(K.groupForList({channels,stores,terms,rules,contracts},{q:'매장'},'2026-02-01').rows.map(x=>x.channel.id),[CH2]);
  assert.deepEqual(K.contractsForChannel(contracts,channels[1]).map(c=>c.id),['k2']);
  assert.equal(K.paymentText([{seq:1,share_pct:100,base:'마감월 말일',month_offset:2,pay_day:31}]),'마감월 말일 기준 2달 뒤 말일');
});

test('계약서: 기간 없는 계약은 종료일 없이 유효, 국내 칸은 입력 필요 표시에서 뺀다, 국내·해외 전환',()=>{
  const base={customer_id:'00000000-0000-0000-0000-000000000001',name:'입점 약관',status:'유효',start_date:'2026-01-01'};
  assert.throws(()=>C.normalize(base),/기간 없음/);
  const v=C.normalize({...base,term_type:'기간 없음',contract_type:'입점·위탁판매',contract_form:'약관동의',original_status:'사본만'});
  assert.equal(v.end_date,null);assert.equal(v.term_type,'기간 없음');assert.equal(v.contract_form,'약관동의');
  assert.equal(C.normalize({...base,end_date:'2026-12-31'}).term_type,'기간 정함');
  assert.throws(()=>C.normalize({...base,term_type:'기간 없음',contract_form:'구두'}),/계약 형태/);
  assert.ok(C.isDomestic('South Korea')&&C.isDomestic('대한민국')&&!C.isDomestic('Japan'));
  const customers=[{id:'00000000-0000-0000-0000-000000000001',name:'국내사',country:'South Korea'},{id:'00000000-0000-0000-0000-000000000002',name:'Overseas Co',country:'Japan'}];
  const rows=[{id:'a',customer_id:customers[0].id,name:'국내 계약',status:'초안'},{id:'b',customer_id:customers[1].id,name:'Overseas deal',status:'초안'}];
  const html=C.renderList({rows,customers,documents:[],today:'2026-01-01',filter:{region:'국내'}});
  assert.match(html,/국내 계약/);assert.doesNotMatch(html,/Overseas deal/);
});
