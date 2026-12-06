// Shared wording and conservative distractor rules. Chinese examples remain learning material.
const QUESTION_REVISION=4;
const LESSON_THAI=[
  ['เราจะไปรับพวกคุณที่สนามบิน','สนามบินและการไปรับ'],
  ['อยากกินอะไรก็สั่งได้เลย','สั่งอาหารและอาหารเดลิเวอรี'],
  ['หมู่บ้านนี้ดีทีเดียว','ที่อยู่อาศัยและการย้ายบ้าน'],
  ['โรงแรมนี้ไม่เหมือนที่อื่นเลย','ท่องเที่ยวและที่พัก'],
  ['ถ่ายรูปแบบนี้ถึงจะสวย','ถ่ายรูปและความสนใจ'],
  ['บนรถไฟความเร็วสูงก็สั่งอาหารเดลิเวอรีได้','การเดินทางและรถไฟความเร็วสูง'],
  ['กระโปรงตัวนั้นสวยกว่ากางเกงขาสั้น','ซื้อของและการเปรียบเทียบ'],
  ['วันนี้ฉันออกจากโรงพยาบาลแล้ว','สุขภาพและการพบแพทย์'],
  ['เล่นไม่เก่งก็ไม่เป็นไร','กีฬาและการแข่งขัน'],
  ['พรุ่งนี้ค่อยคืนหนังสือให้ฉัน','การเรียนและการสอบ'],
  ['ดูเหมือนว่าฉันจะแก้ปัญหานี้ไม่ได้','งานและการแก้ปัญหา'],
  ['ฤดูนี้อากาศเปลี่ยนแปลงเร็วมาก','อากาศและฤดูกาล'],
  ['เพื่อนบ้านคนใหม่ของฉันมาจากสหราชอาณาจักร','เพื่อนบ้านและวัฒนธรรม'],
  ['หนังสือเล่มนี้ถูกคนอื่นยืมไปแล้ว','ชีวิตในโรงเรียนและประโยคกรรมวาจก'],
  ['ฉันเป็นคนหนานจิงครึ่งหนึ่งแล้ว','เมืองและท้องถิ่น'],
  ['ฉันได้ยินว่าแพนด้าบางตัวไปต่างประเทศแล้ว','แพนด้าและสัตว์'],
  ['ฉันจะเรียนรู้จากคนที่ตั้งใจให้มากขึ้น','นิสัยและทัศนคติในการเรียน'],
  ['ฉันห่อเกี๊ยวเป็นแล้ว','ตรุษจีน การเติบโต และการเปลี่ยนแปลง']
];
const SYNONYM_GROUPS=[
  ['以为','认为'],['像','好像','看来'],['丢','不见'],['着急','急','担心'],
  ['好久','久','半天'],['应该','该'],['必须','得'],['需要','要求'],
  ['除了','以外'],['照','照相','拍照'],['感兴趣','兴趣'],['总是','总','一直'],
  ['常','常常','常用','常见'],['练','练习','锻炼'],['受到','得到','收到','收'],
  ['或者','或'],['变','变化','变成'],['关心','关注','注意','担心'],
  ['办法','方法','做法'],['只有','只','只是','只能'],['关','关机'],
  ['刚','刚刚','刚才'],['了解','明白','认得','懂得','清楚'],
  ['遇到','遇见','见面'],['地点','地方'],['聊','聊天儿'],['可','可是'],
  ['结束','完成'],['节','节日'],['发生','出生'],['提高','发展'],
  ['房子','屋子','室'],['请假','休假','放假'],['容易','简单'],['一块儿','一起']
];
// Reading a bare multi-pronunciation character aloud is unreliable across device voices.
const CONTEXT_READING=new Set(['长','还','行','差','得','只','种','会','为','干','着','便','数','量','乐','转','教','发','难']);
function lessonTitle(l){return `第${l.id}课 / บทที่ ${l.id} · ${l.title}`;}
function stageTitle(l,stage){const st=STAGES.find(s=>s.id===stage);return `第${l.id}课 / บทที่ ${l.id} · ${st.name} / ${st.thai}`;}
function definitionParts(value){
  return String(value).normalize('NFKC').toLowerCase().replace(/\([^)]*\)/g,'').split(/[;,/·]/).map(s=>s.trim().replace(/^(?:be |a |an |the |การ|ความ)/,'').replace(/[\s.。…-]/g,'')).filter(Boolean);
}
function definitionsOverlap(a,b){
  return definitionParts(a).some(x=>definitionParts(b).some(y=>x===y||((x.length>=3&&y.length>=3)&&(x.includes(y)||y.includes(x)))));
}
function ambiguousAlternative(l,a,b){
  if(a[0]===b[0]||plainPy(a[1])===plainPy(b[1]))return true;
  if(SYNONYM_GROUPS.some(group=>group.includes(a[0])&&group.includes(b[0])))return true;
  // Exclude overlapping senses in either source language, irrespective of the selected display mode.
  return definitionsOverlap(a[2],b[2])||definitionsOverlap(thaiText(l,a),thaiText(l,b));
}
function optionKey(value){return String(value).normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();}
function questionTypeFor(type,w,l){
  if(type==='sentence'&&!contextItem(l,w))type='en_cn';
  if(['listen_word','listen_mean'].includes(type)&&CONTEXT_READING.has(w[0]))type='pinyin';
  if(type==='pinyin'&&!w[3].includes(w[0]))type='en_cn';
  return type;
}
