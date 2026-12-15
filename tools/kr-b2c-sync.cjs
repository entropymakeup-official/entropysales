#!/usr/bin/env node
'use strict';
// 국내 B2C 자동 수집: 스마트스토어·카페24·파스토 API → 운영 DB 원본 행(erp.kr_b2c_source_rows).
// 사무실 PC 작업 스케줄러가 매일 08:00에 돌린다. 운영: KR-B2C.md '자동 수집'. 설계: docs/superpowers/specs/2026-12-08-kr-b2c-auto-collection-design.md
// 쓰는 법: node tools/kr-b2c-sync.cjs [--source NAVER_ORDER|NAVER_SETTLE|CAFE24_ITEM|FASSTO ...] [--dry-run] [--start YYYY-MM-DD --end YYYY-MM-DD]
//          node tools/kr-b2c-sync.cjs --status
//          node tools/kr-b2c-sync.cjs --report EZADMIN ok|error [--start … --end …] [--message …]
// 비밀값은 이미 저장된 DPAPI 파일에서 이 프로세스 메모리로만 읽는다. 키·토큰·개인정보는 로그·DB·dry-run 파일에 쓰지 않는다.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const bcrypt=require('bcryptjs');
const C=require('./kr-b2c-sync-core.cjs');
const S=require('./b2c-sync.cjs');

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const PS=['-NoProfile','-NonInteractive','-Command'];
const BAD_FORMAT='암호화 저장 파일 형식을 읽지 못했어요';
// 복호화한 글자를 JSON으로 읽는다. 실패해도 내용 조각은 오류에 넣지 않는다.
function parseSecret(text){try{return JSON.parse(text);}catch(_){throw new Error(BAD_FORMAT);}}

// PSCredential(Export-Clixml) → {id, secret}. 경로는 환경변수로, 값은 표준출력으로만.
function readCredential(file,exec=execFileSync){
 if(!file||!fs.existsSync(file))throw new Error('암호화 저장 파일이 없어요: '+(file?path.basename(file):'(없음)'));
 const ps="$ErrorActionPreference='Stop';$c=Import-Clixml -LiteralPath $env:KR_DPAPI_FILE;[Console]::Out.Write((@{id=$c.UserName;secret=$c.GetNetworkCredential().Password}|ConvertTo-Json -Compress))";
 return parseSecret(exec('powershell.exe',[...PS,ps],{env:{...process.env,KR_DPAPI_FILE:file},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})||'{}');
}
// 현재 Windows 사용자 DPAPI(엔트로피 없음, 파이썬 CryptProtectData와 같은 형식). 입력·출력은 base64로 표준입출력.
function dpapiBlob(mode,buf,exec=execFileSync){
 const ps="$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$i=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());$u=[Security.Cryptography.DataProtectionScope]::CurrentUser;if($env:KR_DPAPI_MODE -eq 'protect'){$o=[Security.Cryptography.ProtectedData]::Protect($i,$null,$u)}else{$o=[Security.Cryptography.ProtectedData]::Unprotect($i,$null,$u)};[Console]::Out.Write([Convert]::ToBase64String($o))";
 const out=exec('powershell.exe',[...PS,ps],{input:buf.toString('base64'),env:{...process.env,KR_DPAPI_MODE:mode},encoding:'utf8',windowsHide:true,stdio:['pipe','pipe','pipe']});
 return Buffer.from(String(out).trim(),'base64');
}
function cafe24TokenStore({dir,blob=dpapiBlob}){
 const p=mall=>path.join(dir,`${mall}.token.dpapi`);
 return {
  load:mall=>parseSecret(blob('unprotect',fs.readFileSync(p(mall))).toString('utf8')),
  save:(mall,tok)=>{const t=p(mall)+'.tmp';fs.writeFileSync(t,blob('protect',Buffer.from(JSON.stringify(tok),'utf8')));fs.renameSync(t,p(mall));},
 };
}

function naverClient({cred,fetch,wait=sleep}){
 const API='https://api.commerce.naver.com/external';let tok=null;
 async function token(){
  if(tok&&tok.until>Date.now()+60000)return tok.value;
  const ts=String(Date.now()),sign=Buffer.from(bcrypt.hashSync(`${cred.id}_${ts}`,cred.secret),'utf8').toString('base64');
  const r=JSON.parse(await S.http(fetch,API+'/v1/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:cred.id,timestamp:ts,client_secret_sign:sign,grant_type:'client_credentials',type:'SELF'}).toString()}));
  if(!r.access_token)throw new Error('네이버 토큰을 받지 못했어요');
  tok={value:r.access_token,until:Date.now()+Number(r.expires_in||10800)*1000};return tok.value;
 }
 const auth=async()=>({Authorization:'Bearer '+await token()});
 async function changedIds(from,to){
  const ids=new Set();let more=null;
  for(let i=0;i<1000;i++){
   const q={lastChangedFrom:more?more.moreFrom:from,lastChangedTo:to,limitCount:'300'};if(more)q.moreSequence=more.moreSequence;
   const d=JSON.parse(await S.http(fetch,API+'/v1/pay-order/seller/product-orders/last-changed-statuses?'+new URLSearchParams(q),{headers:await auth()})).data||{};
   for(const x of d.lastChangeStatuses||[])ids.add(String(x.productOrderId));
   more=d.more||null;await wait(500);
   if(!more)return [...ids];
  }
  throw new Error('네이버 변경 목록 페이지가 너무 많아요');
 }
 async function productOrders(ids){
  const out=[];
  for(const part of C.chunk(ids,300)){
   const r=JSON.parse(await S.http(fetch,API+'/v1/pay-order/seller/product-orders/query',{method:'POST',headers:{...await auth(),'Content-Type':'application/json'},body:JSON.stringify({productOrderIds:part})}));
   out.push(...(r.data||[]));await wait(600);
  }
  return out;
 }
 async function settleCase(day){
  const out=[];
  for(let page=1;page<=200;page++){
   const q=new URLSearchParams({searchDate:day,periodType:'SETTLE_CASEBYCASE_SETTLE_BASIS_DATE',pageNumber:String(page),pageSize:'1000'});
   const j=JSON.parse(await S.http(fetch,API+'/v1/pay-settle/settle/case?'+q,{headers:await auth()}));
   out.push(...(j.elements||[]));await wait(600);
   if(page>=((j.pagination||{}).totalPages||1))return out;
  }
  throw new Error('네이버 정산 페이지가 너무 많아요');
 }
 return {changedIds,productOrders,settleCase};
}

function cafe24Client({mall,app,tokens,fetch,nowMs=()=>Date.now(),wait=sleep}){
 const base=`https://${mall}.cafe24api.com/api/v2`;let tok=null;
 async function access(){
  tok=tok||tokens.load(mall);
  const exp=Date.parse(String(tok.expires_at||'').slice(0,19)+'+09:00');
  if(!(exp-nowMs()>600000)){
   let r;
   try{r=JSON.parse(await S.http(fetch,base+'/oauth/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(`${app.id}:${app.secret}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'refresh_token',refresh_token:tok.refresh_token}).toString()}));}
   catch(e){
    // 400·401만 리프레시 토큰이 무효라는 뜻. 시간 초과·5xx·네트워크 오류는 다음 실행에서 다시 시도하면 된다.
    if(e&&(e.status===400||e.status===401))throw new Error(`카페24 재연결 필요(${mall}): ${e.message}`);
    throw new Error('카페24 토큰 갱신 일시 실패 — 다음 실행에서 다시 시도');
   }
   if(!r.access_token||!r.refresh_token)throw new Error(`카페24 재연결 필요(${mall}): 토큰 응답이 비었어요`);
   tok=r; // 리프레시 토큰은 쓰면 바뀌므로 받자마자 메모리에 두고 저장(한 번 재시도)
   try{tokens.save(mall,r);}catch(_){try{tokens.save(mall,r);}catch(__){throw new Error('카페24 새 토큰 저장 실패 — 재연결 필요');}}
  }
  return tok.access_token;
 }
 async function orders(start,end){
  const out=[];
  for(let offset=0;offset<=15000;offset+=500){
   const q=new URLSearchParams({start_date:start,end_date:end,date_type:'order_date',limit:'500',offset:String(offset),embed:'items'});
   const r=JSON.parse(await S.http(fetch,base+'/admin/orders?'+q,{headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/json','X-Cafe24-Api-Version':'2026-09-01'}}));
   const o=r.orders||[];out.push(...o);await wait(500);
   if(o.length<500)return out;
  }
  throw new Error('카페24 주문이 15,000건을 넘어요. 기간을 나눠 주세요');
 }
 return {orders};
}


// ── 실행 ────────────────────────────────────────────────
const LOCK_MS=60*60000,CHUNK=500,SOURCES=['NAVER_ORDER','NAVER_SETTLE','CAFE24_ITEM','FASSTO'];
const defaultDir=(env=process.env)=>env.KR_B2C_SYNC_DIR||path.join(env.USERPROFILE||os.homedir(),'.entropy-kr-b2c-sync');
const bgErp=(env=process.env)=>path.join(env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'BG-ERP');
function readJson(p,def){try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return def;throw e;}}
function writeJson(p,v){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p+'.tmp',JSON.stringify(v,null,1));fs.renameSync(p+'.tmp',p);}

// 계정 이름은 저장된 키 파일 이름에서 읽는다(쇼핑몰 ID를 저장소에 두지 않기 위해).
function accounts({naverDir=path.join(bgErp(),'NaverCommerce'),cafe24Dir=path.join(bgErp(),'Cafe24')}={}){
 const list=(d,re)=>fs.existsSync(d)?fs.readdirSync(d).map(f=>(re.exec(f)||[])[1]).filter(Boolean).sort():[];
 return {naver:list(naverDir,/^([a-z0-9][a-z0-9-]{0,39})\.dpapi\.xml$/),cafe24:list(cafe24Dir,/^([a-z0-9][a-z0-9-]{0,39})\.token\.dpapi$/)};
}

function takeLock(dir){
 const p=path.join(dir,'sync.lock');
 try{fs.writeFileSync(p,String(Date.now()),{flag:'wx'});return ()=>fs.rmSync(p,{force:true});}
 catch(e){if(e.code!=='EEXIST')throw e;if(Date.now()-fs.statSync(p).mtimeMs<LOCK_MS)return null;fs.rmSync(p,{force:true});return takeLock(dir);}
}
function logger(dir,nowMs){
 const ld=path.join(dir,'logs');fs.mkdirSync(ld,{recursive:true});
 const today=C.kstDay(nowMs),cut=C.addDays(today,-60);
 for(const f of fs.readdirSync(ld)){const m=/^(\d{4}-\d{2}-\d{2})\.log$/.exec(f);if(m&&m[1]<cut)fs.rmSync(path.join(ld,f),{force:true});}
 return line=>fs.appendFileSync(path.join(ld,today+'.log'),`${new Date(Date.now()+9*3600000).toISOString().slice(11,19)} ${line}\n`);
}

// 실제 설정·키·클라이언트. 시험에서는 deps로 바꿔 넣는다.
function realDeps({fetch,nowMs}){
 const cfg=S.loadConfig(S.defaultDir());
 if(cfg.created)throw new Error('글로벌 B2C 설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const b2cConfig=cfg.config,secrets=S.readDpapi(b2cConfig.secretsFile);
 const nd=path.join(bgErp(),'NaverCommerce'),cd=path.join(bgErp(),'Cafe24');
 let app=null;const tokens=cafe24TokenStore({dir:cd});
 return {b2cConfig,secrets,accounts:accounts({naverDir:nd,cafe24Dir:cd}),
  naver:acc=>naverClient({cred:readCredential(path.join(nd,acc+'.dpapi.xml')),fetch}),
  cafe24:acc=>cafe24Client({mall:acc,app:app||(app=readCredential(path.join(cd,'app.dpapi.xml'))),tokens,fetch}),
  fassto:()=>{const FS=require('./fassto-sync.cjs'),fdir=FS.defaultDir(),fc=FS.loadConfig(fdir);
   if(!fc.config||fc.invalid||(fc.missing&&fc.missing.length))throw new Error('파스토 동기화 설정을 읽지 못했어요');
   return FS.fasstoClient({config:fc.config,fetch,dir:fdir,nowMs});}};
}

// 출처 하나·계정 하나 → {start,end,batches:[{source,rows}],commit?}
async function collect({source,account,client,lastOk,today,nowMs,range,dir}){
 if(source==='NAVER_ORDER'){
  const {start,end}=range||C.window({last:lastOk,today,backDays:3,endDay:today});
  const ids=new Set();for(const sl of C.daySlices(start,end,nowMs))for(const id of await client.changedIds(sl.from,sl.to))ids.add(id);
  return {start,end,batches:[{source,rows:(await client.productOrders([...ids])).map(C.naverOrderRow)}]};
 }
 if(source==='NAVER_SETTLE'){
  const {start,end}=range||C.window({last:lastOk,today,backDays:7,endDay:C.addDays(today,-1)});
  const el=[];for(let d=start;d<=end;d=C.addDays(d,1))el.push(...await client.settleCase(d));
  return {start,end,batches:[{source,rows:C.naverSettleRows(el)}]};
 }
 if(source==='CAFE24_ITEM'){
  const {start,end}=range||C.lookbackWindow({last:lastOk,today,backDays:59});
  const orders=await client.orders(start,end);
  return {start,end,batches:[{source,rows:C.cafe24Rows(orders)},{source:'CAFE24_ORDER',rows:C.cafe24OrderRows(orders)}]};
 }
 if(source==='FASSTO'){
  const {start,end}=range||C.lookbackWindow({last:lastOk,today,backDays:14});
  const statePath=path.join(dir,'fassto-state.json'),state=readJson(statePath,{slips:{}}),next={...state.slips},out=new Map(),items=[];
  for(let s=start;s<=end;s=C.addDays(s,14)){
   const e=C.addDays(s,13)<end?C.addDays(s,13):end;
   // 실제 응답(2026-11-27 확인)은 outDiv가 비어 온다. 부른 경로(1 택배, 2 차량)로 채운다.
   for(const div of ['1','2'])for(const x of await client.deliveries(s,e,div)||[]){
    const row=C.fasstoOutRow({...x,outDiv:x.outDiv==null||String(x.outDiv).trim()===''?div:x.outDiv});
    if(out.has(row.row_key))continue;out.set(row.row_key,row);
    const upd=String(x.updTime??'');
    // 품목 상세는 처음 보거나 updTime이 바뀐 출고만 부른다(취소 제외).
    if(state.slips[row.row_key]!==upd&&row.data.work_status!=='CANCEL'){items.push(...C.fasstoItemRows(row.row_key,await client.detail(row.row_key)));next[row.row_key]=upd;}
   }
  }
  return {start,end,batches:[{source:'FASSTO_OUT',rows:[...out.values()]},{source:'FASSTO_ITEM',rows:items}],commit:()=>writeJson(statePath,{slips:next})};
 }
 throw new Error('모르는 출처: '+source);
}

async function run({dir=defaultDir(),fetch=globalThis.fetch,nowMs=Date.now(),dryRun=false,sources=null,range=null,out=console.log,deps=null}={}){
 fs.mkdirSync(dir,{recursive:true});
 const release=takeLock(dir);
 if(!release){out('다른 실행이 아직 진행 중이에요.');return {status:'locked',results:[]};}
 let log=()=>{};const results=[];
 try{
  log=logger(dir,nowMs);
  const D=deps||realDeps({fetch,nowMs});
  const key=D.secrets.SYNC_KEY;
  if(!dryRun&&!key)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
  const rpc=(fn,args)=>S.rpc(D.b2cConfig,fetch,fn,{p_key:key,...args});
  const last=dryRun?[]:await rpc('kr_b2c_sync_last',{});
  const lastOk=(src,acc)=>((last||[]).find(x=>x.source===src&&x.account===acc)||{}).last_ok_end||null;
  const today=C.kstDay(nowMs),want=sources&&sources.length?sources:SOURCES;
  const jobs=[];
  for(const source of want){
   if(source==='NAVER_ORDER'||source==='NAVER_SETTLE')for(const a of D.accounts.naver)jobs.push({source,account:a,make:()=>D.naver(a)});
   else if(source==='CAFE24_ITEM')for(const a of D.accounts.cafe24)jobs.push({source,account:a,make:()=>D.cafe24(a)});
   else if(source==='FASSTO')jobs.push({source,account:'fassto',make:()=>D.fassto()});
   else throw new Error('모르는 출처: '+source);
  }
  const clients=new Map();
  for(const j of jobs){
   const ck=(j.source.startsWith('NAVER')?'N:':j.source+':')+j.account;
   try{
    if(!clients.has(ck))clients.set(ck,j.make());
    const got=await collect({source:j.source,account:j.account,client:clients.get(ck),lastOk:lastOk(j.source,j.account),today,nowMs,range,dir});
    const rows=got.batches.reduce((n,b)=>n+b.rows.length,0),t={new:0,changed:0,same:0};
    if(dryRun){writeJson(path.join(dir,'dry-run',`${j.source}-${j.account}.json`),{source:j.source,account:j.account,start:got.start,end:got.end,
     rows:got.batches.flatMap(b=>b.rows.map(r=>({source:b.source,...r})))});}
    else{
     for(const b of got.batches)for(const part of C.chunk(b.rows,CHUNK)){const r=await rpc('kr_b2c_sync_ingest',{p_source:b.source,p_account:j.account,p_rows:part});for(const k in t)t[k]+=Number(r[k]||0);}
     if(got.commit)got.commit();
    }
    const label=j.source==='NAVER_SETTLE'?'정산':j.source==='FASSTO'?'출고·품목':j.source==='CAFE24_ITEM'?'품목·주문':'상품주문';
    const msg=`${label} ${rows}행`+(dryRun?' (미리보기)':` · 새 ${t.new} · 변경 ${t.changed} · 같음 ${t.same}`);
    if(!dryRun)await rpc('kr_b2c_sync_report',{p_source:j.source,p_account:j.account,p_status:'ok',p_start:got.start,p_end:got.end,p_message:msg});
    const line=`${j.source} ${j.account} ${got.start}~${got.end} ${msg}`;log(line);out(line);
    results.push({source:j.source,account:j.account,status:'ok',start:got.start,end:got.end,rows,...t});
   }catch(e){
    const msg=String(e&&e.message||e).slice(0,300),line=`${j.source} ${j.account} 실패: ${msg}`;log(line);out(line);
    results.push({source:j.source,account:j.account,status:'error',error:msg});
    if(!dryRun){try{await rpc('kr_b2c_sync_report',{p_source:j.source,p_account:j.account,p_status:'error',p_start:null,p_end:null,p_message:msg});}catch(e2){log('실패 기록 실패: '+e2.message);}}
   }
  }
  // 이지어드민을 거치지 않은 스마트스토어·자사몰 주문을 방금 받은 원자료로 채운다(sql/kr-b2c-raw-fill.sql).
  let fill=null;
  if(!dryRun&&results.some(r=>r.status==='ok'&&r.source!=='FASSTO')){
   try{fill=await rpc('kr_b2c_fill_from_raw',{});const line=`보완 행 채움: 스마트스토어 새 ${fill.naver.new}·변경 ${fill.naver.changed} / 자사몰 새 ${fill.cafe24.new}·변경 ${fill.cafe24.changed}·삭제 ${fill.cafe24.removed}`;log(line);out(line);}
   catch(e){const msg='보완 행 채우기 실패: '+String(e&&e.message||e).slice(0,250);log(msg);out(msg);results.push({source:'FILL',account:'-',status:'error',error:msg});}
  }
  const bad=results.some(r=>r.status==='error');
  return {status:bad?'error':'ok',results,fill};
 }catch(e){const msg=String(e&&e.message||e).slice(0,300);log('실패: '+msg);out('실패: '+msg);return {status:'error',error:msg,results};}
 finally{release();}
}

async function report({source,status:st,start=null,end=null,message='',fetch=globalThis.fetch,deps=null}){
 const D=deps||realDeps({fetch,nowMs:Date.now()});
 await S.rpc(D.b2cConfig,fetch,'kr_b2c_sync_report',{p_key:D.secrets.SYNC_KEY,p_source:source,p_account:source.toLowerCase(),p_status:st,p_start:start,p_end:end,p_message:message});
}
// 예약 작업 알림용: 최근 실행이 실패인 출처만 한 줄씩. 모두 정상이면 빈 배열.
// 실패 외에, EZADMIN이 아닌 출처가 30시간 넘게 실행되지 않았거나 기록이 전혀 없을 때도 알린다(수집기가 조용히 멈춘 경우).
const STALE_MS=30*3600000;
const kstMinute=v=>{const ms=Date.parse(v);return Number.isFinite(ms)?new Date(ms+9*3600000).toISOString().slice(0,16).replace('T',' ')+' KST':String(v);};
async function status({fetch=globalThis.fetch,deps=null,nowMs=Date.now()}={}){
 const D=deps||realDeps({fetch,nowMs});
 const last=await S.rpc(D.b2cConfig,fetch,'kr_b2c_sync_last',{p_key:D.secrets.SYNC_KEY})||[];
 const lines=last.filter(x=>x.status!=='ok').map(x=>`실패 ${x.source} ${x.account} ${kstMinute(x.at)} ${x.message} (마지막 성공 끝 ${x.last_ok_end||'없음'})`);
 const api=last.filter(x=>x.source!=='EZADMIN');
 if(!api.length)lines.push('수집 기록 없음');
 for(const x of api)if(!(nowMs-Date.parse(x.at)<=STALE_MS))lines.push(`멈춤 ${x.source} ${x.account} 마지막 실행 ${kstMinute(x.at)}`);
 return lines;
}

function parseArgs(argv,nowMs=Date.now()){
 const o={mode:'run',sources:[],dryRun:false,range:null};let start=null,end=null,message='';
 for(let i=0;i<argv.length;i++){const a=argv[i];
  if(a==='--dry-run')o.dryRun=true;else if(a==='--source')o.sources.push(String(argv[++i]||'').toUpperCase());
  else if(a==='--start')start=argv[++i];else if(a==='--end')end=argv[++i];else if(a==='--message')message=String(argv[++i]||'');
  else if(a==='--status')o.mode='status';
  else if(a==='--report'){o.mode='report';o.source=String(argv[++i]||'').toUpperCase();o.status=String(argv[++i]||'');
   if(o.source!=='EZADMIN')throw new Error('--report는 EZADMIN만 쓸 수 있어요');
   if(o.status!=='ok'&&o.status!=='error')throw new Error('--report 결과는 ok 또는 error예요');}
  else throw new Error('모르는 옵션: '+a);}
 if((start||end)&&!(start&&end))throw new Error('--start와 --end를 함께 주세요');
 if(start){start=C.day(start);end=C.day(end);
  if(end>C.kstDay(nowMs))throw new Error('--end는 오늘(KST)보다 늦을 수 없어요');
  if(start>end)throw new Error('시작(--start)이 끝(--end)보다 늦을 수 없어요');}
 if(o.mode==='report')return {mode:'report',source:o.source,status:o.status,start,end,message};
 if(start)o.range={start,end};
 return o;
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 const go=a.mode==='status'?status().then(l=>{console.log(l.length?l.join('\n'):'모든 출처 정상');})
  :a.mode==='report'?report(a).then(()=>console.log('기록했어요'))
  :run(a).then(r=>{if(r.status==='error')process.exitCode=1;});
 go.catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={readCredential,dpapiBlob,cafe24TokenStore,naverClient,cafe24Client,defaultDir,accounts,collect,run,report,status,parseArgs};
