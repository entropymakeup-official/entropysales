#!/usr/bin/env node
'use strict';
// 국내 B2C: 이지어드민을 거치지 않는 판매처 주문 → 운영 DB(erp.kr_b2c_ext_lines).
// 무신사 MFS(무신사 창고 출고), 무신사 모란디파크 스토어(2026-09-19부터 이지어드민 등록 중단), 카카오 선물하기 월 거래내역서(2026-09-18부터 이지어드민 등록 중단)를 읽는다. 같은 주문이 이지어드민에 있으면 조회할 때 이 행은 안 쓰므로 내보낸 행을 모두 넣어도 된다.
// 쓰는 법: node tools/kr-b2c-ext-import.cjs <musinsa-mfs|musinsa-morandi|kakao-gift> <파일> [<파일> …] [--dry-run]
//  musinsa-mfs: 무신사 파트너센터(엔트로피 계정) > 주문/배송 > MFS주문 내역.
//  musinsa-morandi: 무신사 파트너센터(모란디파크 계정) > 주문/배송 > 주문내역.
//  두 화면 모두 한 달씩 조회해 모든 행을 불러온 뒤 '내보내기'로 받은 엑셀(SpreadsheetML).
//  kakao-gift: 에스엘라이프에 보내는 '엔트로피메이크업 거래내역서'(xlsx). 일별 수량·매출 칸이 있는 양식은 날짜별로,
//   상품별 월 합계만 있는 양식(거래명세표)은 DATE 칸 날짜(월말)로 넣는다. 금액 = 매출(선물하기 판매가), 매입가·수수료는 안 씀.
//  금액 = 판매가 × 수량(이지어드민 무신사 상품별판매금액과 같은 기준, 무신사 부담 할인·적립금은 빼지 않음).
//  주문취소·결제오류, 출고 전 환불완료 = 취소. 출고 뒤 환불완료 = 환불(금액 전체).
//  주문자·수령자 등 개인 정보 열은 읽지 않는다. 여러 파일에 같은 주문일련번호가 있으면 뒤 파일 값을 쓴다.
// DB 열쇠·주소는 kr-b2c-import.cjs와 같은 설정(%USERPROFILE%\.entropy-b2c-sync, DPAPI)을 쓴다.
const fs=require('node:fs'),path=require('node:path');
const S=require('./b2c-sync.cjs');

const xmlText=v=>v.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'')
 .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(m,n)=>String.fromCodePoint(+n)).replace(/&amp;/g,'&');

// SpreadsheetML(엑셀 2003 XML) 첫 시트를 머리글 기준 객체 배열로 읽는다.
function parseSpreadsheetMl(text){
 const rows=[];
 for(const rm of text.matchAll(/<Row\b[^>]*?(?:\/>|>([\s\S]*?)<\/Row>)/g)){
  const row=[];
  for(const cm of (rm[1]||'').matchAll(/<Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Cell>)/g)){
   const idx=/ss:Index="(\d+)"/.exec(cm[1]);if(idx)while(row.length<Number(idx[1])-1)row.push('');
   const d=/<Data\b[^>]*>([\s\S]*?)<\/Data>/.exec(cm[2]||'');
   row.push(d?xmlText(d[1]).trim():'');
  }
  rows.push(row);
 }
 const head=rows.shift()||[];
 return rows.filter(r=>r.some(v=>v!=='')).map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??''])));
}

const num=v=>{const s=String(v??'').replace(/,/g,'').trim();return s===''?NaN:Number(s);};

let XLSX_;
function readXlsxGrid(buf){
 const X=XLSX_||(XLSX_=require('xlsx'));
 const wb=X.read(buf,{type:'buffer'});
 return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:''});
}
const cellText=v=>String(v??'').replace(/\s+/g,' ').trim();
const excelDate=v=>{
 if(typeof v==='number'&&v>40000&&v<80000)return new Date(Date.UTC(1899,11,30)+Math.round(v)*86400000).toISOString().slice(0,10);
 const m=/^(\d{4})[.-](\d{1,2})[.-](\d{1,2})/.exec(cellText(v));
 return m?`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`:null;
};
const zeroIfBlank=v=>cellText(v)===''?0:num(v);

// 카카오 선물하기 거래내역서(첫 시트 2차원 배열) → 판매처 행.
function buildKakaoGift(grid){
 const lines=[],errors=[];
 const line=(day,code,name,qty,sale)=>({line_id:`KG-${day.replace(/-/g,'')}-${code}`,order_id:`KG-${day.slice(0,7).replace('-','')}`,ordered_on:day,
  product_code:'K:'+code,product_name:cellText(name).slice(0,300),quantity:qty,sale_amount:Math.round(sale),refund_amount:0,canceled:false,status_text:'거래내역서'});
 const daily=grid.findIndex(r=>/상품코드/.test(cellText(r[0]))&&r.some(v=>cellText(v)==='합계'));
 if(daily>=0){
  const title=grid.slice(0,daily).map(r=>r.map(cellText).join(' ')).join(' ');
  const ym=/(\d{4})년\s*(\d{1,2})월/.exec(title);
  if(!ym)return {lines,errors:['카카오 거래내역서: 제목에서 연월을 못 찾음']};
  const head=grid[daily].map(cellText),sub=(grid[daily+1]||[]).map(cellText);
  const total=head.indexOf('합계');
  const days=[];head.forEach((h,c)=>{const d=/^(\d{1,2})일$/.exec(h);if(d)days.push({d:+d[1],c});});
  if(sub[total]!=='수량'||sub[total+1]!=='매출'||!days.length||days.some(x=>sub[x.c]!=='수량'||sub[x.c+1]!=='매출'))return {lines,errors:['카카오 거래내역서: 일별 수량·매출 칸을 못 읽음']};
  const last=new Date(Date.UTC(+ym[1],+ym[2],0)).getUTCDate();
  for(const r of grid.slice(daily+2)){
   const code=cellText(r[0]);if(!code)continue;
   if(!/^\d{1,20}$/.test(code)){errors.push(`상품코드 ${code}: 숫자가 아님`);continue;}
   let q=0,s=0;const tq=zeroIfBlank(r[total]),ts=zeroIfBlank(r[total+1]);
   for(const {d,c} of days){
    const qty=zeroIfBlank(r[c]),sale=zeroIfBlank(r[c+1]);
    if(!Number.isInteger(qty)||qty<0||!Number.isFinite(sale)||d>last){errors.push(`상품코드 ${code} ${d}일: 수량·매출을 못 읽음`);continue;}
    if(!qty&&!sale)continue;
    q+=qty;s+=sale;lines.push(line(`${ym[1]}-${ym[2].padStart(2,'0')}-${String(d).padStart(2,'0')}`,code,r[1],qty,sale));
   }
   if(q!==tq||Math.round(s)!==Math.round(ts))errors.push(`상품코드 ${code}: 일별 합(${q}개 ${s}원)이 합계(${tq}개 ${ts}원)와 다름`);
  }
  return {lines,errors};
 }
 const h=grid.findIndex(r=>r.some(v=>cellText(v)==='REF')&&r.some(v=>cellText(v)==='매출액'));
 if(h<0)return {lines,errors:['카카오 거래내역서 양식을 못 알아봄(일별 합계 칸이나 REF·매출액 머리글이 없음)']};
 const head=grid[h].map(cellText);
 const cRef=head.indexOf('REF'),cName=head.findIndex(v=>/^ITEM/.test(v)),cQty=head.indexOf('출고 수량'),cSale=head.indexOf('매출액'),cBrand=cRef-1;
 let day=null;
 for(const r of grid.slice(0,h)){const c=r.findIndex(v=>cellText(v)==='DATE');if(c>=0){const n=grid[grid.indexOf(r)+1];day=n&&excelDate(n[c]);break;}}
 if(!day||cName<0||cQty<0)return {lines,errors:['카카오 거래내역서: DATE·ITEM·출고 수량 칸을 못 찾음']};
 let sum=0,totalSale=null;
 for(const r of grid.slice(h+1)){
  if(cellText(r[cBrand])==='TOTAL'){totalSale=num(r[cSale]);break;}
  const code=cellText(r[cRef]);if(!code)continue;
  const qty=num(r[cQty]),sale=num(r[cSale]);
  if(!/^\d{1,20}$/.test(code)||!Number.isInteger(qty)||qty<0||!Number.isFinite(sale)){errors.push(`REF ${code}: 수량·매출액을 못 읽음`);continue;}
  sum+=sale;lines.push(line(day,code,r[cName],qty,sale));
 }
 if(totalSale===null||Math.round(sum)!==Math.round(totalSale))errors.push(`카카오 거래내역서: 상품 합(${sum}원)이 TOTAL(${totalSale}원)과 다름`);
 return {lines,errors};
}
const PRE_SHIP=new Set(['결제완료','상품준비중','출고처리중','주문접수','결제대기']);

function buildMusinsa(rows,{logistics}={}){
 const lines=[],errors=[];
 const need=['주문일시','주문번호','주문일련번호','주문상태','상품번호','상품명','수량','판매가'];
 if(rows.length){const miss=need.filter(h=>!(h in rows[0]));if(miss.length)return {lines,errors:['무신사 주문내역 열이 없음: '+miss.join(', ')]};}
 for(const r of rows){
  const id=String(r['주문일련번호']).trim(),oid=String(r['주문번호']).trim();
  const m=/^(\d{4})[.-](\d{2})[.-](\d{2})/.exec(r['주문일시']);
  const qty=num(r['수량']),price=num(r['판매가']);
  if(!/^\d{1,40}$/.test(id)||!/^\d{1,40}$/.test(oid)||!m||!Number.isInteger(qty)||qty<0||!Number.isFinite(price)){errors.push(`주문일련번호 ${id||'(없음)'}: 번호·주문일·수량·판매가를 읽지 못함`);continue;}
  if(logistics&&r['물류 유형']&&r['물류 유형']!==logistics){errors.push(`주문일련번호 ${id}: 물류 유형이 ${logistics}가 아님(${r['물류 유형']})`);continue;}
  const st=String(r['주문상태']).trim(),claim=String(r['클레임상태']||'').trim();
  const refunded=claim==='환불완료';
  const canceled=st==='주문취소'||st==='결제오류'||claim==='주문취소'||(refunded&&PRE_SHIP.has(st));
  const sale=Math.round(price*qty);
  lines.push({line_id:id,order_id:oid,ordered_on:`${m[1]}-${m[2]}-${m[3]}`,product_code:String(r['상품번호']).trim()?('M:'+String(r['상품번호']).trim()).slice(0,40):'',
   product_name:String(r['상품명']).slice(0,300),quantity:qty,sale_amount:sale,refund_amount:refunded&&!canceled?sale:0,canceled,
   status_text:(claim?`${st}/${claim}`:st).slice(0,60)});
 }
 return {lines,errors};
}

const buildMusinsaMfs=rows=>buildMusinsa(rows,{logistics:'MFS'});
const SOURCES={
 'musinsa-mfs':{seller:'EXT_MUSINSA_MFS',build:buildMusinsaMfs},
 'musinsa-morandi':{seller:'EXT_MUSINSA_MORANDI',build:rows=>buildMusinsa(rows)},
 'kakao-gift':{seller:'EXT_KAKAO_GIFT',build:buildKakaoGift,read:readXlsxGrid},
};

function mergeLines(list){
 const by=new Map();for(const l of list)by.set(l.line_id,l);
 return [...by.values()].sort((a,b)=>a.ordered_on<b.ordered_on?-1:a.ordered_on>b.ordered_on?1:a.line_id<b.line_id?-1:1);
}

function monthly(lines){
 const m={};
 for(const l of lines){const k=l.ordered_on.slice(0,7);const x=m[k]||(m[k]={rows:0,canceled:0,amount:0,refund:0,qty:0});x.rows++;
  if(l.canceled){x.canceled++;continue;}x.amount+=l.sale_amount;x.refund+=l.refund_amount;x.qty+=l.quantity;}
 return m;
}

function parseArgs(argv){
 const o={source:null,files:[],dryRun:false};
 for(const a of argv){if(a==='--dry-run')o.dryRun=true;else if(a.startsWith('--'))throw new Error('모르는 옵션: '+a);else if(!o.source)o.source=a;else o.files.push(a);}
 if(!o.source||!SOURCES[o.source]||!o.files.length)throw new Error('사용: kr-b2c-ext-import.cjs <musinsa-mfs|musinsa-morandi|kakao-gift> <파일> [...] [--dry-run]');
 return o;
}

const won=n=>Number(n).toLocaleString('ko-KR');

async function run({source,files,dryRun=false,dir=S.defaultDir(),fetch=globalThis.fetch,dpapi=S.readDpapi,out=console.log}){
 const src=SOURCES[source];if(!src)throw new Error('모르는 자료: '+source);
 const all=[],errors=[];
 for(const f of files){
  const r=src.build(src.read?src.read(fs.readFileSync(f)):parseSpreadsheetMl(fs.readFileSync(f,'utf8')));
  for(const e of r.errors)errors.push(`${path.basename(f)}: ${e}`);
  all.push(...r.lines);
 }
 if(errors.length){for(const e of errors.slice(0,10))out(e);throw new Error(`읽지 못한 행 ${errors.length}개 — 적재하지 않았어요`);}
 const lines=mergeLines(all);
 out(`${source}: 파일 ${files.length}개, 주문 상세 ${lines.length}건`);
 for(const [k,v] of Object.entries(monthly(lines)))out(`  ${k}: ${v.rows}건(취소 ${v.canceled}), 판매금액 ${won(v.amount)}원, 환불 ${won(v.refund)}원, 수량 ${won(v.qty)}`);
 if(dryRun)return {status:'dry-run',rows:lines.length};
 const cfg=S.loadConfig(dir);
 if(cfg.created)throw new Error('설정 파일이 없어 새로 만들었어요: '+cfg.created);
 const config=cfg.config;
 if(!config.supabase.anonKey)throw new Error('설정의 supabase.anonKey가 비어 있어요');
 const secrets=dpapi(config.secretsFile);
 if(!secrets.SYNC_KEY)throw new Error('DB 전용 열쇠가 저장돼 있지 않아요');
 const total={new:0,changed:0,same:0};
 const name=files.map(f=>path.basename(f)).join(',').slice(0,200);
 for(let i=0;i<lines.length;i+=1500){
  const r=await S.rpc(config,fetch,'kr_b2c_ingest_ext',{p_key:secrets.SYNC_KEY,p_input:{seller_code:src.seller,source_file_name:name,lines:lines.slice(i,i+1500)}});
  for(const k of Object.keys(total))total[k]+=r[k]||0;
 }
 out(`반영: 새 행 ${total.new}, 바뀐 행 ${total.changed}, 같은 행 ${total.same}`);
 return {status:'ok',...total};
}

if(require.main===module){
 let a;try{a=parseArgs(process.argv.slice(2));}catch(e){console.error(e.message);process.exit(2);}
 run(a).catch(e=>{console.error('실패: '+e.message);process.exitCode=1;});
}
module.exports={run,parseArgs,parseSpreadsheetMl,buildMusinsa,buildMusinsaMfs,buildKakaoGift,mergeLines,monthly,SOURCES};
