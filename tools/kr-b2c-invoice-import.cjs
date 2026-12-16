#!/usr/bin/env node
'use strict';
// 국내 B2C 결산: 역발행·직매입 매출 세금계산서 → 운영 DB(erp.kr_b2c_close_invoices). 2026-12-15.
// 시코르(신세계 역발행)·다이소·카카오 선물하기(에스엘라이프)·무신사 오프라인·D 유형 사입처의 결산 매출은 세금계산서 금액(작성월)이다.
// 입력: Clobe 매출 세금계산서 조회 결과(JSON, {content:[...]} 또는 배열). Claude가 Clobe 커넥터로 월 1회 받아 파일로 둔다.
// 거래처 연결표: 레포 밖 로컬 파일(기본 %USERPROFILE%\.entropy-kr-b2c-sync\invoice-partners.json).
//  [{"biz":"상대 사업자번호","seller":"EXT_SICOR","name":"신세계"},{"biz":"...","seller":"10383","name":"무신사 오프라인","item_includes":"오프라인"}]
//  같은 사업자번호에 줄이 여럿이면 item_includes가 품목에 들어 있는 줄을 먼저 쓰고, 조건 없는 줄을 마지막에 쓴다.
//  연결표에 없는 계산서(해외·B2B 거래처, 차량 매각 등)는 넣지 않고 이름별 건수만 알려 준다.
// 사업자번호·대표자 이름은 DB에 넣지 않는다.
// 쓰는 법: node tools/kr-b2c-invoice-import.cjs <clobe.json> [...] [--map 연결표.json] [--dry-run]
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const S=require('./b2c-sync.cjs');

const digits=v=>String(v??'').replace(/\D/g,'');
const defaultMap=(env=process.env)=>path.join(env.USERPROFILE||os.homedir(),'.entropy-kr-b2c-sync','invoice-partners.json');
const ymd=v=>{const t=String(v??'').trim();if(/^\d{4}-\d{2}-\d{2}$/.test(t))return t;if(/^\d{8}$/.test(t))return `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6)}`;return null;};

function readInvoices(text){
 const v=JSON.parse(text);
 if(Array.isArray(v))return v;
 if(v&&Array.isArray(v.content))return v.content;
 throw new Error('Clobe 조회 결과 형식이 아니에요(content 배열 없음)');
}

function checkMap(map){
 if(!Array.isArray(map)||!map.length)throw new Error('거래처 연결표가 비어 있어요');
 for(const m of map){
  if(digits(m.biz).length!==10)throw new Error('연결표 사업자번호 형식: '+(m.name||''));
  if(!/^([0-9]{1,10}|EXT_[A-Z_]{2,30})$/.test(String(m.seller||'')))throw new Error('연결표 판매처 코드 형식: '+(m.name||''));
 }
 return map;
}

function sellerFor(map,inv){
 const biz=digits(inv.contractorRegNumber),item=String(inv.itemSummary||inv.repItems||'');
 const cand=map.filter(m=>digits(m.biz)===biz);
 return (cand.find(m=>m.item_includes&&item.includes(m.item_includes))||cand.find(m=>!m.item_includes)||null);
}

// Clobe 행 → DB 행. 매출만, 승인번호 중복은 뒤 파일 값.
function build(invoices,map){
 const rows=new Map(),skipped=new Map(),errors=[];
 for(const inv of invoices){
  if(inv.type&&inv.type!=='SALES')continue;
  const m=sellerFor(map,inv);
  const nm=String(inv.contractorCompanyName||'').trim()||'(이름 없음)';
  if(!m){const k=skipped.get(nm)||{count:0,total:0};k.count++;k.total+=Number(inv.totalAmount)||0;skipped.set(nm,k);continue;}
  const id=String(inv.id||'').trim(),sup=Number(inv.supplyValue),vat=Number(inv.taxAmount),tot=Number(inv.totalAmount);
  const written=ymd(inv.reportingDate),issued=ymd(inv.issueDate);
  if(!/^[0-9A-Za-z-]{10,40}$/.test(id)){errors.push(`${nm}: 승인번호 형식`);continue;}
  if(![sup,vat,tot].every(Number.isInteger)||sup+vat!==tot){errors.push(`${id}: 공급가액+세액≠합계`);continue;}
  if(!written){errors.push(`${id}: 작성일 형식`);continue;}
  const kind=String(inv.invoiceKind||'');
  rows.set(id,{approval_number:id,seller_code:m.seller,written_date:written,issued_date:issued,record_kind:kind.includes('수정')?'correction':'original',
   invoice_kind:kind.slice(0,20),supply_amount:sup,vat_amount:vat,gross_amount:tot,
   item_text:String(inv.itemSummary||inv.repItems||'').trim().slice(0,200),branch_text:String(inv.note||'').trim().slice(0,100)});
 }
 return {rows:[...rows.values()],skipped,errors};
}

function monthly(rows){
 const o={};
 for(const r of rows){const k=`${r.written_date.slice(0,7)} ${r.seller_code}`;const v=o[k]||(o[k]={count:0,total:0});v.count++;v.total+=r.gross_amount;}
 return o;
}

function parseArgs(argv){
 const o={files:[],map:null,dryRun:false};
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--map')o.map=argv[++i];else if(a.startsWith('--'))throw new Error('모르는 옵션: '+a);else o.files.push(a);}
 if(!o.files.length)throw new Error('사용: kr-b2c-invoice-import.cjs <clobe.json> [...] [--map 연결표.json] [--dry-run]');
 return o;
}

const won=n=>Number(n).toLocaleString('ko-KR');

async function run({files,map=null,dryRun=false,dir=S.defaultDir(),fetch=globalThis.fetch,dpapi=S.readDpapi,out=console.log}){
 const mapFile=map||defaultMap();
 if(!fs.existsSync(mapFile))throw new Error('거래처 연결표가 없어요: '+mapFile);
 const table=checkMap(JSON.parse(fs.readFileSync(mapFile,'utf8')));
 const all=[];for(const f of files)all.push(...readInvoices(fs.readFileSync(f,'utf8')));
 const r=build(all,table);
 if(r.errors.length){for(const e of r.errors.slice(0,10))out(e);throw new Error(`읽지 못한 계산서 ${r.errors.length}건 — 적재하지 않았어요`);}
 out(`국내 B2C 계산서 ${r.rows.length}건`);
 for(const [k,v] of Object.entries(monthly(r.rows)).sort())out(`  ${k}: ${v.count}건, 합계 ${won(v.total)}원`);
 if(r.skipped.size){out('연결표에 없어 넣지 않은 거래처:');for(const [k,v] of [...r.skipped].sort())out(`  ${k}: ${v.count}건`);}
 if(dryRun)return {status:'dry-run',rows:r.rows.length,skipped:r.skipped.size};
 const cfg=S.loadConfig(dir);
 if(cfg.created)throw new Error('설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const config=cfg.config;
 if(!config.supabase.anonKey)throw new Error('설정의 supabase.anonKey가 비어 있어요');
 const secrets=dpapi(config.secretsFile);
 if(!secrets.SYNC_KEY)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
 const total={new:0,changed:0,same:0};
 for(let i=0;i<r.rows.length;i+=1000){
  const x=await S.rpc(config,fetch,'kr_b2c_ingest_close_invoices',{p_key:secrets.SYNC_KEY,p_input:{invoices:r.rows.slice(i,i+1000)}});
  for(const k of Object.keys(total))total[k]+=x[k]||0;
 }
 out(`반영: 새 ${total.new}, 바뀐 ${total.changed}, 같은 ${total.same}`);
 return {status:'ok',...total};
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 run(a).catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={run,build,checkMap,sellerFor,readInvoices,monthly,parseArgs,defaultMap};
