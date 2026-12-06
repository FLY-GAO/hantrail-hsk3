import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const quote=s=>"'"+s.replaceAll("'","''")+"'";
export function rosterSQL(rows){
  if(!Array.isArray(rows)||!rows.length)throw new Error('Roster must contain students.');
  const seen=new Set();
  return rows.map(({studentCode,name})=>{
    if(typeof studentCode!=='string'||!/^\d{3,24}$/.test(studentCode)||seen.has(studentCode))throw new Error('Invalid or duplicate student code.');
    if(typeof name!=='string'||!name.trim()||name.length>200||/[\u0000-\u001f]/.test(name))throw new Error('Invalid student name.');
    seen.add(studentCode);
    // Attach only to an existing account; do not touch credentials, sessions or progress.
    return `INSERT INTO student_roster(user_id,student_code,student_name) SELECT id,username,${quote(name.trim())} FROM users WHERE username=${quote(studentCode)} ON CONFLICT(user_id) DO UPDATE SET student_code=excluded.student_code,student_name=excluded.student_name;`;
  }).join('\n')+'\n';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,output]=process.argv.slice(2);
  if(!input||!output)throw new Error('Usage: node scripts/student-roster.mjs private-roster.json private-roster.sql');
  const rows=JSON.parse(readFileSync(input,'utf8'));
  writeFileSync(output,rosterSQL(rows),{mode:0o600});
  console.log(`Prepared ${rows.length} name mappings for existing accounts only.`);
}
