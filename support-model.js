(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SupportModel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// 경영지원 요청의 상태 규칙과 입력 검증. 같은 규칙을 DB 트리거(sql/support.sql)가 최종 판정한다.

const TYPES={tax_invoice:'세금계산서',purchase_confirm:'구매확인서',certificate:'증명서·회사 서류',seal:'계약서·위임장 날인',payment:'지출·대금 지급',
 card:'결제카드·구독',banking:'계좌·해외송금·외담대',deposit_check:'입금·정산 확인',account:'계정·도메인·권한',etc:'기타'};
// 화면 표시용. 사업자 서류는 증명서로 합쳤지만 옛 요청 이름은 남긴다.
const TYPE_LABELS={...TYPES,business_doc:'사업자 서류'};
const FLEX_TYPES=['tax_invoice','purchase_confirm','seal','payment'];
const RESULT_FILE_TYPES=['tax_invoice','purchase_confirm','certificate','business_doc','seal','payment'];
const FLEX_RE=/^https:\/\/flex\.team\//;
// Flex 확인을 처리 단계로 옮긴 날(sql/support.sql support_flex_since와 같게). 이전 요청은 Flex 없이 처리할 수 있다.
const FLEX_SINCE_MS=Date.parse('2026-12-07T00:00:00+09:00');
const STATUSES={requested:'요청',in_progress:'처리중',done:'완료',on_hold:'보류',canceled:'취소'};
const FILE_KINDS={request:'요청 근거',result:'발급본',etc:'기타'};
const OPEN=['requested','in_progress','on_hold'];
const CLOSED=['done','canceled'];
const LIMITS={title:80,counterparty:120,amount:100,note:1000,result:300,statusNote:300,comment:1000,fileBytes:20971520,filesPerRequest:10,fileName:120,flex:500,summary:200,details:16384};
const STATUS_LIST=Object.keys(STATUSES);
const KST=9*60*60*1000,DAY=24*60*60*1000;
const ERRORS={
 SUPPORT_FORBIDDEN:'이 요청을 바꿀 권한이 없어요.',
 SUPPORT_CLOSED:'닫힌 요청은 바꿀 수 없어요.',
 SUPPORT_BAD_TRANSITION:'그 상태로는 바꿀 수 없어요.',
 SUPPORT_RESULT_FILE_REQUIRED:'완료하려면 발급본 파일이 1개 이상 있어야 해요. (완료 중에는 마지막 발급본을 지울 수 없어요)',
 SUPPORT_NOTE_REQUIRED:'보류나 되돌리기에는 사유가 필요해요.',
 SUPPORT_FILE_LIMIT:'첨부는 요청당 10개까지예요.',
 SUPPORT_HANDLER_ONLY:'발급본은 경영지원 담당자만 올릴 수 있어요.',
 SUPPORT_LOGIN_REQUIRED:'회사 계정으로 로그인해 주세요.',
 SUPPORT_FLEX_REQUIRED:'처리하려면 Flex 문서 링크가 필요해요. 요청자가 요약 수정에서 링크를 붙여 주세요.',
 SUPPORT_RESULT_TEXT_REQUIRED:'완료하려면 처리 결과를 적어 주세요.',
 SUPPORT_DETAILS_INVALID:'상세 내용을 저장할 수 없어요. 너무 길거나 형식이 맞지 않아요.',
 STALE:'다른 사람이 먼저 바꿨어요. 새로고침한 뒤 다시 해 주세요.',
 UNCONFIRMED:'저장 결과를 확인하지 못했어요. 새로고침해서 저장됐는지 확인해 주세요.'
};
const TRANSITIONS={requested:['in_progress','done','on_hold','canceled'],in_progress:['done','on_hold','canceled'],on_hold:['requested','in_progress','canceled'],done:['in_progress'],canceled:[]};

const yes=()=>true;
const o=(...pairs)=>Object.fromEntries(pairs);
const COMMON_FIELDS=[
 {key:'purpose',label:'용도·제출처',kind:'text',max:200,req:(d,dr)=>dr.type_code==='certificate'},
 {key:'urgent_reason',label:'급한 이유',kind:'text',max:200,hint:'기한이 3일 이내면 필수',req:(d,dr,ctx)=>isUrgent(dr.due_date,ctx?.nowMs)}
];
const ORDERS={key:'invoice_ids',label:'관련 주문',kind:'orders'};
const FIELDS={
 tax_invoice:[
  {key:'issue_kind',label:'발행 구분',kind:'select',options:o(['normal','정발행'],['amend','수정'],['reverse','역발행']),req:yes,public:true},
  {key:'tax_kind',label:'과세 구분',kind:'select',options:o(['taxable','과세'],['zero','영세']),req:yes,public:true},
  {key:'partner_kind',label:'거래처 구분',kind:'select',options:o(['new','신규'],['existing','기존']),req:yes},
  {key:'sales_kind',label:'매출 구분',kind:'select',options:o(['delivery','납품'],['groupbuy','공동구매']),req:yes},
  {key:'biz_no',label:'사업자번호',kind:'text',max:20,req:yes},
  {key:'written_date',label:'작성일자',kind:'date',req:yes,public:true,hint:'공급한 날 또는 공급한 달의 말일'},
  {key:'issue_date',label:'발행일자',kind:'date',hint:'비우면 익월 10일까지'},
  {...ORDERS,label:'포함 주문'},
  {key:'supply_amount',label:'공급가액',kind:'money',req:yes},
  {key:'vat_amount',label:'세액',kind:'money',req:yes},
  {key:'total_amount',label:'합계',kind:'money',req:yes},
  {key:'amount_basis',label:'금액 근거',kind:'text',max:200,hint:'자동 계산과 다르면 적어 주세요(예: 거래처 마감내역 줄별 합계)'},
  {key:'pc_no',label:'구매확인서 번호',kind:'text',max:100,show:d=>d.tax_kind==='zero'},
  {key:'pc_pending',label:'구매확인서 발급 예정',kind:'check',show:d=>d.tax_kind==='zero'},
  {key:'orig_approval_no',label:'원본 승인번호',kind:'text',max:40,show:d=>d.issue_kind==='amend',req:d=>d.issue_kind==='amend'},
  {key:'amend_reason',label:'수정 사유',kind:'text',max:200,show:d=>d.issue_kind==='amend',req:d=>d.issue_kind==='amend'},
  {key:'recv_email',label:'받는 이메일',kind:'email',max:120}],
 purchase_confirm:[
  {key:'direction',label:'방향',kind:'select',options:o(['receive','거래처에게 받기'],['issue','우리가 공급사에 발급']),req:yes,public:true},
  {key:'items_text',label:'품목·수량',kind:'textarea',max:1000,req:yes},
  {key:'amount',label:'금액',kind:'money',req:yes},
  {key:'currency',label:'통화',kind:'select',options:o(['KRW','KRW'],['USD','USD'],['JPY','JPY'],['CNY','CNY'],['EUR','EUR']),req:yes},
  {key:'supply_date',label:'공급일',kind:'date',req:yes,public:true},
  {key:'basis_doc',label:'근거 서류(PO·오퍼)',kind:'text',max:200},
  ORDERS],
 certificate:[
  {key:'doc_kind',label:'서류 종류',kind:'select',options:o(['biz_reg','사업자등록증'],['corp_reg','법인등기부'],['seal_cert','인감증명'],['sme_cert','중소기업확인서'],['bank_stmt','은행 잔액·거래내역'],['export_record','수출실적·UNI-PASS'],['other','기타']),req:yes,public:true},
  {key:'language',label:'언어',kind:'select',options:o(['ko','국문'],['en','영문']),req:yes,public:true},
  {key:'original',label:'원본·사본',kind:'select',options:o(['copy','사본(PDF)'],['original','원본']),req:yes},
  {key:'copies',label:'부수',kind:'text',max:20},
  {key:'validity',label:'유효기간 조건',kind:'text',max:100,hint:'예: 3개월 이내 발급본'},
  {key:'period',label:'조회 기간',kind:'text',max:100,hint:'거래내역·수출실적일 때'}],
 seal:[
  {key:'doc_name',label:'문서명',kind:'text',max:120,req:yes,public:true},
  {key:'seal_method',label:'날인 방식',kind:'select',options:o(['e_sign','전자서명'],['physical','실물 날인'],['seal_cert','인감증명 첨부']),req:yes,public:true},
  {key:'sign_account',label:'전자계약이 온 메일 계정',kind:'text',max:120},
  {key:'reviewed',label:'내부 검토 완료',kind:'check',req:yes},
  {key:'reviewer',label:'검토자',kind:'text',max:40,req:yes},
  {key:'sign_due',label:'서명 기한',kind:'date'}],
 payment:[
  {key:'payee',label:'지급처',kind:'text',max:120,req:yes},
  {key:'supply_amount',label:'공급가',kind:'money',req:yes},
  {key:'vat_amount',label:'VAT',kind:'money',req:yes},
  {key:'total_amount',label:'합계',kind:'money',req:yes},
  {key:'pay_date',label:'지급 희망일',kind:'date',req:yes},
  {key:'reason',label:'사유',kind:'textarea',max:500,req:yes},
  {key:'proof_kind',label:'증빙 종류',kind:'select',options:o(['tax_invoice','세금계산서'],['bill','청구서'],['statement','명세서']),req:yes,hint:'계좌는 증빙 파일로 첨부해 주세요'}],
 card:[
  {key:'service',label:'서비스명',kind:'text',max:80,req:yes,public:true},
  {key:'action',label:'작업',kind:'select',options:o(['register','신규 등록'],['change','변경'],['cancel','해지'],['error','결제 오류']),req:yes,public:true},
  {key:'service_url',label:'서비스 주소',kind:'text',max:300},
  {key:'accounts',label:'등록할 계정 전부',kind:'textarea',max:500,req:yes,hint:'나중에 추가 요청이 생기지 않게 모두 적어 주세요'},
  {key:'limit_text',label:'월 예상 금액·한도',kind:'text',max:100},
  {key:'start_date',label:'사용 시작일',kind:'date'}],
 banking:[
  {key:'action',label:'작업',kind:'select',options:o(['account_info','계좌정보 요청'],['remit','해외송금'],['factoring','외담대 설정'],['change','계좌 변경']),req:yes,public:true},
  {key:'currency',label:'통화',kind:'select',options:o(['KRW','KRW'],['USD','USD'],['JPY','JPY'],['CNY','CNY'],['EUR','EUR']),req:yes,public:true},
  {key:'amount',label:'금액',kind:'money',show:d=>d.action==='remit',req:d=>d.action==='remit'},
  {key:'bank',label:'은행 지정',kind:'text',max:60},
  {key:'linked_biz_no',label:'연결 사업자번호',kind:'text',max:20,show:d=>d.action==='factoring',req:d=>d.action==='factoring'}],
 deposit_check:[
  {key:'deposit_date',label:'입금일',kind:'date',req:yes,public:true},
  {key:'amount',label:'금액',kind:'money',req:yes},
  {key:'account_hint',label:'입금 계좌(은행·끝 4자리)',kind:'text',max:40},
  {key:'check_point',label:'확인할 내용',kind:'select',options:o(['nature','입금 성격'],['account_class','계정 분류'],['receivable','미수']),req:yes},
  ORDERS],
 account:[
  {key:'service',label:'서비스',kind:'text',max:80,req:yes,public:true},
  {key:'action',label:'작업',kind:'select',options:o(['create','계정 생성'],['transfer','권한 이관'],['domain','도메인'],['phone','전화번호 개통']),req:yes,public:true},
  {key:'target',label:'대상 계정·명의',kind:'text',max:120,req:yes},
  {key:'admin_account',label:'관리자 계정',kind:'text',max:120},
  {key:'reason',label:'사유',kind:'textarea',max:500,req:yes}],
 etc:[
  {key:'sub_kind',label:'세부 구분',kind:'select',options:o(['purchase_trip','구매·출장'],['grant','지원사업'],['other','기타']),req:yes,public:true},
  {key:'content',label:'내용',kind:'textarea',max:1000,req:yes}]
};
FIELDS.business_doc=FIELDS.certificate;

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const trim=v=>String(v??'').trim();
const kstToday=nowMs=>new Date(nowMs+KST).toISOString().slice(0,10);
const isDate=v=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(v||'')))return false;const [y,m,d]=v.split('-').map(Number);const t=new Date(Date.UTC(y,m-1,d));return t.getUTCFullYear()===y&&t.getUTCMonth()===m-1&&t.getUTCDate()===d;};
const isHandler=(email,handlers)=>{const e=trim(email).toLowerCase();return Boolean(e)&&(handlers||[]).some(h=>h.is_active!==false&&String(h.email||'').toLowerCase()===e);};
const transitionAllowed=(from,to)=>(TRANSITIONS[from]||[]).includes(to);
const needsNote=(from,to)=>to==='on_hold'||(from==='done'&&to==='in_progress');
function isUrgent(due,nowMs){
 if(!isDate(due)||!Number.isFinite(nowMs))return false;
 const today=kstToday(nowMs),[y,m,d]=today.split('-').map(Number);
 const limit=new Date(Date.UTC(y,m-1,d+3)).toISOString().slice(0,10);
 return due<=limit;
}
const needsFlex=(type,details)=>FLEX_TYPES.includes(type)||(type==='etc'&&details?.sub_kind==='purchase_trip');
const needsResultFile=type=>type==null||RESULT_FILE_TYPES.includes(type);
const call=(v,...a)=>typeof v==='function'?Boolean(v(...a)):Boolean(v);
function visibleFields(type,details,draft){
 const d=details||{},dr={...(draft||{}),type_code:type};
 return [...COMMON_FIELDS,...(FIELDS[type]||[])].filter(f=>!f.show||call(f.show,d,dr));
}
const money=v=>{const n=Number(String(v??'').replace(/[,\s원]/g,''));return String(v??'').trim()!==''&&Number.isFinite(n)?n:null;};
const blank=(f,v)=>f.kind==='check'?v!==true:f.kind==='orders'?!(Array.isArray(v)&&v.length):f.kind==='money'?money(v)==null:!trim(v);
function validateDetails(type,details,draft,{nowMs,fileCount=0}={}){
 const d=details||{},dr={...(draft||{}),type_code:type},e=[];
 for(const f of visibleFields(type,d,dr)){
  const v=d[f.key];
  if(call(f.req,d,dr,{nowMs})&&blank(f,v)){
   e.push(f.key==='reviewed'?'날인 전에 내부 검토를 마쳐 주세요(내부 검토 완료 체크).':f.key==='urgent_reason'?'기한이 3일 이내예요. 급한 이유를 적어 주세요.':`${f.label}을(를) 입력해 주세요.`);
   continue;
  }
  if(f.kind==='money'&&trim(v)!==''&&(money(v)==null||money(v)<0))e.push(`${f.label}은(는) 0 이상 숫자로 적어 주세요.`);
  if(f.kind==='date'&&trim(v)&&!isDate(v))e.push(`${f.label}이(가) 올바른 날짜가 아니에요.`);
  if(f.kind==='email'&&trim(v)&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trim(v)))e.push(`${f.label} 형식이 맞지 않아요.`);
  if(f.max&&String(v??'').length>f.max)e.push(`${f.label}은(는) ${f.max}자 이하로 적어 주세요.`);
 }
 if(type==='tax_invoice'&&d.tax_kind==='zero'&&!trim(d.pc_no)&&d.pc_pending!==true)e.push('영세는 구매확인서 번호를 적거나 "발급 예정"을 체크해 주세요.');
 if(type==='seal'&&d.seal_method==='physical'&&!fileCount)e.push('실물 날인은 계약서 파일을 첨부해 주세요.');
 if(JSON.stringify(d).length>LIMITS.details)e.push(ERRORS.SUPPORT_DETAILS_INVALID);
 return e;
}
const fmtMoney=n=>Number(n||0).toLocaleString('ko-KR');
function summaryFor(type,details){
 const d=details||{},parts=[];
 for(const f of FIELDS[type]||[]){
  if(!f.public)continue;const v=d[f.key];if(v==null||v==='')continue;
  if(f.kind==='select')parts.push(f.options[v]||String(v));
  else if(f.kind==='date')parts.push((f.key==='written_date'?'작성 ':f.key==='supply_date'?'공급 ':f.key==='deposit_date'?'입금 ':'')+String(v).slice(5).replace('-','/'));
  else parts.push(trim(v));
 }
 return parts.join(' · ').slice(0,LIMITS.summary);
}
function splitVat(total){const t=Math.round(Number(total)||0),supply=(t*10-(t*10)%11)/11;return {supply,vat:t-supply};}
// invoice-amounts.js amount()와 같은 규칙: amount_override가 숫자면 그 값, 아니면 qty*price. Paid 품목만 더한다.
function paidTotal(items){
 const num=v=>Number.isFinite(Number(v))?Number(v):0;
 const amt=it=>{const v=it?.amount_override;return (typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))?Number(v):num(it?.qty)*num(it?.price);};
 return (items||[]).filter(it=>it?.sales_type==='Paid').reduce((s,it)=>s+amt(it),0);
}
function flexCopyText(details,invoices){
 const d=details||{},F=Object.fromEntries(FIELDS.tax_invoice.map(f=>[f.key,f]));
 const sel=k=>F[k].options[d[k]]||'';
 const nos=(d.invoice_ids||[]).map(id=>(invoices||[]).find(i=>i.id===id)?.no||id).join(', ');
 return [`작성일자: ${d.written_date||''}`,`발행일자: ${d.issue_date||'비움(익월 10일까지)'}`,`거래처 구분: ${sel('partner_kind')}`,`매출 구분: ${sel('sales_kind')}`,
  `과세 구분: ${sel('tax_kind')}`,`공급가액: ${fmtMoney(money(d.supply_amount))}`,`세액: ${fmtMoney(money(d.vat_amount))}`,`합계: ${fmtMoney(money(d.total_amount))}`,
  `포함 주문: ${nos||'-'}`,d.amount_basis?`금액 근거: ${d.amount_basis}`:'',d.issue_kind==='amend'?`수정: 원본 ${d.orig_approval_no||''} / ${d.amend_reason||''}`:'',
  d.tax_kind==='zero'?`구매확인서: ${d.pc_no||(d.pc_pending?'발급 예정':'')}`:''].filter(Boolean).join('\n');
}
const PW_RE=/(비밀번호|비번|패스워드)|\b(password|passwd|pwd|pw)\s*[:=]/i;
const passwordHit=texts=>(texts||[]).some(t=>PW_RE.test(String(t??'')));

function checkTransition({isHandler:h,isOwner,from,to,fields,resultFiles=0,type}){
 const f=fields||{};
 if(!transitionAllowed(from,to))return {ok:false,reason:ERRORS.SUPPORT_BAD_TRANSITION};
 if(!h&&!(isOwner&&from==='requested'&&to==='canceled'))return {ok:false,reason:ERRORS.SUPPORT_FORBIDDEN};
 if((to==='in_progress'||to==='done')&&FLEX_TYPES.includes(type)&&!trim(f.flex_url)&&!(Date.parse(f.created_at)<FLEX_SINCE_MS))
  return {ok:false,reason:ERRORS.SUPPORT_FLEX_REQUIRED};
 if(to==='done'){
  if(needsResultFile(type)){if(!resultFiles)return {ok:false,reason:ERRORS.SUPPORT_RESULT_FILE_REQUIRED};}
  else if(!trim(f.result_text))return {ok:false,reason:ERRORS.SUPPORT_RESULT_TEXT_REQUIRED};
 }
 if(needsNote(from,to)&&!trim(f.status_note_text))return {ok:false,reason:ERRORS.SUPPORT_NOTE_REQUIRED};
 return {ok:true};
}
function allowedNext({isHandler:h,isOwner,from}){
 if(!h)return isOwner&&from==='requested'?['canceled']:[];
 return STATUS_LIST.filter(to=>transitionAllowed(from,to));
}
// 요청자가 고를 수 있는 파일 종류. 발급본은 담당자만.
const fileKindsFor=h=>h?FILE_KINDS:{request:FILE_KINDS.request,etc:FILE_KINDS.etc};

function validateDraft(d,opts={}){
 const e=[];
 if(!TYPE_LABELS[d.type_code]||(opts.create&&!TYPES[d.type_code]))e.push('요청 종류를 골라 주세요.');
 const title=trim(d.title_text);if(!title||title.length>LIMITS.title)e.push('제목을 1~80자로 적어 주세요.');
 const cp=trim(d.counterparty_text);if(!cp||cp.length>LIMITS.counterparty)e.push('거래처·제출처를 1~120자로 적어 주세요.');
 if(d.due_date&&!isDate(d.due_date))e.push('필요 기한이 올바른 날짜가 아니에요.');
 if(d.issue_date&&!isDate(d.issue_date))e.push('작성일·기준일이 올바른 날짜가 아니에요.');
 if(trim(d.amount_text).length>LIMITS.amount)e.push('금액은 100자 이하로 적어 주세요.');
 if(trim(d.note_text).length>LIMITS.note)e.push('요청 내용은 1000자 이하로 적어 주세요.');
 const flex=trim(d.flex_url);
 if(flex&&(!FLEX_RE.test(flex)||flex.length>LIMITS.flex||/[<>|\s]/.test(flex)))e.push('Flex 링크는 https://flex.team/ 으로 시작하는 주소여야 해요.');
 // 세금계산서·구매확인서·날인·지출의 Flex 링크는 등록 때 없어도 된다(처리중·완료로 바꿀 때 checkTransition·DB가 확인).
 // 기타 중 구매·출장은 DB 검사가 없으므로 예전처럼 등록 때 확인한다.
 if(opts.create){
  if(d.type_code==='etc'&&needsFlex(d.type_code,d.details)&&!flex)e.push('구매·출장 요청은 Flex 문서 링크가 있어야 올릴 수 있어요. Flex에 먼저 상신해 주세요.');
  e.push(...validateDetails(d.type_code,d.details,d,opts));
 }
 return e;
}
function toInsertRow(d){
 const det=d.details||{};
 return {type_code:d.type_code,title_text:trim(d.title_text),counterparty_text:trim(d.counterparty_text),due_date:d.due_date||null,
  amount_text:trim(d.amount_text),issue_date:(d.type_code==='tax_invoice'&&isDate(det.written_date)?det.written_date:d.issue_date)||null,note_text:trim(d.note_text),
  invoice_id:(Array.isArray(det.invoice_ids)&&det.invoice_ids[0])||d.invoice_id||null,flex_url:trim(d.flex_url),
  summary_text:d.details?summaryFor(d.type_code,det):trim(d.summary_text)};
}

const isLate=(r,nowMs)=>OPEN.includes(r?.status_code)&&Boolean(r.due_date)&&r.due_date<kstToday(nowMs);
const sortRequests=list=>[...list].sort((a,b)=>String(a.due_date||'9999').localeCompare(String(b.due_date||'9999'))||String(a.created_at||'').localeCompare(String(b.created_at||'')));
function filterTab(list,tab,{email,nowMs}={}){
 const since=new Date(nowMs-30*DAY).toISOString(),me=trim(email).toLowerCase();
 const pick={todo:r=>['requested','in_progress'].includes(r.status_code),hold:r=>r.status_code==='on_hold',
  done:r=>r.status_code==='done'&&String(r.done_at||'')>=since,canceled:r=>r.status_code==='canceled',
  mine:r=>String(r.requester_email||'').toLowerCase()===me}[tab];
 if(!pick)return [];
 const out=list.filter(pick);
 return tab==='done'?out.sort((a,b)=>String(b.done_at).localeCompare(String(a.done_at))):sortRequests(out);
}
function search(list,q){const s=trim(q).toLowerCase();if(!s)return list;return list.filter(r=>[r.title_text,r.counterparty_text,r.result_text,r.summary_text,TYPE_LABELS[r.type_code]].some(v=>String(v||'').toLowerCase().includes(s)));}

function safeFileName(name){
 let n=String(name||'').replace(/[\/\\\u0000-\u001f\u007f]/g,'_').trim();
 if(!n)return 'file';
 if(n.length<=LIMITS.fileName)return n;
 const dot=n.lastIndexOf('.'),ext=dot>0&&n.length-dot<=10?n.slice(dot):'';
 return n.slice(0,LIMITS.fileName-ext.length)+ext;
}
function errorMessage(err){
 const msg=String(err?.message||err||'');
 const code=Object.keys(ERRORS).find(k=>msg.includes(k));
 if(code)return ERRORS[code];
 if(/row-level security/i.test(msg))return ERRORS.SUPPORT_FORBIDDEN;
 if(/invalid input syntax|out of range|violates check constraint/i.test(msg))return '입력값을 확인해 주세요. 날짜 형식이나 글자 수가 맞지 않아요.';
 return '저장하지 못했어요: '+msg;
}

return {TYPES,TYPE_LABELS,FLEX_TYPES,RESULT_FILE_TYPES,FIELDS,COMMON_FIELDS,STATUSES,FILE_KINDS,OPEN,CLOSED,LIMITS,esc,kstToday,isDate,isHandler,transitionAllowed,needsNote,
 checkTransition,allowedNext,fileKindsFor,needsFlex,needsResultFile,isUrgent,visibleFields,validateDetails,validateDraft,toInsertRow,summaryFor,splitVat,paidTotal,
 flexCopyText,passwordHit,money,isLate,sortRequests,filterTab,search,safeFileName,errorMessage};
});
