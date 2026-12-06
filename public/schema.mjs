// One validation contract for browser drafts, imports and server records.
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const num = (v, max = 1e8) => Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
const str = (v, n = 300) => typeof v === 'string' ? v.slice(0, n) : '';
const date = v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
const stages = ['word', 'listen', 'sentence', 'boss'];
const types = ['cn_en', 'en_cn', 'pinyin', 'listen_word', 'listen_mean', 'sentence'];
function entries(v, filter, map, max = 1000) {
  return Object.fromEntries(Object.entries(obj(v)).filter(([k]) => filter(k)).slice(0, max).map(([k, x]) => [k, map(obj(x))]));
}
const wordKey = k => /^(?:[1-9]|1[0-8]):[^<>"'&\s]{1,30}$/.test(k);
export function cleanState(input) {
  const s = obj(input), settings = obj(s.settings);
  return {
    xp: num(s.xp), streak: num(s.streak, 50000), lastActive: date(s.lastActive), answered: num(s.answered),
    settings: {pinyin: settings.pinyin !== false, audio: settings.audio !== false, meaning: ['en','th','both'].includes(settings.meaning) ? settings.meaning : 'both'},
    lessons: entries(s.lessons, k => /^(?:[1-9]|1[0-8])$/.test(k), l => entries(l, k => stages.includes(k), v => ({best:num(v.best,100), stars:num(v.stars,3), plays:num(v.plays)}),4),18),
    srs: entries(s.srs, wordKey, c => ({reps:num(c.reps), interval:num(c.interval,60), due:date(c.due)||'2000-01-01', correct:num(c.correct), wrong:num(c.wrong), lapses:num(c.lapses), last:date(c.last)})),
    mistakes: entries(s.mistakes, wordKey, m => ({count:num(m.count),lastWrong:date(m.lastWrong)})),
    resume: entries(s.resume, k => /^(?:[1-9]|1[0-8]):(word|listen|sentence|boss)$/.test(k), r => ({
      v:3, lid:num(r.lid,18), stage:stages.includes(r.stage)?r.stage:'word', title:str(r.title,100),
      lang:['en','th','both'].includes(r.lang)?r.lang:'both', i:num(r.i,200), correct:num(r.correct,200), xp:num(r.xp,2000), hearts:num(r.hearts,3),
      wrongWis:(Array.isArray(r.wrongWis)?r.wrongWis:[]).slice(0,200).map(n=>num(n,100)),
      wordStats:entries(r.wordStats,wordKey,v=>({correct:num(v.correct,3),total:num(v.total,3)})),
      qs:(Array.isArray(r.qs)?r.qs:[]).slice(0,200).map(q=>{q=obj(q);return {
        revision:num(q.revision,10), type:types.includes(q.type)?q.type:'cn_en', label:str(q.label,100), prompt:str(q.prompt), ans:str(q.ans),
        opts:(Array.isArray(q.opts)?q.opts:[]).slice(0,4).map(x=>str(x)), wi:num(q.wi,100), round:num(q.round,3), roundTotal:num(q.roundTotal,3), audio:!!q.audio
      };})
    }),72)
  };
}
