import {randomBytes,createHash} from 'node:crypto';
import {studentRecord,insertStudentSQL} from '../scripts/student-accounts.mjs';
export async function seedAccount(db,{username,password,displayName=username,mustChangePassword=false}){
  const user=await studentRecord(/^\d{3,24}$/.test(username)?username:'6000000000',{password,mustChangePassword});
  const recoveryCode=randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g).join('-');
  user.username=username;user.display_name=displayName;
  user.recovery_hash=createHash('sha256').update(`${user.id}:${recoveryCode.replaceAll('-','')}`).digest('hex');
  db.exec(insertStudentSQL(user));return {user,recoveryCode};
}
