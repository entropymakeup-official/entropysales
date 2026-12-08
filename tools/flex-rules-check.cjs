'use strict';
// Flex 상신 대행 규칙표 검사(FLEX-SUBMIT.md). 실제 표는 레포 밖에 있다.
const TYPES=['tax_invoice','purchase_confirm','seal','payment'];
const BANNED=/피네스트|fineest/i;
const isStrArr=v=>Array.isArray(v)&&v.every(x=>typeof x==='string');

function validateRules(rules){
 const e=[];
 if(!rules||typeof rules!=='object'||Array.isArray(rules))return ['규칙표가 객체가 아님'];
 for(const t of TYPES)if(!(t in rules))e.push(`${t}: 항목 없음`);
 for(const [t,r] of Object.entries(rules)){
  if(!TYPES.includes(t)){e.push(`${t}: 모르는 종류`);continue;}
  if(!r||typeof r!=='object'){e.push(`${t}: 항목이 객체가 아님`);continue;}
  if(typeof r.form!=='string')e.push(`${t}: form은 글자여야 함`);
  for(const k of ['approvers','cc','required_files'])if(!isStrArr(r[k]))e.push(`${t}: ${k}는 글자 목록이어야 함`);
  if(typeof r.confirmed!=='boolean')e.push(`${t}: confirmed는 true/false여야 함`);
  const people=[...(isStrArr(r.approvers)?r.approvers:[]),...(isStrArr(r.cc)?r.cc:[])];
  if(people.some(p=>!p.trim()))e.push(`${t}: 결재·참조에 빈 이름`);
  if(people.some(p=>BANNED.test(p)))e.push(`${t}: 피네스트는 결재선·참조에 넣지 않음`);
  if(new Set(people.map(p=>p.trim())).size!==people.length)e.push(`${t}: 결재·참조에 같은 사람 중복`);
  if(r.confirmed===true){
   if(typeof r.form!=='string'||!r.form.trim())e.push(`${t}: 확정인데 양식 이름이 비어 있음`);
   if(!isStrArr(r.approvers)||r.approvers.filter(p=>p.trim()).length===0)e.push(`${t}: 확정인데 결재자가 없음`);
  }
 }
 return e;
}

module.exports={validateRules,TYPES};

if(require.main===module){
 const file=process.argv[2];
 if(!file){console.error('사용법: node tools/flex-rules-check.cjs <규칙표 경로>');process.exit(2);}
 let rules;
 try{rules=JSON.parse(require('node:fs').readFileSync(file,'utf8'));}
 catch(err){console.error('읽기 실패: '+err.message);process.exit(1);}
 const errors=validateRules(rules);
 if(errors.length){for(const x of errors)console.error(x);process.exit(1);}
 console.log(`OK (확정: ${TYPES.filter(t=>rules[t].confirmed).join(', ')||'없음'})`);
}
