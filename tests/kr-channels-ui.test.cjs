const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {harness}=require('./helpers/approvals.cjs');
const root=path.join(__dirname,'..');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');

test('국내 메뉴·거래처 창·스크립트 연결',()=>{
  assert.match(index,/<div class="ns" data-region="kr">국내 영업관리<\/div>\s*<div class="ni" data-region="kr" onclick="go\('kr-channels'\)" id="nav-kr-channels">/);
  assert.match(index,/<div id="c-kr-channels-wrap" style="display:none">[\s\S]*<div id="c-kr-channels"><\/div>/);
  const order=['kr-channels-model.js','kr-channels.js','app.js?v='].map(n=>index.indexOf(n));
  assert.ok(order.every(i=>i>0)&&order[0]<order[1]&&order[1]<order[2],'model → page → app 순서');
  assert.match(app,/if\(page==='kr-channels'\)\{[^\n]*renderKrChannels\(\);return;\}/);
  assert.match(app,/sb\.from\('kr_channels'\)[\s\S]*sb\.rpc\('get_kr_sales_sellers'\)/);
  assert.match(app,/<select id="fc-region" onchange="filterCust\(\)">/);
  assert.match(fs.readFileSync(path.join(root,'package.json'),'utf8'),/node --check kr-channels-model\.js && node --check kr-channels\.js/);
});

function setup(){
  const h=harness();
  h.ctx.CustomerPrices=require('../customer-prices.js');h.ctx._customerRetailPrices=[];
  h.ctx.KrChannels=require('../kr-channels-model.js');
  h.ctx.document.createElement=()=>({});
  h.load('saveCust','custRetailChanges','renderCustRetailEditor');
  for(const id of ['c-name','c-code','c-mgr','c-country','c-tax','c-biz','c-addr','c-ceo','c-contact','c-phone','c-email','c-biz-type','c-note','c-supply-rate','c-status'])h.element(id).value='';
  h.element('c-status').value='거래중';h.element('c-tax').value='과세';
  return h;
}

test('새 국내 거래처와 채널을 변경 요청 한 건으로 올린다',async()=>{
  const h=setup();
  h.ctx._customers=[];
  h.element('c-name').value='가상 플랫폼';h.element('c-country').value='South Korea';
  let given;
  h.ctx.krChannelsUI={plan:id=>{given=id;return h.ctx.KrChannels.planChanges({customerId:id,before:{},draft:[{...h.ctx.KrChannels.emptyChannel(),channel_code:'test-mall',channel_name:'가상 채널'}]});}};
  await h.ctx.saveCust();
  assert.equal(h.calls.length,1);
  const ops=h.calls[0].args.p_operations;
  assert.deepEqual(ops.map(o=>o.table+':'+o.action),['customers:insert','kr_channels:insert']);
  assert.equal(ops[0].values.id,given);assert.equal(ops[1].values.customer_id,given);
});

test('사업자번호가 같은 거래처가 있으면 새로 만들지 않는다',async()=>{
  const h=setup();
  h.ctx._customers=[{id:'old',name:'기존 법인',biz:'100-00-00003'}];
  h.element('c-name').value='같은 법인';h.element('c-biz').value='1000000003';
  await h.ctx.saveCust();
  assert.equal(h.calls.length,0);
  assert.ok(h.notices.some(n=>/기존 법인/.test(n)));
});

test('채널 검사에 걸리면 제출하지 않는다',async()=>{
  const h=setup();
  h.element('c-name').value='가상 플랫폼';
  h.ctx.krChannelsUI={plan:()=>({errors:['채널 코드 오류'],changes:[]})};
  await h.ctx.saveCust();
  assert.equal(h.calls.length,0);assert.ok(h.notices.includes('채널 코드 오류'));
});
