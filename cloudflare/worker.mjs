import {randomBytes, scrypt, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {cleanState} from '../public/schema.mjs';
import {LEADERBOARD_SQL,leaderboardResult} from '../leaderboard.mjs';

const derive=promisify(scrypt);
const digest=value=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const recoveryDigest=(id,code)=>digest(`${id}:${code.replace(/[-\s]/g,'').toUpperCase()}`);
const newRecovery=()=>randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-');
const validPassword=p=>typeof p==='string'&&p.length>=8&&p.length<=128;
const publicUser=u=>({id:u.id,username:u.username,displayName:u.display_name,mustChangePassword:!!u.must_change_password});
const SESSION_AGE=60*60*24*30;
const MAX_BODY=400000;
const securityHeaders={
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin',
  'X-Frame-Options':'DENY',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security':'max-age=31536000',
  'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};
class HttpError extends Error {
  constructor(status,message,code){super(message);this.status=status;this.code=code;}
}
function json(status,data,extra={}){
  return new Response(JSON.stringify(data),{status,headers:{...securityHeaders,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra}});
}
function passwordHash(password,salt){
  // Keep the existing salt, KDF and cost. A free-tier CPU failure must not silently weaken passwords.
  return derive(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
}
function sessionToken(req){
  return /(?:^|;\s*)(?:__Host-)?hsk_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.get('cookie')||'')?.[1];
}
function cookie(req,value,age=SESSION_AGE){
  const secure=new URL(req.url).protocol==='https:';
  return `${secure?'__Host-':''}hsk_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure?'; Secure':''}`;
}
async function readBody(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))throw new HttpError(415,'需要 JSON 请求 / กรุณาส่งคำขอในรูปแบบ JSON','CONTENT_TYPE');
  if(Number(req.headers.get('content-length')||0)>MAX_BODY)throw new HttpError(413,'数据过大 / ข้อมูลมีขนาดใหญ่เกินไป','TOO_LARGE');
  const reader=req.body?.getReader(),parts=[];let size=0;
  if(reader){
    try {for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_BODY){await reader.cancel();throw new HttpError(413,'数据过大 / ข้อมูลมีขนาดใหญ่เกินไป','TOO_LARGE');}parts.push(value);}}
    finally{reader.releaseLock();}
  }
  const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  try{const data=JSON.parse(new TextDecoder().decode(bytes));if(!data||typeof data!=='object'||Array.isArray(data))throw 0;return data;}
  catch{throw new HttpError(400,'请求格式错误 / รูปแบบคำขอไม่ถูกต้อง','BAD_JSON');}
}
async function current(req,db){
  const raw=sessionToken(req);if(!raw)return null;
  return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.auth_version=u.auth_version').bind(digest(raw),Date.now()).first();
}
async function requireUser(req,db){
  const user=await current(req,db);
  if(!user)throw new HttpError(401,'请先登录 / กรุณาเข้าสู่ระบบ','UNAUTHORIZED');
  return user;
}
async function rateLimit(db,bucket,maximum,windowMs=15*60*1000){
  const now=Date.now();
  const result=await db.prepare(`INSERT INTO rate_limits(bucket,count,reset_at) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET
      count=CASE WHEN rate_limits.reset_at<=? THEN 1 ELSE rate_limits.count+1 END,
      reset_at=CASE WHEN rate_limits.reset_at<=? THEN excluded.reset_at ELSE rate_limits.reset_at END
    RETURNING count`).bind(bucket,now+windowMs,now,now).first();
  if(result.count>maximum)throw new HttpError(429,'尝试次数过多，请稍后再试 / ลองใหม่ภายหลัง','RATE_LIMIT');
}
async function issueSession(req,db,user,status=200,extra={}){
  const raw=token();
  // Re-check auth_version atomically: a password reset must invalidate a login already in flight.
  const row=await db.prepare(`INSERT INTO sessions(token_hash,user_id,expires_at,auth_version)
    SELECT ?,id,?,auth_version FROM users WHERE id=? AND auth_version=? RETURNING user_id`)
    .bind(digest(raw),Date.now()+SESSION_AGE*1000,user.id,user.auth_version).first();
  if(!row)throw new HttpError(401,'登录状态已改变，请重新登录 / เข้าสู่ระบบอีกครั้ง','UNAUTHORIZED');
  return json(status,{user:publicUser(user),...extra},{'Set-Cookie':cookie(req,raw)});
}
function validateOrigin(req,env){
  const url=new URL(req.url);
  if(url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new HttpError(426,'请使用 HTTPS 访问 / กรุณาเปิดเว็บไซต์ผ่าน HTTPS','HTTPS_REQUIRED');
  if(['POST','PUT'].includes(req.method)){
    const expected=(env.PUBLIC_ORIGIN||url.origin).replace(/\/$/,'');
    if(req.headers.get('origin')!==expected||req.headers.get('sec-fetch-site')==='cross-site')throw new HttpError(403,'请求来源不正确，请刷新页面重试 / คำขอไม่ถูกต้อง กรุณารีเฟรชหน้าแล้วลองใหม่','ORIGIN');
  }
}
export function createWorker({authLimit=300}={}){
  return {
    async fetch(req,env){
      try{
        const url=new URL(req.url),path=url.pathname,method=req.method;
        if(!path.startsWith('/api/'))return env.ASSETS?env.ASSETS.fetch(req):json(404,{error:'页面不存在 / ไม่พบหน้านี้',code:'NOT_FOUND'});
        if(!['GET','POST','PUT'].includes(method))throw new HttpError(405,'不支持此操作 / ไม่รองรับการทำงานนี้','METHOD');
        validateOrigin(req,env);
        const db=env.DB;
        if(!db)throw new HttpError(503,'数据库尚未配置 / ยังไม่ได้ตั้งค่าฐานข้อมูล','DATABASE_SETUP');
        if(path==='/api/health'&&method==='GET'){
          await db.prepare('SELECT id FROM users LIMIT 1').first();
          return json(200,{ok:true,storage:'d1'});
        }
        if(path==='/api/auth/me'&&method==='GET')return json(200,{user:publicUser(await requireUser(req,db))});
        if(path==='/api/leaderboard'&&method==='GET'){
          const user=await requireUser(req,db);
          if(user.must_change_password)throw new HttpError(403,'请先修改初始密码 / กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อน','PASSWORD_CHANGE_REQUIRED');
          const {results}=await db.prepare(LEADERBOARD_SQL).all();
          return json(200,leaderboardResult(results,user.id));
        }
        if(path.startsWith('/api/auth/')&&method==='POST'){
          if(path==='/api/auth/register')throw new HttpError(403,'账号由老师统一创建，请使用学号登录 / ครูสร้างบัญชีให้แล้ว กรุณาใช้รหัสนักศึกษาเข้าสู่ระบบ','REGISTRATION_DISABLED');
          if(!['/api/auth/login','/api/auth/recover','/api/auth/logout','/api/auth/change-password'].includes(path))throw new HttpError(404,'接口不存在 / ไม่พบคำขอที่ระบุ','NOT_FOUND');
          const ip=req.headers.get('cf-connecting-ip')||'local';
          await rateLimit(db,`auth:${digest(ip)}`,authLimit);
          const data=await readBody(req);
          if(path==='/api/auth/logout'){
            const raw=sessionToken(req);if(raw)await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(digest(raw)).run();
            return json(200,{ok:true},{'Set-Cookie':cookie(req,'',0)});
          }
          if(path==='/api/auth/change-password'){
            const user=await requireUser(req,db);
            await rateLimit(db,`password:${user.id}`,15);
            if(!validPassword(data.password)||data.password===user.username||data.password===data.currentPassword)throw new HttpError(400,'新密码需为 8–128 个字符，且不能与学号或当前密码相同 / รหัสผ่านใหม่ต้องมี 8–128 ตัว และต่างจากรหัสนักศึกษาและรหัสผ่านเดิม','PASSWORD');
            if(typeof data.currentPassword!=='string'||!data.currentPassword.length||data.currentPassword.length>128)throw new HttpError(401,'当前密码不正确 / รหัสผ่านเดิมไม่ถูกต้อง','CREDENTIALS');
            const oldHash=await passwordHash(data.currentPassword,user.password_salt);
            if(!timingSafeEqual(oldHash,Buffer.from(user.password_hash,'hex')))throw new HttpError(401,'当前密码不正确 / รหัสผ่านเดิมไม่ถูกต้อง','CREDENTIALS');
            const salt=randomBytes(16).toString('hex'),hash=await passwordHash(data.password,salt),recovery=newRecovery();
            const updated=await db.prepare(`UPDATE users SET password_salt=?,password_hash=?,recovery_hash=?,must_change_password=0,auth_version=auth_version+1
              WHERE id=? AND auth_version=? RETURNING auth_version`)
              .bind(salt,hash.toString('hex'),recoveryDigest(user.id,recovery),user.id,user.auth_version).first();
            if(!updated)throw new HttpError(409,'密码已在其他设备修改，请重新登录 / เข้าสู่ระบบใหม่','AUTH_CHANGED');
            await db.prepare('DELETE FROM sessions WHERE user_id=? AND auth_version<?').bind(user.id,updated.auth_version).run();
            return issueSession(req,db,{...user,must_change_password:0,auth_version:updated.auth_version},200,{recoveryCode:recovery});
          }
          const username=typeof data.username==='string'?data.username.trim().toLowerCase():'';
          if(!/^[a-z0-9_]{3,24}$/.test(username))throw new HttpError(400,'账号需为 3–24 位英文字母、数字或下划线 / ชื่อผู้ใช้ 3–24 ตัว','USERNAME');
          if(path==='/api/auth/login'){
            if(typeof data.password!=='string'||!data.password.length||data.password.length>128)throw new HttpError(401,'账号或密码不正确 / ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง','CREDENTIALS');
            await rateLimit(db,`login:${digest(username)}`,15);
            const user=await db.prepare('SELECT * FROM users WHERE username=?').bind(username).first();
            const hash=await passwordHash(data.password,user?.password_salt||'dummy-salt-for-timing');
            if(!user||!timingSafeEqual(hash,Buffer.from(user.password_hash,'hex')))throw new HttpError(401,'账号或密码不正确 / ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง','CREDENTIALS');
            return issueSession(req,db,user);
          }
          if(!validPassword(data.password))throw new HttpError(400,'新密码需为 8–128 个字符 / รหัสผ่านใหม่ 8–128 ตัว','PASSWORD');
          if(data.password===username)throw new HttpError(400,'新密码不能与学号相同 / ห้ามใช้รหัสนักศึกษาเป็นรหัสผ่านใหม่','PASSWORD');
          const user=await db.prepare('SELECT * FROM users WHERE username=?').bind(username).first();
          const supplied=recoveryDigest(user?.id||'',String(data.recoveryCode||'').slice(0,100));
          if(!user||!timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(user.recovery_hash,'hex')))throw new HttpError(401,'账号或恢复码不正确 / ข้อมูลกู้คืนไม่ถูกต้อง','RECOVERY');
          const salt=randomBytes(16).toString('hex'),hash=await passwordHash(data.password,salt),recovery=newRecovery();
          const updated=await db.prepare(`UPDATE users SET password_salt=?,password_hash=?,recovery_hash=?,must_change_password=0,auth_version=auth_version+1
            WHERE id=? AND recovery_hash=? RETURNING auth_version`)
            .bind(salt,hash.toString('hex'),recoveryDigest(user.id,recovery),user.id,user.recovery_hash).first();
          if(!updated)throw new HttpError(401,'恢复码已失效，请使用新的恢复码 / รหัสกู้คืนหมดอายุแล้ว กรุณาใช้รหัสใหม่','RECOVERY');
          await db.prepare('DELETE FROM sessions WHERE user_id=? AND auth_version<?').bind(user.id,updated.auth_version).run();
          return issueSession(req,db,{...user,must_change_password:0,auth_version:updated.auth_version},200,{recoveryCode:recovery});
        }
        if(path==='/api/progress'&&['GET','PUT'].includes(method)){
          const user=await requireUser(req,db);
          if(method==='GET'){
            const row=await db.prepare('SELECT data,version,updated_at FROM progress WHERE user_id=?').bind(user.id).first();
            return json(200,{state:row?JSON.parse(row.data):null,version:row?.version||0,updatedAt:row?.updated_at||null});
          }
          if(user.must_change_password)throw new HttpError(403,'首次登录请先修改初始密码 / กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนเรียน','PASSWORD_CHANGE_REQUIRED');
          await rateLimit(db,`save:${user.id}`,300,60000);
          const data=await readBody(req);
          if(!Number.isSafeInteger(data.version)||data.version<0||!data.state||typeof data.state!=='object'||Array.isArray(data.state))throw new HttpError(400,'学习记录格式错误 / รูปแบบข้อมูลการเรียนไม่ถูกต้อง','STATE');
          const state=cleanState(data.state),updatedAt=new Date().toISOString();
          let row;
          if(data.version===0)row=await db.prepare('INSERT INTO progress(user_id,data,version,updated_at) VALUES(?,?,1,?) ON CONFLICT(user_id) DO NOTHING RETURNING version').bind(user.id,JSON.stringify(state),updatedAt).first();
          else row=await db.prepare('UPDATE progress SET data=?,version=version+1,updated_at=? WHERE user_id=? AND version=? RETURNING version').bind(JSON.stringify(state),updatedAt,user.id,data.version).first();
          if(!row)throw new HttpError(409,'其他设备已有新进度，请选择保留哪份记录 / มีข้อมูลใหม่จากอุปกรณ์อื่น','CONFLICT');
          return json(200,{version:row.version,updatedAt});
        }
        throw new HttpError(404,'接口不存在 / ไม่พบคำขอที่ระบุ','NOT_FOUND');
      }catch(error){
        if(!error.status)console.error('Request failed:',error.code||error.name);
        return json(error.status||500,{error:error.status?error.message:'服务器暂时无法处理，请稍后再试 / ระบบขัดข้องชั่วคราว กรุณาลองใหม่ภายหลัง',code:error.code||'SERVER'});
      }
    },
    async scheduled(_event,env,ctx){
      const now=Date.now();
      ctx.waitUntil(env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<=? LIMIT 1000)').bind(now),
        env.DB.prepare('DELETE FROM rate_limits WHERE bucket IN (SELECT bucket FROM rate_limits WHERE reset_at<=? LIMIT 1000)').bind(now)
      ]));
    }
  };
}
export default createWorker();
