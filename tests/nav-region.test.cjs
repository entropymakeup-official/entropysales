const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const root=path.join(__dirname,'..');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');

function el(attrs){
  const classes=new Set();
  return {dataset:attrs,attrs:{},classList:{toggle:(c,on)=>{on?classes.add(c):classes.delete(c);},has:c=>classes.has(c)},setAttribute(k,v){this.attrs[k]=v;}};
}
function load(saved){
  const menus=[el({region:'kr'}),el({region:'global'})];
  const btns=[el({regionBtn:'kr'}),el({regionBtn:'global'})];
  const store={};if(saved)store.navRegion=saved;
  const c={
    localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}},
    document:{querySelectorAll:sel=>sel.includes('data-region-btn')?btns:menus,getElementById:id=>({'nav-consign':{dataset:{region:'kr'}},'nav-b2c-amazon':{dataset:{region:'global'}},'nav-overview':{dataset:{}}})[id]||null},
    DashboardModel:require('../dashboard-model.js'),
  };
  c.gone=[];c.dashRegions=[];c.setDashboardRegion=r=>c.dashRegions.push(r);
  vm.createContext(c);
  const start=app.indexOf("const NAV_REGION_KEY='navRegion';"),end=app.indexOf('function go(page,region){');
  vm.runInContext('var _customers=[],_invoices=[];'+app.slice(start,end),c);
  // go()의 앞부분(국내/해외 전환·현재 화면 기록·B2B 대시보드 범위)만 떼어 실행하고, 이동한 화면을 gone에 남긴다.
  const goHead=app.slice(end,app.indexOf('\n',app.indexOf('setDashboardRegion(_navRegion);',end)));
  vm.runInContext(goHead+'\ngone.push(page);\n}',c);
  return {c,menus,btns,store};
}

test('사이드바: 국내/해외 전환은 고른 쪽 메뉴만 보이고 선택을 기억한다',()=>{
  const {c,menus,btns,store}=load();
  c.initNavRegion();
  assert.equal(menus[0].classList.has('region-hidden'),false);
  assert.equal(menus[1].classList.has('region-hidden'),true);
  assert.equal(btns[0].attrs['aria-pressed'],'true');
  c.setNavRegion('global');
  assert.equal(menus[0].classList.has('region-hidden'),true);
  assert.equal(menus[1].classList.has('region-hidden'),false);
  assert.equal(store.navRegion,'global');
  c.setNavRegion('bogus');
  assert.equal(store.navRegion,'kr');
});

test('사이드바: 저장된 선택으로 시작하고, 다른 쪽 메뉴로 이동하면 그쪽으로 바뀐다',()=>{
  const {c,store}=load('global');
  c.initNavRegion();
  assert.equal(store.navRegion,'global');
  c.go('consign');
  assert.equal(store.navRegion,'kr');
  c.go('overview');
  assert.equal(store.navRegion,'kr');
  c.go('b2c-amazon');
  assert.equal(store.navRegion,'global');
  c.go('invoices','kr');
  assert.equal(store.navRegion,'kr');
  c.go('dash','global');
  assert.equal(store.navRegion,'global');
  assert.deepEqual([...c.dashRegions],['global']);
});

test('사이드바: 전환 버튼을 누르면 보고 있던 B2B 화면을 다른 쪽으로 다시 연다',()=>{
  const {c}=load('kr');
  c.initNavRegion();
  c.go('invoices','kr');
  c.gone.length=0;
  c.setNavRegion('global',{user:true});
  assert.deepEqual([...c.gone],['invoices']);
  c.go('tax');c.gone.length=0;
  c.setNavRegion('global',{user:true});
  assert.deepEqual([...c.gone],[]);
});

test('B2B 화면: 거래처 마스터 국가가 South Korea인 주문만 국내, 나머지는 해외',()=>{
  const {c}=load('kr');
  vm.runInContext(`_customers=[{name:'원브릿지',country:'South Korea'},{name:'하이퍼케이프',country:'United States'},{name:'예스스타일',country:'Global'}];
    _invoices=[{id:1,customer:'원브릿지'},{id:2,customer:'하이퍼케이프'},{id:3,customer:'예스스타일'},{id:4,customer:'마스터에없음'}];`,c);
  c.setNavRegion('kr');
  assert.deepEqual([...c.regionInvoices().map(v=>v.id)],[1]);
  c.setNavRegion('global');
  assert.deepEqual([...c.regionInvoices().map(v=>v.id)],[2,3,4]);
});

test('사이드바: 대시보드와 공통 메뉴는 항상 보이고, 국내/해외 안에 B2B·B2C 메뉴가 있다',()=>{
  for(const id of ['dash-kr','invoices-kr','custanalysis-kr','monthly-kr','tax','consign','kr-b2c','kr-b2c-close'])assert.match(index,new RegExp(`data-region="kr"[^>]*id="nav-${id}"`));
  for(const id of ['dash-global','invoices-global','custanalysis-global','monthly-global','b2c-amazon','b2c-tiktok','b2c-shopify'])assert.match(index,new RegExp(`data-region="global"[^>]*id="nav-${id}"`));
  for(const id of ['overview','raw','tasks','logistics','support','customers','contracts','productmaster','products','docs'])
    assert.doesNotMatch(index,new RegExp(`data-region="[a-z]+"[^>]*id="nav-${id}"`));
});

test('B2B 대시보드: 국내/해외 범위로 주문을 나누고, 해외에서는 세금계산서·면세점 카드와 연간 목표를 뺀다',()=>{
  const nodes=Object.fromEntries(['content','topbar-actions','dash-start','dash-end','dash-customer','dash-period-error'].map(id=>[id,{innerHTML:'',value:'',textContent:''}]));
  const invoices=[{id:'a',no:'A',customer:'국내사',order_date:'2026-02-01',status:'Ordered'},{id:'b',no:'B',customer:'해외사',order_date:'2026-02-02',status:'Ordered'}];
  const items=[{invoice_id:'a',sales_type:'Paid',qty:1,price:100},{invoice_id:'b',sales_type:'Paid',qty:1,price:200}];
  const c={_invoices:invoices,_items:items,_customers:[{name:'국내사',tax:'영세',country:'South Korea'},{name:'해외사',tax:'영세',country:'Japan'}],
    document:{getElementById:id=>nodes[id]},window:{},setTimeout:()=>{},today:()=>'2026-09-09',fmt:n=>'₩'+Math.round(n),esc:s=>String(s||''),
    getInvItems:id=>items.filter(i=>i.invoice_id===id),itemsRev:xs=>xs.reduce((a,x)=>a+x.qty*x.price,0),itemsByType:()=>0};
  vm.createContext(c);for(const f of ['invoice-amounts.js','dashboard-model.js','tax-ledger.js','consignment-settlement.js','dashboard-ui.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),c);
  const start=app.indexOf('function renderDash(){');vm.runInContext(app.slice(start,app.indexOf('\nfunction ',start+1)),c);
  const snap=()=>JSON.parse(vm.runInContext('JSON.stringify(_dashSnapshot)',c));
  c.renderDash();assert.equal(snap().recordedRevenue,300);
  c.setDashboardRegion('kr');c.renderDash();
  assert.equal(snap().recordedRevenue,100);assert.match(nodes.content.innerHTML,/id="dash-consignment"/);assert.doesNotMatch(nodes.content.innerHTML,/연간 목표/);
  c.setDashboardRegion('global');c.renderDash();
  assert.equal(snap().recordedRevenue,200);assert.doesNotMatch(nodes.content.innerHTML,/id="dash-consignment"|id="dash-tax-ledger"/);
  assert.doesNotMatch(nodes.content.innerHTML,/value="국내사"/);
  // 국내 거래처를 고른 채 해외로 바꾸면 거래처 선택을 푼다
  c.setDashboardRegion('kr');vm.runInContext("_dashPeriod={...dashboardPeriod(),customer:'국내사'}",c);c.setDashboardRegion('global');
  assert.equal(c.dashboardPeriod().customer,'');
});
