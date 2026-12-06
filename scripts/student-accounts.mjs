import {randomBytes,scrypt,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const derive=promisify(scrypt);
const digest=value=>createHash('sha256').update(value).digest('hex');
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";

// Only run on the teacher's computer. Roster files and generated SQL never enter public/.
export async function studentRecord(username,{password=username,mustChangePassword=true}={}){
  if(typeof username!=='string'||!/^\d{3,24}$/.test(username))throw new Error('Student code must be 3–24 digits; preserve leading zeroes.');
  const id=randomBytes(32).toString('base64url'),salt=randomBytes(16).toString('hex');
  const hash=await derive(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});
  // The first password change creates a fresh recovery code for the student.
  return {id,username,display_name:username,password_salt:salt,password_hash:hash.toString('hex'),recovery_hash:digest(`${id}:${randomBytes(32).toString('hex').toUpperCase()}`),auth_version:0,created_at:Date.now(),must_change_password:Number(mustChangePassword)};
}
export function insertStudentSQL(u){
  const columns=Object.keys(u);
  return `INSERT INTO users (${columns.join(',')}) VALUES (${columns.map(k=>typeof u[k]==='number'?u[k]:quote(u[k])).join(',')}) ON CONFLICT(username) DO NOTHING;`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,output]=process.argv.slice(2);
  if(!input||!output)throw new Error('Usage: node scripts/student-accounts.mjs private-roster.json private-import.sql');
  const codes=JSON.parse(readFileSync(input,'utf8'));
  if(!Array.isArray(codes)||!codes.length||new Set(codes).size!==codes.length)throw new Error('Roster must be a nonempty list of unique student codes.');
  const statements=[];
  for(const code of codes)statements.push(insertStudentSQL(await studentRecord(code)));
  writeFileSync(output,statements.join('\n')+'\n',{mode:0o600});
  console.log(`Prepared ${codes.length} accounts with unique salts; existing accounts and progress will be preserved.`);
}
