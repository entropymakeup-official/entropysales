#!/usr/bin/env node
'use strict';
// 국내 B2C: 이지어드민 확장주문검색 다운로드 파일 → 운영 DB(erp.kr_b2c_order_lines).
// 쓰는 법: node tools/kr-b2c-import.cjs <파일.xls> --basis collected|shipped --start YYYY-MM-DD --end YYYY-MM-DD [--dry-run]
//  --basis collected: 이지어드민 '발주일' 기간으로 받은 파일(관리 실적 적재 기간이 된다). shipped: '배송일' 기간으로 받은 파일.
//  --start/--end: 다운로드할 때 고른 기간. 모든 행이 그 기간 안이어야 한다.
//  --dry-run: DB에 쓰지 않고 판매처별 행수·금액만 보여 준다.
//  --skip-abnormal: 1억 원 초과 금액 행(이지어드민 시스템 최대값 같은 이상값)과 상품이 없는 주문 머리 행을 빼고 넣는다. 뺀 행은 화면에 모두 보여 준다.
// DB 열쇠·주소는 글로벌 B2C 자동 업데이트와 같은 설정(%USERPROFILE%\.entropy-b2c-sync, DPAPI)을 쓴다. 설치: B2C-SYNC.md.
const fs=require('node:fs'),path=require('node:path');
const C=require('./kr-b2c-core.cjs');
const S=require('./b2c-sync.cjs');

function parseArgs(argv){
 const o={file:null,basis:null,start:null,end:null,dryRun:false,skipAbnormal:false};
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--skip-abnormal')o.skipAbnormal=true;else if(a==='--basis')o.basis=argv[++i];else if(a==='--start')o.start=argv[++i];else if(a==='--end')o.end=argv[++i];
  else if(a.startsWith('--'))throw new Error('모르는 옵션: '+a);else if(o.file)throw new Error('파일은 하나만 주세요');else o.file=a;}
 if(!o.file||!o.basis||!o.start||!o.end)throw new Error('사용: kr-b2c-import.cjs <파일> --basis collected|shipped --start YYYY-MM-DD --end YYYY-MM-DD [--dry-run] [--skip-abnormal]');
 return o;
}

const won=n=>Number(n).toLocaleString('ko-KR');

async function run({file,basis,start,end,dryRun=false,skipAbnormal=false,dir=S.defaultDir(),fetch=globalThis.fetch,dpapi=S.readDpapi,out=console.log}){
 const buf=fs.readFileSync(file);
 const {lines,errors,skipped,sellers}=C.normalize(C.readSheet(buf),{skipAbnormal});
 if(errors.length){for(const e of errors.slice(0,10))out(`행 ${e.row}(관리번호 ${e.manage_no}): ${e.message}`);throw new Error(`읽지 못한 행 ${errors.length}개 — 적재하지 않았어요`);}
 const outside=C.checkCoverage(lines,{basis,start,end});
 if(outside.length)throw new Error(`기간(${start}~${end}) 밖의 행 ${outside.length}개: ${outside.slice(0,5).join(', ')} — 다운로드 기간·기준을 확인해 주세요`);
 const fileSha=C.sha256(buf);
 for(const k of skipped)out(`${k.reason}이라 뺀 행: 관리번호 ${k.manage_no}/${k.product_manage_no||'-'} ${k.seller_name} ${won(k.sale_amount)}원`);
 const fallback=lines.filter(l=>l.ordered_on_from_collected).length;
 if(fallback)out(`주문일이 비어 발주일을 주문일로 쓴 행 ${fallback}개(직접 등록 주문)`);
 out(`${path.basename(file)}: ${lines.length}행, 판매처 ${Object.keys(sellers).length}곳, SHA256 ${fileSha.slice(0,12)}…`);
 for(const [name,s] of Object.entries(C.summary(lines)))out(`  ${name}: ${s.rows}행, 판매금액(취소 제외) ${won(s.sale)}원, 취소 ${s.canceled}행`);
 if(dryRun)return {status:'dry-run',rows:lines.length};
 const cfg=S.loadConfig(dir);
 if(cfg.created)throw new Error('설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const config=cfg.config;
 if(!config.supabase.anonKey)throw new Error('설정의 supabase.anonKey가 비어 있어요');
 const secrets=dpapi(config.secretsFile);
 if(!secrets.SYNC_KEY)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
 const total={new:0,changed:0,same:0,new_sellers:0,replayed:0};
 for(const ch of C.planChunks({lines,fileSha,fileName:path.basename(file),basis,start,end})){
  const r=await S.rpc(config,fetch,'kr_b2c_ingest',{p_key:secrets.SYNC_KEY,p_input:ch});
  if(r.replayed)total.replayed++;for(const k of ['new','changed','same','new_sellers'])total[k]+=r[k]||0;
 }
 out(`반영: 새 행 ${total.new}, 바뀐 행 ${total.changed}, 같은 행 ${total.same}, 새 판매처 ${total.new_sellers}${total.replayed?`, 이미 받은 묶음 ${total.replayed}`:''}`);
 if(total.new_sellers)out('새 판매처는 미분류로 들어갔어요. 판매처 분류표에서 유형을 정해 주세요.');
 return {status:'ok',...total};
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 run(a).catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={run,parseArgs};
