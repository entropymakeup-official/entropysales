#!/usr/bin/env node
'use strict';
// 1회성 검증: 국내 B2C 자동 수집 dry-run 결과를 11월 수작업 마감 CSV와 대조한다(적재 전 확인용).
// 쓰는 법: node tools/kr-b2c-nov-compare.cjs <dry-run 폴더> <11월 작업 폴더>
// 출력은 건수·합계·차이 키 몇 개뿐(개인정보 없음). 저장소에는 결과를 남기지 않는다.
const fs=require('node:fs'),path=require('node:path');
function csv(file){
 const text=fs.readFileSync(file,'utf8').replace(/^﻿/,''),rows=[];let row=[],cell='',q=false;
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(q){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else q=false;}else cell+=ch;continue;}
  if(ch==='"')q=true;else if(ch===','){row.push(cell);cell='';}else if(ch==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=ch;}
 if(cell||row.length){row.push(cell);rows.push(row);}
 const [head,...body]=rows;return body.filter(r=>r.length>1).map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}
const dry=(dir,src)=>fs.readdirSync(dir).filter(f=>f.startsWith(src+'-')).flatMap(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8')).rows.map(r=>({...r,account:f.slice(src.length+1,-5)})));
const sum=(a,f)=>a.reduce((n,x)=>n+(Number(f(x))||0),0);
const kday=v=>String(v||'').slice(0,10);
function diffKeys(a,b,label){const A=new Set(a),B=new Set(b),onlyA=[...A].filter(k=>!B.has(k)),onlyB=[...B].filter(k=>!A.has(k));
 console.log(`  ${label}: 자동 ${A.size} · 수작업 ${B.size} · 자동에만 ${onlyA.length}${onlyA.length?' 예 '+onlyA.slice(0,3).join(','):''} · 수작업에만 ${onlyB.length}${onlyB.length?' 예 '+onlyB.slice(0,3).join(','):''}`);}

const [dryDir,work]=process.argv.slice(2);
if(!dryDir||!work){console.error('사용: kr-b2c-nov-compare.cjs <dry-run 폴더> <11월 작업 폴더>');process.exit(2);}
const files=fs.readdirSync(work);
const pick=re=>files.filter(f=>re.test(f)).map(f=>path.join(work,f));

console.log('[스마트스토어 정산] 정산기준일 2026-11-01~2026-12-03, 상품·배송비 행');
const autoS=dry(dryDir,'NAVER_SETTLE').filter(r=>r.data.settle_basis_date<='2026-12-03');
const manS=pick(/_건별정산_정산기준일1101-1203\.csv$/).flatMap(csv);
diffKeys(autoS.map(r=>r.row_key),manS.map(m=>`${m.productOrderId||m.orderId}|${m.productOrderType}|${m.settleType}|${m.settleBasisDate}`),'행 키');
console.log(`  정산대상금액 합: 자동 ${sum(autoS,r=>r.data.pay_settle_amount)} · 수작업 ${sum(manS,m=>m.paySettleAmount)}`);

console.log('[스마트스토어 발송일] 수작업 네이버상태 CSV의 상품주문번호 기준');
const autoO=new Map(dry(dryDir,'NAVER_ORDER').map(r=>[r.row_key,r.data]));
const manO=pick(/_네이버상태\.csv$/).flatMap(csv);let same=0,diff=0,missing=0;const ex=[];
for(const m of manO){const a=autoO.get(m['상품주문번호']);if(!a){missing++;continue;}
 if(kday(a.dispatched_at)===kday(m['발송일']))same++;else{diff++;if(ex.length<3)ex.push(m['상품주문번호']);}}
console.log(`  발송일 같음 ${same} · 다름 ${diff}${ex.length?' 예 '+ex.join(','):''} · 자동 결과에 없음 ${missing}(11월 변경이 없던 주문이면 정상, --start 2026-10-01로 다시 확인)`);

console.log('[스마트스토어 반품·취소 완료 11월]');
const manC=pick(/_클레임완료_11월\.csv$/).flatMap(csv);
const autoC=[...autoO.values()].filter(d=>kday(d.return_completed_at).startsWith('2026-11')||kday(d.cancel_completed_at).startsWith('2026-11'));
diffKeys(autoC.map(d=>d.product_order_id),manC.map(m=>m['상품주문번호']),'상품주문번호');

console.log('[카페24 품목] 주문일 2026-10-01~2026-12-03');
const autoK=dry(dryDir,'CAFE24_ITEM').filter(r=>kday(r.data.order_date)>='2026-10-01'&&kday(r.data.order_date)<='2026-12-03');
const manK=pick(/_카페24_.*_주문품목_주문일1001-1203\.csv$/).flatMap(csv);
diffKeys(autoK.map(r=>r.row_key),manK.map(m=>m.i_order_item_code),'품목코드');
console.log(`  결제금액 합: 자동 ${sum(autoK,r=>r.data.payment_amount)} · 수작업 ${sum(manK,m=>m.i_payment_amount)}`);

console.log('[파스토 출고] 2026-11 출고완료');
const autoF=dry(dryDir,'FASSTO').filter(r=>r.source==='FASSTO_OUT'&&kday(r.data.done_at).startsWith('2026-11'));
const manF=pick(/^202611_파스토출고_정규화\.csv$/).flatMap(csv);
const manSlip=new Map();for(const m of manF)manSlip.set(m['출고요청번호'],kday(m['출고일자']));
diffKeys(autoF.map(r=>r.row_key),[...manSlip.keys()],'출고요청번호');
let fs1=0,fd=0;const fex=[];for(const r of autoF){const d=manSlip.get(r.row_key);if(d==null)continue;if(d===kday(r.data.done_at))fs1++;else{fd++;if(fex.length<3)fex.push(`${r.row_key}:${kday(r.data.done_at)}/${d}`);}}
console.log(`  출고일(done_at vs 출고일자) 같음 ${fs1} · 다름 ${fd}${fex.length?' 예 '+fex.join(','):''}`);
