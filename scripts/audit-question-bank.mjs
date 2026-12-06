import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
const root=new URL('../',import.meta.url);
const context=vm.createContext({console,ProgressStore:{read:()=>({settings:{meaning:'th'}})}});
vm.runInContext(['data.js','context-bank.js','learning-rules.js','app.js'].map(name=>readFileSync(new URL('public/'+name,root),'utf8')).join('\n'),context);
const report=vm.runInContext(`(()=>{
 const words=LESSONS.flatMap(l=>l.words.map(w=>({lesson:l.id,word:w[0],pinyin:w[1],thai:thaiText(l,w),sentence:!!contextItem(l,w),decision:contextItem(l,w)?'fixed_context_bank':'no_context_item_do_not_generate_blanks'})));
 let configurations=0;
 for(const l of LESSONS)for(const w of l.words)for(const lang of ['th','en','both'])for(const type of ['cn_en','en_cn','pinyin','listen_word','listen_mean','sentence']){
  const q=qFrom(type,l,w,l.words,lang);
  if(q.opts.length!==4||new Set(q.opts.map(optionKey)).size!==4||q.opts.filter(o=>o===q.ans).length!==1)throw new Error('Invalid options '+l.id+':'+w[0]);
  if(q.type==='sentence'){const item=contextItem(l,w);if(!item||q.prompt!==item.stem||q.clue||q.opts.some(o=>!item.choices.includes(o)))throw new Error('Unreviewed context '+l.id+':'+w[0]);}
  configurations++;
 }
 return {revision:QUESTION_REVISION,words,bank:CONTEXT_BANK,configurations};
})()`,context);
assert.equal(report.words.length,489);assert.equal(report.bank.length,108);
assert.equal(new Set(report.bank.map(q=>q.id)).size,108);
for(let lesson=1;lesson<=18;lesson++)assert.equal(report.bank.filter(q=>q.lesson===lesson).length,6);
for(const q of report.bank){
 assert.equal(q.stem.split('____').length,2,q.id);assert.ok(!q.stem.includes(q.word),'Answer in stem: '+q.id);
 assert.equal(q.choices.length,4,q.id);assert.equal(new Set(q.choices).size,4,q.id);assert.equal(q.choices.filter(c=>c===q.word).length,1,q.id);
 assert.ok(report.words.some(w=>w.lesson===q.lesson&&w.word===q.word),q.id);
 assert.match(q.reason,/[\u4E00-\u9FFF]/,q.id);assert.match(q.reasonTh,/[\u0E00-\u0E7F]/,q.id);
}
const output=resolve(process.argv[2]||'../output/hsk3-thai');mkdirSync(output,{recursive:true});
const lines=['# 固定情境题审核清单','','版本4。18课，每课6道，共108道。语境、选项和中泰解析固定，仅打乱显示顺序。','','另外381个词继续用于词义、拼音或听力；不再从例句自动挖空。','','程序核对结构和生成范围；各题的语义判断见解析，不把程序只存一个答案当作语义唯一的证明。',''];
for(let lesson=1;lesson<=18;lesson++){
 lines.push('## 第'+lesson+'课','');
 for(const q of report.bank.filter(q=>q.lesson===lesson))lines.push('### '+q.id,'',q.stem,'',q.choices.map((c,i)=>String.fromCharCode(65+i)+'. '+c).join('　'),'','答案：'+q.word,'',q.reason,'',q.reasonTh,'');
}
writeFileSync(resolve(output,'题库审核清单.md'),lines.join('\n'));
writeFileSync(resolve(output,'词项题型覆盖.json'),JSON.stringify({revision:report.revision,wordCount:489,contextCount:108,nonContextWords:381,configurations:report.configurations,words:report.words},null,2));
console.log('PASS: '+report.bank.length+' fixed contexts; '+report.words.length+' vocabulary decisions; '+report.configurations+' request configurations.');
