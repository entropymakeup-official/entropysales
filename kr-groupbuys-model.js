(function(root){
  'use strict';
  // 국내 B2C 공구 관리(설계: docs/superpowers/specs/2026-12-21-kr-groupbuys-design.md).
  // 화면 없는 순수 함수만 둔다. DB 규칙은 sql/kr-groupbuys.sql과 같게 맞춘다.
  const BRANDS=['엔트로피','모란디파크'];
  const SALE_MODES=['자사몰 링크','공구사 몰'];
  const CLOSE_STATES=['열림','종료','취소'];
  const SOURCE_KIND={'자사몰 링크':'카페24 상품','공구사 몰':'매출 보완행'};
  const SOURCE_RE={'카페24 상품':/^[0-9]{1,10}$/,'매출 보완행':/^[0-9A-Za-z_-]{1,40}$/};
  const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
  const URL_RE=/^https:\/\/\S+$/i;
  const FIELDS=['name','partner','brand','sale_mode','start_on','end_on','commission_rate','owner','evidence_url','no_gift','close_state','note'];
  const OUTSIDE_WARN_DAYS=30;

  const text=v=>v==null?'':String(v).trim();
  const list=v=>Array.isArray(v)?v:[];
  const num=v=>{const s=text(v);if(s==='')return NaN;const n=Number(s.replace(/,/g,''));return Number.isFinite(n)?n:NaN;};
  const int=v=>{const n=num(v);return Number.isInteger(n)?n:NaN;};

  function emptyDraft(){
    return {name:'',partner:'',brand:'엔트로피',sale_mode:'자사몰 링크',start_on:'',end_on:'',commission_rate:'',owner:'',evidence_url:'',no_gift:false,close_state:'열림',note:'',
      products:[emptyProduct()],gifts:[emptyGift()],sources:[]};
  }
  function emptyProduct(){return {product_id:'',sale_price:'',expected_qty:''};}
  function emptyGift(){return {product_id:'',gift_text:'',qty:''};}

  // DB 행 → 화면 임시 자료.
  function draftFrom(groupbuy,{products,gifts,sources}={}){
    const d={id:groupbuy.id};
    FIELDS.forEach(k=>{d[k]=groupbuy[k]==null?'':groupbuy[k];});
    d.no_gift=groupbuy.no_gift===true;
    d.commission_rate=groupbuy.commission_rate==null?'':String(Number(groupbuy.commission_rate));
    d.products=list(products).filter(p=>p.groupbuy_id===groupbuy.id).map(p=>({id:p.id,product_id:p.product_id,sale_price:String(p.sale_price),expected_qty:String(p.expected_qty)}));
    d.gifts=list(gifts).filter(g=>g.groupbuy_id===groupbuy.id).map(g=>({id:g.id,product_id:g.product_id||'',gift_text:g.gift_text||'',qty:String(g.qty)}));
    d.sources=list(sources).filter(s=>s.groupbuy_id===groupbuy.id).map(s=>({id:s.id,source_kind:s.source_kind,source_ref:s.source_ref}))
      .sort((a,b)=>a.source_ref.localeCompare(b.source_ref,'ko',{numeric:true}));
    return d;
  }

  // 저장할 값 모양: 글자 앞뒤 공백 제거, 수수료율·금액·수량은 숫자.
  function groupbuyValues(d){
    const out={};
    FIELDS.forEach(k=>{
      if(k==='no_gift'){out[k]=d?.no_gift===true;return;}
      if(k==='commission_rate'){out[k]=num(d?.commission_rate);return;}
      out[k]=text(d?.[k]);
    });
    return out;
  }
  const productValues=p=>({product_id:text(p?.product_id),sale_price:int(p?.sale_price),expected_qty:int(p?.expected_qty)});
  const giftValues=g=>({product_id:text(g?.product_id)||null,gift_text:text(g?.gift_text),qty:int(g?.qty)});
  const filledGift=g=>Boolean(text(g?.product_id)||text(g?.gift_text)||text(g?.qty));
  const filledProduct=p=>Boolean(text(p?.product_id)||text(p?.sale_price)||text(p?.expected_qty));
  function sourceRefs(d){return [...new Set(list(d?.sources).map(s=>text(s?.source_ref)).filter(Boolean))];}

  // ctx.products = 제품 마스터(id·name). 확정 등록에 필요한 항목은 모두 필수(사용자 결정 2026-12-21).
  function validate(d,ctx={}){
    const e=[];const v=groupbuyValues(d);
    if(!v.name)e.push('공구명을 입력해 주세요.');else if(v.name.length>200)e.push('공구명은 200자 이하로 입력해 주세요.');
    if(!v.partner)e.push('진행사·인플루언서를 입력해 주세요.');else if(v.partner.length>200)e.push('진행사·인플루언서는 200자 이하로 입력해 주세요.');
    if(!BRANDS.includes(v.brand))e.push('브랜드를 골라 주세요.');
    if(!SALE_MODES.includes(v.sale_mode))e.push('판매 방식을 골라 주세요.');
    if(!DATE_RE.test(v.start_on)||!DATE_RE.test(v.end_on))e.push('시작일과 종료일을 입력해 주세요.');
    else if(v.start_on>v.end_on)e.push('시작일이 종료일보다 늦습니다.');
    if(!Number.isFinite(v.commission_rate)||v.commission_rate<0||v.commission_rate>100||Math.round(v.commission_rate*100)!==v.commission_rate*100)e.push('수수료율은 0~100 사이 숫자(소수 둘째 자리까지)로 입력해 주세요.');
    if(!v.owner)e.push('담당자를 입력해 주세요.');else if(v.owner.length>100)e.push('담당자는 100자 이하로 입력해 주세요.');
    if(!URL_RE.test(v.evidence_url)||v.evidence_url.length>500)e.push('합의서·결정 기록 링크를 https:// 주소로 입력해 주세요.');
    if(!CLOSE_STATES.includes(v.close_state))e.push('진행 상태를 골라 주세요.');
    if(v.note.length>2000)e.push('메모는 2000자 이하로 입력해 주세요.');
    const known=ctx.products?new Set(list(ctx.products).map(p=>p.id)):null;
    const rows=list(d?.products).filter(filledProduct);
    if(!rows.length)e.push('대상 상품을 1개 이상 넣어 주세요.');
    const seen=new Set();
    rows.forEach((p,i)=>{
      const pv=productValues(p),label=`대상 상품 ${i+1}번째`;
      if(!pv.product_id||(known&&!known.has(pv.product_id)))e.push(`${label}: 제품 마스터에서 상품을 골라 주세요.`);
      else if(seen.has(pv.product_id))e.push(`${label}: 같은 상품이 두 번 들어 있습니다.`);
      seen.add(pv.product_id);
      if(!Number.isInteger(pv.sale_price)||pv.sale_price<0||pv.sale_price>100000000)e.push(`${label}: 공구 판매가를 원 단위 숫자로 입력해 주세요.`);
      if(!Number.isInteger(pv.expected_qty)||pv.expected_qty<1||pv.expected_qty>10000000)e.push(`${label}: 예상 수량을 1 이상 숫자로 입력해 주세요.`);
    });
    const gifts=list(d?.gifts).filter(filledGift);
    if(v.no_gift&&gifts.length)e.push("'사은품 없음'을 고르면 사은품 줄을 비워 주세요.");
    if(!v.no_gift&&!gifts.length)e.push("사은품을 1개 이상 넣거나 '사은품 없음'을 골라 주세요.");
    gifts.forEach((g,i)=>{
      const gv=giftValues(g),label=`사은품 ${i+1}번째`;
      if(!gv.product_id&&!gv.gift_text)e.push(`${label}: 상품을 고르거나 이름을 적어 주세요.`);
      if(gv.product_id&&known&&!known.has(gv.product_id))e.push(`${label}: 제품 마스터에 없는 상품입니다.`);
      if(gv.gift_text.length>200)e.push(`${label}: 이름은 200자 이하로 입력해 주세요.`);
      if(!Number.isInteger(gv.qty)||gv.qty<1||gv.qty>10000000)e.push(`${label}: 수량을 1 이상 숫자로 입력해 주세요.`);
    });
    const kind=SOURCE_KIND[v.sale_mode];
    if(kind)sourceRefs(d).forEach(ref=>{
      if(!SOURCE_RE[kind].test(ref))e.push(kind==='카페24 상품'?`카페24 상품번호 ${ref}: 숫자만 입력해 주세요.`:`보완 행 주문번호 ${ref}: 영문·숫자·-·_ 40자까지 입력해 주세요.`);
    });
    return e;
  }

  const same=(a,b)=>(a==null?'':String(a))===(b==null?'':String(b));
  function diff(values,old){const out={};Object.keys(values).forEach(k=>{
    const o=old?.[k];
    const eq=k==='commission_rate'?Number(o)===values[k]:k==='no_gift'?(o===true)===values[k]:same(values[k],o);
    if(!eq)out[k]=values[k];
  });return out;}

  // 임시 자료와 DB 행을 비교해 변경 요청 작업 [표, 동작, 키, 값, 변경 전]을 만든다.
  // 순서: 지우기(출처·상품·사은품) → 공구 추가·수정 → 상품·사은품·출처 추가·수정. 판매 방식을 바꿀 때 옛 출처가 먼저 지워져야 한다.
  function planChanges({before=null,draft,products,newId}={}){
    const makeId=typeof newId==='function'?newId:()=>root.crypto.randomUUID();
    const errors=validate(draft,{products});
    if(errors.length)return {errors,changes:[]};
    const old=before?.groupbuy||null;
    const id=old?old.id:(draft.id||makeId());
    const values=groupbuyValues(draft);
    const dels=[],head=[],adds=[];
    if(old){const patch=diff(values,old);if(Object.keys(patch).length)head.push(['kr_groupbuys','update',{id},patch,old]);}
    else head.push(['kr_groupbuys','insert',{},{id,...values},null]);

    const sync=(table,oldRows,draftRows,valuesOf)=>{
      const kept=new Set();
      draftRows.forEach(r=>{
        const vals=valuesOf(r);const prev=r.id?oldRows.find(o=>o.id===r.id):null;
        if(prev){kept.add(prev.id);const patch=diff(vals,prev);if(Object.keys(patch).length)adds.push([table,'update',{id:prev.id},patch,prev]);}
        else adds.push([table,'insert',{},{id:makeId(),groupbuy_id:id,...vals},null]);
      });
      oldRows.forEach(o=>{if(!kept.has(o.id))dels.push([table,'delete',{id:o.id},{},o]);});
    };
    const mine=rows=>list(rows).filter(r=>old&&r.groupbuy_id===old.id);
    sync('kr_groupbuy_products',mine(before?.products),list(draft.products).filter(filledProduct),productValues);
    sync('kr_groupbuy_gifts',mine(before?.gifts),values.no_gift?[]:list(draft.gifts).filter(filledGift),giftValues);
    // 출처는 값 자체가 키라 수정 대신 지우고 넣는다.
    const kind=SOURCE_KIND[values.sale_mode];
    const wanted=new Set(sourceRefs(draft));
    mine(before?.sources).forEach(s=>{if(s.source_kind===kind&&wanted.has(s.source_ref))wanted.delete(s.source_ref);else dels.push(['kr_groupbuy_sources','delete',{id:s.id},{},s]);});
    [...wanted].forEach(ref=>adds.push(['kr_groupbuy_sources','insert',{},{id:makeId(),groupbuy_id:id,source_kind:kind,source_ref:ref},null]));
    // 상품을 바꿔 끼우면 (공구, 상품) 고유 제약에 걸리므로 지우기를 먼저 한다.
    const order={kr_groupbuy_sources:0,kr_groupbuy_products:1,kr_groupbuy_gifts:2};
    dels.sort((a,b)=>order[a[0]]-order[b[0]]);
    return {errors:[],changes:[...dels,...head,...adds]};
  }

  // 화면에 보이는 상태: 종료·취소는 저장값, 열림이면 날짜로 준비 → 진행 → 정산 대기.
  function displayStatus(g,today){
    if(g.close_state==='종료'||g.close_state==='취소')return g.close_state;
    if(today<g.start_on)return '준비';
    if(today<=g.end_on)return '진행';
    return '정산 대기';
  }
  const addDays=(day,n)=>{const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);};

  // 목록 한 줄: 상태·실적·예상 수수료·경고.
  function summarizeOne(g,{products=[],gifts=[],sources=[],stat=null,today,cafe24Through={}}={}){
    const status=displayStatus(g,today);
    const own=r=>r.groupbuy_id===g.id;
    const prods=list(products).filter(own),gifs=list(gifts).filter(own),srcs=list(sources).filter(own);
    const perf=g.sale_mode==='자사몰 링크'?stat?.cafe24:stat?.ext;
    const gross=Number(perf?.gross||0),units=Number(perf?.units||0),returns=Number(perf?.returns||0);
    const rate=Number(g.commission_rate);
    const expected=prods.reduce((s,p)=>s+Number(p.expected_qty||0),0);
    const warnings=[];
    if(g.close_state!=='취소'){
      if(!prods.length)warnings.push('대상 상품이 없습니다.');
      if(!g.no_gift&&!gifs.length)warnings.push("사은품이 없습니다('사은품 없음' 표시도 없음).");
      if(g.sale_mode==='자사몰 링크'){
        if(today>=g.start_on&&!srcs.length)warnings.push('시작일이 지났는데 카페24 상품번호가 연결되지 않았습니다.');
        if(Number(stat?.cafe24?.outside_orders||0)>0)warnings.push(`같은 상품번호로 공구 기간 앞뒤 ${OUTSIDE_WARN_DAYS}일에 주문 ${stat.cafe24.outside_orders}건이 있습니다(실적에서 뺌).`);
        const through=cafe24Through[g.brand==='모란디파크'?'pshsh0821':'pshsh0801'];
        if(status!=='준비'&&through&&through<g.end_on&&through>=g.start_on)warnings.push(`카페24 자료가 ${through}까지라 실적이 아직 다 들어오지 않았습니다.`);
      }else{
        if(status==='정산 대기'&&!srcs.length)warnings.push('정산 금액(공동구매 보완 행)이 아직 연결되지 않았습니다.');
        list(stat?.ext?.missing).forEach(ref=>warnings.push(`보완 행 주문번호 ${ref}를 찾지 못했습니다.`));
      }
      if(status==='정산 대기'&&addDays(g.end_on,60)<today)warnings.push('종료 후 60일이 지났습니다. 정산을 확인하고 종료로 닫아 주세요.');
    }
    return {groupbuy:g,status,gross,units,returns,expected,
      commission:Number.isFinite(rate)?Math.round(gross*rate/100):null,
      products:prods,gifts:gifs,sources:srcs,perf,warnings};
  }

  const STATUS_ORDER={진행:0,준비:1,'정산 대기':2,종료:3,취소:4};
  function summarize({groupbuys=[],products=[],gifts=[],sources=[],stats=null,today,filter=''}={}){
    const byId=new Map(list(stats?.stats).map(s=>[s.groupbuy_id,s]));
    const rows=list(groupbuys).map(g=>summarizeOne(g,{products,gifts,sources,stat:byId.get(g.id)||null,today,cafe24Through:stats?.cafe24_through||{}}))
      .filter(r=>!filter||(filter==='열림'?['준비','진행','정산 대기'].includes(r.status):r.status===filter))
      .sort((a,b)=>STATUS_ORDER[a.status]-STATUS_ORDER[b.status]||String(b.groupbuy.start_on).localeCompare(String(a.groupbuy.start_on))||String(a.groupbuy.name).localeCompare(String(b.groupbuy.name),'ko'));
    const live=rows.filter(r=>r.status!=='취소');
    const total={gross:live.reduce((s,r)=>s+r.gross,0),commission:live.reduce((s,r)=>s+(r.commission||0),0),count:rows.length,
      warnings:rows.reduce((s,r)=>s+r.warnings.length,0)};
    return {rows,total};
  }

  const won=n=>n==null||!Number.isFinite(Number(n))?'—':Math.round(Number(n)).toLocaleString('ko-KR')+'원';
  const count=n=>Number(n||0).toLocaleString('ko-KR');

  const api={BRANDS,SALE_MODES,CLOSE_STATES,SOURCE_KIND,FIELDS,
    emptyDraft,emptyProduct,emptyGift,draftFrom,groupbuyValues,validate,planChanges,displayStatus,summarizeOne,summarize,won,count};
  root.KrGroupbuys=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:window);
