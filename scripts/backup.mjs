import {DatabaseSync, backup} from 'node:sqlite';
import {resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
const destination=resolve(process.argv[2]||'backups');
mkdirSync(destination,{recursive:true});
const source=resolve(process.env.DATA_DIR||'data','students.sqlite');
const db=new DatabaseSync(source,{readOnly:true});
const file=resolve(destination,`students-${new Date().toISOString().replace(/[:.]/g,'-')}.sqlite`);
try {await backup(db,file);console.log(`Backup saved: ${file}`);} finally {db.close();}
