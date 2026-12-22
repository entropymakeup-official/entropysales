const {test}=require('node:test');
const assert=require('node:assert/strict');
const M=require('../kr-ledgers-model.js');
// 국내 영업관리 3단계 화면 계산. 값은 모두 가짜다(공개 레포).
const types=[['위탁','SALE',1,0,1],['위탁','DISCOUNT',-1,0,-1],['위탁','FEE',-1,1,-1],['위탁','FEE_CUT',0,-1,0],['위탁','DEDUCT',-1,1,-1],['위탁','ADD',1,0,1],['위탁','EXTRA',0,1,0],['사입','SUPPLY',1,1,1],['사입','NET',1,1,1]]
 .map(([settle_model,line_code,settle_sign,invoice_sign,pay_sign])=>({settle_model,line_code,settle_sign,invoice_sign,pay_sign}));
const L=(line_code,amount,model='위탁')=>({ledger_id:'g1',settle_model:model,line_code,amount});
const sample=[L('SALE',1000000),L('DISCOUNT',50000),L('FEE',250000),L('FEE_CUT',100000),L('DEDUCT',30000),L('ADD',20000)];

test('계산: 요청서 가상 예시와 빈 금액',()=>{
  assert.deepEqual(M.calc(sample,types,{settle_amount:null}),{settle:690000,invoice:180000,pay:690000,unknown:false,lineCount:6,diff:null});
  assert.equal(M.calc(sample,types,{settle_amount:'680000'}).diff,10000);
  const u=M.calc([...sample,L('EXTRA',null)],types,{settle_amount:690000});
  assert.equal(u.unknown,true);assert.equal(u.diff,null);
  assert.equal(M.calc([],types,{settle_amount:0}).diff,0);
});

test('마감 조건 메시지',()=>{
  const base={close_scope:'대상',settle_status:'확인',settle_amount:690000,invoice_required:true,diff_note:'',settle_note:''};
  const c=M.calc(sample,types,base);const done=[{status:'완료'}];
  assert.deepEqual(M.closeProblems(base,c,done),[]);
  assert.match(M.closeProblems({...base,close_scope:'제외'},c,done).join(),/마감 대상이 아닙니다/);
  assert.match(M.closeProblems({...base,settle_status:'미확인'},c,done).join(),/정산 상태/);
  assert.match(M.closeProblems({...base,settle_amount:1},M.calc(sample,types,{settle_amount:1}),done).join(),/검산 차이 사유/);
  assert.match(M.closeProblems(base,{...c,unknown:true,diff:null},done).join(),/정산 메모/);
  assert.match(M.closeProblems(base,c,[]).join(),/계산서/);
  assert.match(M.closeProblems(base,c,[{status:'기안중'}]).join(),/계산서/);
  assert.deepEqual(M.closeProblems({...base,invoice_required:false},c,[]),[]);
  assert.match(M.closeProblems({...base,closed_at:'2026-02-01'},c,done).join(),/이미 마감/);
});

test('오류 문구와 단계',()=>{
  assert.match(M.errorText({message:'KR_LEDGER_CLOSED'}),/마감된 장부/);
  assert.match(M.errorText({message:'KR_LINE_MODEL_MISMATCH'}),/거래 방식/);
  assert.match(M.errorText({message:'APPROVAL_REQUIRED: x'}),/변경 요청/);
  assert.equal(M.errorText({message:'other'}),'other');
  const s=M.stageOf({close_scope:'대상',settle_status:'확인',invoice_required:true},M.calc(sample,types,{}),[{status:'예정'}]);
  assert.deepEqual(s,{sales:'완료',settle:'완료',invoice:'남음'});
  assert.equal(M.stageOf({close_scope:'대상',settle_status:'미확인',invoice_required:false},M.calc([],types,{}),[]).sales,'남음');
});

test('현황판 요약',()=>{
  const channels=[{id:'a',channel_name:'가상몰',settle_model:'위탁',sort_order:1},{id:'b',channel_name:'가상 사입',settle_model:'사입',sort_order:2},{id:'x',channel_name:'가상 제외',settle_model:'위탁',sort_order:3}];
  const ledgers=[{id:'g1',channel_id:'a',month:'2026-01',close_scope:'대상',settle_status:'확인',settle_amount:690000,invoice_required:true,closed_at:'2026-02-05',handover_needed:true,handover_note:'가상 넘길 일'},
   {id:'g2',channel_id:'b',month:'2026-01',close_scope:'대상',settle_status:'미확인',settle_amount:null,invoice_required:true},
   {id:'g3',channel_id:'x',month:'2026-01',close_scope:'제외',scope_note:'제외',settle_status:'미확인',invoice_required:true},
   {id:'g9',channel_id:'a',month:'2025-12',close_scope:'대상',settle_status:'확인'}];
  const lines=[...sample,{ledger_id:'g2',settle_model:'사입',line_code:'SUPPLY',amount:300000}];
  const b=M.board('2026-01',channels,ledgers,lines,types,[{ledger_id:'g1',status:'완료'}]);
  assert.equal(b.target,2);assert.equal(b.excluded,1);assert.equal(b.closed,1);
  assert.equal(b.salesConsign,1000000);assert.equal(b.salesBuy,300000);
  assert.equal(b.settledTotal,690000);
  assert.deepEqual(b.remaining,{sales:0,settle:1,invoice:1});
  assert.deepEqual(b.handover.map(h=>h.note),['가상 넘길 일']);
  assert.deepEqual(b.rows.map(r=>[r.channel.channel_name,r.group]),[['가상몰','위탁'],['가상 사입','매입·사입']]);
  assert.equal(b.rows[0].feeRate,25);
});

test('항목 변경 요청 만들기',()=>{
  const g={id:'g1',settle_model:'위탁'};
  assert.deepEqual(M.lineChange(g,{line_code:'FEE',amount:'1,000',item_name:' 수수료 '},'위탁'),['kr_ledger_lines','insert',null,{ledger_id:'g1',settle_model:'위탁',line_code:'FEE',amount:1000,item_name:'수수료',note:'',store_id:null},null]);
  const before={id:'l1',ledger_id:'g1',settle_model:'위탁',line_code:'FEE',amount:1000,item_name:'',note:'',store_id:null};
  assert.deepEqual(M.lineChange(g,{...before,amount:'',_before:before},'위탁'),['kr_ledger_lines','update',{id:'l1'},{amount:null},before]);
});

const fs=require('node:fs');const path=require('node:path');
test('메뉴·스크립트·검사 명령·라벨 연결',()=>{
  const root=path.join(__dirname,'..');
  const index=fs.readFileSync(path.join(root,'index.html'),'utf8'),app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  assert.match(index,/id="nav-kr-terms">[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-ledgers'\)" id="nav-kr-ledgers">[^\n]*\n\s*<div class="ni" data-region="kr" onclick="go\('kr-close-board'\)" id="nav-kr-close-board">/);
  const order=['kr-terms.js','kr-ledgers-model.js','kr-ledgers.js','app.js?v='].map(x=>index.indexOf(x));
  assert.ok(order.every(i=>i>0)&&order.every((v,i)=>!i||order[i-1]<v));
  assert.match(app,/if\(page==='kr-ledgers'\)\{[^\n]*globalThis\.krLedgers\?\.show\('ledger'\);return;\}/);
  assert.match(app,/if\(page==='kr-close-board'\)\{[^\n]*globalThis\.krLedgers\?\.show\('board'\);return;\}/);
  assert.match(app,/if\(page!=='kr-ledgers'&&page!=='kr-close-board'\)globalThis\.krLedgers\?\.hide\(\);/);
  assert.match(fs.readFileSync(path.join(root,'package.json'),'utf8'),/node --check kr-ledgers-model\.js && node --check kr-ledgers\.js/);
  assert.match(fs.readFileSync(path.join(root,'admin-approvals.js'),'utf8'),/kr_ledgers:'국내 월 장부'/);
});

test('기준표는 id 없이 정렬해 읽는다',()=>{
  const src=fs.readFileSync(path.join(__dirname,'..','kr-ledgers.js'),'utf8');
  assert.match(src,/readAll\('kr_line_types',null,\['settle_model','line_code'\]\)/);
});
