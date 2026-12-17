const {test}=require('node:test');
const assert=require('node:assert/strict');
const K=require('../kr-channels-model.js');

const CUST='c-1',OTHER='c-2';
const sellers=[{seller_code:'90001',seller_name:'가상몰A',type_code:'A'},{seller_code:'90002',seller_name:'가상몰B',type_code:'A'},{seller_code:'90003',seller_name:'비매출',type_code:'N'},{seller_code:'90004',seller_name:'가상몰D',type_code:'D'}];
const dbChannel=patch=>({id:'ch-1',customer_id:CUST,channel_code:'test-mall',channel_name:'가상 채널',operator_customer_id:null,brand:'엔트로피',settle_model:'위탁',close_scope:'대상',scope_note:'',status:'운영',opened_on:null,closed_on:null,owner:'',admin_url:'',invoice_receive_email:'',sort_order:1,note:'',...patch});
const ids=()=>{let n=0;return ()=>'new-'+(++n);};
const tables=changes=>changes.map(c=>c[0]+':'+c[1]);

// 가짜 번호도 사업자번호 모양으로 적지 않는다(공개 레포 점검).
const BIZ=['123','45','67890'].join('-');
test('국내 판정과 사업자번호 중복',()=>{
  for(const v of ['South Korea','south korea','KR','Korea','대한민국','한국',' Republic of Korea '])assert.equal(K.isDomestic(v),true,v);
  for(const v of ['','USA','Japan',null])assert.equal(K.isDomestic(v),false,String(v));
  const customers=[{id:'a',name:'가',biz:BIZ},{id:'b',name:'나',biz:''}];
  assert.equal(K.findBizDuplicate(customers,'1234567890',null).id,'a');
  assert.equal(K.findBizDuplicate(customers,BIZ,'a'),null);
  assert.equal(K.findBizDuplicate(customers,'',null),null);
  assert.equal(K.findBizDuplicate(customers,'12345',null),null);
});

test('채널 입력 검사',()=>{
  const ok={...K.emptyChannel(),channel_code:'new-mall',channel_name:'새 채널'};
  assert.deepEqual(K.validateChannel(ok,{sellers}),[]);
  const cases=[
    [{channel_code:'New'},/채널 코드/],[{channel_code:'a'},/채널 코드/],[{channel_name:' '},/채널명/],
    [{settle_model:'x'},/거래 방식/],[{brand:'x'},/브랜드/],[{status:'x'},/운영 상태/],
    [{close_scope:'제외',scope_note:''},/제외 사유/],[{opened_on:'2026-02-01',closed_on:'2026-01-01'},/시작일/],
    [{opened_on:'2026/01/01'},/날짜/],[{admin_url:'seller.example.com'},/판매자센터/],[{invoice_receive_email:'x@y'},/메일/],
    [{sort_order:-1},/표시 순서/],[{sort_order:'1.5'},/표시 순서/],
    [{stores:[{store_name:''}]},/점포명을/],[{stores:[{store_name:'A',status:'운영'},{store_name:'A',status:'운영'}]},/중복/],
    [{stores:[{store_name:'A',status:'휴점'}]},/점포 상태/],[{sellerCodes:['99999']},/찾을 수 없/]];
  for(const [patch,re] of cases){const errors=K.validateChannel({...ok,...patch},{sellers});assert.ok(errors.some(e=>re.test(e)),JSON.stringify(patch)+' '+errors.join('|'));}
  // 다른 거래처의 채널 코드·판매처 연결은 막고, 같은 거래처 안에서는 허용
  const channels=[dbChannel({id:'x',customer_id:OTHER,channel_code:'taken'})];
  const links=[{seller_code:'90001',channel_id:'x'}];
  assert.ok(K.validateChannel({...ok,channel_code:'taken'},{channels,sellers}).some(e=>/이미 쓰고/.test(e)));
  assert.ok(K.validateChannel({...ok,sellerCodes:['90001']},{channels,links,sellers}).some(e=>/다른 채널/.test(e)));
  assert.deepEqual(K.validateChannel({...ok,sellerCodes:['90001']},{channels,links,sellers,ownIds:new Set(['x'])}),[]);
  assert.ok(K.validateChannel({...ok,channel_code:'dup'},{sellers,siblings:[{channel_code:'dup'}]}).some(e=>/이미 쓰고/.test(e)));
  assert.ok(K.validateChannel({...ok,sellerCodes:['90002']},{sellers,siblings:[{channel_code:'z1',sellerCodes:['90002']}]}).some(e=>/다른 채널에도/.test(e)));
});

test('새 거래처의 채널·점포·판매처를 한 번에 만든다',()=>{
  const draft=[{...K.emptyChannel(),channel_code:'new-mall',channel_name:' 새 채널 ',opened_on:'',sellerCodes:['90001','90001'],stores:[{...K.emptyStore(),store_name:'1호점'}]}];
  const {errors,changes}=K.planChanges({customerId:'cust-new',before:{},draft,sellers,newId:ids()});
  assert.deepEqual(errors,[]);
  assert.deepEqual(tables(changes),['kr_channels:insert','kr_stores:insert','kr_channel_sellers:insert']);
  const [ch,st,ln]=changes.map(c=>c[3]);
  assert.equal(ch.id,'new-1');assert.equal(ch.customer_id,'cust-new');assert.equal(ch.channel_name,'새 채널');assert.equal(ch.opened_on,null);assert.equal(ch.operator_customer_id,null);assert.equal(ch.sort_order,0);
  assert.equal(st.channel_id,'new-1');assert.equal(st.id,'new-2');
  assert.deepEqual(ln,{seller_code:'90001',channel_id:'new-1',note:''});
  assert.equal(K.planChanges({customerId:'x',draft:[{...K.emptyChannel()}],sellers}).changes.length,0);
});

test('수정·삭제·판매처 이동 순서',()=>{
  const before={
    channels:[dbChannel(),dbChannel({id:'ch-2',channel_code:'old-mall',channel_name:'옛 채널',sort_order:2}),dbChannel({id:'z',customer_id:OTHER,channel_code:'other'})],
    stores:[{id:'s-1',channel_id:'ch-1',store_name:'1호점',store_code:'',invoice_branch_text:'',status:'운영',opened_on:null,closed_on:null,note:''},
            {id:'s-2',channel_id:'ch-2',store_name:'옛 점포',store_code:'',invoice_branch_text:'',status:'운영',opened_on:null,closed_on:null,note:''}],
    links:[{seller_code:'90001',channel_id:'ch-1'},{seller_code:'90002',channel_id:'ch-2'},{seller_code:'90004',channel_id:'z'}]};
  const draft=K.draftFor(CUST,before);
  assert.deepEqual(draft.map(d=>d.id),['ch-1','ch-2']);
  assert.deepEqual(draft[1].sellerCodes,['90002']);
  // 변경 없음
  assert.deepEqual(K.planChanges({customerId:CUST,before,draft,sellers}).changes,[]);
  // ch-2를 지우고 그 판매처를 ch-1로 옮기고, ch-1은 이름 변경·점포 수정·90001 연결 해제
  const next=[{...draft[0],channel_name:'바뀐 이름',stores:[{...draft[0].stores[0],store_code:'S1'}],sellerCodes:['90002']}];
  const {errors,changes}=K.planChanges({customerId:CUST,before,draft:next,sellers,newId:ids()});
  assert.deepEqual(errors,[]);
  assert.deepEqual(tables(changes),['kr_channel_sellers:delete','kr_stores:delete','kr_channel_sellers:update','kr_channels:delete','kr_channels:update','kr_stores:update']);
  assert.equal(changes[0][2].seller_code,'90001');
  assert.equal(changes[1][2].id,'s-2');
  assert.deepEqual(changes[2][3],{channel_id:'ch-1'});
  assert.deepEqual(changes[4][3],{channel_name:'바뀐 이름'});
  assert.deepEqual(changes[5][3],{store_code:'S1'});
  assert.ok(changes.every(c=>c[1]==='insert'?c[4]===null:c[4]&&typeof c[4]==='object'));
  // 다른 거래처의 행은 건드리지 않는다
  assert.ok(!changes.some(c=>c[2]?.id==='z'||c[2]?.seller_code==='90004'));
  // 검사 실패면 작업 없음
  const bad=K.planChanges({customerId:CUST,before,draft:[{...draft[0],sellerCodes:['90004']}],sellers});
  assert.equal(bad.changes.length,0);assert.ok(bad.errors.some(e=>/다른 채널/.test(e)));
});

test('목록 묶기: 국내 거래처, 마감 제외, 연결 안 된 판매처',()=>{
  const customers=[{id:CUST,name:'가 플랫폼',country:'South Korea'},{id:OTHER,name:'나 해외',country:'USA'},{id:'c-3',name:'다 국내 빈',country:'KR'},{id:'op',name:'운영대행',country:'KR'}];
  const channels=[dbChannel({operator_customer_id:'op'}),dbChannel({id:'ch-x',channel_code:'excluded',channel_name:'제외 채널',close_scope:'제외',scope_note:'다른 브랜드',brand:'모란디파크'})];
  const stores=[{id:'s',channel_id:'ch-1',store_name:'1호점'}];
  const links=[{seller_code:'90001',channel_id:'ch-1'}];
  const r=K.groupForList({customers,channels,stores,links,sellers});
  assert.deepEqual(r.groups.map(g=>g.customer.name),['가 플랫폼','다 국내 빈','운영대행']);
  assert.equal(r.groups[0].channels.length,1);assert.equal(r.groups[0].excludedCount,1);
  assert.equal(r.groups[0].channels[0].operator_name,'운영대행');
  assert.deepEqual(r.groups[0].channels[0].sellers,[{seller_code:'90001',seller_name:'가상몰A'}]);
  assert.equal(r.groups[0].channels[0].stores.length,1);
  assert.deepEqual(r.excluded.map(c=>c.channel_name),['제외 채널']);
  assert.deepEqual(r.unlinkedSellers.map(s=>s.seller_code),['90002','90004']);
  const filtered=K.groupForList({customers,channels,stores,links,sellers},{brand:'모란디파크'});
  assert.deepEqual(filtered.groups.map(g=>g.customer.name),['가 플랫폼']);
  assert.equal(filtered.groups[0].channels.length,0);assert.equal(filtered.excluded.length,1);
  assert.equal(K.groupForList({customers,channels,stores,links,sellers},{q:'없는 이름'}).groups.length,0);
});
