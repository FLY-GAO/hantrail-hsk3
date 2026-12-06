import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {createApp} from '../server.mjs';
import {createWorker} from '../cloudflare/worker.mjs';
import {rosterSQL} from '../scripts/student-roster.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex');

async function fixture(t,backend){
  let db,request;
  if(backend==='Node'){
    const folder=mkdtempSync(join(tmpdir(),'hsk3-leaderboard-'));
    const app=createApp({dbPath:join(folder,'test.sqlite')});db=app.db;
    app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
    const origin=`http://127.0.0.1:${app.server.address().port}`;
    request=(path,options={})=>fetch(origin+path,{...options,headers:{Origin:origin,...options.headers}});
    t.after(async()=>{app.server.closeAllConnections();await new Promise(r=>app.server.close(r));db.close();rmSync(folder,{recursive:true,force:true});});
  }else{
    db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON;');
    for(const file of ['0001_students.sql','0002_teacher_accounts.sql','0003_student_leaderboard.sql'])db.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
    const DB={prepare(sql){let params=[];return {bind(...args){params=args;return this;},async first(){return db.prepare(sql).get(...params)||null;},async all(){return {results:db.prepare(sql).all(...params)};},async run(){return {meta:db.prepare(sql).run(...params)};}};}};
    const worker=createWorker();request=(path,options={})=>worker.fetch(new Request('https://test.example'+path,options),{DB});t.after(()=>db.close());
  }
  function student(code,state={},options={}){
    const id=randomBytes(12).toString('hex'),raw=randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO users(id,username,display_name,password_salt,password_hash,recovery_hash,created_at,must_change_password) VALUES(?,?,?,?,?,?,?,?)').run(id,code,code,'test-salt','test-hash','test-recovery',Date.now(),options.initial?1:0);
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,auth_version) VALUES(?,?,?,0)').run(digest(raw),id,Date.now()+3600000);
    db.prepare('INSERT INTO progress(user_id,data,version,updated_at) VALUES(?,?,1,?)').run(id,JSON.stringify(state),new Date().toISOString());
    if(!options.teacher)db.exec(rosterSQL([{studentCode:code,name:options.name||'นักศึกษา '+code}]));
    return {id,cookie:`${backend==='D1'?'__Host-':''}hsk_session=${raw}`};
  }
  return {db,student,async get(cookie){return request('/api/leaderboard',{headers:cookie?{Cookie:cookie}:{}});},request};
}
const stages=scores=>({lessons:{1:Object.fromEntries(scores.map((best,i)=>[['word','listen','sentence','boss'][i],{best,stars:1,plays:1}]))}});

for(const backend of ['Node','D1']){
  test(`${backend} leaderboard: private, top ten, progress then accuracy, ties, no XP or test accounts`,async t=>{
    const f=await fixture(t,backend);
    const higher=f.student('0002',stages([90,100]),{name:'ชื่อเต็ม Example Student'});
    f.student('0001',{...stages([60,60]),xp:99999999});
    f.student('0003',stages([100]));
    f.student('0004',stages([90,100]));
    f.student('0005',{...stages([59]),resume:{'1:word':{i:66,xp:999}}});
    f.student('fixture_staff',stages([100,100,100,100]),{teacher:true});
    for(let i=6;i<18;i++)f.student(String(i).padStart(4,'0'),stages([80]));
    const unauthed=await f.get();assert.equal(unauthed.status,401);
    const response=await f.get(higher.cookie),body=await response.json();
    assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(body.totalStages,72);assert.equal(body.entries.length,10);
    assert.deepEqual(body.entries.slice(0,4).map(e=>[e.studentId,e.rank,e.accuracy]),[['0002',1,95],['0004',1,95],['0001',3,60],['0003',4,100]]);
    assert.equal(body.entries[0].isMe,true);assert.equal(body.entries[1].isMe,false);
    assert.equal(body.entries[0].name,'ชื่อเต็ม Example Student');assert.equal(body.entries[0].progressPercent,2.8);
    assert.ok(!body.entries.some(e=>['0005','fixture_staff'].includes(e.studentId)));
    assert.deepEqual(Object.keys(body.entries[0]).sort(),['rank','studentId','name','passedStages','progressPercent','accuracy','isMe'].sort());
    // Simulate a successful later sync; no cached table or XP tie-breaker.
    f.db.prepare('UPDATE progress SET data=?,version=version+1 WHERE user_id=?').run(JSON.stringify(stages([100,100,100])),higher.id);
    assert.equal((await (await f.get(higher.cookie)).json()).entries[0].passedStages,3);
    f.db.prepare('DELETE FROM sessions WHERE user_id=?').run(higher.id);
    assert.equal((await f.get(higher.cookie)).status,401);
  });
  test(`${backend} leaderboard: zero progress omitted, initial password blocked, bounded lesson keys`,async t=>{
    const f=await fixture(t,backend),viewer=f.student('0100',{}, {teacher:true});
    f.student('0101',{});assert.deepEqual((await (await f.get(viewer.cookie)).json()).entries,[]);
    const initial=f.student('0102',stages([100]),{initial:true});assert.equal((await f.get(initial.cookie)).status,403);
    const row=f.student('0103',{lessons:{1:{word:{best:60},listen:{best:59},invented:{best:100}},19:{word:{best:100}},'01':{word:{best:100}},2:{word:{best:'100'},listen:{best:101},sentence:{best:100}}}});
    const entries=(await (await f.get(viewer.cookie)).json()).entries;
    assert.equal(entries.find(e=>e.studentId==='0103').passedStages,2);
    assert.equal(entries.find(e=>e.studentId==='0103').accuracy,80);
    // Untrusted JSON cannot add arbitrary stages, reset credentials or leak raw data.
    assert.equal((await f.get('hsk_session=invalid')).status,401);
    assert.ok(row.id);
  });
}

test('roster import: names only, preserves leading zeroes, passwords, sessions and progress on rerun',async t=>{
  const f=await fixture(t,'D1'),user=f.student('000123',stages([80]));
  const before=f.db.prepare('SELECT * FROM users WHERE id=?').get(user.id),progress=f.db.prepare('SELECT * FROM progress WHERE user_id=?').get(user.id);
  const sql=rosterSQL([{studentCode:'000123',name:"O'Neil <学生>"},{studentCode:'999999',name:'Missing account'}]);
  f.db.exec(sql);f.db.exec(sql);
  assert.deepEqual(f.db.prepare('SELECT * FROM users WHERE id=?').get(user.id),before);
  assert.deepEqual(f.db.prepare('SELECT * FROM progress WHERE user_id=?').get(user.id),progress);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
  assert.equal(f.db.prepare('SELECT student_name FROM student_roster').get().student_name,"O'Neil <学生>");
  assert.equal((await f.get(user.cookie)).status,200);
  assert.throws(()=>rosterSQL([{studentCode:'123',name:'A'},{studentCode:'123',name:'B'}]));
  assert.throws(()=>rosterSQL([{studentCode:123,name:'A'}]));
  assert.throws(()=>rosterSQL([{studentCode:'123',name:' '} ]));
});
