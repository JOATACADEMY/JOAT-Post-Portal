"use strict";
const $=id=>document.getElementById(id), sound=t=>window.JOATSound?.sound(t);
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
let active="",clock=null,delay=null,deadline=0,finished=false,level=0,bank=[],index=0,correct=0,expected=0,first=null,second=null,matched=0,moves=0,locked=false,deckSize=0;
const times=[180,150,120], memTimes=[120,110,100], pairs=[6,10,15];
function stop(){clearInterval(clock);clearTimeout(delay);clock=null;delay=null;finished=true;}
function panel(name){window.stopWorkshopTools?.();stop();active=name;level=+$("difficulty").value;["math","memory","draw","tools"].forEach(n=>$(n+"Panel").hidden=n!==name);finished=false;}
function timer(seconds,render,end){deadline=Date.now()+seconds*1000;function tick(){let left=Math.max(0,Math.ceil((deadline-Date.now())/1000));render(left);if(!left){stop();sound("finish");end();}}tick();clock=setInterval(tick,200);}
function makeBank(l){let a=[];function add(q,v){a.push({q,v});}
for(let i=1;i<=20;i++){let x=i+3,y=(i%9)+2;
add(`${x} + ${y}`,x+y);add(`${x*y} − ${y}`,x*y-y);add(`${x} × ${y}`,x*y);add(`${x*y} ÷ ${y}`,x);
if(l===0){add(`${x} + ${y} × 2`,x+y*2);add(`(${x} + ${y}) × 2`,(x+y)*2);}
if(l===1){add(`${x}² − ${y}`,x*x-y);add(`25% of ${x*4}`,x);add(`Solve: 3x + ${y} = ${3*x+y} (x)`,x);add(`${x} + (−${y})`,x-y);}
if(l===2){add(`${x}² + ${y}²`,x*x+y*y);add(`Solve: ${y}x − ${x} = ${y*x-x} (x)`,x);add(`15% of ${x*20}`,x*3);add(`(${x} + ${y})²`,(x+y)**2);add(`√${x*x}`,x);add(`2³ × ${x} − ${y}`,8*x-y);}
}return a;}
function mathStats(left){$("mathScore").textContent=`Question ${Math.min(index+1,20)}/20 · Score ${correct*5}/100 · Time ${left}s`;}
function showQ(){if(index>=20){endMath();return;}expected=bank[index].v;$("question").textContent=bank[index].q;$("answer").value="";mathStats(Math.max(0,Math.ceil((deadline-Date.now())/1000)));}
function endMath(){stop();$("question").textContent=`Finished — ${correct*5}/100`;$("answerForm").hidden=true;$("feedback").textContent="Challenge complete. Restart to play a new selection.";sound("finish");}
function startMath(){panel("math");bank=shuffle(makeBank(level)).slice(0,20);index=0;correct=0;$("feedback").textContent="";$("answerForm").hidden=false;timer(times[level],mathStats,endMath);showQ();}
$("answerForm").onsubmit=e=>{e.preventDefault();if(finished||active!=="math")return;let ok=Math.abs(Number($("answer").value)-expected)<1e-8;if(ok)correct++;sound(ok?"correct":"wrong");$("feedback").textContent=ok?"Correct!":`Answer: ${expected}`;index++;showQ();$("answer").focus();};
let memLeft=0;
function memStats(left=memLeft){memLeft=left;let score=Math.max(0,Math.round(100*matched/deckSize)-Math.max(0,moves-matched));$("memoryScore").textContent=`Pairs ${matched}/${deckSize} · Moves ${moves} · Score ${score}/100 · Time ${left}s`;}
function endMem(){stop();locked=true;$("memoryScore").textContent+=" · Finished";document.querySelectorAll("#cards button").forEach(b=>b.disabled=true);}
function startMemory(){panel("memory");first=second=null;matched=moves=0;locked=false;deckSize=pairs[level];let symbols=["▲","●","◆","★","☀","♥","☂","☾","✿","♣","♠","♫","✚","⬟","⬢","◈"];let deck=shuffle([...symbols.slice(0,deckSize),...symbols.slice(0,deckSize)]);$("cards").replaceChildren();
deck.forEach((v,i)=>{let b=document.createElement("button");b.type="button";b.textContent="?";b.setAttribute("aria-label",`Hidden card ${i+1}`);b.onclick=()=>flip(b,v,i);$("cards").append(b);});timer(memTimes[level],memStats,endMem);}
function flip(b,v,i){if(finished||locked||b.disabled||first?.b===b)return;b.textContent=v;b.setAttribute("aria-label",`Card ${i+1}: ${v}`);if(!first){first={b,v,i};return;}second={b,v,i};moves++;if(first.v===v){first.b.disabled=second.b.disabled=true;matched++;first=second=null;sound("correct");memStats();if(matched===deckSize){endMem();sound("finish");}}else{locked=true;sound("wrong");memStats();delay=setTimeout(()=>{for(let x of [first,second]){x.b.textContent="?";x.b.setAttribute("aria-label",`Hidden card ${x.i+1}`);}first=second=null;locked=false;},700);}}
$("mathGame").onclick=startMath;$("memoryGame").onclick=startMemory;$("resetMath").onclick=startMath;$("resetMemory").onclick=startMemory;
$("difficulty").onchange=()=>{if(active==="math")startMath();else if(active==="memory")startMemory();else if(active==="draw")window.startDrawingLab?.();else if(active==="tools")window.startWorkshopTools?.();};

