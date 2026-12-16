#!/usr/bin/env node
'use strict';
// 국내 B2C: 스마트스토어(엔트로피) 네이버 건별 정산 → 운영 DB(erp.kr_b2c_naver_lines).
// 이지어드민에 없는 스마트스토어 주문을 채우는 용도다. 이지어드민에 같은 주문이 있으면 조회할 때 이 행은 안 쓰므로 정산 행을 모두 넣어도 된다.
// 쓰는 법: node tools/kr-b2c-naver-import.cjs <건별정산.csv> <상품주문상태.csv> [--dry-run]
//  건별정산.csv: 네이버 커머스API 건별 정산(settle/case) 열 그대로(productOrderId, orderId, productOrderType, payDate, paySettleAmount, productId, productName, settleBasisDate …).
//  상품주문상태.csv: 같은 상품주문번호의 상태 조회 결과(상품주문번호, 주문번호, 주문일, 결제일, 상태, 수량 …).
//  금액 = 상품주문번호별 정산대상금액(paySettleAmount) 합. 배송비 정산 행(productOrderType=DELIVERY)은 넣지 않는다.
//  날짜 = 상태 조회의 주문일(한국시간). 없으면 정산의 결제일.
// DB 열쇠·주소는 kr-b2c-import.cjs와 같은 설정(%USERPROFILE%\.entropy-b2c-sync, DPAPI)을 쓴다.
const fs=require('node:fs'),path=require('node:path');
const S=require('./b2c-sync.cjs');

function parseCsv(text){
 text=text.replace(/^﻿/,'');
 const rows=[];let row=[],f='',q=false;
 for(let i=0;i<text.length;i++){const c=text[i];
  if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++;}else q=false;}else f+=c;}
  else if(c==='"')q=true;else if(c===','){row.push(f);f='';}
  else if(c==='\n'){row.push(f.replace(/\r$/,''));rows.push(row);row=[];f='';}
  else f+=c;}
 if(f!==''||row.length){row.push(f.replace(/\r$/,''));rows.push(row);}
 const head=rows.shift()||[];
 return rows.filter(r=>r.length>1||r[0]!=='').map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}

const day=v=>{const m=/^(\d{4}-\d{2}-\d{2})/.exec(String(v||''));return m?m[1]:null;};

function buildLines(settleRows,statusRows){
 const st=new Map(statusRows.map(r=>[String(r['상품주문번호']||'').trim(),r]));
 const by=new Map(),errors=[];
 for(const r of settleRows){
  if(r.productOrderType!=='PROD_ORDER')continue;
  const id=String(r.productOrderId||'').trim();
  const amt=Number(r.paySettleAmount);
  if(!/^\d{6,30}$/.test(id)||!/^\d{6,30}$/.test(String(r.orderId||'').trim())||!Number.isFinite(amt)){errors.push(`상품주문번호 ${id||'(없음)'}: 번호·금액을 읽지 못함`);continue;}
  const x=by.get(id)||{product_order_id:id,order_id:String(r.orderId).trim(),pay_on:day(r.payDate),product_id:String(r.productId||'').slice(0,30),product_name:String(r.productName||'').slice(0,300),settle_amount:0,settle_basis_on:null};
  x.settle_amount+=Math.round(amt);
  const sb=day(r.settleBasisDate);if(sb&&(!x.settle_basis_on||sb>x.settle_basis_on))x.settle_basis_on=sb;
  by.set(id,x);
 }
 const lines=[];
 for(const x of by.values()){
  const s=st.get(x.product_order_id);
  if(!s){errors.push(`상품주문번호 ${x.product_order_id}: 상태 조회 결과에 없음(수량을 모름)`);continue;}
  const qty=Number(s['수량']);
  const ordered_on=day(s['주문일'])||x.pay_on;
  if(!Number.isInteger(qty)||qty<0||!ordered_on){errors.push(`상품주문번호 ${x.product_order_id}: 수량·주문일을 읽지 못함`);continue;}
  const {pay_on,...rest}=x;
  lines.push({...rest,ordered_on,quantity:qty,status_text:String(s['상태']||'').slice(0,40)});
 }
 lines.sort((a,b)=>a.ordered_on<b.ordered_on?-1:a.ordered_on>b.ordered_on?1:a.product_order_id<b.product_order_id?-1:1);
 return {lines,errors};
}

function monthly(lines){
 const m={};for(const l of lines){const k=l.ordered_on.slice(0,7);const x=m[k]||(m[k]={rows:0,amount:0,qty:0});x.rows++;x.amount+=l.settle_amount;x.qty+=l.quantity;}
 return m;
}

function parseArgs(argv){
 const o={settle:null,status:null,dryRun:false};
 for(const a of argv){if(a==='--dry-run')o.dryRun=true;else if(a.startsWith('--'))throw new Error('모르는 옵션: '+a);else if(!o.settle)o.settle=a;else if(!o.status)o.status=a;else throw new Error('파일은 두 개(건별정산, 상품주문상태)만 주세요');}
 if(!o.settle||!o.status)throw new Error('사용: kr-b2c-naver-import.cjs <건별정산.csv> <상품주문상태.csv> [--dry-run]');
 return o;
}

const won=n=>Number(n).toLocaleString('ko-KR');

async function run({settle,status,dryRun=false,dir=S.defaultDir(),fetch=globalThis.fetch,dpapi=S.readDpapi,out=console.log}){
 const {lines,errors}=buildLines(parseCsv(fs.readFileSync(settle,'utf8')),parseCsv(fs.readFileSync(status,'utf8')));
 if(errors.length){for(const e of errors.slice(0,10))out(e);throw new Error(`읽지 못한 행 ${errors.length}개 — 적재하지 않았어요`);}
 out(`${path.basename(settle)}: 상품주문 ${lines.length}건`);
 for(const [k,v] of Object.entries(monthly(lines)))out(`  ${k}: ${v.rows}건, 정산대상금액 ${won(v.amount)}원, 수량 ${won(v.qty)}`);
 if(dryRun)return {status:'dry-run',rows:lines.length};
 const cfg=S.loadConfig(dir);
 if(cfg.created)throw new Error('설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const config=cfg.config;
 if(!config.supabase.anonKey)throw new Error('설정의 supabase.anonKey가 비어 있어요');
 const secrets=dpapi(config.secretsFile);
 if(!secrets.SYNC_KEY)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
 const total={new:0,changed:0,same:0};
 for(let i=0;i<lines.length;i+=1500){
  const r=await S.rpc(config,fetch,'kr_b2c_ingest_naver',{p_key:secrets.SYNC_KEY,p_input:{source_file_name:path.basename(settle).slice(0,200),lines:lines.slice(i,i+1500)}});
  for(const k of Object.keys(total))total[k]+=r[k]||0;
 }
 out(`반영: 새 행 ${total.new}, 바뀐 행 ${total.changed}, 같은 행 ${total.same}`);
 return {status:'ok',...total};
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 run(a).catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={run,parseArgs,parseCsv,buildLines,monthly};
