#!/usr/bin/env node
'use strict';
// 글로벌 B2C 파일 넣기: Shopify 주문 내보내기(CSV·ZIP)·TikTok Shop 주문 CSV → 운영 DB erp 스키마.
// 자동 업데이트(b2c-sync.cjs)와 같은 b2c_sync_ingest로 넣는다: 같은 주문은 다시 안 넣고, 바뀐 주문만 고치고, 직접 고친 주문은 건너뛴다.
// 파일이 덮는 기간(--start~--end, 판매처에서 내보낼 때 고른 기간, 미국 서부 날짜)이 적재 기간으로 남는다.
// 쓰는 법(저장소 폴더에서):
//   node tools/b2c-file-import.cjs "<파일>" --start 2026-10-22 --end 2026-12-09 --dry-run
//   node tools/b2c-file-import.cjs "<파일>" --start 2026-10-22 --end 2026-12-09
const fs=require('node:fs'),path=require('node:path');
const C=require('./b2c-sync-core.cjs');
const F=require('./b2c-file-core.cjs');
const S=require('./b2c-sync.cjs');

const MESSAGE={NEEDS_CSV_OR_ZIP:'CSV 또는 ZIP 파일을 주세요.',ZIP_NEEDS_ONE_CSV:'ZIP 안에 CSV 파일이 하나만 있어야 해요.',NOT_UTF8:'UTF-8 CSV가 아니에요. 판매처에서 받은 원본 파일을 그대로 주세요.',
 UNKNOWN_FILE:'Shopify 주문 내보내기나 TikTok Shop 주문(All order) 파일이 아니에요.',TOO_MANY_ROWS:'한 번에 200,000행 이하로 나눠 주세요.',
 ORDER_COUNT:'주문이 없거나(또는 50,000건 초과) 한 주문 품목이 100개를 넘어요.',DUPLICATE_ORDER:'파일 안에 같은 주문번호가 두 번 있어요.',INVALID_RANGE:'--start가 --end보다 늦어요.'};
function explain(e){
 const m=String(e&&e.message||e),code=m.split(':')[0];
 if(code==='OUTSIDE_RANGE')return `입력한 기간 밖 주문이 있어요: ${m.slice(14)}. 내보낼 때 고른 기간(미국 서부 날짜)을 --start/--end로 주세요.`;
 if(code==='MISSING_COLUMN')return `파일에 '${m.slice(15)}' 열이 없어요. 판매처 원본 파일인지 확인해 주세요.`;
 return MESSAGE[code]||m;
}

// file: {name, bytes}. rpc(fn,args): DB 호출. 시험 실행이면 DB를 부르지 않는다.
async function importFile({file,start,end,dryRun,rpc,key,nowMs=Date.now(),maxOrders=150}){
 C.validDay(start);C.validDay(end);
 if(end>C.lastCompleteDay(nowMs))throw new Error('끝일(--end)은 미국 서부 어제까지예요.');
 const norm=F.normalizeFile(F.readRows(file.name,file.bytes));
 if(norm.errors.length){
  const codes=[...new Set(norm.errors.map(e=>e.code))].join(',');
  throw new Error(`읽지 못한 주문 ${norm.errors.length}건(${codes}) — 넣지 않았어요`);
 }
 F.checkOrders(norm.orders,start,end);
 const channel=norm.channel,label=`파일 ${path.basename(file.name)}`.slice(0,120);
 const chunks=C.planChunks({channel,start,end,orders:norm.orders,label,maxOrders});
 const base={channel,start,end,orders:norm.orders.length,chunks:chunks.length};
 if(dryRun)return {...base,dryRun:true,days:F.dailySummary(norm.orders)};
 const tally={new:0,changed:0,same:0,skipped:0,replayed:0};
 for(const ch of chunks){
  const r=await rpc('b2c_sync_ingest',{p_key:key,p_input:ch});
  if(r&&r.replayed)tally.replayed++;for(const k of ['new','changed','same','skipped'])tally[k]+=Number(r&&r[k]||0);
 }
 const message=`${label} · 주문 ${norm.orders.length}건 · 새 ${tally.new} · 변경 ${tally.changed} · 같음 ${tally.same}`+(tally.skipped?` · 건너뜀 ${tally.skipped}`:'')+(tally.replayed?` · 이미 넣은 묶음 ${tally.replayed}`:'');
 await rpc('b2c_sync_report',{p_key:key,p_channel:channel,p_status:'ok',p_start:start,p_end:end,p_message:message.slice(0,300)});
 return {...base,...tally,message};
}

function parseArgs(argv){
 const o={file:null,start:null,end:null,dryRun:false};
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--start')o.start=argv[++i];else if(a==='--end')o.end=argv[++i];
  else if(a.startsWith('--'))throw new Error('모르는 옵션: '+a);else if(o.file)throw new Error('파일은 하나만 주세요.');else o.file=a;}
 if(!o.file||!o.start||!o.end)throw new Error('쓰는 법: node tools/b2c-file-import.cjs "<파일>" --start YYYY-MM-DD --end YYYY-MM-DD [--dry-run]');
 return o;
}

if(require.main===module)(async()=>{
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=2;return;}
 const dir=S.defaultDir(),cfg=S.loadConfig(dir);
 if(cfg.created){console.log('설정 파일이 아직 없어요. Claude에게 알려 주세요.');process.exitCode=1;return;}
 const config=cfg.config;
 try{
  const file={name:a.file,bytes:fs.readFileSync(a.file)};
  let key=null;
  if(!a.dryRun){key=S.readDpapi(config.secretsFile).SYNC_KEY;if(!key)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요.');}
  const rpc=(fn,args)=>S.rpc(config,globalThis.fetch,fn,args);
  const r=await importFile({file,start:a.start,end:a.end,dryRun:a.dryRun,rpc,key,maxOrders:config.chunkOrders});
  if(r.dryRun){
   const out=path.join(dir,`dry-run-file-${r.channel}.json`);fs.writeFileSync(out,JSON.stringify(r,null,1));
   const net=Object.values(r.days).reduce((s,d)=>s+C.toCents(d.net),0n);
   console.log(`미리보기(DB에 안 씀): ${r.channel} ${r.start}~${r.end} 주문 ${r.orders}건, 순매출 $${C.decimalFromCents(net)}, 묶음 ${r.chunks}개. 날짜별: ${out}`);
  }else console.log(`넣었어요: ${r.channel} ${r.start}~${r.end} ${r.message}`);
 }catch(e){console.error('실패: '+explain(e));process.exitCode=1;}
})();
module.exports={importFile,parseArgs,explain};
