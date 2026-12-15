const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');

test('openInvoices: 고른 쪽 주문·인보이스를 열고 필터를 넣는다',()=>{
  const els={'fi-pay':{value:''},'fi-sh':{value:''}};
  const log=[];
  const c={document:{getElementById:id=>els[id]||null},go:(p,r)=>log.push(['go',p,r]),filterInv:()=>log.push(['filter',els['fi-pay'].value,els['fi-sh'].value])};
  vm.createContext(c);
  const start=app.indexOf('function openInvoices(');
  assert.ok(start>0,'openInvoices가 있어야 한다');
  vm.runInContext(app.slice(start,app.indexOf('\n}\n',start)+3),c);
  c.openInvoices('global',{pay:'입금완료',ship:'준비중'});
  assert.deepEqual(log,[['go','invoices','global'],['filter','입금완료','준비중']]);
  log.length=0;els['fi-pay'].value='x';els['fi-sh'].value='y';
  c.openInvoices('kr',{});
  assert.deepEqual(log,[['go','invoices','kr'],['filter','','']]);
});
