(function(root){
'use strict';
const clone=value=>JSON.parse(JSON.stringify(value));
const sorted=rows=>clone(rows).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// A fixed prefix (e.g. an exception tag) is always stored before the typed reason.
function joinReason(prefix,reason){const p=String(prefix??'').trim(),r=String(reason??'').trim();return p?(r?p+'\n'+r:''):r;}
function promptReasonForm(operations,{prefix=''}={}){
 return new Promise((resolve,reject)=>{
  const doc=root.document;
  if(!doc?.body){reject(Error('변경 사유 입력 화면을 열 수 없습니다.'));return;}
  const previous=doc.activeElement,dialog=doc.createElement('dialog');
  dialog.setAttribute('aria-label','변경 사유 입력');
  // ChangeSummary escapes every value; the lookup shows invoice numbers for links.
  const summary=root.ChangeSummary?.render(operations,{invoiceNo:id=>root.changeSummaryInvoiceNo?.(id)})||'';
  dialog.style.cssText='width:min('+(summary?'720px':'440px')+',90vw);margin:auto;border:1px solid #ddd;border-radius:12px;padding:24px;color:#222;background:white;box-shadow:0 12px 48px #0004;';
  dialog.innerHTML='<form><h3 style="margin-top:0">변경 사유 입력</h3><p>관리자 승인 후 확정 자료에 반영됩니다.</p>'+(summary?'<style>'+root.ChangeSummary.css+'</style><details open style="margin:0 0 8px"><summary style="cursor:pointer;font-weight:600">변경 내역 확인</summary><div style="max-height:40vh;overflow:auto;margin-top:8px">'+summary+'</div></details>':'')+(prefix?'<p data-reason-prefix style="margin:12px 0 0;padding:8px 10px;border:1px solid #f59e0b;border-radius:8px;background:#fff7e6;white-space:pre-wrap">'+esc(prefix)+'</p><p style="margin:4px 0 0;font-size:12px;color:#666">위 문구는 사유 앞에 자동으로 붙어 관리자에게 보입니다. 아래에 증빙 근거를 적어 주세요.</p>':'')+'<label>변경 사유<textarea required maxlength="'+(2000-(prefix?String(prefix).trim().length+1:0))+'" rows="4" style="display:block;width:100%;box-sizing:border-box;margin:12px 0" placeholder="변경 내용과 근거를 입력하세요"></textarea></label><div style="display:flex;justify-content:flex-end;gap:8px"><button type="button" data-cancel>취소</button><button type="submit">변경 요청 제출</button></div></form>';
  const input=dialog.querySelector('textarea');let finished=false;
  function finish(value){if(finished)return;finished=true;dialog.close();dialog.remove();previous?.focus?.();resolve(value);}
  dialog.querySelector('form').addEventListener('submit',event=>{
   event.preventDefault();const value=input.value.trim();
   if(!value||joinReason(prefix,value).length>2000){input.setCustomValidity('변경 사유를 1~2000자로 입력하세요.');input.reportValidity();return;}
   finish(value);
  });
  input.addEventListener('input',()=>input.setCustomValidity(''));
  // Editors below the modal have document-level spreadsheet shortcuts/paste.
  for(const type of ['paste','keydown'])dialog.addEventListener(type,event=>event.stopPropagation());
  dialog.querySelector('[data-cancel]').addEventListener('click',()=>finish(null));
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
  doc.body.appendChild(dialog);
  try{dialog.showModal();input.focus();}catch(error){dialog.remove();reject(error);}
 });
}
function createClient({sb,promptReason=promptReasonForm,notify=()=>{}}){
 const attempts=new Map();let actor,epoch=0;
 const reset=()=>{attempts.clear();epoch++;};
 // The first auth event only reports who is already signed in (it can arrive after a submit starts); later changes reset.
 sb.auth?.onAuthStateChange?.((_event,session)=>{const next=session?.user?.id||null;if(actor===undefined){actor=next;return;}if(next!==actor){actor=next;reset();}});
 async function read(table,key){let query=sb.from(table).select('*');for(const [k,v] of Object.entries(key))query=query.eq(k,v);const {data,error}=await query.maybeSingle();if(error)throw error;return data;}
 async function row(table,action,key,values,before){
  if(action==='insert')return {table,action,key:key||{},before:null,values:clone(values)};
  if(before===undefined)before=await read(table,key);
  if(!before)throw Error('변경 전 자료를 찾지 못했습니다. 목록을 다시 확인해 주세요.');
  const patch=action==='delete'?null:clone(values);
  if(patch)for(const [k,v]of Object.entries(key)){if(Object.prototype.hasOwnProperty.call(patch,k)){if(patch[k]!==v)throw Error('기본 키는 변경할 수 없습니다.');delete patch[k];}}
  return {table,action,key:clone(key),before:clone(before),...(action==='delete'?{}:{values:patch})};
 }
 async function invoice(id,invoice,items,before){
  if(id!==null&&before===undefined){const old=await read('invoices',{id});const result=await sb.from('invoice_items').select('*').eq('invoice_id',id);if(result.error)throw result.error;before={invoice:old,items:result.data};}
  if(id!==null&&(!before?.invoice||!Array.isArray(before.items)))throw Error('변경 전 주문을 다시 확인해 주세요.');
  return {action:'invoice',id,before:id===null?null:{invoice:clone(before.invoice),items:sorted(before.items)},invoice:clone(invoice),items:clone(items)};
 }
 async function submit(operations,options={}){
  const serialized=JSON.stringify(operations);
  if(!Array.isArray(operations)||!operations.length||operations.length>1000||new TextEncoder().encode(serialized).length>5*1024*1024)throw Error('요청은 1~1000개 작업, 5MB 이하로 나누어 제출해 주세요.');
  let attempt=attempts.get(serialized);
  if(attempt?.promise)return attempt.promise;
  if(!attempt){attempt={id:options.clientId||root.crypto.randomUUID()};attempts.set(serialized,attempt);}
  const started=epoch;
  // Register before awaiting a synchronous or asynchronous reason dialog.
  attempt.promise=Promise.resolve().then(async()=>{
    const prefix=String(options.reasonPrefix??'').trim();
    let reason;
    if(options.reason!==undefined)reason=options.reason===null?null:joinReason(prefix,options.reason);
    else if(attempt.reason!==undefined)reason=attempt.reason;
    else{const typed=await promptReason(JSON.parse(serialized),{prefix});reason=typed===null||typed===undefined?null:joinReason(prefix,typed);}
    if(reason===null||!String(reason).trim()){attempts.delete(serialized);return null;}
    if(reason.length>2000){attempts.delete(serialized);throw Error('변경 사유가 2000자를 넘습니다. 사유를 줄여 주세요.');}
    attempt.reason=reason;
    if(started!==epoch)throw Error('로그인 계정이 변경됐습니다. 새 계정에서 요청을 다시 확인해 주세요.');
    const {data,error}=await sb.rpc('submit_change_request',{p_operations:JSON.parse(serialized),p_reason:attempt.reason,p_client_id:attempt.id});
    if(started!==epoch)throw Error('로그인 계정이 변경됐습니다. 이전 계정의 요청 목록을 확인해 주세요.');
    if(error)throw error;
    if(!data?.id||!['pending','approved','rejected'].includes(data.status))throw Error('요청 접수 결과를 확인하지 못했습니다. 변경 요청 목록을 확인해 주세요.');
    attempts.delete(serialized);notify(message(data));return data;
  });
  try{return await attempt.promise;}finally{attempt.promise=null;}
 }
 async function list(limit=100,offset=0){const {data,error}=await sb.rpc('list_change_requests',{p_limit:limit,p_offset:offset});if(error)throw error;return data;}
 async function review(id,approve,note=''){const {data,error}=await sb.rpc('review_change_request',{p_id:id,p_approve:approve,p_note:note});if(error)throw error;return data;}
 return {row,invoice,submit,list,review,read,reset};
}
function message(result){
 if(result?.status==='approved')return '이 요청은 이미 승인됐습니다. 목록을 새로고침해 확정 자료를 확인해 주세요.';
 if(result?.status==='rejected')return '이 요청은 이미 반려됐습니다. 변경 요청 목록의 사유를 확인해 주세요.';
 const numbers=Array.isArray(result?.invoice_numbers)?result.invoice_numbers.filter(n=>typeof n==='string'&&n):[];
 return '변경 요청이 접수됐습니다. 관리자 승인 대기 중입니다.'+(numbers.length?' 인보이스 번호: '+numbers.join(', '):'');
}
root.ChangeRequests={createClient,message};
})(typeof globalThis!=='undefined'?globalThis:window);
