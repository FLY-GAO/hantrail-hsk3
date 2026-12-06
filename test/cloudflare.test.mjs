import {seedAccount} from './seed-account.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createWorker} from '../cloudflare/worker.mjs';

function fixture(t,options={}){
  const database=new DatabaseSync(':memory:');
  database.exec('PRAGMA foreign_keys=ON;'+['0001_students.sql','0002_teacher_accounts.sql','0003_student_leaderboard.sql'].map(name=>readFileSync(new URL('../cloudflare/migrations/'+name,import.meta.url),'utf8')).join('\n'));
  t.after(()=>database.close());
  const DB={prepare(sql){let values=[];return {
    bind(...args){values=args;return this;},
    async first(){return database.prepare(sql).get(...values)||null;},
    async all(){return {results:database.prepare(sql).all(...values)};},
    async run(){return {success:true,meta:database.prepare(sql).run(...values)};}
  };},async batch(queries){return Promise.all(queries.map(q=>q.run()));}};
  const worker=createWorker(options),env={DB};
  return {database,env,worker,async provision(data){const seeded=await seedAccount(database,data);const response=await this.request('/api/auth/login',{method:'POST',data});response.body.recoveryCode=seeded.recoveryCode;return response;},async request(path,{method='GET',data,cookie,origin='https://hsk3.test',ip='198.51.100.1'}={}){
    const response=await worker.fetch(new Request('https://hsk3.test'+path,{method,headers:{origin,'cf-connecting-ip':ip,...(data!==undefined?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:data!==undefined?JSON.stringify(data):undefined}),env);
    return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers};
  }};
}
const registration={username:'mali_01',displayName:'มะลิ',password:'test-password-2026'};

test('Cloudflare: first login requires password change; all previous sessions expire and progress survives',async t=>{
  const f=fixture(t),credentials={username:'00123',password:'00123',mustChangePassword:true};
  const initial=await f.provision(credentials),other=await f.request('/api/auth/login',{method:'POST',data:credentials});
  assert.equal(initial.status,200);assert.equal(initial.body.user.mustChangePassword,true);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:initial.cookie,data:{version:0,state:{xp:50}}})).body.code,'PASSWORD_CHANGE_REQUIRED');
  const change=data=>f.request('/api/auth/change-password',{method:'POST',cookie:initial.cookie,data});
  assert.equal((await f.request('/api/auth/change-password',{method:'POST',data:{currentPassword:'00123',password:'new-test-password'}})).status,401);
  assert.equal((await change({currentPassword:'wrong',password:'new-test-password'})).status,401);
  assert.equal((await change({currentPassword:'00123',password:'short'})).status,400);
  const changed=await change({currentPassword:'00123',password:'new-test-password'});
  assert.equal(changed.status,200);assert.equal(changed.body.user.mustChangePassword,false);
  assert.match(changed.body.recoveryCode,/^[A-F0-9-]{35}$/);
  assert.equal((await f.request('/api/auth/me',{cookie:other.cookie})).status,401);
  assert.equal((await f.request('/api/auth/me',{cookie:initial.cookie})).status,401);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:credentials})).status,401);
  const login=await f.request('/api/auth/login',{method:'POST',data:{username:'00123',password:'new-test-password'}});
  assert.equal(login.status,200);assert.equal(login.body.user.mustChangePassword,false);
  await f.request('/api/progress',{method:'PUT',cookie:login.cookie,data:{version:0,state:{xp:50}}});
  const second=await f.request('/api/auth/change-password',{method:'POST',cookie:login.cookie,data:{currentPassword:'new-test-password',password:'another-test-password'}});
  assert.equal(second.status,200);
  assert.equal((await f.request('/api/progress',{cookie:second.cookie})).body.state.xp,50);
  const recovered=await f.request('/api/auth/recover',{method:'POST',data:{username:'00123',password:'recovered-test-password',recoveryCode:second.body.recoveryCode}});
  assert.equal(recovered.status,200);assert.equal((await f.request('/api/progress',{cookie:recovered.cookie})).body.state.xp,50);
});

test('Cloudflare: racing password changes cannot overwrite the newer password',async t=>{
  const f=fixture(t),login=await f.provision({username:'6000000001',password:'initial-password'});
  const results=await Promise.all(['first-new-password','second-new-password'].map(password=>f.request('/api/auth/change-password',{method:'POST',cookie:login.cookie,data:{currentPassword:'initial-password',password}})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results.findIndex(r=>r.status===200);
  const current=await f.request('/api/auth/login',{method:'POST',data:{username:'6000000001',password:['first-new-password','second-new-password'][winner]}});
  assert.equal(current.status,200);
});

test('Student import: rerun preserves existing password and learning progress',async t=>{
  const f=fixture(t),login=await f.provision({username:'0001234567',password:'already-changed-password'});
  await f.request('/api/progress',{method:'PUT',cookie:login.cookie,data:{version:0,state:{xp:120}}});
  const old=f.database.prepare('SELECT * FROM users').get();
  await seedAccount(f.database,{username:'0001234567',password:'0001234567',mustChangePassword:true});
  const after=f.database.prepare('SELECT * FROM users').get();
  assert.equal(after.id,old.id);assert.equal(after.password_hash,old.password_hash);assert.equal(after.must_change_password,0);
  assert.equal((await f.request('/api/progress',{cookie:login.cookie})).body.state.xp,120);
});

test('Cloudflare: teacher accounts, closed registration, login/recovery and versioned sessions',async t=>{
  const f=fixture(t);
  const a=await f.provision(registration);
  assert.equal(a.status,200);assert.match(a.headers.get('set-cookie'),/^__Host-hsk_session=.*; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
  assert.equal(f.database.prepare('SELECT password_hash FROM users').get().password_hash.length,128);
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:registration})).status,403);
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:{...registration,password:'wrong-password'}})).status,401);
  const b=await f.request('/api/auth/login',{method:'POST',data:registration});assert.equal(b.status,200);
  const recovered=await f.request('/api/auth/recover',{method:'POST',data:{username:registration.username,password:'new-test-password',recoveryCode:a.body.recoveryCode}});
  assert.equal(recovered.status,200);assert.notEqual(recovered.body.recoveryCode,a.body.recoveryCode);
  assert.equal((await f.request('/api/auth/me',{cookie:b.cookie})).status,401);
  assert.equal((await f.request('/api/auth/recover',{method:'POST',data:{...registration,recoveryCode:a.body.recoveryCode}})).status,401);
  await f.request('/api/auth/logout',{method:'POST',cookie:recovered.cookie,data:{}});
  assert.equal((await f.request('/api/auth/me',{cookie:recovered.cookie})).status,401);
});
test('Cloudflare: D1 progress is isolated, validated and refuses racing saves',async t=>{
  const f=fixture(t),a=await f.provision(registration);
  const b=await f.provision({...registration,username:'student_b'});
  assert.equal((await f.request('/api/progress')).status,401);
  const first=await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:0,state:{xp:100,settings:{meaning:'th'}}}});assert.equal(first.status,200);
  const saves=await Promise.all([200,300].map(xp=>f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:1,state:{xp}}})));
  assert.deepEqual(saves.map(s=>s.status).sort(),[200,409]);
  const progress=(await f.request('/api/progress',{cookie:a.cookie})).body;
  assert.equal(progress.version,2);assert.ok([200,300].includes(progress.state.xp));
  assert.equal((await f.request('/api/progress',{cookie:b.cookie})).body.state,null);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:0,state:{xp:999}}})).status,409);
  assert.equal((await f.request('/api/progress',{method:'PUT',cookie:a.cookie,data:{version:9,state:{xp:999}}})).status,409);
});
test('Cloudflare: rejects cross-site writes and rate limits atomically',async t=>{
  const f=fixture(t,{authLimit:2});
  assert.equal((await f.request('/api/auth/register',{method:'POST',data:registration,origin:'https://foreign.test'})).status,403);
  await f.request('/api/auth/login',{method:'POST',data:registration});
  await f.request('/api/auth/login',{method:'POST',data:registration});
  assert.equal((await f.request('/api/auth/login',{method:'POST',data:registration})).status,429);
});
test('Cloudflare: 80 student accounts in one school network keep separate progress',async t=>{
  const f=fixture(t),started=performance.now();
  const students=await Promise.all(Array.from({length:80},(_,i)=>f.provision({...registration,username:`cohort_${i}`})));
  assert.ok(students.every(s=>s.status===200));
  const writes=await Promise.all(students.map((s,i)=>f.request('/api/progress',{method:'PUT',cookie:s.cookie,data:{version:0,state:{xp:i*10,answered:i}}})));
  assert.ok(writes.every(s=>s.status===200));
  const logins=await Promise.all(students.map((_,i)=>f.request('/api/auth/login',{method:'POST',data:{username:`cohort_${i}`,password:registration.password}})));
  assert.ok(logins.every(s=>s.status===200));
  const loaded=await Promise.all(logins.map(s=>f.request('/api/progress',{cookie:s.cookie})));
  assert.ok(loaded.every((s,i)=>s.status===200&&s.body.state.xp===i*10&&s.body.state.answered===i));
  t.diagnostic(`80-account local API simulation: ${Math.round(performance.now()-started)} ms. This does not measure Cloudflare Free CPU limits.`);
});
