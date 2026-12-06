import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanState } from './public/schema.mjs';
import {LEADERBOARD_SQL,leaderboardResult} from './leaderboard.mjs';

const derive = promisify(scrypt);
const root = dirname(fileURLToPath(import.meta.url));
const digest = value => createHash('sha256').update(value).digest('hex');
const passwordHash = (password, salt) => derive(password, salt, 64, {N:32768,r:8,p:1,maxmem:64*1024*1024});
const token = () => randomBytes(32).toString('base64url');
const recoveryDigest = (id, code) => digest(`${id}:${code.replace(/[-\s]/g,'').toUpperCase()}`);
const newRecovery = () => randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-');
const sessionAge = 60*60*24*30;
const validPassword = p => typeof p === 'string' && p.length >= 8 && p.length <= 128;
const publicUser = u => ({id:u.id, username:u.username, displayName:u.display_name,mustChangePassword:!!u.must_change_password});

class HttpError extends Error { constructor(status, message, code) {super(message);this.status=status;this.code=code;} }
export function createApp({dbPath, production=false, publicOrigin='', trustProxy=false, authLimit=300}={}) {
  if (production && !publicOrigin) throw new Error('Production requires PUBLIC_ORIGIN or RENDER_EXTERNAL_URL (HTTPS).');
  if (production && !publicOrigin.startsWith('https://')) throw new Error('Production origin must use HTTPS.');
  dbPath ||= resolve(process.env.DATA_DIR || resolve(root,'data'),'students.sqlite');
  mkdirSync(dirname(dbPath), {recursive:true});
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL,password_salt TEXT NOT NULL,password_hash TEXT NOT NULL,recovery_hash TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS progress(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,data TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits(bucket TEXT PRIMARY KEY,count INTEGER NOT NULL,reset_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);`);
  for(const [table,column] of [['users','auth_version'],['users','must_change_password'],['sessions','auth_version']]){
    if(!db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  }
  const sql = q => db.prepare(q);
  db.exec(readFileSync(resolve(root,'cloudflare/migrations/0003_student_leaderboard.sql'),'utf8'));
  const headers = {
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin',
    'X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  };
  if (production) headers['Strict-Transport-Security']='max-age=31536000';
  function send(res,status,data,extra={}) {res.writeHead(status,{...headers,'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8',...extra});res.end(JSON.stringify(data));}
  function sessionCookie(value,age=sessionAge) {return `hsk_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${production?'; Secure':''}`;}
  function current(req) {
    const raw = /(?:^|;\s*)hsk_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
    return raw ? sql('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.auth_version=u.auth_version').get(digest(raw),Date.now()) : null;
  }
  function requireUser(req) {const user=current(req);if(!user)throw new HttpError(401,'请先登录 / กรุณาเข้าสู่ระบบ','UNAUTHORIZED');return user;}
  function issueSession(res,user,status=200,extra={}) {
    const key=token();
    const result=sql('INSERT INTO sessions(token_hash,user_id,expires_at,auth_version) SELECT ?,id,?,auth_version FROM users WHERE id=? AND auth_version=?').run(digest(key),Date.now()+sessionAge*1000,user.id,user.auth_version);
    if(!result.changes)throw new HttpError(401,'登录状态已改变，请重新登录 / สถานะบัญชีเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่','UNAUTHORIZED');
    sql('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
    send(res,status,{user:publicUser(user),...extra},{'Set-Cookie':sessionCookie(key)});
  }
  function rateLimit(bucket,maximum,windowMs=15*60*1000) {
    const now=Date.now();
    sql('DELETE FROM rate_limits WHERE reset_at<=?').run(now);
    sql('INSERT INTO rate_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1').run(bucket,now+windowMs);
    if(sql('SELECT count FROM rate_limits WHERE bucket=?').get(bucket).count>maximum)throw new HttpError(429,'尝试次数过多，请稍后再试 / ลองใหม่ภายหลัง','RATE_LIMIT');
  }
  async function body(req) {
    const chunks=[];let size=0;
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new HttpError(415,'需要 JSON 请求 / กรุณาส่งคำขอในรูปแบบ JSON','CONTENT_TYPE');
    for await(const chunk of req){size+=chunk.length;if(size>400000)throw new HttpError(413,'数据过大 / ข้อมูลมีขนาดใหญ่เกินไป','TOO_LARGE');chunks.push(chunk);}
    try {const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw 0;return value;}catch{throw new HttpError(400,'请求格式错误 / รูปแบบคำขอไม่ถูกต้อง','BAD_JSON');}
  }
  const staticFiles = new Map();
  for(const name of ['index.html','styles.css','data.js','context-bank.js','learning-rules.js','app.js','account.js','schema.mjs','favicon.svg']) {
    const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml'}[extname(name)];
    staticFiles.set('/'+name,{data:readFileSync(resolve(root,'public',name)),mime});
  }
  let activeHashes=0;
  async function hashPassword(p,s) {
    if(activeHashes>=4)throw new HttpError(503,'当前较忙，请稍后再试 / กรุณาลองใหม่','BUSY');
    activeHashes++;try{return await passwordHash(p,s);}finally{activeHashes--;}
  }
  const server=createServer(async(req,res)=>{
    try {
      const path=new URL(req.url,'http://localhost').pathname, method=req.method;
      if(!['GET','HEAD','POST','PUT'].includes(method))throw new HttpError(405,'不支持此操作 / ไม่รองรับการทำงานนี้','METHOD');
      if(['POST','PUT'].includes(method)) {
        const expected=publicOrigin || `http://${req.headers.host}`;
        if(req.headers.origin!==expected || req.headers['sec-fetch-site']==='cross-site')throw new HttpError(403,'请求来源不正确，请刷新页面重试 / คำขอไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่','ORIGIN');
      }
      if(path==='/api/health'&&method==='GET')return send(res,200,{ok:sql('SELECT 1 AS ok').get().ok===1});
      if(path==='/api/auth/me'&&method==='GET')return send(res,200,{user:publicUser(requireUser(req))});
      if(path==='/api/leaderboard'&&method==='GET'){
        const user=requireUser(req);
        if(user.must_change_password)throw new HttpError(403,'请先修改初始密码 / กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อน','PASSWORD_CHANGE_REQUIRED');
        return send(res,200,leaderboardResult(sql(LEADERBOARD_SQL).all(),user.id));
      }
      const ip=trustProxy ? (req.headers['x-forwarded-for']?.split(',').at(-1).trim()||req.socket.remoteAddress) : req.socket.remoteAddress;
      if(path.startsWith('/api/auth/')&&method==='POST') {
        if(path==='/api/auth/register')throw new HttpError(403,'账号由老师统一创建，请使用学号登录 / ครูสร้างบัญชีให้แล้ว','REGISTRATION_DISABLED');
        if(!['/api/auth/login','/api/auth/recover','/api/auth/logout','/api/auth/change-password'].includes(path))throw new HttpError(404,'接口不存在 / ไม่พบคำขอที่ระบุ','NOT_FOUND');
        rateLimit(`auth:${digest(ip)}`,authLimit);
        const data=await body(req), username=typeof data.username==='string'?data.username.trim().toLowerCase():'';
        if(path==='/api/auth/logout') {
          const raw=/(?:^|;\s*)hsk_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
          if(raw)sql('DELETE FROM sessions WHERE token_hash=?').run(digest(raw));
          return send(res,200,{ok:true},{'Set-Cookie':sessionCookie('',0)});
        }
        if(path==='/api/auth/change-password'){
          const user=requireUser(req);rateLimit(`password:${user.id}`,15);
          if(!validPassword(data.password)||data.password===user.username||data.password===data.currentPassword)throw new HttpError(400,'新密码需为 8–128 个字符，且不能与学号或当前密码相同 / รหัสผ่านใหม่ 8–128 ตัว และต่างจากรหัสนักศึกษาและรหัสผ่านเดิม','PASSWORD');
          if(typeof data.currentPassword!=='string'||!data.currentPassword.length||data.currentPassword.length>128)throw new HttpError(401,'当前密码不正确 / รหัสผ่านเดิมไม่ถูกต้อง','CREDENTIALS');
          const oldHash=await hashPassword(data.currentPassword,user.password_salt);
          if(!timingSafeEqual(oldHash,Buffer.from(user.password_hash,'hex')))throw new HttpError(401,'当前密码不正确 / รหัสผ่านเดิมไม่ถูกต้อง','CREDENTIALS');
          const salt=randomBytes(16).toString('hex'),hash=await hashPassword(data.password,salt),recovery=newRecovery();
          const updated=sql('UPDATE users SET password_salt=?,password_hash=?,recovery_hash=?,must_change_password=0,auth_version=auth_version+1 WHERE id=? AND auth_version=?').run(salt,hash.toString('hex'),recoveryDigest(user.id,recovery),user.id,user.auth_version);
          if(!updated.changes)throw new HttpError(409,'密码已在其他设备修改，请重新登录 / รหัสผ่านถูกเปลี่ยนจากอุปกรณ์อื่น กรุณาเข้าสู่ระบบใหม่','AUTH_CHANGED');
          sql('DELETE FROM sessions WHERE user_id=? AND auth_version<?').run(user.id,user.auth_version+1);
          return issueSession(res,{...user,must_change_password:0,auth_version:user.auth_version+1},200,{recoveryCode:recovery});
        }
        if(!/^[a-z0-9_]{3,24}$/.test(username))throw new HttpError(400,'账号需为 3–24 位英文字母、数字或下划线 / ชื่อผู้ใช้ 3–24 ตัว','USERNAME');
        if(path==='/api/auth/login') {
          if(typeof data.password!=='string'||!data.password.length||data.password.length>128)throw new HttpError(401,'账号或密码不正确 / ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง','CREDENTIALS');
          rateLimit(`login:${digest(username)}`,15);
          const user=sql('SELECT * FROM users WHERE username=?').get(username);
          const hash=await hashPassword(data.password,user?.password_salt||'dummy-salt-for-timing');
          if(!user||!timingSafeEqual(hash,Buffer.from(user.password_hash,'hex')))throw new HttpError(401,'账号或密码不正确 / ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง','CREDENTIALS');
          return issueSession(res,user);
        }
        if(path==='/api/auth/recover') {
          if(!validPassword(data.password))throw new HttpError(400,'新密码需为 8–128 个字符 / รหัสผ่านใหม่ 8–128 ตัว','PASSWORD');
          if(data.password===username)throw new HttpError(400,'新密码不能与学号相同 / ห้ามใช้รหัสนักศึกษาเป็นรหัสผ่านใหม่','PASSWORD');
          const user=sql('SELECT * FROM users WHERE username=?').get(username);
          const supplied=recoveryDigest(user?.id||'',String(data.recoveryCode||'').slice(0,100));
          if(!user||!timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(user.recovery_hash,'hex')))throw new HttpError(401,'账号或恢复码不正确 / ข้อมูลกู้คืนไม่ถูกต้อง','RECOVERY');
          const salt=randomBytes(16).toString('hex'),hash=await hashPassword(data.password,salt),recovery=newRecovery();
          // A concurrent recovery request cannot reuse the old code after its password hash completes.
          const updated=sql('UPDATE users SET password_salt=?,password_hash=?,recovery_hash=?,must_change_password=0,auth_version=auth_version+1 WHERE id=? AND recovery_hash=?').run(salt,hash.toString('hex'),recoveryDigest(user.id,recovery),user.id,user.recovery_hash);
          if(!updated.changes)throw new HttpError(401,'恢复码已失效，请使用新的恢复码 / รหัสกู้คืนหมดอายุแล้ว กรุณาใช้รหัสใหม่','RECOVERY');
          sql('DELETE FROM sessions WHERE user_id=?').run(user.id);
          return issueSession(res,{...user,must_change_password:0,auth_version:user.auth_version+1},200,{recoveryCode:recovery});
        }
      }
      if(path==='/api/progress'&&['GET','PUT'].includes(method)) {
        const user=requireUser(req);
        if(method==='GET') {
          const row=sql('SELECT * FROM progress WHERE user_id=?').get(user.id);
          return send(res,200,{state:row?JSON.parse(row.data):null,version:row?.version||0,updatedAt:row?.updated_at||null});
        }
        if(user.must_change_password)throw new HttpError(403,'首次登录请先修改初始密码 / กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนเรียน','PASSWORD_CHANGE_REQUIRED');
        rateLimit(`save:${user.id}`,300,60*1000);
        const data=await body(req);
        if(!Number.isSafeInteger(data.version)||data.version<0||!data.state||typeof data.state!=='object'||Array.isArray(data.state))throw new HttpError(400,'学习记录格式错误 / รูปแบบข้อมูลการเรียนไม่ถูกต้อง','STATE');
        const state=cleanState(data.state),updatedAt=new Date().toISOString();
        sql('INSERT OR IGNORE INTO progress VALUES(?,?,0,?)').run(user.id,JSON.stringify(cleanState({})),updatedAt);
        const result=sql('UPDATE progress SET data=?,version=version+1,updated_at=? WHERE user_id=? AND version=?').run(JSON.stringify(state),updatedAt,user.id,data.version);
        if(!result.changes)throw new HttpError(409,'其他设备已有新进度，请选择保留哪份记录 / มีข้อมูลใหม่จากอุปกรณ์อื่น','CONFLICT');
        return send(res,200,{version:data.version+1,updatedAt});
      }
      if(path.startsWith('/api/'))throw new HttpError(404,'接口不存在 / ไม่พบคำขอที่ระบุ','NOT_FOUND');
      const file=staticFiles.get(path==='/'?'/index.html':path);
      if(!file||!['GET','HEAD'].includes(method))throw new HttpError(404,'页面不存在 / ไม่พบหน้านี้','NOT_FOUND');
      res.writeHead(200,{...headers,'Content-Type':file.mime+'; charset=utf-8','Cache-Control':'no-cache','Content-Length':file.data.length});
      res.end(method==='HEAD'?undefined:file.data);
    }catch(e){if(!e.status)console.error('Request failed:',e.code||e.name);if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'服务器暂时无法处理，请稍后再试 / ระบบขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง',code:e.code||'SERVER'});else res.end();}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  return {server,db};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const production=process.env.NODE_ENV==='production';
  const {server,db}=createApp({production,publicOrigin:(process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL||'').replace(/\/$/,''),trustProxy:process.env.TRUST_PROXY==='true'});
  const port=Number(process.env.PORT)||3000;
  server.listen(port,process.env.HOST||(production?'0.0.0.0':'127.0.0.1'),()=>console.log(`HSK3 中文学习: http://127.0.0.1:${port}`));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>{db.close();process.exit(0);}));
}
