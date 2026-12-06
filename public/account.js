import {cleanState} from './schema.mjs';

const $ = id => document.getElementById(id);
const dialog=$('accountDialog'), content=$('dialogContent');
let user=null, state=cleanState({}), version=0, dirty=false, generation=0, timer, inflight=null, conflicted=false, expired=false, toastTimer;
let storageAvailable=true;
function readLocal(key) {try{return JSON.parse(localStorage.getItem(key)||'null');}catch{return null;}}
function writeLocal(key,value) {try{localStorage.setItem(key,JSON.stringify(value));}catch{storageAvailable=false;}}
const draftKey=()=>`hsk3-account-v1:${user?.id||'guest'}`;
function persist() {writeLocal(draftKey(),{state,version,dirty});}
function status(message,warning=false) {
  $('syncStatus').textContent=message;$('syncStatus').classList.toggle('warning',warning);
  $('gameSync').textContent=message;$('gameSync').classList.toggle('warning',warning);
}
function showToast(message) {$('toast').textContent=message;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),4500);}
window.showToast=showToast;
function displayStatus() {
  if(!storageAvailable)status('本机存储不可用，请保持联网 / บันทึกในเครื่องไม่ได้ กรุณาเชื่อมต่ออินเทอร์เน็ต',true);
  else if(!user)status('游客 · 本机保存 / ผู้เยี่ยมชม');
  else if(expired)status('登录已过期，请重新登录 / เข้าสู่ระบบใหม่',true);
  else if(conflicted)status('进度冲突，点击账号处理 / ข้อมูลขัดแย้ง',true);
  else if(dirty)status('等待同步 / รอซิงค์',true);
  else status('✓ 进度已同步 / ซิงค์แล้ว');
}
window.ProgressStore={
  read:()=>structuredClone(state),
  write:next=>{state=cleanState(next);generation++;dirty=true;persist();displayStatus();clearTimeout(timer);timer=setTimeout(flush,700);}
};
async function api(path,options={}) {
  const response=await fetch(path,{credentials:'same-origin',...options,headers:{'Content-Type':'application/json',...options.headers}}).catch(()=>{
    const error=new Error('网络连接失败，请检查网络后重试 / ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');error.code='NETWORK';throw error;
  });
  let result;
  try{result=JSON.parse(await response.text());}catch{
    const error=new Error('服务繁忙，请稍等片刻后重试 / ระบบไม่ว่าง กรุณาลองใหม่อีกครั้ง');error.status=response.status;error.code='BUSY';throw error;
  }
  if(!response.ok){const error=new Error(result.error||'无法连接服务器 / เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');error.code=result.code;error.status=response.status;throw error;}
  return result;
}
async function flush() {
  if(inflight)return inflight;
  if(!user||user.mustChangePassword||!dirty||conflicted||expired)return;
  const snapshot=structuredClone(state),currentGeneration=generation;
  status('正在同步… / กำลังซิงค์');
  inflight=(async()=>{
    try {
      const result=await api('/api/progress',{method:'PUT',body:JSON.stringify({state:snapshot,version})});
      version=result.version;dirty=generation!==currentGeneration;persist();displayStatus();
    }catch(error){
      if(error.code==='CONFLICT'){conflicted=true;displayStatus();showToast('其他设备有新进度，点击账号选择保留记录 / มีข้อมูลใหม่จากอุปกรณ์อื่น');}
      else if(error.code==='PASSWORD_CHANGE_REQUIRED'){user.mustChangePassword=true;changePasswordScreen();}
      else if(error.status===401){expired=true;displayStatus();}
      else status('未同步 · 将自动重试 / ยังไม่ซิงค์ ระบบจะลองใหม่อัตโนมัติ',true);
    }finally {inflight=null;if(dirty&&!conflicted&&!expired)timer=setTimeout(flush,8000);}
  })();
  return inflight;
}
function openDialog(html) {content.innerHTML=html;$('closeDialog').hidden=!!user?.mustChangePassword;if(!dialog.open)dialog.showModal();}
function closeDialog() {if(!user?.mustChangePassword)dialog.close();}
$('closeDialog').addEventListener('click',closeDialog);
dialog.addEventListener('cancel',event=>{if(user?.mustChangePassword)event.preventDefault();});
dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)closeDialog();}});
function resetPage() {window.speechSynthesis?.cancel();game=null;$('gamePage').classList.add('hidden');$('app').classList.remove('hidden');showPage('home');}
const hasActivity = s => s && (s.xp>0||s.answered>0||Object.keys(s.resume||{}).length||Object.keys(s.srs||{}).length);
function guestDraft() {return readLocal('hsk3-account-v1:guest')?.state || readLocal('hsk3_adventure_v4');}
async function activate(nextUser) {
  clearTimeout(timer);if(inflight)await inflight;
  const remote=await api('/api/progress');
  user=nextUser;version=remote.version;state=cleanState(remote.state||{});dirty=false;conflicted=false;expired=false;generation++;
  const draft=readLocal(draftKey());
  if(draft?.dirty){state=cleanState(draft.state);dirty=true;conflicted=draft.version!==version;}
  persist();updateAccountUI();resetPage();displayStatus();
  if(dirty&&!conflicted)await flush();
  return {offerGuest:!remote.state&&!draft?.dirty&&hasActivity(guestDraft())};
}
function updateAccountUI() {
  leaderboardRequest++;
  $('leaderboardPage').replaceChildren();
  $('accountButton').textContent=user?`${user.displayName} ▾`:'登录 / เข้าสู่ระบบ';
  $('storageNote').textContent=user?'账号进度自动同步；切换设备前请确认显示“进度已同步”。 / ตรวจสอบว่าซิงค์แล้วก่อนเปลี่ยนอุปกรณ์':'游客进度保存在本机；登录后可同步至账号。 / เข้าสู่ระบบเพื่อบันทึกความคืบหน้า';
}
function offerGuestImport() {
  openDialog('<h2>带上你已学的内容</h2><p lang="th">นำความคืบหน้าจากโหมดผู้เยี่ยมชมมาใช้กับบัญชีนี้ไหม?</p><p>检测到本机游客记录。可以导入到这个新账号。<br>พบข้อมูลการเรียนแบบผู้เยี่ยมชมในเครื่อง สามารถนำเข้าบัญชีนี้ได้</p><button class="btn wide" id="importGuest">导入本机记录 / นำเข้าข้อมูล</button><button class="text-button wide" id="skipImport">从头开始 / เริ่มใหม่</button>');
  $('importGuest').onclick=async()=>{ProgressStore.write(guestDraft());resetPage();await flush();closeDialog();};
  $('skipImport').onclick=closeDialog;
}
function recoveryScreen(code,offerGuest=false) {
  openDialog('<div class="dialog-icon">🔑</div><h2>请保存你的恢复码</h2><p lang="th">บันทึกรหัสกู้คืนบัญชีของคุณ</p><p>忘记密码时，用账号和此恢复码重设密码。恢复码只显示这一次；请保存到安全的地方。<br>หากลืมรหัสผ่าน ใช้ชื่อผู้ใช้และรหัสกู้คืนนี้ตั้งรหัสผ่านใหม่ รหัสนี้แสดงครั้งเดียว โปรดเก็บไว้ในที่ปลอดภัย</p><code class="recovery-code" id="recoveryCode"></code><p class="muted tiny">此网站不收集邮箱；恢复码丢失且忘记密码后，无法自行找回账号。<br>หากลืมรหัสผ่านและทำรหัสกู้คืนหาย จะกู้คืนบัญชีด้วยตนเองไม่ได้</p><button id="downloadRecovery" class="btn ghost wide">下载恢复码 / ดาวน์โหลด</button><button id="savedRecovery" class="btn wide">我已保存 / บันทึกแล้ว</button>');
  $('recoveryCode').textContent=code;
  $('downloadRecovery').onclick=()=>download(`HSK3 账号 / ชื่อผู้ใช้: ${user.username}\n恢复码 / รหัสกู้คืน: ${code}\n网址 / เว็บไซต์: ${location.origin}\n请妥善保存，不要分享给他人。 / โปรดเก็บไว้ในที่ปลอดภัยและอย่าเปิดเผยให้ผู้อื่น`,'hsk3-recovery.txt','text/plain');
  $('savedRecovery').onclick=()=>{closeDialog();if(offerGuest)offerGuestImport();};
}
function authScreen(mode='login') {
  const recovering=mode==='recover';
  mode=recovering?'recover':'login';
  openDialog(`<div class="dialog-icon">汉</div><h2>${recovering?'找回账号':'学号登录'}</h2><p lang="th">${recovering?'กู้คืนบัญชีด้วยรหัสกู้คืน':'เข้าสู่ระบบด้วยรหัสนักศึกษา'}</p>
    <form id="authForm">
    <label for="username">学号或账号 / รหัสนักศึกษาหรือชื่อผู้ใช้</label><input id="username" name="username" minlength="3" maxlength="24" pattern="[A-Za-z0-9_]{3,24}" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="请输入学号或账号 / รหัสนักศึกษาหรือชื่อผู้ใช้" required>
    ${recovering?'<label for="recoveryInput">恢复码 / รหัสกู้คืน</label><input id="recoveryInput" name="recoveryCode" maxlength="100" autocomplete="off" required>':''}
    <label for="password">${recovering?'新密码 / รหัสผ่านใหม่':'密码 / รหัสผ่าน'}</label><div class="password-field"><input id="password" name="password" type="password" minlength="${recovering?8:1}" maxlength="128" autocomplete="${recovering?'new-password':'current-password'}" required><button type="button" id="togglePassword" aria-label="显示密码 / แสดงรหัสผ่าน">显示 / แสดง</button></div>
    ${recovering?'<label for="confirmPassword">确认密码 / ยืนยันรหัสผ่าน</label><input id="confirmPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required>':''}
    <div id="authError" class="form-error" role="alert"></div><button type="submit" class="btn wide" id="submitAuth">${recovering?'重设密码 / ตั้งรหัสผ่านใหม่':'登录 / เข้าสู่ระบบ'} →</button>
    </form>
    <div class="auth-links">${recovering?'<button class="text-button" id="switchAuth">返回登录 / เข้าสู่ระบบ</button>':'<button class="text-button" id="recoverAuth">忘记密码 / ลืมรหัสผ่าน</button>'}</div><p class="muted tiny">${recovering?'没有恢复码？请联系老师处理。 / หากไม่มีรหัสกู้คืน กรุณาติดต่อครู':'账号已由老师创建，初始密码与学号相同。首次登录请修改密码。<br>ครูสร้างบัญชีให้แล้ว รหัสผ่านเริ่มต้นคือรหัสนักศึกษา กรุณาเปลี่ยนเมื่อเข้าสู่ระบบครั้งแรก'}</p>`);
  if($('switchAuth'))$('switchAuth').onclick=()=>authScreen();
  if($('recoverAuth'))$('recoverAuth').onclick=()=>authScreen('recover');
  $('togglePassword').onclick=()=>{const input=$('password');input.type=input.type==='password'?'text':'password';$('togglePassword').textContent=input.type==='password'?'显示 / แสดง':'隐藏 / ซ่อน';};
  $('authForm').onsubmit=async event=>{
    event.preventDefault();const button=$('submitAuth'),error=$('authError');
    if($('confirmPassword')&&$('confirmPassword').value!==$('password').value){error.textContent='两次密码不一致 / รหัสผ่านไม่ตรงกัน';return;}
    const data=Object.fromEntries(new FormData(event.target));button.disabled=true;error.textContent='';
    try {
      await flush();
      const result=await api(`/api/auth/${mode}`,{method:'POST',body:JSON.stringify(data)});
      const {offerGuest}=await activate(result.user);
      if(result.user.mustChangePassword)changePasswordScreen(offerGuest);
      else if(result.recoveryCode)recoveryScreen(result.recoveryCode,offerGuest);else{closeDialog();if(conflicted)await conflictScreen();else if(offerGuest)offerGuestImport();}
    }catch(e){error.textContent=e.message;button.disabled=false;}
  };
}
function changePasswordScreen(offerGuest=false) {
  openDialog(`<h2>${user.mustChangePassword?'首次登录，请修改密码':'修改密码'}</h2><p lang="th">${user.mustChangePassword?'กรุณาเปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบครั้งแรก':'เปลี่ยนรหัสผ่าน'}</p><p class="muted">新密码至少 8 个字符，不能与学号或当前密码相同。<br>รหัสผ่านใหม่อย่างน้อย 8 ตัว และต่างจากรหัสนักศึกษาและรหัสผ่านเดิม</p><form id="changePasswordForm"><label for="currentPassword">当前密码 / รหัสผ่านเดิม</label><input id="currentPassword" name="currentPassword" type="password" autocomplete="current-password" maxlength="128" required><label for="newPassword">新密码 / รหัสผ่านใหม่</label><input id="newPassword" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><label for="confirmNewPassword">确认新密码 / ยืนยันรหัสผ่านใหม่</label><input id="confirmNewPassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><div id="changeError" class="form-error" role="alert"></div><button class="btn wide" id="submitChange" type="submit">保存新密码 / บันทึกรหัสผ่านใหม่</button></form><button class="text-button wide" id="cancelChange">${user.mustChangePassword?'退出登录 / ออกจากระบบ':'返回账号 / กลับ'}</button>`);
  $('cancelChange').onclick=()=>user.mustChangePassword?logoutAccount():accountScreen();
  $('changePasswordForm').onsubmit=async event=>{
    event.preventDefault();const error=$('changeError'),button=$('submitChange');
    if($('newPassword').value!==$('confirmNewPassword').value){error.textContent='两次密码不一致 / รหัสผ่านไม่ตรงกัน';return;}
    button.disabled=true;error.textContent='';
    try{
      await flush();
      const result=await api('/api/auth/change-password',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.target)))});
      await activate(result.user);recoveryScreen(result.recoveryCode,offerGuest);showToast('密码已修改 / เปลี่ยนรหัสผ่านแล้ว');
    }catch(e){error.textContent=e.message;button.disabled=false;}
  };
}
async function conflictScreen() {
  try {
    const remote=await api('/api/progress');
    openDialog('<h2>选择保留哪份进度</h2><p lang="th">เลือกความคืบหน้าที่ต้องการเก็บไว้</p><p>这个账号在其他设备有新记录。为避免相互覆盖，请选择一份继续。<br>บัญชีนี้มีข้อมูลใหม่จากอุปกรณ์อื่น โปรดเลือกข้อมูลที่ต้องการใช้ต่อเพื่อป้องกันการเขียนทับ</p><div id="conflictSummary" class="notice"></div><button id="useCloud" class="btn wide">使用云端进度 / ใช้ข้อมูลออนไลน์</button><button id="useLocal" class="btn ghost wide">保留本机进度并覆盖云端 / ใช้ข้อมูลเครื่องนี้เขียนทับข้อมูลออนไลน์</button><button id="exportConflict" class="text-button wide">先导出本机备份 / ส่งออกข้อมูลก่อน</button>');
    $('conflictSummary').textContent=`本机 / เครื่องนี้: ${state.xp} XP · 云端 / ออนไลน์: ${remote.state?.xp||0} XP · 云端更新 / อัปเดตออนไลน์: ${remote.updatedAt?new Date(remote.updatedAt).toLocaleString('th-TH'):'尚无记录 / ยังไม่มีข้อมูล'}`;
    $('useCloud').onclick=()=>{state=cleanState(remote.state);version=remote.version;dirty=false;conflicted=false;generation++;persist();resetPage();displayStatus();closeDialog();};
    $('useLocal').onclick=async()=>{version=remote.version;conflicted=false;dirty=true;persist();closeDialog();await flush();};
    $('exportConflict').onclick=exportProgress;
  }catch(e){showToast(e.message);}
}
function accountScreen() {
  if(user?.mustChangePassword&&!expired){changePasswordScreen();return;}
  if(conflicted){conflictScreen();return;}
  if(!user||expired){authScreen();return;}
  openDialog('<h2>我的学习账号</h2><p lang="th">บัญชีการเรียนของฉัน</p><div class="profile-name" id="profileName"></div><p class="muted" id="profileUsername"></p><button class="btn wide" id="syncNow">立即同步 / ซิงค์ตอนนี้</button><button class="btn ghost wide" id="profileExport">导出学习记录 / ส่งออกข้อมูล</button><button class="btn ghost wide" id="changePassword">修改密码 / เปลี่ยนรหัสผ่าน</button><button class="text-button wide" id="logout">退出登录 / ออกจากระบบ</button><p class="muted tiny">在共用设备上，学习结束后请退出账号。<br>หากใช้เครื่องร่วมกับผู้อื่น โปรดออกจากระบบเมื่อเรียนเสร็จ</p>');
  $('profileName').textContent=user.displayName;$('profileUsername').textContent=`账号 / ชื่อผู้ใช้: ${user.username}`;
  $('syncNow').onclick=async()=>{await flush();if(conflicted)await conflictScreen();else showToast(dirty?'尚未同步，请检查网络 / ยังไม่ซิงค์ กรุณาตรวจสอบอินเทอร์เน็ต':'已同步 / ซิงค์แล้ว');};
  $('profileExport').onclick=exportProgress;
  $('changePassword').onclick=()=>changePasswordScreen();
  $('logout').onclick=logoutAccount;
}
async function logoutAccount(){
    try {
      await flush();
      if(dirty&&!confirm('部分记录尚未同步，已暂存在此设备。仍要退出吗？ / มีข้อมูลที่ยังไม่ซิงค์ ต้องการออกจากระบบไหม?'))return;
      await api('/api/auth/logout',{method:'POST',body:'{}'});
      user=null;state=cleanState(guestDraft()||{});version=0;dirty=false;conflicted=false;expired=false;generation++;clearTimeout(timer);persist();closeDialog();updateAccountUI();resetPage();displayStatus();
    }catch(e){showToast(e.message);}
}
$('accountButton').onclick=accountScreen;
let leaderboardRequest=0;
window.renderLeaderboard=async()=>{
  const box=$('leaderboardPage'),requestId=++leaderboardRequest;
  box.innerHTML='<div class="sectionHead"><div><h2>进度排行榜 <small lang="th">อันดับความคืบหน้า</small></h2><small>前 10 名 / 10 อันดับแรก</small></div><button class="btn ghost tiny" id="refreshLeaderboard">刷新 / รีเฟรช</button></div><div class="notice leaderboard-rules">正确率达到 60% 才算通关。先比通关数，通关数相同再比通关关卡的平均正确率，每关采用历史最高成绩。成绩完全相同则并列，最多展示 10 人。<br><span lang="th">ผ่านด่านเมื่อได้อย่างน้อย 60% เรียงตามจำนวนด่านที่ผ่าน หากเท่ากันจะเรียงตามความถูกต้องเฉลี่ยของด่านที่ผ่าน โดยใช้คะแนนสูงสุดของแต่ละด่าน หากเท่ากันทั้งสองอย่างจะได้อันดับร่วมกัน แสดงไม่เกิน 10 คน</span></div><div id="leaderboardContent" aria-live="polite"></div>';
  $('refreshLeaderboard').onclick=()=>window.renderLeaderboard();
  const body=$('leaderboardContent');
  if(!user||expired){
    body.innerHTML='<div class="empty">登录后查看班级排行榜<br>เข้าสู่ระบบเพื่อดูอันดับของชั้นเรียน<br><button class="btn" id="leaderboardLogin">登录 / เข้าสู่ระบบ</button></div>';
    $('leaderboardLogin').onclick=accountScreen;return;
  }
  if(user.mustChangePassword){changePasswordScreen();return;}
  const viewer=user.id,button=$('refreshLeaderboard');button.disabled=true;
  body.innerHTML='<div class="empty">正在读取已同步的进度…<br>กำลังโหลดความคืบหน้าที่ซิงค์แล้ว…</div>';
  try{
    await flush();
    const result=await api('/api/leaderboard',{cache:'no-store'});
    if(requestId!==leaderboardRequest||user?.id!==viewer||expired)return;
    const note=dirty||conflicted?'<div class="notice">你的本机进度尚未同步，当前按已保存的云端进度排名。<br>ข้อมูลในเครื่องยังไม่ซิงค์ อันดับนี้ใช้ความคืบหน้าที่บันทึกออนไลน์แล้ว</div>':'';
    const entries=result.entries;
    body.innerHTML=note+(entries.length?`<div class="leaderboard-table-wrap"><table class="leaderboard-table"><caption class="sr-only">学生进度前十名 / นักศึกษา 10 อันดับแรก</caption><thead><tr><th scope="col">排名<br>อันดับ</th><th scope="col">姓名 / ชื่อ<br>学号 / รหัสนักศึกษา</th><th scope="col">学习进度<br>ความคืบหน้า</th><th scope="col">通关平均正确率<br>ความถูกต้องเฉลี่ยของด่านที่ผ่าน</th></tr></thead><tbody>${entries.map(e=>`<tr${e.isMe?' class="leaderboard-me"':''}><td class="leaderboard-rank">${e.rank}</td><td class="leaderboard-student"><strong>${esc(e.name)}</strong>${e.isMe?'<span class="leaderboard-you">你 / คุณ</span>':''}<span class="leaderboard-code">${esc(e.studentId)}</span></td><td class="leaderboard-progress"><span>${e.passedStages} / ${result.totalStages} 关 / ด่าน</span><meter min="0" max="${result.totalStages}" value="${e.passedStages}" aria-label="已通关关卡 / จำนวนด่านที่ผ่าน"></meter><small>${e.progressPercent}%</small></td><td class="leaderboard-accuracy"><span class="leaderboard-mobile-label">平均正确率 / ความถูกต้องเฉลี่ย</span><strong>${e.accuracy.toFixed(2)}%</strong></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">还没有学生通关。完成任意一关并同步后即可参与排名。<br>ยังไม่มีนักศึกษาผ่านด่าน ผ่านอย่างน้อยหนึ่งด่านแล้วซิงค์ข้อมูลเพื่อเริ่มจัดอันดับ</div>')+`<p class="muted tiny leaderboard-footnote">仅统计班级名单中的学生，不含测试账号；共 18 课、72 关，未完成的练习不计入。<br>นับเฉพาะนักศึกษาในรายชื่อชั้นเรียน ไม่รวมบัญชีทดสอบ มี 18 บท รวม 72 ด่าน ไม่นับแบบฝึกหัดที่ยังไม่จบ<br>读取时间 / โหลดเมื่อ: ${esc(new Date(result.updatedAt).toLocaleString('th-TH'))}</p>`;
  }catch(e){
    if(requestId!==leaderboardRequest||user?.id!==viewer)return;
    if(e.status===401){expired=true;displayStatus();}
    body.replaceChildren();const message=document.createElement('p');message.className='empty';message.textContent=e.message;body.appendChild(message);
  }finally{if(requestId===leaderboardRequest)button.disabled=false;}
};
function download(text,name,type='application/json') {
  const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportProgress() {download(JSON.stringify({format:'hsk3-progress-v1',exportedAt:new Date().toISOString(),state},null,2),`hsk3-progress-${new Date().toISOString().slice(0,10)}.json`);}
$('exportButton').onclick=exportProgress;
$('helpButton').onclick=()=>openDialog('<h2>每天一点，慢慢掌握</h2><p lang="th">เรียนวันละนิด แล้วจะค่อย ๆ เก่งขึ้น</p><ol class="help-list"><li>选择一课，从单词关开始。<br><span lang="th">เลือกบทเรียน แล้วเริ่มด่านคำศัพท์</span></li><li>正确率达到 60%，解锁下一关。<br><span lang="th">ตอบถูก 60% เพื่อปลดล็อกด่านถัดไป</span></li><li>每天回到“每日复习”，巩固已学单词。<br><span lang="th">กลับมาทบทวนคำศัพท์ทุกวัน</span></li></ol><p>听力需要设备支持中文语音；如未出声，请先点击播放并检查设备音量。<br><span lang="th">การฟังต้องใช้เสียงภาษาจีนที่อุปกรณ์รองรับ</span></p><p>用学号和初始密码（学号）登录，首次登录修改密码并保存恢复码。以后可在账号菜单修改密码；忘记密码且没有恢复码时请联系老师。<br>ใช้รหัสนักศึกษาเข้าสู่ระบบ เปลี่ยนรหัสผ่านและเก็บรหัสกู้คืน หากลืมรหัสผ่านและไม่มีรหัสกู้คืน กรุณาติดต่อครู</p>');
window.refreshLearningUI=()=>{
  const resumes=Object.values(state.resume).find(r=>r.i<r.qs.length);
  const next=LESSONS.find(l=>STAGES.some(st=>(state.lessons[l.id]?.[st.id]?.best||0)<60));
  const button=$('continueButton');
  button.textContent=resumes?`继续第 ${resumes.lid} 课 / เรียนต่อบทที่ ${resumes.lid} →`:'开始学习 / เริ่มเรียน →';
  button.onclick=()=>{if(resumes)startStage(resumes.lid,resumes.stage);else{const lesson=next||LESSONS[0];const stage=STAGES.find(st=>(state.lessons[lesson.id]?.[st.id]?.best||0)<60)||STAGES[0];startStage(lesson.id,stage.id);}};
};
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flush();});
window.addEventListener('online',()=>{displayStatus();flush();});
window.addEventListener('offline',()=>{if(user)status('网络已断开 · 本机暂存 / ออฟไลน์',true);});
window.addEventListener('beforeunload',event=>{if(user&&dirty){event.preventDefault();event.returnValue='';}});
window.addEventListener('storage',event=>{if(event.key===draftKey()&&user){conflicted=true;displayStatus();showToast('另一个标签页更新了记录，请点击账号处理。 / มีการอัปเดตจากอีกแท็บ');}});

async function boot() {
  state=cleanState(guestDraft()||{});updateAccountUI();renderAll();
  try {
    const result=await api('/api/auth/me');const {offerGuest}=await activate(result.user);if(result.user.mustChangePassword)changePasswordScreen(offerGuest);
  }catch(e){if(e.status!==401)showToast('暂时无法连接账号服务，可先以游客身份学习。 / เชื่อมต่อบัญชีไม่ได้');}
  displayStatus();
}
await boot();
