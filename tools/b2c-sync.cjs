#!/usr/bin/env node
'use strict';
// 글로벌 B2C 자동 업데이트: Amazon(SP-API)·Shopify(Admin GraphQL) 주문 → 운영 DB erp 스키마.
// 사무실 PC 작업 스케줄러가 하루 한 번 돌린다. 설치·운영: B2C-SYNC.md.
// 쓰는 법: node tools/b2c-sync.cjs [--channel AMAZON|SHOPIFY ...] [--dry-run] [--start YYYY-MM-DD --end YYYY-MM-DD]
//  --dry-run: 채널에서 받기만 하고 DB에 쓰지 않는다. 일별 합계를 작업 폴더 dry-run-<채널>.json에 남긴다(이 PC에만).
// 비밀값(채널 인증, DB 전용 열쇠)은 Windows 사용자 암호화 저장소(DPAPI) 파일에서 이 프로세스 메모리로만 읽는다.
// 설정·상태·로그는 저장소 밖 %USERPROFILE%\.entropy-b2c-sync 에 둔다(본인만 읽게 잠금).
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const C=require('./b2c-sync-core.cjs');

const FETCH_MS=60000;
const LOCK_MS=60*60000;
const TEMPLATE={
 supabase:{url:'https://qqmhxnwmasamkqsbnrvw.supabase.co',anonKey:''},
 // 이 PC 안의 DPAPI 파일 경로(비밀값 아님). secretsFile: SYNC_KEY, SHOPIFY_ACCESS_TOKEN …
 secretsFile:'',
 amazon:{enabled:true,credentialsFile:'',marketplaceId:'ATVPDKIKX0DER',endpoint:'https://sellingpartnerapi-na.amazon.com'},
 shopify:{enabled:false,shop:'',apiVersion:'2025-10'},
 lookbackDays:30,maxBackfillDays:90,chunkOrders:150,
};
// AppData가 아닌 홈 폴더를 쓴다: Claude 데스크톱 앱(MSIX) 안에서 실행하면 AppData 쓰기가 앱 전용 가상 폴더로 가서
// 작업 스케줄러·일반 터미널에서 같은 파일이 안 보인다.
const defaultDir=(env=process.env)=>env.B2C_SYNC_DIR||path.join(env.USERPROFILE||os.homedir(),'.entropy-b2c-sync');
function readJson(p,def){try{return JSON.parse(fs.readFileSync(p,'utf8').replace(/^﻿/,''));}catch(e){if(e.code==='ENOENT')return def;throw e;}}
function writeJson(p,v){fs.writeFileSync(p+'.tmp',JSON.stringify(v,null,1));fs.renameSync(p+'.tmp',p);}
function loadConfig(dir){
 const p=path.join(dir,'config.json');
 if(!fs.existsSync(p)){fs.mkdirSync(dir,{recursive:true});writeJson(p,TEMPLATE);return {created:p};}
 const c=readJson(p,{});
 return {config:{...TEMPLATE,...c,supabase:{...TEMPLATE.supabase,...c.supabase},amazon:{...TEMPLATE.amazon,...c.amazon},shopify:{...TEMPLATE.shopify,...c.shopify}}};
}

// DPAPI(Export-Clixml로 저장한 SecureString 해시표)를 평문 객체로. PowerShell -Command는 실행 정책과 상관없다.
// 경로는 환경변수로 넘겨 따옴표 문제를 피한다. 값은 표준출력 파이프로만 받고 어디에도 쓰지 않는다.
function readDpapi(file,exec=execFileSync){
 if(!file||!fs.existsSync(file))throw new Error('암호화 저장 파일이 없어요: '+(file?path.basename(file):'(설정 안 됨)'));
 const ps="$ErrorActionPreference='Stop';$h=Import-Clixml -LiteralPath $env:B2C_DPAPI_FILE;$o=@{};foreach($k in $h.Keys){$o[$k]=[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($h[$k]))};[Console]::Out.Write(($o|ConvertTo-Json -Compress))";
 const out=exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{env:{...process.env,B2C_DPAPI_FILE:file},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']});
 return JSON.parse(out||'{}');
}

function takeLock(dir){
 const p=path.join(dir,'sync.lock');
 try{fs.writeFileSync(p,String(Date.now()),{flag:'wx'});return ()=>fs.rmSync(p,{force:true});}
 catch(e){if(e.code!=='EEXIST')throw e;if(Date.now()-fs.statSync(p).mtimeMs<LOCK_MS)return null;fs.rmSync(p,{force:true});return takeLock(dir);}
}
function logger(dir,nowMs){
 const ld=path.join(dir,'logs');fs.mkdirSync(ld,{recursive:true});
 const day=new Date(nowMs+9*3600000).toISOString().slice(0,10),cut=new Date(nowMs+9*3600000-60*86400000).toISOString().slice(0,10);
 for(const f of fs.readdirSync(ld)){const m=/^(\d{4}-\d{2}-\d{2})\.log$/.exec(f);if(m&&m[1]<cut)fs.rmSync(path.join(ld,f),{force:true});}
 return line=>fs.appendFileSync(path.join(ld,day+'.log'),`${new Date(Date.now()+9*3600000).toISOString().slice(11,19)} ${line}\n`);
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function http(fetch,url,opt={}){
 const res=await fetch(url,{...opt,signal:AbortSignal.timeout(opt.timeoutMs||FETCH_MS)});
 const text=await res.text();
 if(!res.ok){
  // 응답 본문에서 오류 코드·짧은 설명만 남긴다(주문 자료가 섞이지 않게).
  let brief='';try{const b=JSON.parse(text);brief=(b.errors&&b.errors[0]&&(b.errors[0].code||'')+' '+(b.errors[0].message||''))||b.error_description||b.message||b.code||'';}catch(_){}
  const err=new Error(`HTTP ${res.status} ${String(brief).slice(0,160)}`.trim());err.status=res.status;throw err;
 }
 return text;
}

// ── Amazon SP-API ────────────────────────────────────────
function amazonClient({config,creds,fetch,wait=sleep,pollMs=30000,maxPolls=60}){
 const base=config.amazon.endpoint.replace(/\/+$/,'')+'/reports/2021-06-30';
 let token=null;
 async function accessToken(){
  if(token&&token.until>Date.now()+60000)return token.value;
  const body=new URLSearchParams({grant_type:'refresh_token',refresh_token:creds.AMAZON_ENTROPY_US_REFRESH_TOKEN,client_id:creds.AMAZON_ENTROPY_US_CLIENT_ID,client_secret:creds.AMAZON_ENTROPY_US_CLIENT_SECRET});
  const r=JSON.parse(await http(fetch,'https://api.amazon.com/auth/o2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:body.toString()}));
  token={value:r.access_token,until:Date.now()+Number(r.expires_in||3600)*1000};return token.value;
 }
 const headers=async()=>({'x-amz-access-token':await accessToken(),'user-agent':'EntropyDashboard-B2CSync/1.0','Content-Type':'application/json'});
 // 전체주문 리포트 하나(미국 서부 날짜 [start,end], 최대 30일). 자료가 없으면 아마존이 CANCELLED로 끝낸다 → 빈 문자열.
 async function allOrders(start,end){
  const created=JSON.parse(await http(fetch,base+'/reports',{method:'POST',headers:await headers(),
   body:JSON.stringify({reportType:'GET_FLAT_FILE_ALL_ORDERS_DATA_BY_ORDER_DATE_GENERAL',marketplaceIds:[config.amazon.marketplaceId],dataStartTime:C.pacificStart(start),dataEndTime:C.pacificEnd(end)})}));
  for(let i=0;i<maxPolls;i++){
   await wait(pollMs);
   const r=JSON.parse(await http(fetch,base+'/reports/'+encodeURIComponent(created.reportId),{headers:await headers()}));
   if(r.processingStatus==='CANCELLED')return '';
   if(r.processingStatus==='FATAL')throw new Error('아마존 리포트 생성 실패(FATAL)');
   if(r.processingStatus==='DONE'){
    const doc=JSON.parse(await http(fetch,base+'/documents/'+encodeURIComponent(r.reportDocumentId),{headers:await headers()}));
    if(!/^https:\/\//.test(doc.url))throw new Error('HTTPS 주소가 아닌 리포트 문서');
    const res=await fetch(doc.url,{signal:AbortSignal.timeout(120000)});if(!res.ok)throw new Error('리포트 내려받기 HTTP '+res.status);
    let buf=Buffer.from(await res.arrayBuffer());
    if(doc.compressionAlgorithm==='GZIP')buf=zlib.gunzipSync(buf);else if(doc.compressionAlgorithm)throw new Error('모르는 압축 형식');
    try{return new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch(_){return new TextDecoder('windows-1252').decode(buf);}
   }
  }
  throw new Error('아마존 리포트가 30분 안에 끝나지 않았어요');
 }
 return {allOrders};
}

// ── Shopify Admin GraphQL ────────────────────────────────
const SHOPIFY_QUERY=`query($q:String!,$after:String){orders(first:100,after:$after,query:$q,sortKey:CREATED_AT){pageInfo{hasNextPage endCursor}
 nodes{name createdAt cancelledAt displayFinancialStatus
  subtotalPriceSet{shopMoney{amount currencyCode}} totalShippingPriceSet{shopMoney{amount currencyCode}} totalTaxSet{shopMoney{amount currencyCode}} totalRefundedSet{shopMoney{amount currencyCode}}
  lineItems(first:100){nodes{sku name quantity originalUnitPriceSet{shopMoney{amount currencyCode}} discountAllocations{allocatedAmountSet{shopMoney{amount currencyCode}}}}}}}}`;
function shopifyClient({config,secrets,fetch}){
 const shop=String(config.shopify.shop||'').trim();
 if(!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop))throw new Error('설정의 shopify.shop을 확인해 주세요(예: 가게이름.myshopify.com)');
 // 예전 관리자 앱이면 고정 토큰, Dev Dashboard 앱이면 Client ID·secret으로 24시간 토큰을 받는다(client credentials).
 const fixed=secrets.SHOPIFY_ACCESS_TOKEN,cc=secrets.SHOPIFY_CLIENT_ID&&secrets.SHOPIFY_CLIENT_SECRET;
 if(!fixed&&!cc)throw new Error('Shopify 접근 정보(SHOPIFY_CLIENT_ID·SHOPIFY_CLIENT_SECRET 또는 SHOPIFY_ACCESS_TOKEN)가 저장돼 있지 않아요');
 let token=fixed||null;
 async function getToken(){
  if(token)return token;
  const r=JSON.parse(await http(fetch,`https://${shop}/admin/oauth/access_token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({grant_type:'client_credentials',client_id:secrets.SHOPIFY_CLIENT_ID,client_secret:secrets.SHOPIFY_CLIENT_SECRET}).toString()}));
  if(!r.access_token)throw new Error('Shopify 접근 토큰을 받지 못했어요');
  return token=r.access_token;
 }
 const url=`https://${shop}/admin/api/${config.shopify.apiVersion}/graphql.json`;
 async function orders(start,end){
  const q=`created_at:>='${C.pacificStart(start)}' AND created_at:<='${C.pacificEnd(end)}'`,out=[];let after=null;
  for(let page=0;page<500;page++){
   const r=JSON.parse(await http(fetch,url,{method:'POST',headers:{'Content-Type':'application/json','X-Shopify-Access-Token':await getToken()},body:JSON.stringify({query:SHOPIFY_QUERY,variables:{q,after}})}));
   if(r.errors&&r.errors.length)throw new Error('Shopify 조회 오류: '+String(r.errors[0].message||'').slice(0,160));
   const o=r.data.orders;out.push(...o.nodes);
   if(o.nodes.some(n=>n.lineItems&&n.lineItems.nodes.length>=100))throw new Error('상품 100줄이 넘는 주문이 있어요');
   if(!o.pageInfo.hasNextPage)return out;after=o.pageInfo.endCursor;
  }
  throw new Error('Shopify 주문 페이지가 너무 많아요');
 }
 return {orders};
}

async function rpc(config,fetch,fn,args){
 const text=await http(fetch,`${config.supabase.url.replace(/\/+$/,'')}/rest/v1/rpc/${fn}`,{method:'POST',
  headers:{apikey:config.supabase.anonKey,Authorization:`Bearer ${config.supabase.anonKey}`,'Content-Type':'application/json'},body:JSON.stringify(args),timeoutMs:120000});
 return text?JSON.parse(text):null;
}

// 채널 하나: 받을 기간 결정 → 주문 받기 → 정규화 → 묶음별 적재 → 결과 기록.
async function syncChannel({channel,config,secrets,fetch,nowMs,dryRun,range,dir,log,clients}){
 let start,end;
 if(range){start=C.validDay(range.start);end=C.validDay(range.end);if(end>C.lastCompleteDay(nowMs))throw new Error('끝일은 미국 서부 어제까지예요');}
 else{
  const status=await rpc(config,fetch,'b2c_sync_status',{p_key:secrets.SYNC_KEY});
  ({start,end}=C.syncWindow({lastCovered:status&&status[channel],nowMs,lookbackDays:config.lookbackDays,maxBackfillDays:config.maxBackfillDays}));
 }
 let norm;
 if(channel==='AMAZON'){
  const amazon=clients.amazon(),lines=[];
  for(const [s,e] of C.splitRange(start,end,30)){log(`AMAZON 리포트 요청 ${s}~${e}`);lines.push(...C.parseAmazonReport(await amazon.allOrders(s,e)));}
  norm=C.normalizeAmazon(lines);
 }else if(channel==='SHOPIFY'){
  norm=C.normalizeShopify(await clients.shopify().orders(start,end));
 }else throw new Error('지원하지 않는 채널: '+channel);
 if(norm.errors.length){
  const codes=[...new Set(norm.errors.map(e=>e.code))].join(',');
  throw new Error(`읽지 못한 주문 ${norm.errors.length}건(${codes}) — 적재하지 않았어요`);
 }
 const chunks=C.planChunks({channel,start,end,orders:norm.orders,label:`자동 업데이트 ${channel}`,maxOrders:config.chunkOrders});
 const inRange=norm.orders.filter(o=>o.salesOn>=start&&o.salesOn<=end);
 if(dryRun){
  const byDay={};for(const o of inRange){const d=byDay[o.salesOn]??={orders:0,canceled:0,netCents:0n};d.orders++;if(o.isCanceled)d.canceled++;
   else for(const l of o.lines)if(!l.isCanceled&&l.net!==null)d.netCents+=l.net;}
  const days=Object.fromEntries(Object.entries(byDay).sort().map(([k,v])=>[k,{...v,net:C.decimalFromCents(v.netCents),netCents:undefined}]));
  writeJson(path.join(dir,`dry-run-${channel}.json`),{channel,start,end,orders:inRange.length,excluded:norm.excluded,chunks:chunks.length,days});
  return {channel,start,end,orders:inRange.length,chunks:chunks.length,dryRun:true};
 }
 const tally={new:0,changed:0,same:0,skipped:0,replayed:0};
 for(const ch of chunks){
  const r=await rpc(config,fetch,'b2c_sync_ingest',{p_key:secrets.SYNC_KEY,p_input:ch});
  if(r.replayed)tally.replayed++;for(const k of ['new','changed','same','skipped'])tally[k]+=Number(r[k]||0);
 }
 const msg=`주문 ${inRange.length}건 · 새 ${tally.new} · 변경 ${tally.changed} · 같음 ${tally.same}`+(tally.skipped?` · 건너뜀 ${tally.skipped}`:'');
 await rpc(config,fetch,'b2c_sync_report',{p_key:secrets.SYNC_KEY,p_channel:channel,p_status:'ok',p_start:start,p_end:end,p_message:msg});
 return {channel,start,end,orders:inRange.length,chunks:chunks.length,...tally,message:msg};
}

async function run({dir=defaultDir(),fetch=globalThis.fetch,nowMs=Date.now(),dryRun=false,channels=null,range=null,out=console.log,dpapi=readDpapi,clients:override}={}){
 const cfg=loadConfig(dir);
 if(cfg.created){out(`설정 파일을 만들었어요: ${cfg.created}`);return {status:'config-created'};}
 const config=cfg.config,release=takeLock(dir);
 if(!release){out('다른 실행이 아직 진행 중이에요.');return {status:'locked'};}
 const log=logger(dir,nowMs),results=[];
 try{
  const secrets=dpapi(config.secretsFile);
  if(!dryRun&&!secrets.SYNC_KEY)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
  if(!config.supabase.anonKey)throw new Error('설정의 supabase.anonKey가 비어 있어요');
  const want=channels&&channels.length?channels:['AMAZON','SHOPIFY'].filter(c=>config[c.toLowerCase()].enabled);
  // 아마존 인증: 예전 검증 때 저장한 파일 + (다시 발급해 넣은 값이 있으면) 이 작업 파일의 값이 우선.
  const amazonCreds=()=>{const base=config.amazon.credentialsFile?dpapi(config.amazon.credentialsFile):{};
   for(const k of Object.keys(secrets))if(k.startsWith('AMAZON_ENTROPY_US_'))base[k]=secrets[k];return base;};
  const clients=override||{amazon:()=>amazonClient({config,creds:amazonCreds(),fetch}),shopify:()=>shopifyClient({config,secrets,fetch})};
  for(const channel of want){
   try{
    const r=await syncChannel({channel,config,secrets,fetch,nowMs,dryRun,range,dir,log,clients});
    const line=`${channel} ${r.start}~${r.end} `+(r.dryRun?`미리보기: 주문 ${r.orders}건, 묶음 ${r.chunks}개`:r.message);
    log(line);out(line);results.push({...r,status:'ok'});
   }catch(e){
    const msg=String(e&&e.message||e).slice(0,300);log(`${channel} 실패: ${msg}`);out(`${channel} 실패: ${msg}`);results.push({channel,status:'error',error:msg});
    if(!dryRun&&secrets.SYNC_KEY){try{await rpc(config,fetch,'b2c_sync_report',{p_key:secrets.SYNC_KEY,p_channel:channel,p_status:'error',p_message:msg});}catch(e2){log('오류 기록 실패: '+e2.message);}}
   }
  }
  if(results.some(r=>r.status==='error'))process.exitCode=1;
  return {status:results.some(r=>r.status==='error')?'error':'ok',results};
 }catch(e){const msg=String(e&&e.message||e).slice(0,300);log('실패: '+msg);out('실패: '+msg);process.exitCode=1;return {status:'error',error:msg,results};}
 finally{release();}
}

function parseArgs(argv){
 const o={dryRun:false,channels:[],range:null};let start=null,end=null;
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--channel')o.channels.push(String(argv[++i]||'').toUpperCase());
  else if(a==='--start')start=argv[++i];else if(a==='--end')end=argv[++i];else throw new Error('모르는 옵션: '+a);}
 if(start||end){if(!start||!end)throw new Error('--start와 --end를 함께 주세요');o.range={start,end};}
 return o;
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 run(a).catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={run,syncChannel,amazonClient,shopifyClient,readDpapi,loadConfig,defaultDir,parseArgs,rpc,http,TEMPLATE,SHOPIFY_QUERY};
