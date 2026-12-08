const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');
const tool=path.join(__dirname,'../tools/flex-rules-check.cjs');
const {validateRules,TYPES}=require(tool);
const example=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../flex-rules.example.json'),'utf8'));

test('예시 표는 통과한다',()=>{
 assert.deepEqual(validateRules(example()),[]);
 assert.deepEqual(TYPES,['tax_invoice','purchase_confirm','seal','payment']);
});

test('4종이 모두 있어야 하고 모르는 종류는 안 된다',()=>{
 const r=example();delete r.seal;r.card={form:'',approvers:[],cc:[],required_files:[],confirmed:false};
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('seal')&&x.includes('없음')));
 assert.ok(e.some(x=>x.includes('card')&&x.includes('모르는 종류')));
});

test('확정 종류는 양식 이름과 결재자가 있어야 한다',()=>{
 const r=example();r.tax_invoice.form='';r.tax_invoice.approvers=[];
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('tax_invoice')&&x.includes('양식')));
 assert.ok(e.some(x=>x.includes('tax_invoice')&&x.includes('결재자')));
});

test('피네스트는 결재·참조 어디에도 넣을 수 없다',()=>{
 for(const name of ['피네스트','(주)피네스트 담당','Fineest']){
  const r=example();r.tax_invoice.cc=[...r.tax_invoice.cc,name];
  assert.ok(validateRules(r).some(x=>x.includes('피네스트')),name);
 }
});

test('같은 사람이 결재와 참조에 같이 있으면 안 된다',()=>{
 const r=example();r.tax_invoice.cc=[...r.tax_invoice.cc,r.tax_invoice.approvers[0]];
 assert.ok(validateRules(r).some(x=>x.includes('중복')));
});

test('빈 이름은 결재·참조에 넣을 수 없다',()=>{
 const r=example();r.tax_invoice.approvers=[' '];
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('빈 이름')));
 assert.ok(e.some(x=>x.includes('결재자')));
 const r2=example();r2.tax_invoice.cc=[...r2.tax_invoice.cc,''];
 assert.ok(validateRules(r2).some(x=>x.includes('빈 이름')));
});

test('칸 모양이 틀리면 알려준다',()=>{
 const r=example();r.payment.confirmed='yes';r.payment.cc='대표';
 const e=validateRules(r);
 assert.ok(e.some(x=>x.includes('payment')&&x.includes('confirmed')));
 assert.ok(e.some(x=>x.includes('payment')&&x.includes('cc')));
});

test('CLI는 통과 시 0, 실패 시 1로 끝난다',()=>{
 const out=execFileSync(process.execPath,[tool,path.join(__dirname,'../flex-rules.example.json')],{encoding:'utf8'});
 assert.match(out,/^OK \(확정: tax_invoice\)/);
 const bad=path.join(require('node:os').tmpdir(),'flex-rules-bad-'+process.pid+'.json');
 fs.writeFileSync(bad,'{}');
 try{assert.throws(()=>execFileSync(process.execPath,[tool,bad],{stdio:'pipe'}),e=>e.status===1);}
 finally{fs.unlinkSync(bad);}
});
