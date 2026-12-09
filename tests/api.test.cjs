const fs=require('node:fs');const assert=require('node:assert/strict');
const credentials=JSON.parse(fs.readFileSync(process.env.ATT306_CREDENTIALS,'utf8'));
const endpoint='https://skvlpmevhpsmhehfnezt.supabase.co/functions/v1/attendance-306';
async function call(action,body={},token=''){const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(token?{'x-session-token':token}:{})},body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(45000)});return {status:r.status,data:await r.json()};}
async function login(id,password){const a=credentials.find(a=>a.id===id);const r=await call('login',{id,password:password||a.password});assert.equal(r.status,200,'Login must succeed');return r.data;}
(async()=>{
 assert.equal((await call('state')).status,401);
 const student=await login('30601'),other=await login('30602'),teacher=await login('teacher');
 assert.equal(student.students.length,1);assert.equal(teacher.students.length,18);assert.equal(student.days.filter(d=>d.mode==='experience').length,20);
 let saved=await call('save',{studentId:'30602',name:'연결확인',days:['2026-12-08','2026-12-11'],payload:{destination:'시험 목적지'},revision:student.forms[0].revision},student.token);
 assert.equal(saved.status,200,'Selection save');
 assert.equal(saved.data.records.find(r=>r.day==='2026-12-08').status,'experience');
 assert.equal(saved.data.records.find(r=>r.day==='2026-12-11').status,'unexcused');
 assert(saved.data.records.every(r=>r.student_id==='30601'),'Student cannot target another student');
 const unchanged=await call('state',{},other.token);assert.equal(unchanged.data.records.length,0);
 assert.equal((await call('teacher-mark',{studentId:'30602',day:'2026-12-08',status:'present'},student.token)).status,403);
 assert.equal((await call('save',{name:'연결확인',days:['2027-01-05'],payload:{},revision:saved.data.forms[0].revision},student.token)).status,400);
 assert.equal((await call('save',{name:'연결확인',days:[],payload:{},revision:student.forms[0].revision},student.token)).status,409);
 assert.equal((await call('teacher-mark',{studentId:'30601',day:'2026-12-08',status:'present',locked:true},teacher.token)).status,200);
 const refreshed=await call('state',{},student.token);
 saved=await call('save',{name:'연결확인',days:[],payload:{},revision:refreshed.data.forms[0].revision},student.token);
 assert.equal(saved.status,200);assert.equal(saved.data.records.length,1);assert.equal(saved.data.records[0].status,'present');assert.equal(saved.data.records[0].locked,true);
 const all=other.days.filter(d=>d.mode==='experience').map(d=>d.day);
 const twenty=await call('save',{name:'출력확인',days:all,payload:{purpose:'연결 시험'},revision:other.forms[0].revision},other.token);
 assert.equal(twenty.status,200);assert.equal(twenty.data.records.length,20);
 await call('logout',{},student.token);assert.equal((await call('state',{},student.token)).status,401);
 const nineteenBefore=await login('30619');
 const temporary=require('node:crypto').randomBytes(12).toString('hex');
 assert.equal((await call('change-password',{oldPassword:credentials.find(a=>a.id==='30619').password,newPassword:temporary},nineteenBefore.token)).status,200);
 const reset=await call('reset-password',{studentId:'30619'},teacher.token);assert.equal(reset.status,200);assert.equal(reset.data.password,'30619');
 assert.equal((await call('login',{id:'30619',password:temporary})).status,401);
 const nineteen=await login('30619',reset.data.password);await call('logout',{},nineteen.token);
 await call('logout',{},teacher.token);await call('logout',{},other.token);
 console.log('PASS: login, private student access, teacher authorization, 20 possible dates, banned-date classification, closed dates, conflict protection, teacher lock, logout, credential reset.');
})().catch(e=>{console.error(e.message);process.exitCode=1});
