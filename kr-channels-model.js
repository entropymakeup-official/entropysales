(function(root){
  'use strict';
  // 국내 영업관리 1단계: 거래처 아래 채널·점포·B2C 판매처 연결 (KR-SALES.md).
  // 화면 없는 순수 함수만 둔다. DB 규칙은 sql/kr-channels.sql과 같게 맞춘다.
  const SETTLE_MODELS=['위탁','판매분매입','특약매입','사입'];
  const BRANDS=['엔트로피','모란디파크'];
  const CHANNEL_STATUS=['준비','운영','휴점','종료'];
  const STORE_STATUS=['준비','운영','종료'];
  const SCOPES=['대상','제외'];
  const DOMESTIC=new Set(['southkorea','korea','kr','kor','republicofkorea','대한민국','한국']);
  const CODE_RE=/^[a-z0-9][a-z0-9-]{1,39}$/;
  const URL_RE=/^https?:\/\/\S+$/i;
  const MAIL_RE=/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
  const DATE_RE=/^\d{4}-\d{2}-\d{2}$/;
  const CHANNEL_FIELDS=['channel_code','channel_name','operator_customer_id','brand','settle_model','close_scope','scope_note','status','opened_on','closed_on','owner','admin_url','invoice_receive_email','sort_order','note'];
  const STORE_FIELDS=['store_name','store_code','invoice_branch_text','status','opened_on','closed_on','note'];
  const DATE_FIELDS=new Set(['opened_on','closed_on']);

  const text=v=>v==null?'':String(v).trim();
  const list=v=>Array.isArray(v)?v:[];

  function isDomestic(country){return DOMESTIC.has(text(country).toLowerCase().replace(/[\s.\-_]/g,''));}
  function bizDigits(biz){return text(biz).replace(/\D/g,'');}
  // 사업자번호가 10자리 숫자일 때만 비교한다(빈칸·해외 번호는 중복으로 보지 않음).
  function findBizDuplicate(customers,biz,exceptId){
    const digits=bizDigits(biz);
    if(digits.length!==10)return null;
    return list(customers).find(c=>c&&c.id!==exceptId&&bizDigits(c.biz)===digits)||null;
  }

  function emptyChannel(){
    return {channel_code:'',channel_name:'',operator_customer_id:'',brand:'엔트로피',settle_model:'위탁',close_scope:'대상',scope_note:'',status:'운영',opened_on:'',closed_on:'',owner:'',admin_url:'',invoice_receive_email:'',sort_order:0,note:'',stores:[],sellerCodes:[]};
  }
  function emptyStore(){return {store_name:'',store_code:'',invoice_branch_text:'',status:'운영',opened_on:'',closed_on:'',note:''};}

  // 저장할 값 모양으로 바꾼다: 글자는 앞뒤 공백 제거, 날짜·운영대행사 빈칸은 null, 순서는 숫자.
  function channelValues(draft){
    const out={};
    CHANNEL_FIELDS.forEach(k=>{
      if(k==='sort_order'){const n=Number(draft?.sort_order);out[k]=Number.isInteger(n)?n:NaN;return;}
      const v=text(draft?.[k]);
      out[k]=(DATE_FIELDS.has(k)||k==='operator_customer_id')?(v||null):v;
    });
    return out;
  }
  function storeValues(draft){
    const out={};
    STORE_FIELDS.forEach(k=>{const v=text(draft?.[k]);out[k]=DATE_FIELDS.has(k)?(v||null):v;});
    return out;
  }
  function sellerCodesOf(draft){return [...new Set(list(draft?.sellerCodes).map(text).filter(Boolean))];}

  function datesError(v,label){
    for(const k of ['opened_on','closed_on'])if(v[k]&&!DATE_RE.test(v[k]))return `${label}: 날짜는 2026-01-31 형식으로 입력해 주세요.`;
    if(v.opened_on&&v.closed_on&&v.opened_on>v.closed_on)return `${label}: 시작일이 종료일보다 늦습니다.`;
    return '';
  }

  // ctx: channels·links = DB 전체, sellers = 판매처 목록, siblings = 같은 거래처의 다른 임시 채널,
  // ownIds = 이 거래처의 DB 채널 id(이 거래처 안에서 판매처를 옮기는 것은 허용).
  function validateChannel(draft,ctx={}){
    const errors=[];
    const v=channelValues(draft);
    const name=v.channel_name||v.channel_code||'새 채널';
    const label=`채널 '${name}'`;
    if(!v.channel_name)errors.push(`${label}: 채널명을 입력해 주세요.`);
    else if(v.channel_name.length>200)errors.push(`${label}: 채널명은 200자 이하로 입력해 주세요.`);
    if(!CODE_RE.test(v.channel_code))errors.push(`${label}: 채널 코드는 영문 소문자·숫자·하이픈 2~40자로 입력해 주세요(예: zigzag).`);
    else{
      const ownIds=ctx.ownIds instanceof Set?ctx.ownIds:new Set();
      const taken=list(ctx.channels).find(c=>c.channel_code===v.channel_code&&c.id!==draft?.id&&!ownIds.has(c.id));
      const sibling=list(ctx.siblings).find(c=>text(c.channel_code)===v.channel_code);
      if(taken||sibling)errors.push(`${label}: 채널 코드 ${v.channel_code}는 이미 쓰고 있습니다.`);
    }
    if(!BRANDS.includes(v.brand))errors.push(`${label}: 브랜드를 골라 주세요.`);
    if(!SETTLE_MODELS.includes(v.settle_model))errors.push(`${label}: 거래 방식을 골라 주세요.`);
    if(!SCOPES.includes(v.close_scope))errors.push(`${label}: 마감 대상 여부를 골라 주세요.`);
    else if(v.close_scope==='제외'&&!v.scope_note)errors.push(`${label}: 마감 제외 사유를 적어 주세요.`);
    if(v.scope_note.length>500)errors.push(`${label}: 제외 사유는 500자 이하로 입력해 주세요.`);
    if(!CHANNEL_STATUS.includes(v.status))errors.push(`${label}: 운영 상태를 골라 주세요.`);
    const dates=datesError(v,label);if(dates)errors.push(dates);
    if(v.admin_url&&(!URL_RE.test(v.admin_url)||v.admin_url.length>500))errors.push(`${label}: 판매자센터 주소는 http:// 또는 https://로 시작해야 합니다.`);
    if(v.invoice_receive_email&&(!MAIL_RE.test(v.invoice_receive_email)||v.invoice_receive_email.length>254))errors.push(`${label}: 계산서 수신 메일 형식을 확인해 주세요.`);
    if(v.owner.length>100)errors.push(`${label}: 담당자는 100자 이하로 입력해 주세요.`);
    if(v.note.length>2000)errors.push(`${label}: 비고는 2000자 이하로 입력해 주세요.`);
    if(!Number.isInteger(v.sort_order)||v.sort_order<0||v.sort_order>100000)errors.push(`${label}: 표시 순서는 0 이상의 정수로 입력해 주세요.`);
    const storeNames=new Set();
    list(draft?.stores).forEach((s,i)=>{
      const sv=storeValues(s);const sl=`${label} 점포 ${i+1}번째`;
      if(!sv.store_name){errors.push(`${sl}: 점포명을 입력해 주세요.`);return;}
      if(sv.store_name.length>200)errors.push(`${sl}: 점포명은 200자 이하로 입력해 주세요.`);
      if(storeNames.has(sv.store_name))errors.push(`${sl}: 점포명 ${sv.store_name}가 중복됩니다.`);
      storeNames.add(sv.store_name);
      if(!STORE_STATUS.includes(sv.status))errors.push(`${sl}: 점포 상태를 골라 주세요.`);
      const d=datesError(sv,sl);if(d)errors.push(d);
      if(sv.store_code.length>100||sv.invoice_branch_text.length>200||sv.note.length>2000)errors.push(`${sl}: 입력이 너무 깁니다.`);
    });
    const known=new Set(list(ctx.sellers).map(s=>s.seller_code));
    const ownIds=ctx.ownIds instanceof Set?ctx.ownIds:new Set();
    const siblingCodes=new Set(list(ctx.siblings).flatMap(sellerCodesOf));
    sellerCodesOf(draft).forEach(code=>{
      if(ctx.sellers&&!known.has(code)){errors.push(`${label}: 판매처 코드 ${code}를 찾을 수 없습니다.`);return;}
      const link=list(ctx.links).find(l=>l.seller_code===code);
      if(link&&link.channel_id!==draft?.id&&!ownIds.has(link.channel_id)){
        const other=list(ctx.channels).find(c=>c.id===link.channel_id);
        errors.push(`${label}: 판매처 ${code}는 이미 다른 채널(${other?.channel_name||link.channel_id})에 연결돼 있습니다.`);
      }else if(siblingCodes.has(code))errors.push(`${label}: 판매처 ${code}가 다른 채널에도 들어 있습니다.`);
    });
    return errors;
  }

  // DB 행을 화면 임시 목록으로 바꾼다.
  function draftFor(customerId,{channels,stores,links}={}){
    return list(channels).filter(c=>c.customer_id===customerId)
      .sort((a,b)=>(a.sort_order-b.sort_order)||String(a.channel_name).localeCompare(String(b.channel_name),'ko'))
      .map(c=>{
        const d={id:c.id};
        CHANNEL_FIELDS.forEach(k=>{d[k]=c[k]==null?(k==='sort_order'?0:''):c[k];});
        d.stores=list(stores).filter(s=>s.channel_id===c.id).sort((a,b)=>String(a.store_name).localeCompare(String(b.store_name),'ko'))
          .map(s=>{const o={id:s.id};STORE_FIELDS.forEach(k=>{o[k]=s[k]==null?'':s[k];});return o;});
        d.sellerCodes=list(links).filter(l=>l.channel_id===c.id).map(l=>l.seller_code).sort();
        return d;
      });
  }

  const same=(a,b)=>(a==null?'':String(a))===(b==null?'':String(b));
  function diff(values,old){const out={};Object.keys(values).forEach(k=>{if(!same(values[k],old[k]))out[k]=values[k];});return out;}

  // 임시 목록(draft)과 DB 행을 비교해 변경 요청 작업 [표, 동작, 키, 값, 변경 전]을 만든다.
  // 순서: 지우기(판매처 연결 → 점포 → 채널) → 채널 추가·수정 → 점포 → 판매처 연결. FK·고유 제약 충돌을 피한다.
  function planChanges({customerId,before={},draft=[],sellers,newId}={}){
    const makeId=typeof newId==='function'?newId:()=>root.crypto.randomUUID();
    const allChannels=list(before.channels),allStores=list(before.stores),allLinks=list(before.links);
    const own=allChannels.filter(c=>c.customer_id===customerId);
    const ownIds=new Set(own.map(c=>c.id));
    const drafts=list(draft);
    const errors=[];
    drafts.forEach((d,i)=>errors.push(...validateChannel(d,{channels:allChannels,links:allLinks,sellers,ownIds,siblings:drafts.filter((_,j)=>j!==i)})));
    if(errors.length)return {errors,changes:[]};

    const deletes={links:[],stores:[],channels:[]},channelOps=[],storeOps=[],linkOps=[];
    const keptChannels=new Set();
    const wantedLinks=new Map();
    drafts.forEach(d=>{
      const old=d.id?own.find(c=>c.id===d.id):null;
      const values=channelValues(d);
      const channelId=old?old.id:(d.id||makeId());
      if(old){
        keptChannels.add(old.id);
        const patch=diff(values,old);
        if(Object.keys(patch).length)channelOps.push(['kr_channels','update',{id:old.id},patch,old]);
      }else{
        channelOps.push(['kr_channels','insert',{},{id:channelId,customer_id:customerId,...values},null]);
      }
      const oldStores=old?allStores.filter(s=>s.channel_id===old.id):[];
      const keptStores=new Set();
      list(d.stores).forEach(s=>{
        const sv=storeValues(s);
        const prev=s.id?oldStores.find(o=>o.id===s.id):null;
        if(prev){
          keptStores.add(prev.id);
          const patch=diff(sv,prev);
          if(Object.keys(patch).length)storeOps.push(['kr_stores','update',{id:prev.id},patch,prev]);
        }else storeOps.push(['kr_stores','insert',{},{id:makeId(),channel_id:channelId,...sv},null]);
      });
      oldStores.forEach(o=>{if(!keptStores.has(o.id))deletes.stores.push(['kr_stores','delete',{id:o.id},{},o]);});
      sellerCodesOf(d).forEach(code=>wantedLinks.set(code,channelId));
    });
    own.forEach(c=>{
      if(keptChannels.has(c.id))return;
      allStores.filter(s=>s.channel_id===c.id).forEach(s=>deletes.stores.push(['kr_stores','delete',{id:s.id},{},s]));
      deletes.channels.push(['kr_channels','delete',{id:c.id},{},c]);
    });
    allLinks.filter(l=>ownIds.has(l.channel_id)).forEach(l=>{
      const target=wantedLinks.get(l.seller_code);
      wantedLinks.delete(l.seller_code);
      if(!target)deletes.links.push(['kr_channel_sellers','delete',{seller_code:l.seller_code},{},l]);
      else if(target!==l.channel_id)linkOps.push(['kr_channel_sellers','update',{seller_code:l.seller_code},{channel_id:target},l]);
    });
    wantedLinks.forEach((channelId,code)=>linkOps.push(['kr_channel_sellers','insert',{},{seller_code:code,channel_id:channelId,note:''},null]));
    // 지워질 채널에 붙어 있던 연결을 다른 채널로 옮기는 경우: 채널을 지우기 전에 옮겨야 FK가 막지 않는다.
    const moves=linkOps.filter(op=>op[1]==='update');
    const rest=linkOps.filter(op=>op[1]!=='update');
    const changes=[...deletes.links,...deletes.stores,...channelOps.filter(op=>op[1]==='insert'),...moves,...deletes.channels,...channelOps.filter(op=>op[1]==='update'),...storeOps,...rest];
    return {errors:[],changes};
  }

  // 목록 화면용: 국내 거래처(또는 채널이 있는 거래처)별로 채널·점포를 묶는다. 마감 제외 채널은 따로 모은다.
  function groupForList({customers,channels,stores,links,sellers}={},filters={}){
    const f={brand:text(filters.brand),settle_model:text(filters.settle_model),status:text(filters.status),q:text(filters.q).toLowerCase()};
    const active=Boolean(f.brand||f.settle_model||f.status||f.q);
    const sellerName=new Map(list(sellers).map(s=>[s.seller_code,s.seller_name]));
    const customerName=new Map(list(customers).map(c=>[c.id,c.name]));
    const enriched=list(channels).map(c=>({...c,
      customer_name:customerName.get(c.customer_id)||'',
      operator_name:c.operator_customer_id?(customerName.get(c.operator_customer_id)||''):'',
      stores:list(stores).filter(s=>s.channel_id===c.id).sort((a,b)=>String(a.store_name).localeCompare(String(b.store_name),'ko')),
      sellers:list(links).filter(l=>l.channel_id===c.id).map(l=>({seller_code:l.seller_code,seller_name:sellerName.get(l.seller_code)||''})).sort((a,b)=>a.seller_code.localeCompare(b.seller_code))}))
      .filter(c=>(!f.brand||c.brand===f.brand)&&(!f.settle_model||c.settle_model===f.settle_model)&&(!f.status||c.status===f.status)
        &&(!f.q||[c.channel_name,c.channel_code,c.customer_name,c.operator_name].some(v=>String(v||'').toLowerCase().includes(f.q))))
      .sort((a,b)=>(a.sort_order-b.sort_order)||String(a.channel_name).localeCompare(String(b.channel_name),'ko'));
    const included=enriched.filter(c=>c.close_scope!=='제외');
    const excluded=enriched.filter(c=>c.close_scope==='제외');
    const withChannels=new Set(list(channels).map(c=>c.customer_id));
    const groups=list(customers)
      .filter(c=>isDomestic(c.country)||withChannels.has(c.id))
      .map(c=>({customer:c,channels:included.filter(ch=>ch.customer_id===c.id),excludedCount:excluded.filter(ch=>ch.customer_id===c.id).length}))
      .filter(g=>!active||g.channels.length||g.excludedCount)
      .sort((a,b)=>(b.channels.length?1:0)-(a.channels.length?1:0)||String(a.customer.name).localeCompare(String(b.customer.name),'ko'));
    const linked=new Set(list(links).map(l=>l.seller_code));
    const unlinkedSellers=list(sellers).filter(s=>!['N','X'].includes(s.type_code)&&!linked.has(s.seller_code));
    return {groups,excluded,unlinkedSellers,channelCount:included.length+excluded.length};
  }

  const api={SETTLE_MODELS,BRANDS,CHANNEL_STATUS,STORE_STATUS,SCOPES,CHANNEL_FIELDS,STORE_FIELDS,
    isDomestic,bizDigits,findBizDuplicate,emptyChannel,emptyStore,channelValues,storeValues,validateChannel,draftFor,planChanges,groupForList};
  root.KrChannels=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:window);
