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

// PSCredential(Export-Clixml) → {id, secret}. 경로는 환경변수로, 값은 표준출력으로만.
function readCredential(file,exec=execFileSync){
 if(!file||!fs.existsSync(file))throw new Error('암호화 저장 파일이 없어요: '+(file?path.basename(file):'(없음)'));
 const ps="$ErrorActionPreference='Stop';$c=Import-Clixml -LiteralPath $env:KR_DPAPI_FILE;[Console]::Out.Write((@{id=$c.UserName;secret=$c.GetNetworkCredential().Password}|ConvertTo-Json -Compress))";
 return JSON.parse(exec('powershell.exe',[...PS,ps],{env:{...process.env,KR_DPAPI_FILE:file},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']})||'{}');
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
  load:mall=>JSON.parse(blob('unprotect',fs.readFileSync(p(mall))).toString('utf8')),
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
   catch(e){throw new Error(`카페24 재연결 필요(${mall}): ${e.message}`);}
   if(!r.access_token||!r.refresh_token)throw new Error(`카페24 재연결 필요(${mall}): 토큰 응답이 비었어요`);
   tokens.save(mall,r);tok=r; // 리프레시 토큰은 쓰면 바뀌므로 받자마자 저장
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

module.exports={readCredential,dpapiBlob,cafe24TokenStore,naverClient,cafe24Client};
