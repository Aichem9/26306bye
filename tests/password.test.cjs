const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const credentials=JSON.parse(fs.readFileSync(process.env.ATT306_CREDENTIALS,'utf8'));
const endpoint='https://attendance-306.vercel.app/api/attendance';
async function call(action,body={},token=''){const r=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',...(token?{'x-session-token':token}:{})},body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(45000)});return {status:r.status,data:await r.json()};}
(async()=>{
 const first=credentials.find(a=>a.id==='30601'),last=credentials.find(a=>a.id==='30619'),admin=credentials.find(a=>a.id==='teacher');
 let r=await call('login',{id:first.id,password:first.password});assert.equal(r.status,200);await call('logout',{},r.data.token);
 const student=await call('login',{id:last.id,password:last.password});assert.equal(student.status,200);
 const custom=String(crypto.randomInt(40000,99999));
 r=await call('change-password',{oldPassword:last.password,newPassword:custom},student.data.token);assert.equal(r.status,200);
 assert.equal((await call('state',{},student.data.token)).status,401);
 assert.equal((await call('login',{id:last.id,password:last.password})).status,401);
 r=await call('login',{id:last.id,password:custom});assert.equal(r.status,200);await call('logout',{},r.data.token);
 const teacher=await call('login',{id:admin.id,password:admin.password});assert.equal(teacher.status,200);assert.equal(teacher.data.students.length,18);
 r=await call('reset-password',{studentId:last.id},teacher.data.token);assert.equal(r.status,200);assert.equal(r.data.password,last.id);
 assert.equal((await call('login',{id:last.id,password:custom})).status,401);
 r=await call('login',{id:last.id,password:last.id});assert.equal(r.status,200);await call('logout',{},r.data.token);await call('logout',{},teacher.data.token);
 console.log('PASS: student initial ID codes, teacher login, 5-character self-change, old-code/session invalidation, new-code login, and reset to student ID.');
})().catch(e=>{console.error(e.message);process.exitCode=1});
