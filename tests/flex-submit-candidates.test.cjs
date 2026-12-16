const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(path.join(__dirname,'../sql',f),'utf8');
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');

async function setup(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema approval_private;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,banned_until timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql security definer as $$select jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true),'email',(select email from auth.users where id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid))$$;
 grant usage on schema public,auth,approval_private to anon,authenticated;
 create table public.invoices(id uuid primary key default gen_random_uuid(),no text);grant select,delete on public.invoices to authenticated;`);
 await db.exec(read('team-tasks.sql'));
 await db.exec(read('logistics.sql'));
 await db.exec(read('support.sql'));
 return db;
}

// 시험용 행은 트리거를 끄고 넣는다(상태·생성 시각을 직접 정하려고). 검사 제약은 그대로 동작한다.
async function seed(db,rows){
 await db.exec('set session_replication_role = replica');
 for(const r of rows){
  await db.query(`insert into support_requests(id,type_code,title_text,requester_email,counterparty_text,status_code,flex_url,due_date,created_at)
   values ($1,$2,'데모 요청','req@entropymakeup.com','데모거래처',$3,$4,$5,$6)`,[id(r.n),r.type,r.status,r.flex||'',r.due||null,r.created]);
 }
 await db.exec('set session_replication_role = origin');
}

test('Flex 링크가 빈 4종의 요청·보류 건만, 12/7 이후 것만, 기한 순으로 고른다',async()=>{
 const db=await setup();
 try{
  await seed(db,[
   {n:1,type:'tax_invoice',status:'requested',due:'2026-12-10',created:'2026-12-08 10:00+09'},
   {n:2,type:'payment',status:'on_hold',created:'2026-12-08 11:00+09'},
   {n:3,type:'seal',status:'requested',flex:'https://flex.team/x',created:'2026-12-08 10:00+09'},
   {n:4,type:'tax_invoice',status:'canceled',created:'2026-12-08 10:00+09'},
   {n:5,type:'tax_invoice',status:'done',created:'2026-12-08 10:00+09'},
   {n:6,type:'card',status:'requested',created:'2026-12-08 10:00+09'},
   {n:7,type:'purchase_confirm',status:'requested',created:'2026-12-06 09:00+09'},
   {n:8,type:'purchase_confirm',status:'requested',due:'2026-12-09',created:'2026-12-07 00:00+09'},
   {n:9,type:'etc',status:'requested',created:'2026-12-08 10:00+09'},
  ]);
  const rows=(await db.query(read('flex-submit-candidates.sql'))).rows;
  assert.deepEqual(rows.map(r=>r.id),[id(8),id(1),id(2)]);
  assert.equal(rows[1].short_id,id(1).slice(0,8));
 }finally{await db.close();}
});

test('상세와 근거 첨부(request·etc)만 함께 싣고, 발급본(result)은 빼며, 없으면 빈 값',async()=>{
 const db=await setup();
 try{
  await seed(db,[
   {n:1,type:'tax_invoice',status:'requested',created:'2026-12-08 10:00+09'},
   {n:2,type:'seal',status:'requested',created:'2026-12-08 11:00+09'},
  ]);
  await db.exec('set session_replication_role = replica');
  await db.query(`insert into support_request_details(request_id,details) values ($1,'{"tax_kind":"zero"}')`,[id(1)]);
  const p=n=>`${id(1)}/11111111-0000-0000-0000-00000000000${n}-f.pdf`;
  await db.query(`insert into support_request_files(request_id,kind_code,storage_path,name_text,size_bytes) values
   ($1,'request',$2,'req.pdf',10),($1,'etc',$3,'etc.pdf',10),($1,'result',$4,'out.pdf',10)`,[id(1),p(1),p(2),p(3)]);
  await db.exec('set session_replication_role = origin');
  const rows=(await db.query(read('flex-submit-candidates.sql'))).rows;
  const one=rows.find(r=>r.id===id(1)),two=rows.find(r=>r.id===id(2));
  assert.equal(one.details.tax_kind,'zero');
  assert.deepEqual(one.files.map(f=>[f.name,f.kind]).sort(),[['etc.pdf','etc'],['req.pdf','request']]);
  assert.deepEqual(two.details,{});
  assert.deepEqual(two.files,[]);
 }finally{await db.close();}
});

test('조회문은 읽기만 한다',()=>{
 const sql=read('flex-submit-candidates.sql').replace(/--.*$/gm,'');
 assert.match(sql.trim(),/^select\b/i);
 assert.doesNotMatch(sql,/\b(insert|update|delete|alter|drop|create|grant|truncate)\b/i);
});
