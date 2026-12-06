import {seedAccount} from './seed-account.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync} from 'node:fs';
import {createApp} from '../server.mjs';

async function fixture(t,options={}) {
  const folder=mkdtempSync(join(tmpdir(),'hsk3-test-')),dbPath=join(folder,'students.sqlite');
  let app=createApp({dbPath,...options});
  async function listen(){app.server.listen(0,'127.0.0.1');await once(app.server,'listening');}
  await listen();
  t.after(async()=>{app.server.closeAllConnections();await new Promise(r=>app.server.close(r));app.db.close();rmSync(folder,{recursive:true,force:true});});
  return {
    get db(){return app.db;},dbPath,async provision(data,options={}){const seeded=await seedAccount(app.db,data);const response=await this.request('/api/auth/login',{method:'POST',data,...options});response.body.recoveryCode=seeded.recoveryCode;return response;},
    async request(path,{method='GET',data,cookie,origin,...extra}={}) {
      const base=`http://127.0.0.1:${app.server.address().port}`;
      const response=await fetch(base+path,{method,headers:{Origin:origin??base,...(data!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...extra.headers},body:data!==undefined?JSON.stringify(data):undefined});
      return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers};
    },
    async restart(){app.server.closeAllConnections();await new Promise(r=>app.server.close(r));app.db.close();app=createApp({dbPath,...options});await listen();}
  };
}
const registration={username:'mali_01',displayName:'มะลิ',password:'a-strong-test-password'};

test('local server: initial student password changes without losing progress',async t=>{
  const f=await fixture(t),initial=await f.provision({username:'0001234567',password:'0001234567',mustChangePassword:true});
  assert.equal(initial.body.user.mustChangePassword,true);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:initial.cookie,data:{version:0,state:{xp:30}}})).status,403);
  const changed=await f.request('/api/auth/change-password',{method:'POST',cookie:initial.cookie,data:{currentPassword:'0001234567',password:'a-new-student-password'}});
  assert.equal(changed.status,200);assert.equal(changed.body.user.mustChangePassword,false);
  assert.equal((await f.request('/api/auth/me',{cookie:initial.cookie})).status,401);
  await f.request('/api/progress',{method:'PUT',cookie:changed.cookie,data:{version:0,state:{xp:30}}});
  await f.restart();
  assert.equal((await f.request('/api/progress',{cookie:changed.cookie})).body.state.xp,30);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:{username:'0001234567',password:'0001234567'}})).status,401);
});

test('teacher provision, closed registration, login, durable sessions and logout',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/progress')).status,401);
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:{...registration,username:'bad name'}})).status,403);
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:{...registration,password:'short'}})).status,403);
  const registered=await f.provision(registration);
  assert.equal(registered.status,200);assert.equal(registered.body.user.displayName,'มะลิ');assert.match(registered.body.recoveryCode,/^[A-F0-9-]{35}$/);
  assert.match(registered.headers.get('set-cookie'),/HttpOnly; SameSite=Lax/);
  const stored=f.db.prepare('SELECT * FROM users').get();
  assert.notEqual(stored.password_hash,registration.password);assert.equal(stored.password_hash.length,128);
  assert.notEqual(stored.recovery_hash,registered.body.recoveryCode);
  assert.equal(f.db.prepare('SELECT token_hash FROM sessions').get().token_hash.length,64);
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:registration})).status,403);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:{...registration,password:'wrong-password'}})).status,401);
  const login=await f.request('/api/auth/login',{method:'POST',data:{...registration,username:'MALI_01'}});
  assert.equal(login.status,200);
  await f.restart();
  assert.equal((await f.request('/api/auth/me',{cookie:login.cookie})).body.user.username,'mali_01');
  await f.request('/api/auth/logout',{method:'POST',cookie:login.cookie,data:{}});
  assert.equal((await f.request('/api/auth/me',{cookie:login.cookie})).status,401);
});

test('progress isolates users, survives restart and refuses stale overwrites',async t=>{
  const f=await fixture(t);
  const a=await f.provision(registration);
  const b=await f.provision({...registration,username:'student_b'});
  assert.equal((await f.request('/api/progress',{cookie:a.cookie})).body.state,null);
  const saved=await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:0,state:{xp:120,settings:{meaning:'th'},srs:{'1:以为':{interval:3,reps:2,due:'2026-10-26'}},extra:'discard'}}});
  assert.equal(saved.status,200);assert.equal(saved.body.version,1);
  const conflict=await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:0,state:{xp:500}}});
  assert.equal(conflict.status,409);assert.equal(conflict.body.code,'CONFLICT');
  assert.equal((await f.request('/api/progress',{cookie:b.cookie})).body.state,null);
  await f.restart();
  const loaded=(await f.request('/api/progress',{cookie:a.cookie})).body;
  assert.equal(loaded.state.xp,120);assert.equal(loaded.state.srs['1:以为'].interval,3);assert.equal(loaded.state.extra,undefined);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:-1,state:{}}})).status,400);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:1,state:{xp:-10,lessons:{'1':{word:{best:999,stars:999}}}}}})).status,200);
  const cleaned=(await f.request('/api/progress',{cookie:a.cookie})).body.state;
  assert.equal(cleaned.xp,0);assert.equal(cleaned.lessons['1'].word.stars,3);assert.equal(cleaned.lessons['1'].word.best,100);
});

test('recovery codes rotate, old sessions and old passwords are invalidated',async t=>{
  const f=await fixture(t),a=await f.provision(registration);
  assert.equal((await f.request('/api/auth/recover',{method:'POST',data:{...registration,recoveryCode:'bad'}})).status,401);
  const recovered=await f.request('/api/auth/recover',{method:'POST',data:{username:registration.username,password:'brand-new-password',recoveryCode:a.body.recoveryCode}});
  assert.equal(recovered.status,200);assert.notEqual(recovered.body.recoveryCode,a.body.recoveryCode);
  assert.equal((await f.request('/api/auth/me',{cookie:a.cookie})).status,401);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:registration})).status,401);
  assert.equal((await f.request('/api/auth/recover',{method:'POST',data:{...registration,recoveryCode:a.body.recoveryCode}})).status,401);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:{...registration,password:'brand-new-password'}})).status,200);
});

test('rejects cross-origin writes and persistent rate limit abuse',async t=>{
  const f=await fixture(t,{authLimit:2});
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:registration,origin:'https://foreign.example'})).status,403);
  await f.request('/api/auth/login',{method:'POST',data:registration});
  await f.request('/api/auth/login',{method:'POST',data:registration});
  await f.restart();
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:registration})).status,429);
});

test('production requires HTTPS and marks sessions secure',async t=>{
  assert.throws(()=>createApp({production:true}),/Production requires/);
  assert.throws(()=>createApp({production:true,publicOrigin:'http://example.com'}),/HTTPS/);
  const f=await fixture(t,{production:true,publicOrigin:'https://school.example'});
  const a=await f.provision(registration,{origin:'https://school.example'});
  assert.equal(a.status,200);assert.match(a.headers.get('set-cookie'),/; Secure/);
  assert.match(a.headers.get('strict-transport-security'),/31536000/);
});

test('online backup script creates an independent valid database',async t=>{
  const f=await fixture(t);
  await f.provision(registration);
  const folder=join(f.dbPath,'..'),destination=join(folder,'backup');
  const result=spawnSync(process.execPath,['scripts/backup.mjs',destination],{cwd:new URL('..',import.meta.url),env:{...process.env,DATA_DIR:folder},encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const copy=new DatabaseSync(join(destination,readdirSync(destination)[0]),{readOnly:true});
  try {assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(copy.prepare('SELECT username FROM users').get().username,registration.username);}finally{copy.close();}
});
