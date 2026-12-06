import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {cleanState} from '../public/schema.mjs';

function app() {
  let state=cleanState({});const elements=new Map(),messages=[];
  const element=()=>({style:{},classList:{add(){},remove(){},toggle(){},contains(){return false;}},appendChild(){},innerHTML:'',textContent:''});
  const context=vm.createContext({console,Date,Math,Set,structuredClone,SpeechSynthesisUtterance:function(){},setTimeout(){},window:{speechSynthesis:{cancel(){},getVoices(){return[];},speak(){}}},document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id);},createElement:element,querySelectorAll(){return[];}},ProgressStore:{read:()=>structuredClone(state),write:value=>{state=cleanState(value);}},alert(message){messages.push(message);},confirm(message){messages.push(message);return true;}});
  vm.runInContext(['data.js','context-bank.js','learning-rules.js','app.js'].map(name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')).join('\n'),context);
  return {run:code=>vm.runInContext(code,context),get state(){return state;},elements,messages};
}
test('all 18 lessons, 489 words and aligned Thai translations are retained',()=>{
  const a=app();assert.equal(a.run('LESSONS.length'),18);assert.equal(a.run('allWords().length'),489);
  assert.equal(a.run('LESSONS.every(l=>THAI[l.id].length===l.words.length)'),true);
  assert.equal(a.run("load().settings.meaning"),'both');
  assert.equal(a.run("meaningText(LESSONS[0],LESSONS[0].words[0])"),a.run("LESSONS[0].words[0][2]+' · '+thaiText(LESSONS[0],LESSONS[0].words[0])"));
  for(const meaning of ['en','th','both'])assert.equal(cleanState({settings:{meaning}}).settings.meaning,meaning);
});
test('question banks have unique choices, a correct answer and grounded sentences',()=>{
  const a=app();
  assert.equal(a.run(`LESSONS.every(l=>['word','listen','sentence','boss'].every(stage=>buildStage(l,stage,'th').every(q=>q.opts.length===4&&new Set(q.opts).size===4&&q.opts.includes(q.ans)&&(q.type!=='sentence'||q.w[3].includes(q.w[0])))))`),true);
  assert.equal(a.run("LESSONS.every(l=>buildWordStage(l,'th').length===wordQuestionCount(l))"),true);
  assert.equal(a.run("LESSONS.every(l=>{const qs=buildWordStage(l,'th');return l.words.every((w,wi)=>{const types=qs.filter(q=>q.wi===wi).map(q=>q.type);return types.length>=2&&types.length<=3&&new Set(types).size===types.length;});})"),true);
});
test('stage unlock and completed-stage exit do not duplicate rewards or create a resume',()=>{
  const a=app();assert.equal(a.run("stageUnlocked(1,'listen')"),false);
  a.run("renderAll=()=>{};game={mode:'lesson',lesson:LESSONS[0],stage:'listen',title:'测试',lang:'th',qs:buildStage(LESSONS[0],'listen','th'),i:10,correct:10,xp:100,hearts:3,wrong:[],answered:true};finishGame();finishGame();quitGame();");
  assert.equal(a.state.xp,100);assert.equal(a.state.lessons['1'].listen.plays,1);assert.equal(Object.keys(a.state.resume).length,0);
  a.run("const s=load();s.lessons['1'].word={best:60,stars:1,plays:1};save(s);");
  assert.equal(a.run("stageUnlocked(1,'listen')"),true);
});
test('resume saves the next question and SRS follows real learning activity',()=>{
  const a=app();assert.equal(a.state.streak,0);
  a.run("renderAll=()=>{};startStage(1,'word');game.answered=true;game.i=2;game.correct=3;game.xp=30;quitGame();");
  assert.equal(a.state.resume['1:word'].i,3);a.run("startStage(1,'word')");assert.equal(a.run('game.i'),3);assert.equal(a.run('game.xp'),30);
  a.run("updateSRS('1:以为',true)");assert.equal(a.state.srs['1:以为'].interval,1);assert.equal(a.state.streak,1);
  a.run("updateSRS('1:以为',true)");assert.equal(a.state.srs['1:以为'].interval,3);
  a.run("updateSRS('1:以为',false)");assert.equal(a.state.srs['1:以为'].interval,1);assert.equal(a.state.mistakes['1:以为'].count,1);
});
test('invalid resume data restarts safely and question text is escaped',()=>{
  const a=app();a.run("const s=load();s.resume['1:word']={lid:1,stage:'word',i:100,qs:[{wi:99,opts:['a','b'],ans:'a'}]};save(s);startStage(1,'word');");
  assert.equal(a.run('game.i'),0);assert.equal(a.run('game.qs.length'),67);
  a.run("game.qs[0].prompt='<img src=x onerror=alert(1)>';game.qs[0].opts=['<b>bad</b>','safe'];renderQ();");
  assert.match(a.elements.get('qcard').innerHTML,/&lt;img/);assert.doesNotMatch(a.elements.get('qcard').innerHTML,/<img/);
});

test('all 489 words across six requested types and three languages have distinct options and Thai task wording',t=>{
  const a=app();
  const audit=a.run(`(()=>{let checked=0;for(const l of LESSONS)for(const w of l.words)for(const lang of ['th','en','both'])for(const type of ['cn_en','en_cn','pinyin','listen_word','listen_mean','sentence']){
    const q=qFrom(type,l,w,l.words,lang),keys=q.opts.map(optionKey);
    if(q.opts.length!==4||new Set(keys).size!==4||q.opts.filter(v=>v===q.ans).length!==1)throw new Error(l.id+':'+w[0]+':'+type+':options');
    if(!/[\\u0E00-\\u0E7F]/.test(q.label))throw new Error('Missing Thai task: '+w[0]);
    if(q.type==='sentence'){const item=contextItem(l,w);if(!item||q.prompt!==item.stem||q.clue||q.opts.some(o=>!item.choices.includes(o)))throw new Error('Non-bank context: '+w[0]);}
    if(type==='sentence'&&!contextItem(l,w)&&q.type!=='en_cn')throw new Error('Unreviewed word generated a blank: '+w[0]);
    if(q.type==='pinyin'&&!q.context.includes(w[0]))throw new Error('Missing reading context: '+w[0]);
    checked++;
  }return checked;})()`);
  assert.equal(audit,8802);t.diagnostic('8,802 requests checked. Context questions come exclusively from the fixed editorial bank; structure checks alone do not establish semantic quality.');
});

test('reported luggage and bowl prompts are replaced by fixed, context-based items without answer meaning hints',()=>{
  const a=app();
  const bowl=a.run("qFrom('sentence',LESSONS[1],LESSONS[1].words.find(w=>w[0]==='碗'),LESSONS[1].words,'th')");
  assert.equal(bowl.clue,undefined);assert.match(bowl.prompt,/米饭/);assert.equal(bowl.ans,'碗');
  assert.equal(bowl.contextId,'ctx-2-碗');assert.match(bowl.reasonTh,/[\u0E00-\u0E7F]/);
  const luggage=a.run("qFrom('sentence',LESSONS[0],LESSONS[0].words.find(w=>w[0]==='行李'),LESSONS[0].words,'th')");
  assert.equal(luggage.clue,undefined);assert.match(luggage.prompt,/合起来/);assert.match(luggage.reason,/总称/);
  assert.notEqual(luggage.prompt,'我的____在这里。');
  assert.ok(!bowl.opts.includes('用'),'utensil choices should not treat the verb 用 as a food noun');
  for(const [lesson,word,excluded] of [[5,'照相',['照','拍照']],[11,'或',['或者']],[18,'刚刚',['刚']],[18,'节',['节日']],[9,'练',['练习']],[9,'受到',['得到']],[8,'关心',['注意','担心']]]){
    for(const type of ['en_cn','sentence']){
      const opts=a.run(`qFrom('${type}',LESSONS[${lesson-1}],LESSONS[${lesson-1}].words.find(w=>w[0]==='${word}'),LESSONS[${lesson-1}].words,'th').opts`);
      assert.ok(excluded.every(value=>!opts.includes(value)),`${lesson}:${word}:${type}`);
    }
  }
  const reading=a.run("qFrom('listen_word',LESSONS[0],LESSONS[0].words.find(w=>w[0]==='长'),LESSONS[0].words,'th')");
  assert.equal(reading.type,'pinyin');assert.equal(reading.ans,'zhǎng');assert.match(reading.context,/长高/);assert.equal(reading.audio,undefined);
});

test('legacy resumes rebuild unsafe prompts while keeping position, score and learning records',()=>{
  const a=app();
  a.run(`const s=load();s.xp=240;s.lessons['1']={word:{best:80,stars:2,plays:1}};s.resume['2:word']={v:2,lid:2,stage:'word',lang:'th',title:'旧题',i:1,correct:1,xp:10,hearts:3,wordStats:{},qs:[0,1].map(()=>({type:'sentence',wi:12,ans:'碗',prompt:'请给我一个____。',opts:['碗','勺子','筷子','用']}))};save(s);startStage(2,'word');`);
  assert.equal(a.run('game.i'),1);assert.equal(a.run('game.correct'),1);assert.equal(a.run('game.xp'),10);
  assert.equal(a.run('game.qs[1].clue'),undefined);assert.match(a.run('game.qs[1].prompt'),/米饭/);
  assert.equal(a.run('game.qs[1].contextId'),'ctx-2-碗');assert.equal(a.run('game.qs[1].revision'),4);
  assert.equal(a.state.xp,240);assert.equal(a.state.lessons['1'].word.best,80);
});

test('resuming lesson one uses the selected meaning language, preserving the fifth question and all progress',()=>{
  for(const selected of ['both','en','th'])for(const old of ['both','en','th']){
    const a=app();
    a.run(`const l=LESSONS[0],wi=l.words.findIndex(w=>w[0]==='号码');const qs=buildWordStage(l,'${old}').map(packQuestion);qs[4]=packQuestion(qFrom('en_cn',l,l.words[wi],l.words,'${old}'));const s=load();s.settings.meaning='${selected}';s.xp=240;s.lessons['2']={word:{best:80,stars:2,plays:1}};s.resume['1:word']={v:3,lid:1,stage:'word',lang:'${old}',i:4,correct:3,xp:30,hearts:0,wrongWis:[wi],wordStats:{['1:号码']:{correct:1,total:1}},qs};save(s);startStage(1,'word');`);
    assert.equal(a.run('game.lang'),selected);
    assert.equal(a.run('game.i'),4);assert.equal(a.run('game.qs.length'),67);
    assert.equal(a.run('game.qs[4].prompt'),a.run(`meaningText(LESSONS[0],LESSONS[0].words.find(w=>w[0]==='号码'),'${selected}')`));
    assert.equal(a.run('game.qs[4].ans'),'号码');
    assert.equal(a.run('game.correct'),3);assert.equal(a.run('game.xp'),30);assert.equal(a.run('game.hearts'),0);
    assert.equal(a.run('game.wrong[0][0]'),'号码');assert.equal(a.run("game.wordStats['1:号码'].correct"),1);
    assert.equal(a.state.xp,240);assert.equal(a.state.lessons['2'].word.best,80);
    if(selected==='both')assert.match(a.run('game.qs[4].label'),/英泰/);
    a.run('quitGame();');
    assert.equal(a.state.resume['1:word'].lang,selected);assert.equal(a.state.resume['1:word'].i,4);
    assert.equal(a.state.xp,240);
  }
});

test('review, mistakes, results and empty-state alerts include Chinese and Thai',()=>{
  const a=app();a.run('renderReview();renderMistakes();renderVocab();startDailyReview();startWeakReview();clearMistakes();');
  for(const id of ['reviewPage','mistakesPage','vocabPage'])assert.match(a.elements.get(id).innerHTML,/[\u0E00-\u0E7F]/);
  assert.equal(a.messages.length,3);for(const message of a.messages){assert.match(message,/[\u4E00-\u9FFF]/);assert.match(message,/[\u0E00-\u0E7F]/);}
  a.run("game={mode:'review',title:'测试 / ทดสอบ',lang:'th',qs:[qFrom('sentence',LESSONS[1],LESSONS[1].words[12],LESSONS[1].words,'th')],i:0,correct:1,xp:10,hearts:3,wrong:[]};finishGame();");
  assert.match(a.elements.get('qcard').innerHTML,/กลับหน้าบทเรียน/);assert.match(a.elements.get('qcard').innerHTML,/ฝึกอีกครั้ง/);
});

test('published backend error messages include both Chinese and Thai',()=>{
  const source=readFileSync(new URL('../cloudflare/worker.mjs',import.meta.url),'utf8');
  const messages=[...source.matchAll(/new HttpError\([^,]+,'([^']+)'/g)].map(match=>match[1]);
  assert.ok(messages.length>20);
  for(const message of messages){assert.match(message,/[\u4E00-\u9FFF]/);assert.match(message,/[\u0E00-\u0E7F]/);}
});

test('fixed bank has six complete items per lesson and no target copied into the question',()=>{
  const a=app();const bank=a.run('CONTEXT_BANK');
  assert.equal(bank.length,108);assert.equal(new Set(bank.map(q=>q.id)).size,108);
  for(let lesson=1;lesson<=18;lesson++)assert.equal(bank.filter(q=>q.lesson===lesson).length,6);
  for(const item of bank){
    assert.equal(item.stem.split('____').length,2,item.id);assert.ok(!item.stem.includes(item.word),item.id);
    assert.equal(item.choices.length,4,item.id);assert.equal(new Set(item.choices).size,4,item.id);
    assert.equal(item.choices.filter(o=>o===item.word).length,1,item.id);
    assert.match(item.reason,/[\u4E00-\u9FFF]/,item.id);assert.match(item.reasonTh,/[\u0E00-\u0E7F]/,item.id);
  }
});

test('sentence stages and review never revive unreviewed fill-ins or generate new context options',()=>{
  const a=app();
  assert.equal(a.run("LESSONS.every(l=>{const qs=buildStage(l,'sentence','th');return qs.length===6&&new Set(qs.map(q=>q.contextId)).size===6&&qs.every(q=>q.type==='sentence'&&contextItem(l,q.w)?.id===q.contextId);})"),true);
  const one=a.run("qFrom('sentence',LESSONS[0],LESSONS[0].words.find(w=>w[0]==='重要'),LESSONS[0].words,'th')");
  assert.equal(one.type,'en_cn');
  assert.equal(a.run("CONTEXT_BANK.every(item=>{const l=LESSONS[item.lesson-1],w=l.words.find(w=>w[0]===item.word);return Array.from({length:8},()=>qFrom('sentence',l,w,[],'th')).every(q=>q.opts.length===4&&q.opts.every(o=>item.choices.includes(o)));})"),true);
});

test('answer explanations are shown after answering, never as a Thai answer clue before the question',()=>{
  const a=app();
  a.run("game={mode:'review',title:'测试 / ทดสอบ',lang:'th',qs:[qFrom('sentence',LESSONS[0],LESSONS[0].words.find(w=>w[0]==='行李'),LESSONS[0].words,'th')],i:0,correct:0,xp:0,hearts:3,wrong:[]};renderQ();");
  const before=a.elements.get('qcard').innerHTML;
  assert.doesNotMatch(before,/question-clue|สัมภาระ|行李是旅行/);
  a.run("answer({dataset:{v:'行李'},classList:{add(){}}});");
  const after=a.elements.get('feed').innerHTML;
  assert.match(after,/为什么选这个词/);assert.match(after,/เหตุผลของคำตอบ/);assert.match(after,/总称/);
});

test('the reported lesson-one seventh question migrates without resetting the saved position or XP',()=>{
  const a=app();
  a.run(`const qs=buildWordStage(LESSONS[0],'th').map(packQuestion);qs[6]={type:'sentence',wi:7,prompt:'我的____在这里。',ans:'行李',opts:['箱子','行李','护照','号码']};const s=load();s.xp=300;s.resume['1:word']={v:3,lid:1,stage:'word',lang:'th',i:6,correct:4,xp:40,hearts:2,qs};save(s);startStage(1,'word');`);
  assert.equal(a.run('game.i'),6);assert.equal(a.run('game.qs.length'),67);assert.equal(a.run('game.correct'),4);assert.equal(a.run('game.xp'),40);
  assert.equal(a.run('game.qs[6].contextId'),'ctx-1-行李');assert.match(a.run('game.qs[6].prompt'),/合起来叫/);
  assert.equal(a.state.xp,300);
});
