const {test}=require('node:test');const assert=require('node:assert/strict');
const M=require('../support-model.js');
global.SupportModel=M;
const P=require('../support.js');
const S=require('../logistics-standalone.js');
const NOW=Date.UTC(2026,10,27,1);

function fakeClient(handler){
 const calls=[];
 const builder=(table)=>{const q={table,ops:[]};const chain={};
  for(const m of ['select','insert','update','upsert','delete','eq','order','limit','range','in','gte'])chain[m]=(...a)=>{q.ops.push([m,...a]);return chain;};
  chain.single=()=>{q.ops.push(['single']);return chain;};
  chain.then=(res,rej)=>{calls.push(q);return Promise.resolve(handler(q)).then(res,rej);};
  return chain;};
 const storage={from:bucket=>({
  upload:async(p)=>{calls.push({table:'storage:'+bucket,ops:[['upload',p]]});return handler({table:'storage:'+bucket,ops:[['upload',p]]});},
  remove:async ps=>{calls.push({table:'storage:'+bucket,ops:[['remove',ps]]});return handler({table:'storage:'+bucket,ops:[['remove',ps]]});},
  createSignedUrl:async(p,s)=>handler({table:'storage:'+bucket,ops:[['sign',p,s]]})})};
 const rpc=(name,args)=>{const q={table:'rpc:'+name,ops:[['rpc',args]]};calls.push(q);return Promise.resolve(handler(q));};
 return {client:{from:builder,storage,rpc},calls};
}
const draft={type_code:'tax_invoice',title_text:'데모 11월 계산서',counterparty_text:'데모거래처',due_date:'2026-11-30',amount_text:' 1,000,000원 ',issue_date:'',note_text:''};
const base={id:'r1',type_code:'tax_invoice',title_text:'데모 <계산서>',counterparty_text:'데모거래처',requester_email:'req@entropymakeup.com',status_code:'in_progress',due_date:'2026-11-26',created_at:'2026-11-25T00:00:00Z'};
const taxDetails={issue_kind:'normal',tax_kind:'zero',partner_kind:'existing',sales_kind:'delivery',biz_no:'000-00-00000',written_date:'2026-11-30',
 supply_amount:1000000,vat_amount:0,total_amount:1000000,pc_pending:true};

test('모델: 종류 목록과 Flex·완료 규칙',()=>{
 assert.equal(Object.keys(M.TYPES).length,10);
 assert.equal('business_doc' in M.TYPES,false);
 assert.equal(M.TYPE_LABELS.business_doc,'사업자 서류');
 assert.equal(M.needsFlex('tax_invoice',{}),true);
 assert.equal(M.needsFlex('card',{}),false);
 assert.equal(M.needsFlex('etc',{sub_kind:'purchase_trip'}),true);
 assert.match(M.validateDraft({type_code:'etc',title_text:'데모 출장',counterparty_text:'데모',flex_url:'',details:{sub_kind:'purchase_trip'}},{create:true}).join(),/구매·출장 요청은 Flex/);
 assert.equal(M.needsFlex('etc',{sub_kind:'grant'}),false);
 assert.equal(M.needsResultFile('card'),false);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'card',fields:{result_text:''}}).reason,M.errorMessage('SUPPORT_RESULT_TEXT_REQUIRED'));
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'card',fields:{result_text:'등록함'}}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'tax_invoice',resultFiles:0}).ok,false);
 // Flex 필요 종류: 링크 없으면 처리중·완료 불가, 2026-12-07 이전 요청은 예외, 보류는 가능
 const NEW='2026-12-07T03:00:00Z',OLD='2026-12-01T08:00:00Z';
 assert.equal(M.checkTransition({isHandler:true,from:'requested',to:'in_progress',type:'tax_invoice',fields:{flex_url:'',created_at:NEW}}).reason,M.errorMessage('SUPPORT_FLEX_REQUIRED'));
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',type:'seal',resultFiles:1,fields:{flex_url:'',created_at:NEW}}).reason,M.errorMessage('SUPPORT_FLEX_REQUIRED'));
 assert.equal(M.checkTransition({isHandler:true,from:'requested',to:'in_progress',type:'tax_invoice',fields:{flex_url:'https://flex.team/w/1',created_at:NEW}}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'requested',to:'in_progress',type:'tax_invoice',fields:{flex_url:'',created_at:OLD}}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'requested',to:'on_hold',type:'tax_invoice',fields:{flex_url:'',created_at:NEW,status_note_text:'Flex 대기'}}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'requested',to:'in_progress',type:'card',fields:{flex_url:'',created_at:NEW}}).ok,true);
});

test('모델: 새 요청 검사 — Flex, 종류별 필수, 조건부 필수, 급한 이유',()=>{
 const NOWMS=Date.UTC(2026,11,1,1);
 const ok={type_code:'tax_invoice',title_text:'데모 11월',counterparty_text:'데모거래처',due_date:'2026-12-10',flex_url:'https://flex.team/w/1',details:taxDetails};
 assert.deepEqual(M.validateDraft(ok,{create:true,nowMs:NOWMS}),[]);
 // Flex 링크는 등록 때 없어도 된다(처리 전에 붙임)
 assert.deepEqual(M.validateDraft({...ok,flex_url:''},{create:true,nowMs:NOWMS}),[]);
 assert.match(M.validateDraft({...ok,flex_url:'https://example.com'},{create:true,nowMs:NOWMS}).join(),/flex\.team/);
 assert.match(M.validateDraft({...ok,details:{...taxDetails,pc_pending:false}},{create:true,nowMs:NOWMS}).join(),/구매확인서 번호/);
 assert.match(M.validateDraft({...ok,details:{...taxDetails,issue_kind:'amend'}},{create:true,nowMs:NOWMS}).join(),/원본 승인번호/);
 assert.match(M.validateDraft({...ok,due_date:'2026-12-03'},{create:true,nowMs:NOWMS}).join(),/급한 이유/);
 assert.deepEqual(M.validateDraft({...ok,due_date:'2026-12-03',details:{...taxDetails,urgent_reason:'거래처 마감'}},{create:true,nowMs:NOWMS}),[]);
 const seal={type_code:'seal',title_text:'데모 날인',counterparty_text:'데모사',flex_url:'https://flex.team/w/2',
  details:{doc_name:'데모 계약서',seal_method:'physical',reviewed:true,reviewer:'데모 검토자'}};
 assert.match(M.validateDraft(seal,{create:true,nowMs:NOWMS,fileCount:0}).join(),/계약서 파일/);
 assert.deepEqual(M.validateDraft(seal,{create:true,nowMs:NOWMS,fileCount:1}),[]);
 assert.match(M.validateDraft({...seal,details:{...seal.details,reviewed:false}},{create:true,nowMs:NOWMS,fileCount:1}).join(),/내부 검토/);
 // 수정(create 아님)은 상세 필수 검사를 하지 않는다(이전 요청 보호)
 assert.deepEqual(M.validateDraft({type_code:'tax_invoice',title_text:'옛 요청',counterparty_text:'데모'}),[]);
 for(const t of Object.keys(M.TYPES))for(const f of M.visibleFields(t,{},{}))assert.ok(f.key&&f.label&&f.kind,`${t}.${f.key}`);
});

test('모델: 공개 요약은 금액·사업자번호를 빼고, 부가세 나누기·주문 합계·Flex 복사 글',()=>{
 const s=M.summaryFor('tax_invoice',taxDetails);
 assert.match(s,/정발행 · 영세 · 작성 11\/30/);
 assert.doesNotMatch(s,/1,000,000|1000000|000-00/);
 assert.ok(M.summaryFor('payment',{payee:'데모업체',total_amount:5000000}).length<=200);
 assert.doesNotMatch(M.summaryFor('payment',{payee:'데모업체',total_amount:5000000}),/5,000,000|5000000/);
 assert.deepEqual(M.splitVat(2200000),{supply:2000000,vat:200000});
 assert.deepEqual(M.splitVat(657475),{supply:597704,vat:59771});
 assert.equal(M.paidTotal([{sales_type:'Paid',qty:2,price:100},{sales_type:'Lost',qty:1,price:999},{sales_type:'Paid',qty:1,price:5,amount_override:50}]),250);
 const copy=M.flexCopyText({...taxDetails,invoice_ids:['i1']},[{id:'i1',no:'DM_1'}]);
 const order=['작성일자','발행일자','거래처 구분','매출 구분','과세 구분','공급가액','세액','합계','포함 주문'].map(k=>copy.indexOf(k));
 assert.ok(order.every(i=>i>=0)&&order.every((v,i,a)=>!i||a[i-1]<v),copy);
 assert.match(copy,/익월 10일까지/);
 assert.equal(M.passwordHit(['로그인 비번 1234']),true);
 assert.equal(M.passwordHit(['pw: abc']),true);
 assert.equal(M.passwordHit(['Password=abc']),true);
 assert.equal(M.passwordHit(['보관 위치: 1Password 금고']),false);
});


test('모델: 전환·완료 조건·요청자 파일 종류·입력 검증',()=>{
 assert.deepEqual(M.allowedNext({isHandler:true,from:'requested'}),['in_progress','done','on_hold','canceled']);
 assert.deepEqual(M.allowedNext({isHandler:false,isOwner:true,from:'requested'}),['canceled']);
 assert.deepEqual(M.allowedNext({isHandler:false,isOwner:true,from:'in_progress'}),[]);
 assert.deepEqual(M.allowedNext({isHandler:true,from:'done'}),['in_progress']);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',resultFiles:0}).ok,false);
 assert.equal(M.checkTransition({isHandler:true,from:'in_progress',to:'done',resultFiles:1}).ok,true);
 assert.equal(M.checkTransition({isHandler:true,from:'done',to:'in_progress',fields:{}}).reason,M.errorMessage('SUPPORT_NOTE_REQUIRED'));
 assert.deepEqual(Object.keys(M.fileKindsFor(false)),['request','etc']);
 assert.deepEqual(Object.keys(M.fileKindsFor(true)),['request','result','etc']);
 assert.deepEqual(M.validateDraft(draft),[]);
 assert.equal(M.validateDraft({...draft,type_code:'',title_text:''}).length,2);
 assert.equal(M.toInsertRow(draft).amount_text,'1,000,000원');
 assert.equal(M.toInsertRow(draft).issue_date,null);
 assert.equal(M.isLate(base,NOW),true);
 const list=[base,{...base,id:'r2',status_code:'done',done_at:'2026-11-20T00:00:00Z'},{...base,id:'r3',status_code:'on_hold',requester_email:'x@entropymakeup.com'}];
 assert.deepEqual(M.filterTab(list,'todo',{nowMs:NOW}).map(r=>r.id),['r1']);
 assert.deepEqual(M.filterTab(list,'done',{nowMs:NOW}).map(r=>r.id),['r2']);
 assert.deepEqual(M.filterTab(list,'mine',{email:'REQ@entropymakeup.com',nowMs:NOW}).map(r=>r.id),['r1','r2']);
 assert.equal(M.errorMessage(new Error('new row violates row-level security policy')),M.errorMessage('SUPPORT_FORBIDDEN'));
});

test('데이터 계층: 등록 검증, 이전 상태 조건 수정, 첨부 경로·롤백, 지울 때는 행 먼저',async()=>{
 const {client,calls}=fakeClient(q=>q.table==='rpc:support_create_request'||q.table==='support_requests'?{data:{id:'r1'},error:null}:{data:null,error:null});
 const api=P.createApi(client,{uuid:()=>'u1'});
 await assert.rejects(()=>api.create({...draft,title_text:''}),/제목을/);
 assert.equal(calls.length,0);
 assert.equal((await api.create({...draft,type_code:'card',details:{service:'데모',action:'register',accounts:'데모 계정',urgent_reason:'데모 마감'}},{nowMs:NOW})).id,'r1');
 const stale=fakeClient(()=>({data:[],error:null}));
 await assert.rejects(()=>P.createApi(stale.client).update('r1','requested',{status_code:'in_progress'}),/STALE/);
 assert.deepEqual(stale.calls[0].ops.filter(o=>o[0]==='eq'),[['eq','id','r1'],['eq','status_code','requested']]);

 const up=fakeClient(q=>q.table==='support_request_files'?{data:null,error:{message:'SUPPORT_HANDLER_ONLY'}}:{data:[{name:'x'}],error:null});
 await assert.rejects(()=>P.createApi(up.client,{uuid:()=>'u1'}).uploadFile('r1',{name:'발급본 11월.pdf',size:10},'result'),/SUPPORT_HANDLER_ONLY/);
 assert.deepEqual(up.calls.map(c=>[c.table,c.ops[0][0]]),[['storage:support-docs','upload'],['support_request_files','insert'],['storage:support-docs','remove']]);
 assert.match(up.calls[0].ops[0][1],/^r1\/u1-[A-Za-z0-9._-]+\.pdf$/);
 await assert.rejects(()=>P.createApi(up.client).uploadFile('r1',{name:'big',size:30*1024*1024},'request'),/20MB/);

 const del=fakeClient(q=>q.table==='support_request_files'?{data:null,error:{message:'SUPPORT_RESULT_FILE_REQUIRED'}}:{data:[{name:'x'}],error:null});
 await assert.rejects(()=>P.createApi(del.client).removeFile({id:'f1',storage_path:'r1/u1-a.pdf'}),/SUPPORT_RESULT_FILE_REQUIRED/);
 assert.equal(del.calls.some(c=>c.table.startsWith('storage:')),false); // 행을 못 지웠으면 파일은 그대로
});

test('상세: 첨부는 다른 직원도 보지만 지우기·올리기는 없고, 발급본이 없으면 완료 안내, 값은 이스케이프',()=>{
 const files=[{id:'f1',request_id:'r1',kind_code:'request',name_text:'발주서.pdf',size_bytes:2048,created_by:'req@entropymakeup.com'}];
 const common={nowMs:NOW,files,people:[],handlers:[{email:'h@entropymakeup.com',display_name:'가짜 경영지원'}],invoices:[]};
 const other=P.renderDetail(base,{...common,email:'other@entropymakeup.com',isHandler:false});
 assert.match(other,/발주서\.pdf/);
 assert.doesNotMatch(other,/data-file-del=|sp-file-input|볼 수 있어요\./);
 assert.doesNotMatch(other,/data-to=/);
 assert.match(other,/데모 &lt;계산서&gt;/);
 const handler=P.renderDetail(base,{...common,email:'h@entropymakeup.com',isHandler:true});
 assert.match(handler,/발주서\.pdf/);
 assert.match(handler,/"발급본"으로 골라/);
 assert.match(handler,/<option value="result" selected>발급본<\/option>/);
 const owner=P.renderDetail({...base,status_code:'requested'},{...common,email:'req@entropymakeup.com',isHandler:false});
 assert.match(owner,/발주서\.pdf/);
 assert.doesNotMatch(owner,/value="result"/);
 assert.match(owner,/data-to="canceled"/);
 const done=P.renderDetail({...base,status_code:'done'},{...common,files:[...files,{id:'f2',request_id:'r1',kind_code:'result',name_text:'세금계산서.pdf',size_bytes:1,created_by:'h@entropymakeup.com'}],email:'req@entropymakeup.com',isHandler:false});
 assert.match(done,/발급본 · 세금계산서\.pdf/);
 assert.doesNotMatch(done,/파일 올리기/);
});

test('목록·입력 창: 기한 지남 표시, 발급본 수, 새 요청 창 칸',()=>{
 const list=P.renderList([base],{nowMs:NOW,files:[{request_id:'r1',kind_code:'result'}],people:[],handlers:[],tab:'todo'});
 assert.match(list,/class="lg-row late"/);
 assert.match(list,/발급본 1개/);
 assert.match(P.renderList([],{tab:'todo'}),/처리할 요청이 없어요/);
 const form=P.renderForm({type_code:'tax_invoice',details:{}},{mode:'create',invoices:[{id:'i1',no:'RE_1',customer:'데모'}]});
 for(const n of ['type_code','due_date','title_text','counterparty_text','note_text','flex_url','d.invoice_ids','sp-f-files'])assert.match(form,new RegExp(n.replace('.','\.')));
 assert.doesNotMatch(P.renderForm({},{mode:'edit'}),/sp-f-files/);
});

test('입력 창: 종류별 칸과 조건부 칸, Flex·복사 버튼, 옛 칸은 옛 요청에서만',()=>{
 const inv=[{id:'i1',no:'DM_1',customer:'데모'}];
 const blank=P.renderForm({},{mode:'create',invoices:inv});
 assert.match(blank,/종류를 고르면/);
 const tax=P.renderForm({type_code:'tax_invoice',details:{tax_kind:'zero',issue_kind:'normal'}},{mode:'create',invoices:inv});
 for(const k of ['d.issue_kind','d.tax_kind','d.written_date','d.supply_amount','d.pc_no','d.pc_pending','flex_url'])assert.match(tax,new RegExp(`name="${k.replace('.','\.')}"`));
 assert.doesNotMatch(tax,/name="d\.orig_approval_no"/);
 assert.match(tax,/data-act="fill-orders"/);
 assert.match(tax,/data-act="copy-flex"/);
 assert.match(tax,/<select[^>]*name="d\.invoice_ids"[^>]*multiple/);
 assert.match(tax,/Flex 문서 링크 <small>처리 전 필요/);
 assert.doesNotMatch(tax,/name="amount_text"/);
 const amend=P.renderForm({type_code:'tax_invoice',details:{issue_kind:'amend'}},{mode:'create',invoices:inv});
 assert.match(amend,/name="d\.orig_approval_no"/);
 const card=P.renderForm({type_code:'card',details:{}},{mode:'create',invoices:inv});
 assert.match(card,/name="d\.accounts"/);
 assert.match(card,/Flex 문서 링크 <small>선택/);
 assert.match(card,/로그인 정보는 적지 말고/);
 const legacy=P.renderForm({type_code:'business_doc',amount_text:'1원'},{mode:'edit',invoices:inv,legacy:true});
 assert.match(legacy,/name="amount_text"/);
 assert.match(legacy,/사업자 서류/);
 const esc=P.renderForm({type_code:'card',details:{service:'<b>x</b>'}},{mode:'create',invoices:inv});
 assert.match(esc,/&lt;b&gt;x&lt;\/b&gt;/);
});

test('상세 화면: 상세는 다른 직원도 보고, 옛 요청은 상세 없음, Flex 미기록·처리 결과 안내',()=>{
 const common={nowMs:NOW,files:[],people:[],handlers:[{email:'h@entropymakeup.com',display_name:'가짜 경영지원'}],invoices:[]};
 const r={...base,type_code:'tax_invoice',flex_url:'',summary_text:'정발행 · 과세 · 작성 11/30'};
 const other=P.renderDetail(r,{...common,email:'other@entropymakeup.com',isHandler:false,details:null});
 assert.doesNotMatch(other,/담당자만 볼 수 있어요/);
 const otherSees=P.renderDetail(r,{...common,email:'other@entropymakeup.com',isHandler:false,details:{biz_no:'000-00-00000'}});
 assert.match(otherSees,/000-00-00000/);
 assert.doesNotMatch(otherSees,/data-act="edit-summary"/);
 assert.match(other,/정발행 · 과세/);
 assert.match(other,/Flex 미기록/);
 const owner=P.renderDetail({...r,status_code:'requested'},{...common,email:'req@entropymakeup.com',isHandler:false,details:{biz_no:'000-00-00000',tax_kind:'taxable'}});
 assert.match(owner,/000-00-00000/);
 assert.match(owner,/과세/);
 const legacy=P.renderDetail(r,{...common,email:'h@entropymakeup.com',isHandler:true,details:null});
 assert.match(legacy,/상세 없음\(이전 요청\)/);
 const card=P.renderDetail({...base,type_code:'card',flex_url:''},{...common,email:'h@entropymakeup.com',isHandler:true,details:{}});
 assert.doesNotMatch(card,/Flex 미기록/);
 assert.match(card,/처리 결과를 적으면 완료/);
 const linked=P.renderDetail({...r,flex_url:'https://flex.team/w/1'},{...common,email:'h@entropymakeup.com',isHandler:true,details:{}});
 assert.match(linked,/href="https:\/\/flex\.team\/w\/1"/);
 assert.match(linked,/rel="noopener noreferrer"/);
 const list=P.renderList([r],{nowMs:NOW,files:[],people:[],handlers:[],tab:'todo'});
 assert.match(list,/Flex 미기록/);
});

test('단독 페이지: title을 주면 그 제목으로 연다',async()=>{
 const els={};const el=id=>els[id]||(els[id]={id,hidden:false,textContent:'',onclick:null});
 const document={getElementById:el};
 let shown=0;
 const client={auth:{getSession:async()=>({data:{session:{user:{email:'req@entropymakeup.com'}}}}),onAuthStateChange(){},signOut:async()=>{}}};
 await S.boot({document,client,mountTab:()=>({show:async()=>{shown++;},openRequest:async()=>{}}),location:{search:'',pathname:'/support.html',hash:'',href:''},history:{replaceState(){}},title:'경영지원'});
 assert.equal(el('page-title').textContent,'경영지원');
 assert.equal(shown,1);
});

test('데이터 계층: 함수로 만들기, 상세 읽기·저장, 주문 금액 읽기',async()=>{
 const NOWMS=Date.UTC(2026,11,1,1);
 const d={type_code:'certificate',title_text:'사업자등록증',counterparty_text:'데모은행',due_date:'2026-12-20',flex_url:'',details:{doc_kind:'biz_reg',language:'ko',original:'copy',purpose:'계좌 개설'}};
 const {client,calls}=fakeClient(q=>q.table==='rpc:support_create_request'?{data:{id:'r9'},error:null}
  :q.table==='support_request_details'?{data:[{details:{doc_kind:'biz_reg'}}],error:null}:{data:[],error:null});
 const api=P.createApi(client);
 assert.equal((await api.create(d,{nowMs:NOWMS})).id,'r9');
 const args=calls[0].ops[0][1];
 assert.equal(args.p_request.summary_text,'사업자등록증 · 국문');
 assert.equal(args.p_request.amount_text,'');
 assert.deepEqual(args.p_details,d.details);
 await assert.rejects(()=>api.create({...d,details:{}},{nowMs:NOWMS}),/서류 종류/);
 const det=await api.loadDetail('r9');
 assert.deepEqual(det.details,{doc_kind:'biz_reg'});
 await api.saveDetails('r9',{doc_kind:'sme_cert'});
 const up=calls.find(c=>c.table==='support_request_details'&&c.ops[0][0]==='upsert');
 assert.deepEqual(up.ops[0][1],{request_id:'r9',details:{doc_kind:'sme_cert'}});
 assert.deepEqual(up.ops[0][2],{onConflict:'request_id'});
 const none=fakeClient(()=>({data:[],error:null}));
 assert.equal((await P.createApi(none.client).loadDetail('r1')).details,null);
 const info=fakeClient(q=>q.table==='invoice_items'?{data:[{invoice_id:'i1',sales_type:'Paid',qty:1,price:10}],error:null}:q.table==='customers'?{data:[{name:'데모',biz:'000-00-00000',tax:'영세'}],error:null}:{data:[],error:null});
 const oi=await P.createApi(info.client).loadOrderInfo(['i1'],['데모']);
 assert.equal(oi.items.length,1);
 assert.equal(oi.customers[0].biz,'000-00-00000');
 assert.deepEqual(info.calls.find(c=>c.table==='invoice_items').ops.find(o=>o[0]==='in'),['in','invoice_id',['i1']]);
});

test('입력 읽기: 상세 칸·체크·여러 주문·숫자, 비밀번호 확인 후 저장',async()=>{
 const el=(name,value,extra={})=>({name,value,type:extra.type||'text',checked:extra.checked,multiple:extra.multiple,selectedOptions:extra.sel});
 const form={querySelectorAll:()=>[el('type_code','tax_invoice'),el('title_text','데모'),el('d.tax_kind','zero'),el('d.pc_pending','1',{type:'checkbox',checked:true}),
  el('d.reviewed','1',{type:'checkbox',checked:false}),el('d.invoice_ids','',{multiple:true,sel:[{value:'i1'},{value:'i2'}]}),el('d.total_amount','1,100,000'),el('files','',{type:'file'})]};
 const d=P.readDraft(form);
 assert.equal(d.type_code,'tax_invoice');
 assert.equal(d.details.pc_pending,true);
 assert.equal(d.details.reviewed,false);
 assert.deepEqual(d.details.invoice_ids,['i1','i2']);
 assert.equal(d.details.total_amount,1100000);
 assert.equal('files' in d,false);
});

// ── mountTab: 가짜 DOM으로 수정 창 시험 ──
function mountFake({details,detailFails=false,delayDetail=false}){
 const els={};
 const mk=id=>els[id]||(els[id]={id,innerHTML:'',value:'',open:false,showModal(){this.open=true;},close(){this.open=false;},removeAttribute(){},setAttribute(){},
  querySelector:()=>null,querySelectorAll:()=>[]});
 const row={id:'r1',type_code:'seal',title_text:'데모 날인',counterparty_text:'데모거래처',requester_email:'req@entropymakeup.com',status_code:'requested',
  summary_text:'옛 요약 유지',invoice_id:'inv-demo-1',amount_text:'',issue_date:'',flex_url:'',note_text:'',created_at:'2026-11-25T00:00:00Z'};
 let release;const gate=new Promise(r=>{release=r;});
 const {client,calls}=fakeClient(async q=>{
  if(q.table==='support_requests'&&q.ops[0][0]==='update')return {data:[{...row}],error:null};
  if(q.table==='support_requests')return {data:[row],error:null};
  if(q.table==='support_handlers')return {data:[{email:'req@entropymakeup.com',display_name:'담당',is_active:true}],error:null};
  if(q.table==='support_request_details'){
   if(delayDetail)await gate;
   if(detailFails)return {data:null,error:{message:'boom'}};
   if(q.ops[0][0]==='upsert')return {data:[{}],error:null};
   return {data:details?[{details}]:[],error:null};}
  return {data:[],error:null};});
 client.auth={getSession:async()=>({data:{session:{user:{email:'req@entropymakeup.com'}}},error:null}),onAuthStateChange(){}};
 const page=P.mountTab({document:{getElementById:mk},client,now:()=>NOW,confirm:()=>true});
 return {page,els,calls,release};
}
const clickAct=(t,act)=>t.els.content.onclick({target:{dataset:{act},closest(sel){return sel==='[data-act]'?this:null;}},preventDefault(){}});
const formOf=vals=>({dataset:{form:'edit'},querySelectorAll:()=>Object.entries(vals).map(([name,value])=>({name,value,type:'text'}))});

test('수정: 옛 요청(상세 없음)은 상세 칸 없이 열리고, 요약을 지우지 않고 상세도 저장하지 않는다',async()=>{
 const t=mountFake({details:null});
 await t.page.show();await t.page.openDetail('r1');
 clickAct(t,'edit-summary');
 assert.equal(t.page.state.form.legacy,true);
 assert.ok(!t.els['sp-form'].innerHTML.includes('name="d.'));
 assert.ok(t.els['sp-form'].innerHTML.includes('name="title_text"'));
 await t.els.content.onsubmit({preventDefault(){},target:formOf({type_code:'seal',title_text:'데모 날인 수정',counterparty_text:'데모거래처'})});
 const upd=t.calls.find(q=>q.table==='support_requests'&&q.ops[0][0]==='update');
 assert.equal(upd.ops[0][1].summary_text,'옛 요약 유지');
 assert.equal(upd.ops[0][1].invoice_id,'inv-demo-1');
 assert.equal(upd.ops[0][1].title_text,'데모 날인 수정');
 assert.equal(t.calls.some(q=>q.table==='support_request_details'&&q.ops[0][0]==='upsert'),false);
});

test('수정: 상세를 불러오는 중이거나 불러오지 못했으면 열지 않는다',async()=>{
 const slow=mountFake({details:{reviewed:true},delayDetail:true});
 await slow.page.show();
 const opening=slow.page.openDetail('r1');
 await new Promise(r=>setImmediate(r));
 clickAct(slow,'edit-summary');
 assert.equal(slow.page.state.form,null);
 assert.match(slow.page.state.detailError,/상세를 불러온 뒤에 고칠 수 있어요/);
 slow.release();await opening;
 clickAct(slow,'edit-summary');
 assert.equal(slow.page.state.form.legacy,false);
 const bad=mountFake({details:null,detailFails:true});
 await bad.page.show();await bad.page.openDetail('r1');
 clickAct(bad,'edit-summary');
 assert.equal(bad.page.state.form,null);
 assert.match(bad.page.state.detailError,/상세를 불러온 뒤에 고칠 수 있어요/);
});
