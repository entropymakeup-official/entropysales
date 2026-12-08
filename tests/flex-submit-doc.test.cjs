const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const doc=()=>fs.readFileSync(path.join(__dirname,'../FLEX-SUBMIT.md'),'utf8');

test('절차 문서는 조회문·검사 도구·두 절차를 가리킨다',()=>{
 const d=doc();
 for(const s of ['sql/flex-submit-candidates.sql','tools/flex-rules-check.cjs','## 임시저장 절차','## 상신 절차','[경영지원 ','flex_url'])
  assert.ok(d.includes(s),s);
});

test('절차 문서에 개인정보·비밀값이 없다',()=>{
 const d=doc();
 assert.doesNotMatch(d,/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/,'메일 주소');
 assert.doesNotMatch(d,/\bU[A-Z0-9]{8,}\b/,'슬랙 ID');
 assert.doesNotMatch(d,/xox[abp]-|sk-[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}/,'토큰');
});

// 실명은 레포에 적지 않는다. 이 PC에 로컬 규칙표가 있으면 그 이름들이 문서에 없는지 본다(CI에는 파일이 없어 건너뜀).
const LOCAL_RULES='C:/Users/sylee/Desktop/클로드/경영지원_Flex/flex-rules.json';
test('로컬 규칙표의 실명이 절차 문서에 없다',{skip:!fs.existsSync(LOCAL_RULES)},()=>{
 const d=doc();const rules=JSON.parse(fs.readFileSync(LOCAL_RULES,'utf8'));
 const names=Object.values(rules).flatMap(r=>[...r.approvers,...r.cc]).filter(n=>n.trim().length>=2);
 for(const n of names)assert.ok(!d.includes(n),'실명 포함');
});

test('SUPPORT.md가 절차 문서를 안내한다',()=>{
 assert.ok(fs.readFileSync(path.join(__dirname,'../SUPPORT.md'),'utf8').includes('FLEX-SUBMIT.md'));
});
