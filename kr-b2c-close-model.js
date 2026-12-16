(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.KrB2cCloseModel=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// 국내 B2C 결산 매출 화면의 계산·표 만들기(순수 함수). 자료는 get_kr_b2c_close(월) RPC 결과 그대로 받는다.
// 금액 규칙은 SQL(sql/kr-b2c-close.sql)에 있다. 여기서는 묶음별 합계, 근거 설명, 엑셀 표만 만든다.
const GROUPS=['위탁(총액)','공구(총액)','역발행·직매입(순액)','이전 달 조정'];
const FIRST_MONTH='2025-04';
const MONTH_RE=/^\d{4}-(0[1-9]|1[0-2])$/;
const n=v=>Number(v)||0;
function won(v){return Math.round(n(v)).toLocaleString('ko-KR')+'원';}
function int(v){return Math.round(n(v)).toLocaleString('ko-KR');}
function validMonth(m){return MONTH_RE.test(String(m||''));}
function monthKey(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');}
function addMonths(m,k){const [y,mm]=m.split('-').map(Number);return monthKey(new Date(y,mm-1+k,1));}
// 결산은 보통 지난달을 본다.
function defaultMonth(now=new Date()){return addMonths(monthKey(now),-1);}
// 2025-04부터 이번 달까지(새 기준 전체 재계산 범위).
function monthsFrom(start=FIRST_MONTH,now=new Date()){const end=monthKey(now),out=[];for(let m=start;m<=end;m=addMonths(m,1))out.push(m);return out;}
const SUM_KEYS=['product','discount','points','shipping','returns','total','supply'];
function sumRows(rows){const t=Object.fromEntries(SUM_KEYS.map(k=>[k,0]));for(const r of rows)for(const k of SUM_KEYS)t[k]+=n(r[k]);return t;}
function summarize(data){
 const rows=Array.isArray(data?.rows)?data.rows:[];
 const groups=GROUPS.map(g=>({name:g,rows:rows.filter(r=>r.group===g)})).filter(g=>g.rows.length);
 for(const r of rows)if(!GROUPS.includes(r.group)&&!groups.some(g=>g.name===r.group))groups.push({name:r.group,rows:rows.filter(x=>x.group===r.group)});
 groups.forEach(g=>{g.total=sumRows(g.rows);});
 const excluded=Array.isArray(data?.excluded)?data.excluded:[];
 const closed=data?.close?.status==='closed';
 return {month:data?.month||'',apiOn:!!data?.api_on,closed,close:data?.close||{status:'open'},isAdmin:!!data?.is_admin,log:Array.isArray(data?.log)?data.log:[],adjustedFrom:Array.isArray(data?.adjust_from)&&data.adjust_from.length?data.adjust_from:Array.isArray(data?.adjusted_from)?data.adjusted_from:[],rows,groups,total:sumRows(rows),excluded,
  excludedTotal:excluded.reduce((s,e)=>s+n(e.amount),0),
  provisional:rows.filter(r=>r.status==='임시').length,missing:rows.filter(r=>r.status==='자료 없음').length};
}
// 줄을 눌렀을 때 보여 줄 근거 설명.
function evidence(r,apiOn){
 const out=[];
 if(r.group==='이전 달 조정')return [`마감한 ${r.adjust_month} 달의 원본이 마감 뒤 바뀐 차이예요(지금 계산값 − 마감 때 값). 그 달 숫자는 그대로 두고 이 달에 더해요.`];
 const inv=r.group==='역발행·직매입(순액)';
 out.push(inv?`근거 행 ${int(r.lines)}개(세금계산서와 출고·보완 행 합계)`:`근거 행 ${int(r.lines)}개(주문 품목·정산·보완 행 합계)`);
 if(inv){
  if(r.status==='자료 없음')out.push('이 달 세금계산서가 아직 없어요. Clobe에서 가져오기 전이거나 상대가 아직 발행하지 않았어요. 0원으로 두고 합계에 넣지 않았어요.');
  else out.push('세금계산서 합계(공급가+부가세)예요. 작성일이 이 달인 계산서만 넣었어요.');
 }else if(n(r.provisional)>0){
  out.push(`임시 ${int(r.provisional)}개: 이지어드민 출고일이 비어 주문일로 넣었거나, 아직 네이버·카페24 정산 전이라 이지어드민 금액을 썼어요. 합계에는 넣었어요.`);
 }else out.push('모든 근거 행이 출고일·정산 금액으로 확정됐어요.');
 if(r.st_shipping==='자료 없음')out.push('배송비: 이 채널은 고객 배송비 자료를 받지 않아 0원이에요.');
 if(r.st_returns==='자료 없음')out.push('반품: 판매처 반품 완료 목록을 아직 받지 않아 0원이에요(이지어드민 환불액이 비어 있음).');
 if(!apiOn&&!inv)out.push('이 달은 API 자료(네이버 정산·카페24)가 없는 기간이 있어 스마트스토어·자사몰 일부가 이지어드민 금액이에요.');
 return out;
}
// 월별 추이 한 줄.
function trendRow(data){
 const s=summarize(data),by=g=>s.groups.find(x=>x.name===g)?.total.total||0;
 return {month:s.month,gross:by('위탁(총액)'),groupbuy:by('공구(총액)'),invoice:by('역발행·직매입(순액)'),adjust:by('이전 달 조정'),total:s.total.total,supply:s.total.supply,provisional:s.provisional,missing:s.missing,closed:s.closed};
}
const HEAD=['묶음','판매처 코드','채널','상품 매출','회사 부담 할인','적립금 차감','배송비','반품 차감','합계(VAT 포함)','공급가','상태','배송비 상태','반품 상태','근거 행 수','임시 행 수','근거 요약'];
// 회계사무소·감사인용 엑셀 표(시트 이름 → 2차원 배열). 금액은 숫자로 둔다.
function exportSheets(data,trend=[]){
 const s=summarize(data);
 const line=r=>[r.group,r.channel,r.name,n(r.product),n(r.discount),n(r.points),n(r.shipping),n(r.returns),n(r.total),n(r.supply),r.status,r.st_shipping,r.st_returns,n(r.lines),n(r.provisional),evidence(r,s.apiOn).join(' / ')];
 const sub=(label,t)=>[label,'','',t.product,t.discount,t.points,t.shipping,t.returns,t.total,t.supply,'','','','','',''];
 const st=s.closed?`상태: 마감(${String(s.close.closed_at||'').slice(0,16).replace('T',' ')} 마감, 마감 때 값 고정)${s.close.note?' · 메모: '+s.close.note:''}`:'상태: 마감 전(열린 달, 원본에서 다시 계산한 값)';
 const main=[[`국내 B2C 결산 매출 ${s.month}`],[st+' · 임시 포함 합계'],[],HEAD];
 for(const g of s.groups){for(const r of g.rows)main.push(line(r));main.push(sub(g.name+' 소계',g.total));}
 main.push(sub('합계',s.total));
 const ex=[['판매처 코드','판매처','유형','금액(VAT 포함)','행 수'],...s.excluded.map(e=>[e.code,e.name,e.type,n(e.amount),n(e.lines)]),['합계','','',s.excludedTotal,s.excluded.reduce((a,e)=>a+n(e.lines),0)]];
 const basis=[['결산 기준'],
  ['위탁·판매대행(총액): 소비자 구매가 총액. 회사 부담 쿠폰·적립금은 차감, 네이버포인트는 매출. 출고월 인식.'],
  ['스마트스토어 엔트로피: 네이버 정산대상금액(정산 전은 이지어드민 금액, 임시). 배송비는 네이버 정산 배송비 행.'],
  ['자사몰(카페24): 품목 할인 전 금액 − 회사 부담 할인 − 적립금, 배송비 − 배송비 할인. 반품은 환불한 달 차감.'],
  ['공동구매(총액): 진행사 몰 판매가 총액.'],
  ['역발행·직매입(순액): 세금계산서 합계(공급가+부가세), 작성월 인식. 시코르·다이소·카카오 선물하기·무신사 오프라인·피어나 등.'],
  ['상태: 확정 = 출고일·정산 금액 확인 / 임시 = 출고일 비어 주문일로 넣었거나 정산 전(합계 포함) / 자료 없음 = 자료를 받지 않아 0원.'],
  ['공급가 = VAT 포함 금액 ÷ 1.1(원 단위 반올림). 역발행·직매입은 세금계산서 공급가.'],
  ['이전 달 조정: 마감한 달의 원본이 마감 뒤 바뀐 차이. 마감한 달 숫자는 바꾸지 않고 그 다음 첫 열린 달에 더함.'],
  ['제외 시트: 비매출·해외·미분류 판매처. 합계에 넣지 않음.']];
 const sheets={'결산 매출':main,'제외':ex,'기준':basis};
 if(trend.length)sheets['월별 추이']=[['월','위탁(총액)','공구(총액)','역발행·직매입(순액)','이전 달 조정','합계(VAT 포함)','공급가','임시 채널 수','자료 없음 채널 수','마감'],...trend.map(t=>[t.month,t.gross,t.groupbuy,t.invoice,t.adjust||0,t.total,t.supply,t.provisional,t.missing,t.closed?'마감':'열림'])];
 return sheets;
}
function closeError(e){
 const m=String(e?.message||e||'');
 const map={ADMIN_REQUIRED:'마감·마감 풀기는 관리자(본부장) 계정만 할 수 있어요.',MONTH_NOT_ENDED:'지난 달만 마감할 수 있어요.',ALREADY_CLOSED:'이미 마감된 달이에요. 화면을 새로 불러와 주세요.',NOT_CLOSED:'마감되지 않은 달이에요.',LATER_MONTH_CLOSED:'뒤 달이 마감돼 있어 풀 수 없어요. 뒤 달부터 차례로 풀어 주세요.',REASON_REQUIRED:'마감을 풀 사유를 적어 주세요.',NOTE_TOO_LONG:'메모는 500자까지예요.',ADJUST_STALE:'이전 달 조정 계산이 오래됐어요. 다시 계산을 누른 뒤 마감해 주세요.'};
 for(const k of Object.keys(map))if(m.includes(k))return map[k];
 return m;
}
function exportFileName(month){return `ENTP_국내B2C_결산매출_${month}.xlsx`;}
return {GROUPS,FIRST_MONTH,won,int,validMonth,addMonths,defaultMonth,monthsFrom,summarize,evidence,trendRow,exportSheets,exportFileName,closeError};
});
