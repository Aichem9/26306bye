// Own session authentication; no Supabase Auth accounts or existing app tables are used.
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-session-token,apikey', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
const url = Deno.env.get('SUPABASE_URL')!;
const modernKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}');
const key = modernKeys.default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const dbHeaders: Record<string,string> = { apikey: key, 'Content-Type': 'application/json' };
if (!key.startsWith('sb_')) dbHeaders.Authorization = `Bearer ${key}`;
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });
async function db(path: string, method = 'GET', body?: unknown) {
 const r = await fetch(`${url}/rest/v1/${path}`, { method, headers: { ...dbHeaders, Prefer: 'return=representation' }, body: body === undefined ? undefined : JSON.stringify(body) });
 const text = await r.text(); const data = text ? JSON.parse(text) : null;
 if (!r.ok) {
  if (data?.code === 'P0001') throw new HttpError(data.message.startsWith('CONFLICT:') ? 409 : 400, data.message);
  console.error('attendance database error', data?.code, r.status);
  throw new HttpError(500, '데이터를 저장하거나 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
 }
 return data;
}
const hex = (a: ArrayBuffer | Uint8Array) => [...new Uint8Array(a instanceof Uint8Array ? a : a)].map(n => n.toString(16).padStart(2,'0')).join('');
const fromHex = (s: string) => new Uint8Array(s.match(/.{2}/g)!.map(x=>parseInt(x,16)));
const digest = async (s: string) => hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
const random = (n=24) => hex(crypto.getRandomValues(new Uint8Array(n)));
async function hashPassword(password: string, salt: string, iterations=600000) {
 const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:fromHex(salt),iterations,hash:'SHA-256'},material,256));
}
function equal(a: string,b: string) { let x=a.length^b.length; for(let i=0;i<Math.max(a.length,b.length);i++)x|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return x===0; }
const publicAccount = (a: any) => ({ id:a.id, role:a.role, full_name:a.full_name });
const studentId = (s: unknown) => typeof s==='string' && /^306(0[1-9]|1[0-9])$/.test(s);
function cleanPayload(input: unknown) {
 const o=(input && typeof input==='object' && !Array.isArray(input)) ? input as Record<string,unknown> : {};
 const limits: Record<string,number>={destination:70,purpose:100,commonPlan:450,guardianName:20,guardianPhone:22,mobilePhone:22,homePhone:22,visitPhone:22,relation:15,accompanied:3,otherType:32,applyDate:10,reportText:1200};
 const clean: Record<string,unknown>={};
 for(const [k,n] of Object.entries(limits)){if(o[k]!==undefined){if(typeof o[k]!=='string'||(o[k] as string).length>n)throw new HttpError(400,'신청서 내용의 글자 수를 확인해 주세요.');clean[k]=o[k];}}
 clean.overnight=o.overnight===true;
 clean.learningTypes=Array.isArray(o.learningTypes)?o.learningTypes.filter(x=>Number.isInteger(x)&&x>=0&&x<=5):[];
 const plans:Record<string,string>={};
 if(o.dailyValues && typeof o.dailyValues==='object')for(const [k,v] of Object.entries(o.dailyValues)){if(!/^20\d{2}-\d{2}-\d{2}$/.test(k)||typeof v!=='string'||v.length>120)throw new HttpError(400,'날짜별 계획을 확인해 주세요.');plans[k]=v;}
 clean.dailyValues=plans;
 if(clean.overnight && clean.accompanied!=='yes')throw new HttpError(400,'숙박형 체험학습은 보호자를 동반해야 합니다.');
 return clean;
}
async function authenticate(req: Request) {
 const token=req.headers.get('x-session-token')||'';
 if(!/^[a-f0-9]{64}$/.test(token))throw new HttpError(401,'로그인이 필요합니다.');
 const sessions=await db(`att306_sessions?token_hash=eq.${await digest(token)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=account_id`);
 if(!sessions?.length)throw new HttpError(401,'로그인 시간이 만료되었습니다. 다시 로그인해 주세요.');
 const accounts=await db(`att306_accounts?id=eq.${encodeURIComponent(sessions[0].account_id)}&select=*`);
 if(!accounts?.length||!accounts[0].is_active)throw new HttpError(401,'계정을 확인해 주세요.');
 return accounts[0];
}
async function state(account: any) {
 const teacher=account.role==='teacher';
 const [days,students]=await Promise.all([
  db('att306_days?select=*&order=day'),
  db(`att306_accounts?role=eq.student&is_active=eq.true${teacher?'':`&id=eq.${account.id}`}&select=id,role,full_name&order=id`)
 ]);
 const ids=students.map((s:any)=>s.id).join(',');
 const filter=`&student_id=in.(${ids})`;
 const [records,forms,audit]=await Promise.all([
  ids?db(`att306_records?select=*&order=day,student_id&limit=1000${filter}`):Promise.resolve([]),
  ids?db(`att306_form_data?select=*&limit=100${filter}`):Promise.resolve([]),
  teacher&&ids?db(`att306_audit?select=*&order=created_at.desc&limit=40${filter}`):Promise.resolve([])
 ]);
 const me=teacher?publicAccount(account):students.find((s:any)=>s.id===account.id);
 return {me,days,students,records,forms,audit,serverTime:new Date().toISOString()};
}
async function handler(req: Request) {
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return json({error:'POST 요청을 사용해 주세요.'},405);
 try {
  if(Number(req.headers.get('content-length')||0)>40000)throw new HttpError(413,'요청 내용이 너무 큽니다.');
  const raw=await req.text();if(raw.length>40000)throw new HttpError(413,'요청 내용이 너무 큽니다.');
  let body:any;try{body=JSON.parse(raw);}catch{throw new HttpError(400,'요청 형식을 확인해 주세요.');}
  if(!body||typeof body.action!=='string')throw new HttpError(400,'요청을 확인해 주세요.');
  if(body.action==='login') {
   const id=String(body.id||'').trim();const password=typeof body.password==='string'?body.password:'';
   if(!(studentId(id)||id==='teacher')||password.length<1||password.length>128)throw new HttpError(401,'학번 또는 접속코드를 확인해 주세요.');
   const ip=await digest('att306:'+((req.headers.get('x-forwarded-for')||req.headers.get('cf-connecting-ip')||'unknown').split(',')[0].trim()));
   const permitted=await db('rpc/att306_login_allowed','POST',{p_account:id,p_ip:ip});
   if(!permitted)throw new HttpError(429,'로그인 시도가 많습니다. 15분 뒤 다시 시도해 주세요.');
   await db('att306_login_attempts','POST',{account_id:id,ip_hash:ip});
   const rows=await db(`att306_accounts?id=eq.${id}&select=*`);const a=rows[0];
   const hash=await hashPassword(password,a?.password_salt||'00000000000000000000000000000000',a?.iterations||600000);
   if(!a||!a.is_active||!equal(hash,a.password_hash))throw new HttpError(401,'학번 또는 접속코드를 확인해 주세요.');
   await db(`att306_login_attempts?account_id=eq.${id}`,'DELETE');
   const token=random(32);
   await db('att306_sessions','POST',{token_hash:await digest(token),account_id:id,expires_at:new Date(Date.now()+12*60*60*1000).toISOString()});
   return json({token,...await state(a)});
  }
  const a=await authenticate(req);
  if(body.action==='state')return json(await state(a));
  if(body.action==='logout') {await db(`att306_sessions?token_hash=eq.${await digest(req.headers.get('x-session-token')||'')}`,'DELETE');return json({ok:true});}
  if(body.action==='save') {
   const target=a.role==='teacher'?body.studentId:a.id;
   if(!studentId(target)||!Array.isArray(body.days)||body.days.some((d:unknown)=>typeof d!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(d))||!Number.isInteger(body.revision))throw new HttpError(400,'신청 날짜를 확인해 주세요.');
   const active=await db(`att306_accounts?id=eq.${target}&role=eq.student&is_active=eq.true&select=id`);
   if(!active.length)throw new HttpError(400,'현재 재적 학생이 아닙니다.');
   const name=String(body.name||'').trim();if(!name||name.length>20)throw new HttpError(400,'이름을 20자 이내로 입력해 주세요.');
   const payload=cleanPayload(body.payload);
   await db('rpc/att306_save_selection','POST',{p_actor:a.id,p_student:target,p_days:[...new Set(body.days)],p_payload:payload,p_name:name,p_revision:body.revision});
   return json(await state(a));
  }
  if(body.action==='teacher-bulk-present') {
   if(a.role!=='teacher')throw new HttpError(403,'교사만 일괄 확인할 수 있습니다.');
   if(typeof body.day!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(body.day))throw new HttpError(400,'날짜를 확인해 주세요.');
   const bulk=await db('rpc/att306_bulk_present','POST',{p_actor:a.id,p_day:body.day,p_locked:body.locked!==false});
   return json({...await state(a),bulk});
  }
  if(body.action==='teacher-undo-bulk') {
   if(a.role!=='teacher')throw new HttpError(403,'교사만 일괄 확인을 취소할 수 있습니다.');
   if(typeof body.batchId!=='string'||!/^[-0-9a-f]{36}$/i.test(body.batchId))throw new HttpError(400,'취소할 작업을 확인해 주세요.');
   const bulkUndo=await db('rpc/att306_undo_bulk_present','POST',{p_actor:a.id,p_batch:body.batchId});
   return json({...await state(a),bulkUndo});
  }
  if(body.action==='teacher-mark') {
   if(a.role!=='teacher')throw new HttpError(403,'교사만 수정할 수 있습니다.');
   if(!studentId(body.studentId)||typeof body.day!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(body.day)||!['experience','unexcused','present','empty'].includes(body.status))throw new HttpError(400,'출결 내용을 확인해 주세요.');
   const active=await db(`att306_accounts?id=eq.${body.studentId}&role=eq.student&is_active=eq.true&select=id`);
   if(!active.length)throw new HttpError(400,'현재 재적 학생이 아닙니다.');
   await db('rpc/att306_teacher_mark','POST',{p_actor:a.id,p_student:body.studentId,p_day:body.day,p_status:body.status,p_locked:body.locked===true});
   return json(await state(a));
  }
  if(body.action==='change-password') {
   if(typeof body.oldPassword!=='string'||!equal(await hashPassword(body.oldPassword,a.password_salt,a.iterations),a.password_hash))throw new HttpError(400,'현재 접속코드를 확인해 주세요.');
   if(typeof body.newPassword!=='string'||body.newPassword.length<5||body.newPassword.length>128)throw new HttpError(400,'새 접속코드는 5~128자로 입력해 주세요.');
   const salt=random(16);await db(`att306_accounts?id=eq.${a.id}`,'PATCH',{password_salt:salt,password_hash:await hashPassword(body.newPassword,salt),iterations:600000});
   await db(`att306_sessions?account_id=eq.${a.id}`,'DELETE');return json({loggedOut:true});
  }
  if(body.action==='reset-password') {
   if(a.role!=='teacher')throw new HttpError(403,'교사 권한이 필요합니다.');
   if(!studentId(body.studentId))throw new HttpError(400,'학생 학번을 확인해 주세요.');
   const target=await db(`att306_accounts?id=eq.${body.studentId}&role=eq.student&is_active=eq.true&select=id`);
   if(!target.length)throw new HttpError(400,'현재 재적 학생이 아닙니다.');
   const password=body.studentId;const salt=random(16);
   await db(`att306_accounts?id=eq.${body.studentId}`,'PATCH',{password_salt:salt,password_hash:await hashPassword(password,salt),iterations:600000});
   await db(`att306_sessions?account_id=eq.${body.studentId}`,'DELETE');
   await db('att306_audit','POST',{actor_id:a.id,student_id:body.studentId,action:'접속코드 초기화'});
   return json({password,studentId:body.studentId});
  }
  throw new HttpError(400,'지원하지 않는 요청입니다.');
 } catch(e) {
  if(e instanceof HttpError)return json({error:e.message},e.status);
  console.error('attendance request failed',e instanceof Error?e.name:'unknown');
  return json({error:'요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'},500);
 }
}
Deno.serve(handler);
