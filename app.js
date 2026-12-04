const ENDPOINT='/api/attendance';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parseDate=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d,12)};
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const next=s=>{let d=parseDate(s);d.setDate(d.getDate()+1);return iso(d)};
const short=s=>`${parseDate(s).getMonth()+1}/${parseDate(s).getDate()}`;
const dayText=s=>`${short(s)}(${'일월화수목금토'[parseDate(s).getDay()]})`;
const fullDate=s=>`${parseDate(s).getFullYear()}년 ${parseDate(s).getMonth()+1}월 ${parseDate(s).getDate()}일`;
const labels={experience:'체험학습',unexcused:'미인정결석',present:'등교',empty:'미입력'};
const tiny={experience:'체험',unexcused:'미인정',present:'등교',empty:'·'};
let token=sessionStorage.getItem('attendance306.session')||'',data=null,tab='calendar',busy=false,dirty=false,selected=new Set(),draft={},draftName='',revision=0,teacherDay='',monthFilter='all',formStudent='',resetTarget='',pendingSave=null;
const teacher=()=>data?.me.role==='teacher';
const record=(student,day)=>data.records.find(r=>r.student_id===student&&r.day===day);
const formFor=id=>data.forms.find(f=>f.student_id===id)||{payload:{},revision:0};
const studentFor=id=>data.students.find(s=>s.id===id);
const schoolDays=()=>data.days.filter(d=>d.mode!=='closed');
const selectedStatus=day=>{const r=record(data.me.id,day);return r?.locked?r.status:(data.days.find(d=>d.day===day)?.mode==='experience'?'experience':'unexcused');};
function batches(dates){const result=[];for(const s of [...dates].sort()){const a=result.at(-1);if(a&&a.length<5&&next(a.at(-1))===s)a.push(s);else result.push([s]);}return result;}
function showError(message){$('globalError').textContent=message;$('globalError').classList.remove('hidden');}
function clearError(){$('globalError').classList.add('hidden');}
let toastTimer;function toast(message){$('toast').textContent=message;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),3500);}
async function api(action,body={}){
 let response;try{response=await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json',...(token?{'x-session-token':token}:{})},body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(30000)});}catch{throw new Error('서버에 연결하지 못했습니다. 인터넷 연결을 확인한 후 다시 시도해 주세요.');}
 let result;try{result=await response.json();}catch{throw new Error('서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');}
 if(!response.ok){if(response.status===401&&action!=='login')exitLogin();throw new Error(result.error||'요청에 실패했습니다.');}return result;
}
function exitLogin(){token='';data=null;sessionStorage.removeItem('attendance306.session');$('workspace').classList.add('hidden');$('loginScreen').classList.remove('hidden');$('view').innerHTML='';$('loginPassword').value='';}
function loadDraft(){const id=data.me.id;const f=formFor(id);draft=structuredClone(f.payload||{});draftName=data.me.full_name||'';revision=f.revision;selected=new Set(data.records.filter(r=>r.student_id===id&&r.status!=='present').map(r=>r.day));dirty=false;}
function updateChrome(){
 $('sideName').textContent=teacher()?'3학년 6반 담임':`${data.me.id} ${data.me.full_name||'이름을 입력해 주세요'}`;
 $('sideRole').textContent=teacher()?'교사 계정':'학생 계정';
 const items=teacher()?[['overview','전체 출결표'],['students','학생별 현황'],['forms','신청서·보고서'],['audit','변경 기록']]:[['calendar','내 체험학습 일정'],['forms','신청서·보고서']];
 $('navigation').innerHTML=items.map(([id,name])=>`<button class="nav-item ${tab===id?'active':''}" data-tab="${id}">${name}</button>`).join('');
 $('syncTime').textContent=`최근 확인 ${new Date(data.serverTime).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})}`;
 $('breadcrumb').textContent=items.find(i=>i[0]===tab)?.[1]||'체험학습·출결';
}
function enterApp(result){data=result;$('loginScreen').classList.add('hidden');$('workspace').classList.remove('hidden');tab=teacher()?'overview':'calendar';formStudent=teacher()?data.students[0]?.id:data.me.id;teacherDay=data.days.some(d=>d.day===iso(new Date())&&d.mode!=='closed')?iso(new Date()):'2026-12-08';if(!teacher())loadDraft();render();}
function badge(status){return `<span class="badge ${status||'empty-status'}">${labels[status]||'미입력'}</span>`;}
function stats(items){return `<div class="stats">${items.map((x,i)=>`<div class="stat ${i===0?'accent':''}"><p>${esc(x[0])}</p><strong>${x[1]}</strong><small>${esc(x[2]||'명')}</small></div>`).join('')}</div>`;}
function render(){if(!data)return;updateChrome();clearError();if(tab==='calendar')renderStudent();else if(tab==='overview')renderOverview();else if(tab==='students')renderStudents();else if(tab==='forms')renderForms();else if(tab==='audit')renderAudit();}
function renderOverview(){
 const current=data.records.filter(r=>r.day===teacherDay),count=s=>current.filter(r=>r.status===s).length;
 const days=schoolDays().filter(d=>monthFilter==='all'||d.day.slice(0,7)===monthFilter);
 $('view').innerHTML=`<div class="page-head"><div><h1>우리 반 출결 한눈에</h1><p>30601~30619 · 학생이 저장한 일정이 이곳에 모입니다.</p></div><div class="actions"><button class="secondary" data-action="refresh">새로고침</button><button class="primary" data-action="csv">출결 CSV 내려받기</button></div></div>${stats([['조회 대상',19],['체험학습',count('experience')],['미인정결석',count('unexcused')],['미입력',19-current.length]])}<section class="card"><div class="card-head"><div><h2>날짜별 출결</h2><p class="muted">학생 카드를 누르면 출결을 수정할 수 있습니다.</p></div><select class="date-picker" id="teacherDate">${schoolDays().map(d=>`<option value="${d.day}" ${d.day===teacherDay?'selected':''}>${dayText(d.day)} · ${esc(d.reason)}</option>`).join('')}</select></div><div class="day-roster">${data.students.map(s=>{const r=record(s.id,teacherDay);return `<button class="roster-row" data-mark-student="${s.id}" data-mark-day="${teacherDay}"><span><b>${s.id} ${esc(s.full_name||'이름 미등록')}</b><small>${r?.locked?'교사 확인 · 수정 고정':'학생 일정 확인'}</small></span>${badge(r?.status)}</button>`;}).join('')}</div></section><section class="card"><div class="card-head"><div><h2>학생 × 날짜 통합 출결표</h2><p class="muted">빈칸은 미입력입니다. 옆으로 넘겨 전체 날짜를 확인하세요.</p></div><select class="date-picker" id="monthFilter"><option value="all" ${monthFilter==='all'?'selected':''}>전체 일정</option><option value="2026-12" ${monthFilter==='2026-12'?'selected':''}>2026년 12월</option><option value="2027-01" ${monthFilter==='2027-01'?'selected':''}>2027년 1월</option><option value="2027-02" ${monthFilter==='2027-02'?'selected':''}>2027년 2월</option></select></div><div class="legend"><span class="experience">체험: 체험학습</span><span class="unexcused">미인정: 미인정결석</span><span class="present">등교</span><span>확: 교사 확인으로 고정</span></div><div class="table-scroll"><table class="attendance-table"><thead><tr><th class="sticky-id">학번</th><th class="sticky-name">이름</th>${days.map(d=>`<th title="${esc(d.reason)}">${dayText(d.day)}${d.mode==='blocked'?'<small>체험 불가</small>':''}</th>`).join('')}<th>체험 합계</th><th>미인정 합계</th></tr></thead><tbody>${data.students.map(s=>{const rr=data.records.filter(r=>r.student_id===s.id);return `<tr><td class="sticky-id">${s.id}</td><td class="sticky-name">${esc(s.full_name||'미등록')}</td>${days.map(d=>{const r=record(s.id,d.day);return `<td class="cell-button"><button class="${r?.status||''}" data-mark-student="${s.id}" data-mark-day="${d.day}" title="${s.id} ${dayText(d.day)} ${labels[r?.status]||'미입력'}">${tiny[r?.status]||'·'}${r?.locked?'<span class="lock-sign">확</span>':''}</button></td>`;}).join('')}<td>${rr.filter(r=>r.status==='experience').length}</td><td class="red-text">${rr.filter(r=>r.status==='unexcused').length}</td></tr>`;}).join('')}</tbody></table></div></section><p class="muted">15초마다 새 일정을 확인합니다. 교사 확인으로 고정한 출결은 학생이 변경할 수 없습니다.</p>`;
}
function renderStudents(){
 $('view').innerHTML=`<div class="page-head"><div><h1>학생별 신청 현황</h1><p>19명 각각의 체험학습·미인정결석 일수와 서류를 확인하세요.</p></div><button class="secondary" data-action="refresh">새로고침</button></div><div class="student-list">${data.students.map(s=>{const rr=data.records.filter(r=>r.student_id===s.id),ex=rr.filter(r=>r.status==='experience'),un=rr.filter(r=>r.status==='unexcused');return `<article class="student-tile"><h3>${s.id} ${esc(s.full_name||'이름 미등록')}</h3><p class="muted">신청서 ${batches(ex.map(r=>r.day)).length}장 · 최근 ${rr.length?new Date(rr.map(r=>r.updated_at).sort().at(-1)).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}):'저장 이력 없음'}</p><div class="tile-counts"><span class="green-text">체험 <b>${ex.length}</b>일</span><span class="red-text">미인정 <b>${un.length}</b>일</span></div><div class="actions"><button class="secondary" data-student-form="${s.id}">신청서·보고서</button><button class="secondary" data-reset="${s.id}">접속코드 초기화</button></div></article>`;}).join('')}</div>`;
}
function renderCalendar(month){
 const [y,m]=month.split('-').map(Number);let first=new Date(y,m-1,1,12);const offset=(first.getDay()+6)%7;const last=new Date(y,m,0).getDate();let html=['월','화','수','목','금','토','일'].map(d=>`<div class="weekday">${d}</div>`).join('');
 const max=month==='2027-02'?7:last;
 for(let i=0;i<offset;i++)html+='<div class="date-cell filler"></div>';
 for(let n=1;n<=max;n++){
  const day=iso(new Date(y,m-1,n,12)),rule=data.days.find(d=>d.day===day),r=record(data.me.id,day),closed=!rule||rule.mode==='closed',locked=r?.locked,chosen=selected.has(day);
  const note=locked?`${labels[r.status]} · 교사 확인`:closed?(rule?.reason||'안내 대상 외'):chosen?(rule.mode==='blocked'?'미인정결석':'선택됨'):(rule.mode==='blocked'?'체험 불가':'가능');
  html+=`<button class="date-cell ${closed?'':locked&&r.status==='unexcused'?'blocked':locked&&r.status==='experience'?'experience':rule.mode==='experience'?'experience':'blocked'} ${chosen?'chosen':''} ${locked?'locked':''}" data-select-day="${day}" ${closed||locked?'disabled':''} aria-pressed="${chosen}" aria-label="${dayText(day)} ${esc(rule?.reason||'안내 대상 외')} ${esc(note)}" title="${esc(rule?.reason||'안내 대상 외')}"><strong>${n}</strong><small>${esc(note)}</small>${!closed&&rule.mode==='blocked'?`<small>${esc(rule.reason.split(' · ')[0])}</small>`:''}</button>`;
 }
 return html;
}
function renderStudent(){
 const exp=[...selected].filter(s=>selectedStatus(s)==='experience'),blocked=[...selected].filter(s=>selectedStatus(s)==='unexcused');
 const groups=batches(exp);
 $('view').innerHTML=`<div class="page-head"><div><h1>나의 체험학습 일정</h1><p>초록색은 체험학습 가능일입니다. 불가일을 선택하면 미인정결석으로 저장됩니다.</p></div><span class="badge experience">${data.me.id}</span></div>${stats([['선택한 일정',selected.size,'일'],['체험학습',exp.length,'일'],['미인정결석',blocked.length,'일'],['출력할 신청서',groups.length,'장']])}<div class="student-layout"><section class="card"><div class="card-head"><div><h2>날짜 선택</h2><p class="muted">날짜를 체크한 뒤 저장 버튼을 눌러 주세요.</p></div><div class="actions"><button class="secondary" data-action="select-possible">가능일 전체 선택</button><button class="secondary" data-action="clear-selection">선택 해제</button></div></div><label class="student-name">이름<input id="studentName" value="${esc(draftName)}" placeholder="본인의 이름을 입력하세요" maxlength="20"></label><div class="legend"><span class="experience">체험학습 가능</span><span class="blocked-color">체험학습 불가</span><span class="unexcused">불가일 선택 시 미인정결석</span></div>${blocked.length?`<div class="warning"><strong>불가일 ${blocked.length}일 선택</strong><br>${blocked.sort().map(dayText).join(', ')}은(는) 미인정결석으로 저장됩니다.</div>`:''}${['2026-12','2027-01','2027-02'].map(m=>`<h3 class="calendar-head">${m.slice(0,4)}년 ${Number(m.slice(5))}월</h3><div class="calendar">${renderCalendar(m)}</div>`).join('')}<p class="save-note">11/30 재량휴업일 · 주말·공휴일·안내 대상 외 날짜는 선택할 수 없습니다.<br>12/11 성적표 배부와 2/4 졸업식은 필수 등교일입니다. 면접·정시 상담으로 등교해야 할 수도 있습니다.</p></section><aside class="card student-summary"><h2>신청할 체험학습</h2><div class="big">${exp.length}<small style="font-size:15px"> / 20일</small></div><div class="count-line"><span>신청서</span><strong>${groups.length}장</strong></div><div class="summary-batches">${groups.map((g,i)=>`<div class="batch-line"><strong>${i+1}. ${dayText(g[0])}${g.length>1?' ~ '+dayText(g.at(-1)):''} · ${g.length}일</strong><small>보고서 제출일 ${dayText(next(g.at(-1)))}</small></div>`).join('')||'<p class="muted">체험학습 날짜를 선택하세요.</p>'}</div><div class="notice" style="margin:15px 0">신청서는 한 장에 최대 5일입니다. 불가일은 체험학습 신청서에 포함하지 않습니다.</div><button class="primary full" data-action="save-selection" ${busy?'disabled':''}>${busy?'저장 중…':'선택 일정 저장'}</button><p class="save-note">${dirty?'아직 저장하지 않은 변경사항이 있습니다.':'저장된 일정을 불러왔습니다.'}</p><button class="secondary full" data-tab="forms">신청서·보고서 작성</button></aside></div>`;
}
function renderForms(){
 const id=teacher()?formStudent:data.me.id,s=studentFor(id);if(!s){$('view').innerHTML='<p>학생을 선택해 주세요.</p>';return;}
 if(teacher()){draft=structuredClone(formFor(id).payload||{});draftName=s.full_name||'';}
 const dates=teacher()?data.records.filter(r=>r.student_id===id&&r.status==='experience').map(r=>r.day):[...selected].filter(day=>selectedStatus(day)==='experience');
 $('view').innerHTML=`<div class="page-head"><div><h1>신청서·보고서</h1><p>원본 양식의 보호자 서명 공간과 결재란을 유지합니다.</p></div></div><div class="card"><div class="forms-toolbar">${teacher()?`<label>학생 선택<select id="formStudent">${data.students.map(t=>`<option value="${t.id}" ${t.id===id?'selected':''}>${t.id} ${esc(t.full_name||'미등록')}</option>`).join('')}</select></label>`:`<span class="badge experience">${id}</span>`}<label>학생 이름<input id="formName" maxlength="20" value="${esc(draftName)}" placeholder="본인 이름 입력"></label><button class="primary" data-action="save-form">작성 내용 저장</button></div><p class="notice">체험학습 ${dates.length}일 · 신청서 ${batches(dates).length}장입니다. 제출일은 각 기간 종료 다음 날로 자동 입력됩니다.<br>PDF 저장은 아래 양식의 버튼을 이용하세요. 출력 후 보호자의 정식 서명 또는 날인을 받아 제출하세요.</p>${!dates.length?'<div class="print-note">먼저 체험학습 가능일을 선택해 저장해 주세요. 미인정결석 날짜는 신청서에 포함되지 않습니다.</div>':''}<iframe class="forms-frame" id="formsFrame" src="/forms.html" title="교외체험학습 신청서 및 보고서 작성"></iframe></div>`;
 $('formsFrame').addEventListener('load',()=>postForm());
}
function postForm(){const f=$('formsFrame');if(!f)return;const id=teacher()?formStudent:data.me.id;const dates=teacher()?data.records.filter(r=>r.student_id===id&&r.status==='experience').map(r=>r.day):[...selected].filter(day=>selectedStatus(day)==='experience');f.contentWindow.postMessage({type:'attendance306:load',studentId:id,name:draftName,days:dates,payload:draft},location.origin);}
function renderAudit(){
 $('view').innerHTML=`<div class="page-head"><div><h1>최근 변경 기록</h1><p>일정 변경, 교사 수정, 접속코드 초기화 이력을 확인합니다.</p></div><button class="secondary" data-action="refresh">새로고침</button></div><div class="card table-scroll"><table class="audit-table"><thead><tr><th>시간</th><th>학생</th><th>대상 날짜</th><th>내용</th><th>변경자</th></tr></thead><tbody>${data.audit.map(a=>`<tr><td>${new Date(a.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</td><td>${esc(a.student_id)}</td><td>${a.day?dayText(a.day):'—'}</td><td>${esc(a.action)}${a.new_value?.status?` · ${labels[a.new_value.status]||'미입력'}`:''}</td><td>${a.actor_id==='teacher'?'교사':esc(a.actor_id)}</td></tr>`).join('')||'<tr><td colspan="5" class="empty-state">변경 기록이 없습니다.</td></tr>'}</tbody></table></div>`;
}
async function refresh(manual=false){if(busy||!token)return;busy=true;try{const result=await api('state');data=result;if(!teacher()&&manual){loadDraft();}render();if(manual)toast('최신 일정을 불러왔습니다.');}catch(e){showError(e.message);}finally{busy=false;}}
async function saveSelection(fromForm=false,confirmed=false){
 if(busy)return;
 const id=teacher()?formStudent:data.me.id;
 const days=teacher()?data.records.filter(r=>r.student_id===id&&r.status!=='present').map(r=>r.day):[...selected];
 if(!draftName.trim()){showError('학생 이름을 입력해 주세요.');return;}
 const blocked=days.filter(s=>data.days.find(d=>d.day===s)?.mode==='blocked');
 if(blocked.length&&!confirmed){pendingSave=()=>saveSelection(fromForm,true);$('blockedList').innerHTML=blocked.sort().map(s=>`<p class="warning">${dayText(s)} · ${esc(data.days.find(d=>d.day===s).reason)}</p>`).join('');$('confirmDialog').showModal();return;}
 busy=true;clearError();document.querySelectorAll('[data-action="save-selection"],[data-action="save-form"]').forEach(b=>b.disabled=true);
 try{data=await api('save',{studentId:id,name:draftName,days,payload:draft,revision:teacher()?formFor(id).revision:revision});if(!teacher())loadDraft();dirty=false;if(fromForm){updateChrome();toast('일정과 신청 내용을 저장했습니다.');}else{render();toast('선택한 일정을 저장했습니다.');}}catch(e){showError(e.message);}finally{busy=false;document.querySelectorAll('[data-action="save-selection"],[data-action="save-form"]').forEach(b=>b.disabled=false);const saveButton=document.querySelector('[data-action="save-selection"]');if(saveButton)saveButton.textContent='선택 일정 저장';}
}
function openMark(id,day){const s=studentFor(id),r=record(id,day);$('markTitle').textContent=`${id} ${s.full_name||'이름 미등록'} · ${dayText(day)}`;$('markStudent').value=id;$('markDay').value=day;$('markStatus').value=r?.status||'empty';$('markLocked').checked=r?.locked??true;$('markDialog').showModal();}
function downloadCsv(){
 const header=['학번','이름',...schoolDays().map(d=>d.day),'체험학습 합계','미인정결석 합계'];
 const rows=data.students.map(s=>{const rr=data.records.filter(r=>r.student_id===s.id);return [s.id,s.full_name,...schoolDays().map(d=>labels[record(s.id,d.day)?.status]||'미입력'),rr.filter(r=>r.status==='experience').length,rr.filter(r=>r.status==='unexcused').length];});
 const safe=x=>{let s=String(x??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 const blob=new Blob(['\ufeff'+[header,...rows].map(row=>row.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='306반_체험학습_출결.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.close){$(b.dataset.close).close();return;}
 if(b.dataset.tab){if(b.dataset.tab===tab)return;tab=b.dataset.tab;render();window.scrollTo({top:0});return;}
 if(b.dataset.selectDay){const r=record(data.me.id,b.dataset.selectDay),rule=data.days.find(d=>d.day===b.dataset.selectDay);if(r?.locked||!rule||rule.mode==='closed')return;selected.has(b.dataset.selectDay)?selected.delete(b.dataset.selectDay):selected.add(b.dataset.selectDay);dirty=true;renderStudent();return;}
 if(b.dataset.markStudent){openMark(b.dataset.markStudent,b.dataset.markDay);return;}
 if(b.dataset.studentForm){formStudent=b.dataset.studentForm;tab='forms';render();return;}
 if(b.dataset.reset){resetTarget=b.dataset.reset;$('resetTitle').textContent=`${resetTarget} ${studentFor(resetTarget).full_name||''}`;$('resetResult').classList.add('hidden');$('resetConfirm').classList.remove('hidden');$('resetDialog').showModal();return;}
 switch(b.dataset.action){
  case 'refresh':await refresh(true);break;
  case 'csv':downloadCsv();break;
  case 'select-possible':data.days.filter(d=>d.mode==='experience'&&!record(data.me.id,d.day)?.locked).forEach(d=>selected.add(d.day));dirty=true;renderStudent();break;
  case 'clear-selection':selected=new Set([...selected].filter(d=>record(data.me.id,d)?.locked));dirty=true;renderStudent();break;
  case 'save-selection':await saveSelection();break;
  case 'save-form':await saveSelection(true);break;
 }
});
$('view').addEventListener('input',e=>{if(e.target.id==='studentName'||e.target.id==='formName'){draftName=e.target.value;dirty=true;if(e.target.id==='formName')postForm();}});
$('view').addEventListener('change',e=>{if(e.target.id==='teacherDate'){teacherDay=e.target.value;renderOverview();}if(e.target.id==='monthFilter'){monthFilter=e.target.value;renderOverview();}if(e.target.id==='formStudent'){formStudent=e.target.value;renderForms();}});
window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==$('formsFrame')?.contentWindow||e.data?.type!=='attendance306:payload')return;draft=e.data.payload||{};dirty=true;});
$('loginTabs').addEventListener('click',e=>{const b=e.target.closest('[data-role]');if(!b)return;document.querySelectorAll('#loginTabs button').forEach(x=>x.classList.toggle('active',x===b));const isTeacher=b.dataset.role==='teacher';$('loginId').readOnly=isTeacher;$('loginId').inputMode=isTeacher?'text':'numeric';$('loginId').value=isTeacher?'teacher':'';$('loginId').previousSibling.textContent=isTeacher?'교사 아이디':'학번';$('loginHelp').textContent=isTeacher?'교사 접속코드를 입력하세요.':'학생의 초기 접속코드는 학번과 같습니다. 로그인 후 ‘접속코드 변경’에서 바꿀 수 있습니다.';});
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').classList.add('hidden');$('loginButton').disabled=true;$('loginButton').textContent='로그인 중…';try{const r=await api('login',{id:$('loginId').value.trim(),password:$('loginPassword').value});token=r.token;sessionStorage.setItem('attendance306.session',token);$('loginPassword').value='';enterApp(r);}catch(err){$('loginError').textContent=err.message;$('loginError').classList.remove('hidden');}finally{$('loginButton').disabled=false;$('loginButton').textContent='로그인';}});
$('logoutButton').addEventListener('click',async()=>{try{await api('logout');}catch{}exitLogin();});
$('passwordButton').addEventListener('click',()=>{$('passwordForm').reset();$('passwordError').classList.add('hidden');$('passwordDialog').showModal();});
$('passwordForm').addEventListener('submit',async e=>{e.preventDefault();$('passwordError').classList.add('hidden');if($('newPassword').value!==$('newPassword2').value){$('passwordError').textContent='새 접속코드가 서로 다릅니다.';$('passwordError').classList.remove('hidden');return;}try{await api('change-password',{oldPassword:$('oldPassword').value,newPassword:$('newPassword').value});$('passwordDialog').close();exitLogin();toast('접속코드가 변경되었습니다. 다시 로그인해 주세요.');}catch(err){$('passwordError').textContent=err.message;$('passwordError').classList.remove('hidden');}});
$('markForm').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;const button=$('markForm').querySelector('button.primary');button.disabled=true;try{data=await api('teacher-mark',{studentId:$('markStudent').value,day:$('markDay').value,status:$('markStatus').value,locked:$('markLocked').checked});$('markDialog').close();render();toast('출결을 수정했습니다.');}catch(err){$('markDialog').close();showError(err.message);}finally{busy=false;button.disabled=false;}});
$('confirmSave').addEventListener('click',()=>{$('confirmDialog').close();const run=pendingSave;pendingSave=null;run?.();});
$('resetConfirm').addEventListener('click',async()=>{const b=$('resetConfirm');b.disabled=true;try{const r=await api('reset-password',{studentId:resetTarget});$('resetResult').innerHTML=`<p>접속코드를 해당 학생의 학번으로 초기화했습니다.</p><div class="code-box">${esc(r.password)}</div>`;$('resetResult').classList.remove('hidden');b.classList.add('hidden');}catch(e){$('resetDialog').close();showError(e.message);}finally{b.disabled=false;}});
setInterval(()=>{if(token&&teacher()&&tab!=='forms'&&!document.querySelector('dialog[open]')&&!busy)refresh();},15000);
if(token){api('state').then(enterApp).catch(e=>{exitLogin();$('loginError').textContent=e.message;$('loginError').classList.remove('hidden');});}
