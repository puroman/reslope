(function(){var e=Object.defineProperty,t=(e,t,n)=>()=>{if(n)throw n[0];try{return e&&(t=e(e=0)),t}catch(e){throw n=[e],e}},n=(t,n)=>{let r=Object.setPrototypeOf({},null);for(var i in t)e(r,i,{get:t[i],enumerable:!0});return n&1||e(r,Symbol.toStringTag,{value:`Module`}),n&2?r:Object.preventExtensions(r)};for(let e of[`localStorage`,`sessionStorage`]){let t=new Map;Object.defineProperty(window,e,{configurable:!0,value:{get length(){return t.size},key:e=>[...t.keys()][e]??null,getItem:e=>t.get(e)??null,setItem:(e,n)=>void t.set(e,String(n)),removeItem:e=>void t.delete(e),clear:()=>t.clear()}})}Object.defineProperty(navigator,"platform",{configurable:!0,value:`MacIntel`});var r=String.raw`
const zone = "Europe/London";
const goal = 20;
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year:"numeric", month:"2-digit", day:"2-digit" });
const date = instant => calendar.format(instant);
const today = () => date(Date.now());
const uuid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
const message = value => $("#message").textContent = value;
const dates = () => {
  const start = new Date(today() + "T12:00Z");
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return Array.from({length:7}, (_,i) => date(start.getTime() + i * 86400000));
};
const form = $("#workout");
const sample = !window.reslope;
let db, alerts, me = "sample", journal, local, members = [], logs = [], imports = [];
let active, operation, rosterReady = false, checking = false, working = false, lastDraft = Promise.resolve();
const scores = new Map(), watching = new Map();
function valid(a) {
  return a && typeof a.day === "string" && /^\d{4}-\d\d-\d\d$/.test(a.day) &&
    typeof a.sport === "string" && Number.isInteger(a.minutes) && a.minutes > 0 && a.minutes <= 1440;
}
function chart() {
  const days = dates();
  const minutes = days.map(day => logs.filter(a => a.day === day).reduce((n,a) => n + a.minutes, 0));
  const peak = Math.max(goal, ...minutes);
  $("#plot").replaceChildren(...minutes.map((n,i) => {
    const column = node("div","");
    const label = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i];
    const bar = node("i","");
    bar.style.height = 4 + Math.round(70 * n / peak) + "px";
    column.append(node("b",n), bar, node("span",label));
    column.setAttribute("aria-label", label + " " + n + " minutes");
    return column;
  }));
  $("#total").textContent = minutes.reduce((n,m) => n + m,0) + " min";
  $("#week").textContent = days[0].slice(5) + " – " + days[6].slice(5) + " · Personal";
}
function board() {
  const days = dates().slice(0,5);
  const rows = members.map(m => {
    const entries = scores.get(m.id) || [];
    const counts = days.map(day => day > today() ? 0 : entries.filter(a => a.day === day).reduce((n,a) => n+a.minutes,0));
    return {...m, counts, stamps:counts.filter(n=>n>=goal).length};
  }).sort((a,b)=>b.stamps-a.stamps || a.name.localeCompare(b.name));
  $("#players").replaceChildren(...rows.map(row => {
    const line = node("article","");
    const strip = node("span","");
    row.counts.forEach((n,i) => {
      const hit = n >= goal;
      const mark = node("i", hit ? "✓" : "MTWTF"[i], hit ? "stamp" : "");
      mark.title = days[i] + " · " + n + " min";
      mark.setAttribute("aria-label", mark.title + (hit ? ", earned" : ""));
      strip.append(mark);
    });
    line.append(node("b",row.name + (row.id === me ? " (you)" : "")), strip, node("strong",row.stamps+"/5"));
    return line;
  }));
  const leaders = rows.filter(r => r.stamps && r.stamps === rows[0].stamps);
  const finished = today() > days[4];
  $("#result").textContent = !leaders.length ? "Waiting for the first stamp." :
    leaders.map(r => r.name).join(" & ") + (finished ? (leaders.length>1 ? " choose together." : " picks breakfast!") : " · in front");
  $("#clock").textContent = zone + " · Resets Monday. Late entries count for their original week.";
}
function control(label, action) {
  const el = node("button",label);
  el.type = "button";
  el.onclick = action;
  return el;
}
const mine = () => members.some(m => m.id === me);
function render() {
  chart();
  board();
  $("#join").hidden = sample || local?.offline || !rosterReady || mine();
  $("#history").replaceChildren(...logs.map(item => {
    const el = node("article","", "entry");
    const shared = scores.get(me)?.some(score => score.id === item.id);
    const status = shared ? "Shared" : !scores.has(me) ? "Checking sharing…" : "Private";
    el.append(node("h3", item.sport + " · " + item.minutes + " min"), node("small", item.day + " · " + status));
    if (item.note) el.append(node("p", String(item.note)));
    const buttons = node("div","", "row");
    const change = control("Edit", () => { loadActivity(item); form.scrollIntoView(); });
    change.disabled = !!active && active.dirty;
    buttons.append(change);
    if (mine() && scores.has(me)) buttons.append(control(shared ? "Review sharing" : "Share result", async () => {
      if (sample) {
        const list = scores.get(me).filter(a=>a.id !== item.id);
        scores.set(me, shared ? list : list.concat(item));
        render();
        return;
      }
      try {
        await db.requestShare(journal + "/" + item.id);
        await readScore(me);
      } catch { message("Sharing unconfirmed. Check My data before trying again."); }
    }));
    buttons.append(control("Delete", () => {
      $("#remove").hidden = false;
      $("#remove").scrollIntoView();
      $("#no").focus();
      $("#yes").onclick = () => save(item, true);
    }));
    el.append(buttons);
    return el;
  }));
  if (!logs.length) $("#history").append(node("p","Your activities will appear here."));
  const incoming = imports.filter(a => !logs.some(entry=>entry.id===a.id));
  $("#imports").hidden = !incoming.length;
  $("#incoming").replaceChildren(...incoming.map(item=>{
    const add = control(item.day + " · " + item.sport + " · " + item.minutes + " min", () => {
      loadActivity(item);
      changed();
      form.scrollIntoView();
    });
    add.disabled = !!active?.dirty;
    return add;
  }));
}
function countdown() {
  const left = Math.max(0, Math.ceil(((active?.until || 0)-Date.now())/1000));
  $("#skip").hidden = !left;
  $("#rest").textContent = left ? Math.floor(left/60)+":"+String(left%60).padStart(2,"0") : "Ready";
}
function drawSets() {
  const list = active.sets;
  $("#sets").textContent = list.length + (list.length===1 ? " set" : " sets");
  $("#setList").replaceChildren(...list.map(set => node("li",set.lift + " · " + set.weight + " kg × " + set.reps)));
  countdown();
}
function loadActivity(a = {}) {
  active = { id:a.id || uuid(), version:a.version, dirty:!!a.dirty, sets:Array.isArray(a.sets) ? a.sets : [], until:a.until || 0 };
  form.reset();
  $("#sport").value = a.sport || "Run";
  $("#minutes").value = a.minutes ?? 20;
  $("#day").max = today();
  $("#day").value = a.day ?? today();
  $("#note").value = a.note || "";
  $("#training").hidden = a.sport !== "Strength";
  const last = a.exercise || active.sets.at(-1);
  if (last) for (const k of ["lift","reps","seconds","weight"]) $("#"+k).value = last[k];
  $("#cancel").hidden = !a.id;
  $("#heading").textContent = a.version ? "Edit activity" : a.dirty ? "Resume activity" : "Log activity";
  drawSets();
  render();
}
const exercise = () => Object.fromEntries(["lift","weight","reps","seconds"].map(k=>[k,$("#"+k).value]));
function values() {
  return { id:active.id, sport:$("#sport").value, day:$("#day").value, minutes:$("#minutes").valueAsNumber,
    note:$("#note").value.trim(), sets:$("#sport").value==="Strength" ? active.sets : [] };
}
function checkpoint(clear=false) {
  if (!local) return Promise.resolve();
  const record = clear ? null : JSON.parse(JSON.stringify({...active,...values(), exercise:exercise(), operation}));
  lastDraft = lastDraft.then(()=>clear ? local.clearDraft("activity") : local.saveDraft("activity",record))
    .catch(()=>message("This device could not keep a draft. Save before closing."));
  return lastDraft;
}
function changed() {
  $("#training").hidden = $("#sport").value !== "Strength";
  if (!active.dirty) {
    active.dirty = true;
    $("#cancel").hidden = false;
    render();
  }
  checkpoint();
}
form.oninput = changed;
$("#complete").onclick = () => {
  if (!form.reportValidity() || !$("#lift").value.trim()) return;
  const set = exercise();
  active.sets.push(set);
  active.until = Date.now() + Number(set.seconds)*1000;
  if (Number(set.seconds)>0) alerts?.schedule({kind:"rest", id:"rest", at:active.until}).catch(()=>{});
  drawSets();
  changed();
};
function stopRest() {
  active.until = 0;
  alerts?.cancel("rest").catch(()=>{});
  countdown();
}
$("#skip").onclick = () => { stopRest(); changed(); };
$("#no").onclick = () => { $("#remove").hidden = true; };
$("#cancel").onclick = async () => {
  stopRest();
  await checkpoint(true);
  loadActivity();
  message("Draft discarded.");
};
function blocked(state) {
  working = state;
  $("fieldset").disabled = state;
  for (const area of ["#history","#incoming","#remove"]) $(area).inert = state;
}
async function saved(removing) {
  operation = undefined;
  $("#retry").hidden = $("#reconcile").hidden = true;
  $("#remove").hidden = true;
  if (!removing) {
    stopRest();
    await checkpoint(true);
    loadActivity();
  } else await checkpoint(!active.dirty);
  blocked(false);
  render();
  message(sample ? "Sample only · resets on reload." : removing ? "Activity deleted." : "Saved privately.");
}
async function save(item, removing=false) {
  if (working) return;
  blocked(true);
  const {version, ...data} = item;
  if (sample) {
    logs = logs.filter(a=>a.id!==item.id);
    scores.set(me,scores.get(me).filter(a=>a.id!==item.id));
    if (!removing) logs.unshift({...data,version:(version||0)+1});
    return saved(removing);
  }
  const path = journal + "/" + item.id;
  const write = removing ? {action:"delete",path} : {action:"set",path,data};
  if (version) write.if_version = version;
  operation = {key:uuid(),write,removing};
  await checkpoint();
  await submit();
}
async function reconcile(state) {
  const {key,write,removing} = operation;
  const current = await db.doc(write.path).get();
  const describe = item => item ? item.day + " · " + item.sport + " · " + item.minutes + " min" : "No entry";
  $("#comparison").textContent = "This device · " + (removing ? "Delete entry" : describe(write.data)) +
    ". Journal · " + describe(current.data()) + ". Your local change has not been sent again.";
  $("#reconcile").hidden = false;
  $("#discardLocal").onclick = async () => {
    $("#discardLocal").disabled = true;
    try {
      if (state === "conflict") await local.resolve(key);
      await saved(removing);
      message("Local change discarded. Your journal is unchanged.");
    } catch { message("Could not clear this change. Reopen your journal."); }
    finally { $("#discardLocal").disabled = false; }
  };
  message("Check the journal before discarding this local change.");
}
async function submit(resuming=false, automatic=false) {
  if (checking || !operation) return;
  checking = true;
  $("#retry").hidden = true;
  const {key,write,removing} = operation;
  try {
    if (resuming) {
      let state = await local?.status(key);
      if (!automatic && (state === "pending" || state === "blocked")) state = await local.retry(key);
      if (state === "synced") return await saved(removing);
      if (state === "pending" || state === "blocked") {
        message(state === "pending" ? "Saved on this device. Waiting for sync." : "Access changed. Sign in again to retry.");
        $("#retry").hidden = false;
        return;
      }
      // An expired receipt may refer to a workout that was later deleted.
      // Never create another write when the original outcome is unknown.
      return await reconcile(state);
    }
    message("Saving…");
    await db.batch([write], {operationKey:key});
    await saved(removing);
  } catch (error) {
    message(error.code === "pending" ? "Saved on this device. Waiting for sync." : "Save unconfirmed. Reconnect to check your journal.");
    $("#retry").hidden = false;
    if (!resuming && error.code === "conflict") {
      checking = false;
      await submit(true, true);
    }
  } finally { checking = false; }
}
$("#retry").onclick = () => submit(true);
setInterval(()=>{ if (operation && !$("#retry").hidden && !document.hidden) submit(true,true); },5000);
form.onsubmit = event => {
  event.preventDefault();
  const data = values();
  if (!data.day || !valid(data)) return;
  if (!active.version && logs.some(a=>a.sport===data.sport && a.day===data.day && a.minutes===data.minutes)) {
    $("#duplicate").hidden = false;
    $("#again").onclick = () => { $("#duplicate").hidden = true; save(data); };
    return;
  }
  save(active.version ? {...data,version:active.version} : data);
};
$("#different").onclick = () => { $("#duplicate").hidden = true; };
$("#join").onsubmit = async event => {
  event.preventDefault();
  const name = $("#nickname").value.trim();
  if (!name) return;
  try { await db.doc("profile/"+me).set({name}); }
  catch { message("Could not join the standings. Try again."); }
};
function entries(snapshot) {
  return snapshot.docs.map(doc=>({...doc.data(),id:doc.id,version:doc.version})).filter(valid);
}
const scoreList = id => db.collection("scores/"+id+"/activities").orderBy("day","desc").limit(1000);
async function readScore(id) {
  scores.set(id,entries(await scoreList(id).get()));
  render();
}
function roster(snapshot) {
  rosterReady = true;
  members = snapshot.docs.filter(d=>typeof d.data().name==="string").map(d=>({name:d.data().name,id:d.id}));
  const players = new Set([me, ...members.map(m=>m.id)]);
  for (const [id,unsubscribe] of watching) if (!players.has(id)) {
    unsubscribe(); watching.delete(id); scores.delete(id);
  }
  for (const id of players) if (!watching.has(id)) {
    watching.set(id,scoreList(id).onSnapshot(s=>{
      const rows = entries(s), previous = scores.get(id);
      if (id!==me && previous && rows.some(a=>!previous.some(b=>b.id===a.id))) {
        alerts?.schedule({kind:"group",id:"club",at:Date.now()+3000}).catch(()=>{});
      }
      scores.set(id,rows); render();
    },()=>{scores.delete(id);render();message("Reconnect to check scores.");}));
  }
  render();
}
async function start() {
  $("#rule").textContent = "Earn a stamp for each weekday with " + goal + " shared minutes. Most stamps picks Saturday’s bakery. Tied friends choose together.";
  if (sample) {
    members = [{id:me,name:"Sam"},{id:"jo",name:"Jo"}];
    logs = [{id:"example",day:dates()[0],sport:"Cycle",minutes:32,version:1}];
    scores.set(me,logs.slice());
    scores.set("jo",[{day:dates()[0],minutes:25}]);
    loadActivity(); blocked(false);
    return;
  }
  $("#mode").textContent = "Connecting…";
  const user = await window.reslope.use("user");
  db = await window.reslope.use("db");
  me = await user?.id();
  journal = "data/users/" + me + "/private/activities";
  if (!me || !db || !await user.can("write", journal+"/check")) {
    $("#mode").textContent = "Read only";
    message("Open your invitation with the account that joined the club.");
    return;
  }
  local = db.local;
  alerts = await window.reslope.use("alerts");
  const draft = await local?.getDraft("activity").catch(()=>{
    if (!local.offline) local = undefined;
    message("Device drafts unavailable. Keep this app open until saved.");
    return null;
  });
  $("#mode").textContent = local?.offline ? "Offline journal" : "My club";
  loadActivity(draft || {});
  if (local?.offline) {
    $("#join").hidden = true;
    operation = draft?.operation;
    blocked(!!operation);
    if (operation) await submit(true, true);
    else message("Offline. Unlock online to sync your saved activity.");
    return;
  }
  const failed = () => message("Updates paused. Reconnect to refresh your journal.");
  db.collection(journal).orderBy("day","desc").limit(1000).onSnapshot(s=>{
    if (!s.metadata?.hasPendingWrites) { logs = entries(s); render(); }
  },failed);
  db.collection("profile").limit(40).onSnapshot(roster,failed);
  db.doc("data/users/"+me+"/wearables").onSnapshot(s=>{
    const data = s.data()?.activities;
    imports = Array.isArray(data) ? data.filter(a=>Number.isFinite(Date.parse(a?.start))).map(a=>({
      id:a.id,sport:Array.from($("#sport").options).some(o=>o.value===a.sport) ? a.sport : "Other",
      day:date(Date.parse(a.start)),minutes:a.minutes,
    })).filter(a=>typeof a.id==="string" && valid(a)) : [];
    render();
  },failed);
  operation = draft?.operation;
  blocked(!!operation);
  if (operation) await submit(true, true);
}
let day = today();
setInterval(()=>{
  countdown();
  if (today()!==day) {
    day=today(); $("#day").max=day;
    if (!active?.dirty) $("#day").value=day;
    render();
  }
},1000);
window.addEventListener("online",()=>{ if (operation && !$("#retry").hidden) $("#retry").click(); });
start().catch(()=>{ $("#mode").textContent="Disconnected";message("Reconnect and reopen your club."); });
`;function i({css:e,body:t,script:n,...r}){let i=`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${r.title}</title>
<style>
:root{--ink:#1a2632;--muted:#576574;--paper:#f4f6f9;--line:#dae0e6;--accent:#274eae;--wash:#ecf1ff}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.48 system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
main{max-width:1160px;margin:auto;padding:clamp(16px,4vw,54px)}
h1,h2,h3,p,figure{margin:0}
h1,h2,h3{line-height:1.13;letter-spacing:-.035em}
h1{font-size:clamp(32px,5vw,56px)}
h2{font-size:23px}h3{font-size:18px}
small,.muted{font-size:14px;color:var(--muted)}
.kicker{font:600 12px/1.5 ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase}
.row,header{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:28px}
header strong{color:var(--accent)}
.stack{display:grid;gap:16px;align-content:start}
.panel{background:white;border:1px solid var(--line);border-radius:16px;padding:clamp(16px,2.4vw,28px)}
label{display:grid;gap:6px;font-size:14px;font-weight:600}
button,select,input,textarea{max-width:100%;font:inherit;color:inherit;background:white;border:1px solid var(--line);border-radius:9px;padding:10px 14px;min-height:44px}
input,select,textarea{font-size:16px;font-weight:400}
button,select,summary,input[type=checkbox]{cursor:pointer}
button{font-weight:600}
button.primary,button[aria-pressed=true]{background:var(--accent);color:white;border-color:transparent}
button:hover:enabled,select:hover{border-color:var(--accent);filter:brightness(.96)}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:3px solid #1973e3;outline-offset:3px}
input[type=checkbox]{accent-color:var(--accent);width:21px;height:21px;flex:none;margin:0}
[hidden]{display:none!important}
.pill{display:inline-block;border-radius:20px;padding:4px 10px;font-size:13px;background:var(--wash);color:var(--accent);font-weight:600}
@media(max-width:600px){header{gap:6px;margin-bottom:20px}.row{gap:8px}}
${e}
</style>
</head>
<body>
<main>
${t}
</main>`,a=`
</body>
</html>
`,o=`
<script>
"use strict";
const $ = selector => document.querySelector(selector);
function node(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

${n}
<\/script>`;return{...r,previewHtml:i.replace(`<main>`,`<main inert style="zoom:.75">`)+a,files:{"index.html":i+o+a}}}var a=`data/users/{self}/private/activities`,o=[`Run`,`Strength`,`Cycle`,`Walk`,`Swim`,`Yoga`,`Other`],s=i({id:`activity-club`,title:`Saturday Club`,aliases:[`workout tracker`,`fitness competition`,`gym log`,`running club`,`activity journal`,`strength training`,`exercise with friends`],description:`Log workouts privately, track sets and rest times, and share selected results with friends. Earn five stamps to choose Saturday’s breakfast.`,instructions:`Keep the copy private. Invite each friend with Can use app. In index.html edit the club name, time zone and the number of minutes per stamp. Keep the sport names and input limits in sync with db.actions.logWorkout. Use the personal journal for logs, then let each member review results before sharing. No sample entries are saved.`,capabilities:{user:{},alerts:!0,db:{rules:[{path:``,read:`interact`,write:`owner`},{path:`data/users/{self}`,read:`self`,write:`self`},{path:`profile/{self}`,write:`interact`},{path:`scores/{self}`,write:`interact`}],sharing:[{collection:`activities`,target:`scores`,fields:[`sport`,`day`,`minutes`]}],actions:{logWorkout:{description:`Record one private workout. Reuse the same ID on retry. Use the club date in Europe/London, YYYY-MM-DD. Only the person can share a result in the app.`,operation:`create`,path:a+`/{id}`,input:{id:{type:`string`},day:{type:`string`,format:`date`,maxLength:10},sport:{type:`string`,enum:o},minutes:{type:`integer`,min:1,max:1440},note:{type:`string`,maxLength:500,optional:!0}}},getProgress:{description:`List my personal workouts, including activities logged from the phone.`,operation:`list`,path:a},getWorkout:{operation:`get`,path:a+`/{id}`,input:{id:{type:`string`}}}}}},css:`
:root{--paper:#f9f6ee;--ink:#18372f;--muted:#53675f;--line:#d7ded4;--accent:#14583f;--wash:#d6f4c7}
main{max-width:520px;padding:22px 16px 60px}
header{margin-bottom:22px}header strong{letter-spacing:-.03em}
h1{font:italic 700 clamp(34px,10vw,46px)/1.08 Georgia,serif;letter-spacing:-.045em}
h2{font-size:21px}h3{font-size:17px}section,details{margin-top:22px}summary{font-weight:650}
fieldset{margin:0;padding:0;border:none}
input,select{width:100%;padding:11px 10px}
button{padding:10px 12px}button.primary{width:100%}
#message{display:block;padding:7px 0;min-height:36px}
#plot{display:flex;align-items:end;gap:5px;padding:16px 8px 10px;background:var(--accent);color:#fff;border-radius:18px;margin:15px 0 8px}
#plot div{display:grid;text-align:center;gap:5px;flex:1;font-size:13px}
#plot i{width:66%;background:#bff395;display:block;margin:auto;border-radius:7px 7px 2px 2px}
#plot b{color:#e3ffd4}#plot span{font-size:11px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#day::-webkit-calendar-picker-indicator{background:none;width:0;padding:0}
#rest{font-variant-numeric:tabular-nums;font-weight:700}#setList{padding:0;list-style:none;margin:0;font-size:14px}
#training{border-top:1px solid var(--line);padding-top:12px}
#players article,.entry{padding:14px 0;border-bottom:1px solid var(--line)}
#players article{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
#players span{display:inline-flex;gap:4px}
#players i{font-size:12px;font-weight:700;font-style:normal;text-align:center;line-height:24px;border-radius:50%;width:24px;background:#e5e8dc}
#players .stamp{color:white;background:var(--accent)}
.entry .row{margin-top:8px;gap:6px}.entry button{font-size:14px}
#board p{margin:6px 0}#board{border-top:1px solid var(--line);padding-top:20px}
#join{margin:12px 0}#join label{flex:1 1 130px}
#remove{background:#fff6ec;padding:12px;border-radius:12px}
`,body:`<header><strong>Saturday Club</strong><small id="mode">Sample · This visit only</small></header>
<h1>This week</h1>
<div id="plot" aria-label="Daily minutes"></div>
<div class="row"><strong id="total">0 min</strong><small id="week">Personal activity · Mon – Sun</small></div>
<small role="status" id="message"></small>
<button id="retry" hidden>Retry sync</button>
<section id="reconcile" hidden><h2>Review your unsynced change</h2>
  <p id="comparison"></p>
  <button id="discardLocal">Discard local change and use journal</button>
</section>
<form id="workout" class="panel">
  <fieldset class="stack" disabled>
    <div class="row"><h2 id="heading">Log activity</h2><span class="pill">Private</span></div>
    <div class="pair"><label>Activity<select id="sport">${o.map(e=>`<option>`+e+`</option>`).join(``)}</select></label>
    <label>Minutes<input type="number" id="minutes" min="1" max="1440" required value="20"></label></div>
    <div class="stack" id="training" hidden>
      <label>Exercise<input id="lift" value="Squat" maxlength="64"></label>
      <div class="pair"><label>Weight (kg)<input id="weight" type="number" min="0" max="2000" step=".25" value="25"></label>
        <label>Reps<input id="reps" type="number" min="1" max="1000" value="8"></label></div>
      <div class="pair"><label>Rest (sec)<input type="number" min="0" max="3600" value="60" id="seconds"></label>
        <label>Timer<output id="rest">Ready</output></label></div>
      <div class="row"><button id="complete" type="button">Complete set</button><button id="skip" type="button" hidden>Skip rest</button><b id="sets"></b></div>
      <ol id="setList"></ol>
    </div>
    <label>Club date<input type="date" id="day" required></label>
    <label>Personal note<input maxlength="500" id="note" placeholder="Optional"></label>
    <button class="primary" id="save">Save privately</button>
    <div id="duplicate" hidden>A similar entry already exists.
      <button type="button" id="different">Check entry</button>
      <button type="button" id="again">Save another</button>
    </div>
    <button hidden id="cancel" type="button">Discard changes</button>
  </fieldset>
</form>
<section id="imports" hidden><h2>From your device</h2><div id="incoming"></div></section>
<section id="board">
  <h2>The breakfast race</h2>
  <p id="rule">Earn a stamp for each weekday with 20 shared minutes. Most stamps picks Saturday’s bakery. Tied friends choose together.</p>
  <small id="clock"></small>
  <form class="row" id="join" hidden>
    <label>Visible to the club<input id="nickname" placeholder="Your nickname" required maxlength="32"></label>
    <button>Join standings</button>
  </form>
  <div id="players"></div>
  <p id="result" role="status"></p>
</section>
<section><h2>My journal</h2><small>Only a reviewed result can appear in the club.</small>
  <div id="history"></div>
</section>
<section class="stack" id="remove" hidden><b>Delete this activity and its shared result?</b>
  <div class="row"><button id="yes">Delete activity</button><button id="no">Keep it</button></div></section>
<details><summary>Timers, imports and privacy</summary>
  <p>In Reslope’s More menu, use App alerts to choose notifications, Wearable data to import activities and My data to review or withdraw shared results. Changing a shared activity removes its old score. Review the new result before sharing it again.</p>
</details>`,script:r}),c=[{name:`Space rental`,amount:2400,color:`#22564c`},{name:`Materials`,amount:1200,color:`#d77e3c`},{name:`Guest teachers`,amount:1800,color:`#8e85c8`},{name:`Catering`,amount:600,color:`#c1b66a`}],l=i({id:`budget-planner`,title:`Budget planner`,description:`Model event costs, see the breakdown by category and test how spending changes the available budget.`,aliases:[`expense calculator`,`cost breakdown`,`budgeting`,`plan spending`,`financial plan`,`what if`,`event budget`,`money left`,`remaining funds`,`balance after expenses`,`vendor payment`,`paying suppliers`,`spending limits`,`cash allocation`],instructions:`Update the budget input and costs array in index.html. Enter whole USD amounts. The ring shows each category as a share of total spending. Reset returns to your starting amounts and reload clears the scenario.`,css:`
:root{--paper:#f1f5ec;--ink:#15382e;--accent:#22564c;--line:#cdd7cd}
section{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:5%;margin-top:36px}
#ring{margin:auto;width:min(100%,340px);aspect-ratio:1;border-radius:50%;display:grid;place-items:center;background:conic-gradient(#22564c 40%,#d77e3c 40% 60%,#8e85c8 60% 90%,#c1b66a 90%)}
#ring div{border-radius:50%;width:74%;height:74%;background:var(--paper);display:grid;place-content:center;text-align:center}
#total{font:clamp(28px,4vw,52px)/1.3 Georgia,serif;letter-spacing:-.05em}
#balance{text-align:center;font-size:22px;font-weight:bold}
#balance.over{color:#962e0e}
label{display:flex;align-items:center;gap:10px;font-weight:500;font-size:16px}
input{margin-left:auto;width:38%;text-align:right}
label i{width:12px;height:12px;border-radius:50%;flex:none}
#costs{border-top:1px solid var(--line);padding-top:16px}
@media(max-width:720px){section{grid-template-columns:1fr;gap:24px;margin-top:20px}#ring{width:210px}}
`,body:`<header><strong>◉ &nbsp; Commons &nbsp; / &nbsp; Events</strong><small>Sample budget · Session only</small></header>
<h1>Summer workshops</h1>
<section>
  <figure class="stack">
    <div id="ring"><div><span class="kicker">Total cost</span><strong id="total">$6,000</strong></div></div>
    <output id="balance">$1,500 left</output>
  </figure>
  <form class="panel stack">
    <h2>Plan costs <small>USD</small></h2>
    <label><b>Budget</b><input id="budget" type="number" required min="0" max="1000000" value="7500"></label>
    <div id="costs" class="stack">${c.map(e=>`
      <label><i style="background:${e.color}"></i>${e.name}<input type="number" value="${e.amount}" required min="0" max="1000000"></label>`).join(``)}
    </div>
    <button type="button" id="reset-scenario">Reset scenario</button>
  </form>
</section>`,script:`const costs = ${JSON.stringify(c,null,2)};
const money = n => "$" + n.toLocaleString("en-US");
$("#costs").replaceChildren(...costs.map(item => {
  const label = node("label", "");
  const dot = node("i", "");
  dot.style.background = item.color;
  const input = node("input", "");
  Object.assign(input, { type: "number", required: true, min: 0, max: 1000000, defaultValue: item.amount });
  label.append(dot, item.name, input);
  return label;
}));
function calculate() {
  const valid = $("form").checkValidity();
  const values = [...document.querySelectorAll("#costs input")].map(field => Number(field.value));
  const total = values.reduce((sum,n) => sum + n, 0);
  const balance = Number($("#budget").value) - total;
  let start = 0;
  const stops = values.map((value, i) => {
    const end = start + 100 * value / (total || 1);
    const stop = costs[i].color + " " + start + "% " + end + "%";
    start = end;
    return stop;
  });
  $("#ring").style.background = valid && total ? "conic-gradient(" + stops.join(",") + ")" : "var(--line)";
  $("#total").textContent = valid ? money(total) : "—";
  $("#balance").textContent = valid ? money(Math.abs(balance)) + (balance < 0 ? " over budget" : " left") : "Enter whole dollars from 0 to 1,000,000.";
  $("#balance").classList.toggle("over", !valid || balance < 0);
}
$("form").oninput = calculate;
$("form").onsubmit = event => event.preventDefault();
$("#reset-scenario").onclick = () => { $("form").reset(); calculate(); };
calculate();`}),u=i({id:`crm`,title:`Sales CRM`,description:`Find a customer, update a deal stage and record the next follow-up. The open pipeline total adjusts as deals close.`,aliases:[`sales opportunities`,`sales follow-up`,`manage leads`,`track deals`,`customer relationship management`,`sales pipeline`,`deal tracker`,`contacts`,`accounts`,`leads`,`prospects`],instructions:`Edit the deals array and stages in index.html. Values are in USD. The list, editor and open balance use those records. Changes last until reload. To persist them, store records separately with restricted Reslope data rules.`,css:`
:root{--paper:#f2f5f2;--accent:#14654e;--wash:#e2f3e7;--ink:#203d36}
.hero{display:flex;align-items:end;justify-content:space-between;flex-wrap:wrap;gap:14px;margin-bottom:26px}
#total{font-size:32px;letter-spacing:-.04em;display:block}
section{display:grid;grid-template-columns:1.4fr 1fr;gap:20px;align-items:start}
#accounts{display:grid;gap:8px}
#accounts button{display:grid;grid-template-columns:auto 1fr auto;align-items:center;text-align:left;gap:12px;padding:16px}
#accounts button[aria-current=true]{border-color:var(--accent);box-shadow:inset 4px 0 var(--accent)}
#accounts small{display:block;font-weight:400;margin-top:4px}
.badge{display:grid;place-items:center;background:#eee7fc;color:#6841a9;width:42px;height:42px;border-radius:50%}
button:nth-child(even) .badge{background:#ffead7;color:#8e4a21}
form{border-top:5px solid var(--accent)!important}
form h2{font-size:32px}textarea{resize:vertical}
@media(max-width:760px){section{grid-template-columns:1fr}#accounts button{gap:9px;padding:12px}.badge{width:32px;height:32px;font-size:13px}#total{font-size:24px}}
`,body:`<header><strong>◈ &nbsp; Grove Sales</strong><small>Sample CRM · Changes reset on reload</small></header>
<div class="hero"><h1>Deal desk</h1><div><span class="kicker">Open pipeline</span><strong id="total">$96,000</strong></div></div>
<section>
  <div class="stack">
    <input id="search" type="search" placeholder="Find a company or contact" aria-label="Find a company or contact">
    <div id="accounts">
      <button aria-current="true"><span class="badge">J</span><span>Juniper Studio<small>Send the pilot proposal</small></span><span>$32,000<small>Proposal</small></span></button>
      <button><span class="badge">F</span><span>Fold Works<small>Confirm team size</small></span><span>$18,000<small>Discovery</small></span></button>
      <button><span class="badge">A</span><span>Atlas Press<small>Review service terms</small></span><span>$46,000<small>Negotiation</small></span></button>
      <button><span class="badge">O</span><span>Orbit Labs<small>Book kickoff</small></span><span>$21,000<small>Won</small></span></button>
    </div>
  </div>
  <form id="editor" class="panel stack">
    <span class="kicker">Account details</span>
    <h2 id="name">Juniper Studio</h2><p id="contact">Ava Reed · $32,000</p>
    <label>Deal stage<select id="stage"><option>Proposal</option></select></label>
    <label>Next step<textarea rows="3" maxlength="200" id="note">Send the pilot proposal</textarea></label>
    <button id="save" class="primary">Update deal</button><small role="status" id="status"></small>
  </form>
</section>`,script:`const deals = [
  { name: "Juniper Studio", contact: "Ava Reed", value: 32000, stage: "Proposal", note: "Send the pilot proposal" },
  { name: "Fold Works", contact: "Leo Silva", value: 18000, stage: "Discovery", note: "Confirm team size" },
  { name: "Atlas Press", contact: "Ari Flores", value: 46000, stage: "Negotiation", note: "Review service terms" },
  { name: "Orbit Labs", contact: "Kit Bell", value: 21000, stage: "Won", note: "Book kickoff" },
];
const stages = ["Discovery", "Proposal", "Negotiation", "Won", "Lost"];
const money = amount => "$" + amount.toLocaleString("en-US");
$("#stage").replaceChildren(...stages.map(stage => new Option(stage, stage)));
let selected;
function edit(deal) {
  selected = deal;
  $("#editor").hidden = !deal;
  if (!deal) return;
  $("#name").textContent = deal.name;
  $("#contact").textContent = deal.contact + " · " + money(deal.value);
  $("#stage").value = deal.stage;
  $("#note").value = deal.note;
  $("#status").textContent = "";
}
function render() {
  const query = $("#search").value.toLowerCase().trim();
  const matches = deals.filter(d => (d.name + " " + d.contact).toLowerCase().includes(query));
  if (!matches.includes(selected)) edit(matches[0]);
  $("#accounts").replaceChildren(...matches.map(deal => {
    const button = node("button", "");
    const label = node("span", deal.name);
    label.append(node("small", deal.note || "No next step"));
    const amount = node("span", money(deal.value));
    amount.append(node("small", deal.stage));
    button.append(node("span", deal.name.slice(0,1), "badge"), label, amount);
    button.setAttribute("aria-current", deal === selected);
    button.onclick = () => {
      edit(deal);
      render();
      $("#stage").focus();
    };
    return button;
  }));
  if (!matches.length) $("#accounts").append(node("p", "No matching accounts."));
  $("#total").textContent = money(deals.filter(d => !["Won","Lost"].includes(d.stage)).reduce((sum,d) => sum+d.value,0));
}
$("#search").oninput = render;
$("#editor").onsubmit = event => {
  event.preventDefault();
  selected.stage = $("#stage").value;
  selected.note = $("#note").value.trim();
  render();
  $("#status").textContent = "Updated for this session.";
};
edit(deals[0]);
render();`}),d=[{name:`Supplier concentration`,owner:`Ari`,impact:5,likelihood:4,plan:`Qualify a second supplier for castings.`},{name:`Fulfillment delay`,owner:`Lina`,impact:3,likelihood:5,plan:`Reserve overflow shipping capacity.`},{name:`Forecast drift`,owner:`Theo`,impact:4,likelihood:3,plan:`Reconcile the model with signed orders weekly.`},{name:`Packaging waste`,owner:`Noa`,impact:3,likelihood:2,plan:`Trial returnable crates on local routes.`},{name:`Scanner outages`,owner:`Sam`,impact:2,likelihood:2,plan:`Keep spare units in the dispatch office.`}];function f(){let e=[];for(let t=5;t>0;t--){e.push(`<span>${t}</span>`);for(let n=1;n<=5;n++){let r=t*n,i=r>=15?`high`:r>=8?`medium`:`low`,a=d.filter(e=>e.impact===n&&e.likelihood===t).length;e.push(`<button class="${i}" data-impact="${n}" data-likelihood="${t}" aria-label="Likelihood ${t}, impact ${n}">${a||``}</button>`)}}return e.join(`
`)+`<span></span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span>`}var p=i({id:`erm`,title:`Enterprise risk register`,description:`Filter a 5×5 risk matrix, review mitigation plans by owner and rescore exposure as conditions change.`,aliases:[`ERM`,`enterprise risk management`,`heat map`,`risk assessment`,`risk matrix`,`mitigation tracker`,`governance`,`hazard analysis`,`probability and severity`,`likelihood and impact`,`risk scoring`,`prioritize risks`,`risk mitigation`,`exposure assessment`],instructions:`Replace risks in the index.html script. Use integer likelihood and impact ratings from 1 to 5. The matrix counts risks by rating pair and sorts the register by their product. Edit the color bands in the styles. Changes reset on reload.`,css:`
:root{--paper:#f7f6f2;--ink:#2b2928;--accent:#793427;--wash:#f8e6de;--line:#e0ddd5}
h1{margin-bottom:24px}
section{display:grid;grid-template-columns:1fr 1.15fr;align-items:start;gap:20px}
#matrix{display:grid;grid-template-columns:20px repeat(5,1fr);align-items:center;gap:6px;text-align:center}
#matrix button{border:0;min-height:48px;height:clamp(48px,5vw,68px);padding:0;border-radius:6px;font-size:20px}
#matrix button[aria-pressed=true]{box-shadow:inset 0 0 0 3px #241d1a}
.low{background:#deeddf!important;color:#225939!important}
.medium{background:#fae2ab!important;color:#754300!important}
.high{background:#f5b8a2!important;color:#722b1e!important}
#register{display:grid}
#register button{display:grid;text-align:left;grid-template-columns:42px 1fr;align-items:center;gap:12px;border:none;border-top:1px solid var(--line);border-radius:0;padding:14px 0}
#register b{display:grid;place-items:center;width:42px;height:42px;border-radius:10px}
#register small{display:block;font-weight:400;margin-top:4px}
#all{margin-left:auto}
form{border-top:1px solid var(--line);padding-top:16px}
@media(max-width:780px){section{grid-template-columns:1fr}#matrix{gap:4px;grid-template-columns:14px repeat(5,1fr)}}
`,body:`<header><strong>▦ &nbsp; Controls / ERM</strong><small>Sample risks · Changes reset on reload</small></header>
<h1>Risk exposure</h1>
<section>
  <figure class="panel stack">
    <h2>Likelihood ↑</h2>
    <div id="matrix">${f()}</div>
    <b style="text-align:center">Impact →</b>
    <div class="row"><span class="pill low">1–7 Low</span><span class="pill medium">8–14 Medium</span><span class="pill high">15–25 High</span></div>
    <small>Each cell shows a risk count. Select one to filter the register.</small>
  </figure>
  <div class="panel stack">
    <div class="row"><h2 id="scope">All risks</h2><button id="all">Show all</button></div>
    <div id="register">${d.map(e=>`<button><b class="pill">${e.impact*e.likelihood}</b><span>${e.name}<small>${e.owner} · ${e.plan}</small></span></button>`).join(`
`)}</div>
    <form id="review" class="stack" hidden>
      <strong id="selected"></strong>
      <div class="row"><label>Likelihood<select id="likelihood"></select></label><label>Impact<select id="impact"></select></label><output id="rating"></output></div>
      <button class="primary" id="apply">Apply rating</button>
    </form>
    <small id="feedback" role="status">Select a risk to reassess it.</small>
  </div>
</section>`,script:`const risks = ${JSON.stringify(d,null,2)};
const cells = [...document.querySelectorAll("#matrix button")];
const score = risk => risk.impact * risk.likelihood;
const matches = (risk, cell) => risk.likelihood === Number(cell.dataset.likelihood) && risk.impact === Number(cell.dataset.impact);
let filter, selected;
for (const select of [$("#impact"), $("#likelihood")]) {
  for (let value = 1; value <= 5; value++) select.add(new Option(value, value));
}
function rate() {
  $("#rating").textContent = "Score " + $("#impact").value * $("#likelihood").value;
}
function render() {
  $("#review").hidden = true;
  for (const cell of cells) {
    const count = risks.filter(risk => matches(risk, cell)).length;
    cell.setAttribute("aria-pressed", cell === filter);
    cell.textContent = count || "";
    cell.setAttribute("aria-label", "Likelihood " + cell.dataset.likelihood + ", impact " + cell.dataset.impact + ", risks " + count);
  }
  $("#scope").textContent = filter ? "Score " + score(filter.dataset) : "All risks";
  const list = risks.filter(risk => !filter || matches(risk, filter)).sort((a,b) => score(b)-score(a));
  $("#register").replaceChildren(...list.map(risk => {
    const button = node("button", "");
    const label = node("span", risk.name);
    label.append(node("small", risk.owner + " · " + risk.plan));
    button.append(node("b", score(risk), cells.find(cell => matches(risk, cell)).className), label);
    button.onclick = () => {
      selected = risk;
      $("#selected").textContent = risk.name;
      $("#review").hidden = false;
      $("#likelihood").value = risk.likelihood;
      $("#impact").value = risk.impact;
      rate();
      $("#likelihood").focus();
    };
    return button;
  }));
  if (!list.length) $("#register").append(node("p", "No risks at this combination."));
}
for (const cell of cells) cell.onclick = () => { filter = cell; render(); };
$("#all").onclick = () => { filter = null; render(); };
$("#review").onchange = rate;
$("#review").onsubmit = event => {
  event.preventDefault();
  selected.likelihood = Number($("#likelihood").value);
  selected.impact = Number($("#impact").value);
  render();
  $("#feedback").textContent = selected.name + " updated to " + score(selected) + ".";
  $("#all").focus();
};
render();`}),m=i({id:`erp`,title:`ERP production planner`,description:`Turn a build quantity into material requirements, check stock coverage and draft purchase orders for missing parts.`,aliases:[`enterprise resource planning`,`inventory`,`procurement`,`bill of materials`,`MRP`,`supply chain`,`manufacturing`,`stock control`,`factory batch`,`production run`,`manufacture goods`,`assembly components`,`inventory shortages`,`buy parts`,`reorder materials`,`warehouse stock`,`purchasing`],instructions:`Change the parts array in index.html. Set units per assembly, stock on hand and unit cost in dollars. Edit the build quantity to plan a run. Orders stay in the session as incoming supply and never go to a supplier.`,css:`
:root{--paper:#eef1f3;--ink:#142f44;--accent:#004b86;--wash:#dfecff}
section{display:grid;grid-template-columns:1fr 2fr;gap:18px;margin:26px 0}
aside{background:#12354e;border-radius:16px;padding:24px;color:white}
aside input{color:var(--ink);font-size:32px}
aside small{color:#bfd6e7}
#shortfall{font-size:48px;line-height:1.1}
#order{background:#c7f376;color:#162f22;border:none}
#materials>div{display:grid;grid-template-columns:1fr auto;gap:8px;padding:15px 0;border-top:1px solid var(--line)}
meter{width:100%;height:18px;grid-column:1/-1;accent-color:var(--accent)}
#purchases p{padding-top:12px}
@media(max-width:730px){section{grid-template-columns:1fr}aside{padding:18px}}
`,body:`<header><strong>▰ &nbsp; Bay 04 &nbsp; / &nbsp; Assembly</strong><small>Sample ERP · Session only</small></header>
<h1>Workshop plan</h1>
<section>
  <aside class="stack">
    <span class="kicker">Lot 028 · Desk lamp</span>
    <label>Units to build<input type="number" id="units" min="1" max="10000" value="60" required></label>
    <div aria-live="polite"><small>Missing components</small><div id="shortfall">38</div><p id="cost">$100 to cover</p></div>
    <button id="order">Draft purchase order</button>
    <small>Drafts count as incoming stock for this session. Nothing is sent.</small>
  </aside>
  <div class="panel stack">
    <h2>Material coverage</h2>
    <div id="materials">
      <div><b>Steel base</b><span>42 / 60</span><meter value="42" max="60"></meter></div>
      <div><b>Brass arm</b><span>100 / 120</span><meter value="100" max="120"></meter></div>
      <div><b>Fabric shade</b><span>98 / 60</span><meter value="60" max="60"></meter></div>
      <div><b>LED module</b><span>80 / 60</span><meter value="60" max="60"></meter></div>
    </div>
    <small>On hand plus incoming / required</small>
  </div>
</section>
<div class="panel"><h2>Purchase drafts</h2><div id="purchases" role="status"><p>No drafts for this run.</p></div></div>`,script:`const parts = [
  { name: "Steel base", per: 1, stock: 42, cost: 5 },
  { name: "Brass arm", per: 2, stock: 100, cost: 0.5 },
  { name: "Fabric shade", per: 1, stock: 98, cost: 8 },
  { name: "LED module", per: 1, stock: 80, cost: 3 }
];
const incoming = parts.map(() => 0);
let orders = 0;
function plan() {
  const valid = $("#units").checkValidity();
  const units = valid ? Number($("#units").value) : 0;
  let quantity = 0, cost = 0;
  const need = [];
  $("#materials").replaceChildren(...parts.map((part,i) => {
    const required = units * part.per;
    const available = part.stock + incoming[i];
    const missing = Math.max(0, required - available);
    need.push(missing);
    quantity += missing;
    cost += part.cost * missing;
    const row = node("div", "");
    const meter = node("meter", "");
    meter.max = required || 1;
    meter.value = required ? Math.min(available, required) : 0;
    meter.setAttribute("aria-label", part.name + " coverage");
    row.append(node("b", part.name), node("span", available + " / " + required), meter);
    return row;
  }));
  $("#shortfall").textContent = valid ? quantity : "—";
  $("#cost").textContent = valid ? "$" + cost.toFixed(2) + " to cover" : "Enter 1 to 10,000 whole units.";
  $("#order").disabled = !quantity;
  return { need, quantity, cost };
}
$("#units").oninput = plan;
$("#order").onclick = () => {
  const { need, quantity, cost } = plan();
  if (!quantity) return;
  if (!orders) $("#purchases").replaceChildren();
  const lines = [];
  need.forEach((count,i) => {
    incoming[i] += count;
    if (count) lines.push(parts[i].name + " × " + count);
  });
  $("#purchases").prepend(node("p", "PO-" + (++orders) + " · " + quantity + " parts · $" + cost.toFixed(2) + " — " + lines.join(", ")));
  plan();
};
plan();`}),h=i({id:`service-intake`,title:`Service request intake`,description:`Log a request, classify it and advance it through a support queue. Switch from sample tickets to Reslope data with admin access.`,aliases:[`help desk`,`support tickets`,`intake form`,`service desk`,`triage requests`,`shared data`,`request tracking`],instructions:`Edit the category options, stages and sample tickets in index.html. Sample changes stay in memory. In the Reslope reader choose Open admin queue to use the latest 50 requests in the tickets collection. Only data admins can read or write it by default. Review db.rules before changing access.`,capabilities:{db:{rules:[{path:``,read:`admin`,write:`admin`}]}},css:`
:root{--paper:#f4f7fc;--ink:#172847;--accent:#2148a2}
section{display:grid;grid-template-columns:1fr 1.24fr;align-items:start;gap:24px;margin-top:28px}
aside{padding:26px;border-radius:16px;background:var(--ink);color:#fff}
aside small{color:#d2def5}aside input,aside textarea,aside select{color:var(--ink)}
aside button{background:#c3f2f8;border:0;color:var(--ink)}
#queue article{border-top:1px solid var(--line);padding:16px 0}
article button{font-size:14px;margin-left:auto}
article b{display:block;margin-bottom:12px}
#queue article:last-child{padding-bottom:0}
@media(max-width:720px){section{grid-template-columns:1fr}aside{padding:18px}}
`,body:`<header><strong>✚ &nbsp; Office support</strong><small id="mode">Sample tickets · Session only</small><button hidden id="open">Open admin queue</button></header>
<h1>Service desk</h1>
<section>
  <aside class="stack">
    <h2>New request</h2>
    <form class="stack">
      <label>Category<select id="category"><option>Workspace</option><option>Hardware</option><option>Access</option></select></label>
      <label>What do you need?<textarea id="request" rows="4" maxlength="250" required placeholder="A second display for the studio"></textarea></label>
      <small>Keep passwords and personal details out of tickets.</small>
      <button id="submit">Add to sample queue</button>
    </form>
    <small role="status" id="message"></small>
  </aside>
  <div class="panel stack">
    <div class="row"><h2>Requests</h2><span class="pill" id="count">2 open</span></div>
    <div id="queue">
      <article><b>Move whiteboard to room 4</b><div class="row"><small>Workspace · New</small><button>Start</button></div></article>
      <article><b>Check conference speaker</b><div class="row"><small>Hardware · In progress</small><button>Resolve</button></div></article>
      <article><b>Update studio hours</b><div class="row"><small>Access · Resolved</small><button>Reopen</button></div></article>
    </div>
  </div>
</section>`,script:`const sample = [
  { text: "Move whiteboard to room 4", category: "Workspace", stage: "New" },
  { text: "Check conference speaker", category: "Hardware", stage: "In progress" },
  { text: "Update studio hours", category: "Access", stage: "Resolved" }
];
const stages = ["New", "In progress", "Resolved"];
const actions = ["Start", "Resolve", "Reopen"];
let store;
const message = text => $("#message").textContent = text;
async function write(action) {
  const form = $("form");
  if (form.inert) return;
  form.inert = $("#queue").inert = true;
  message("Saving…");
  try {
    await action();
    message(store ? "Saved to the admin queue." : "Updated in this session.");
    return true;
  } catch {
    message("Save could not be confirmed. Check the queue before retrying.");
    return false;
  } finally {
    form.inert = $("#queue").inert = false;
  }
}
function render(tickets) {
  $("#count").textContent = tickets.filter(t => t.stage !== "Resolved").length + " open";
  $("#queue").replaceChildren(...tickets.map(ticket => {
    const article = node("article", "");
    const row = node("div", "", "row");
    const index = Math.max(0, stages.indexOf(ticket.stage));
    const button = node("button", actions[index]);
    button.setAttribute("aria-label", actions[index] + " · " + ticket.text);
    button.onclick = () => write(() => {
      const stage = stages[(index + 1) % stages.length];
      if (store) return store.doc("tickets/" + ticket.id).update({ stage });
      ticket.stage = stage;
      render(sample);
    });
    row.append(node("small", ticket.category + " · " + stages[index]), button);
    article.append(node("b", ticket.text), row);
    return article;
  }));
  if (!tickets.length) $("#queue").append(node("p", "No requests yet."));
}
$("form").onsubmit = async event => {
  event.preventDefault();
  const text = $("#request").value.trim();
  if (!text) return $("#request").focus();
  const ticket = { text, category: $("#category").value, stage: stages[0], created: Date.now() };
  if (await write(() => {
    if (store) return store.collection("tickets").add(ticket);
    sample.unshift(ticket);
    render(sample);
  })) $("form").reset();
};
function unavailable() {
  $("form").hidden = true;
  $("#queue").replaceChildren();
  $("#count").textContent = "Unavailable";
  message("Queue unavailable. Reload to try again.");
}
async function discover() {
  try {
    const user = await window.reslope?.use("user");
    if (!user || !await user.can("write", "tickets")) return;
    const db = await window.reslope.use("db");
    if (!db) return;
    $("#open").hidden = false;
    $("#open").onclick = () => {
      $("#open").hidden = true;
      store = db;
      $("form").reset();
      $("#mode").textContent = "Admin queue · Latest 50 · Shared with data admins";
      $("#submit").textContent = "Save to admin queue";
      $("form").hidden = true;
      $("#queue").textContent = "Loading…";
      $("#count").textContent = "";
      message("");
      try {
        db.collection("tickets").orderBy("created", "desc").limit(50).onSnapshot(snapshot => {
          render(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })));
          $("form").hidden = false;
        }, unavailable);
      } catch { unavailable(); }
    };
  } catch { message("Admin queue unavailable. Using samples."); }
}
render(sample);
discover();`}),g=i({id:`linear-triage`,title:`Linear issue triage`,description:`Search a Linear project snapshot, spot unassigned work and request a refresh through an owner-approved connector.`,aliases:[`connector`,`Linear backlog`,`sync issues`,`unassigned bugs`,`engineering triage`,`issue tracker`,`live data`,`bug queue`],instructions:`Set capabilities.connectors.linear.requests.backlog.project to the exact Linear project name. The owner must connect and approve Linear in Reslope. Keep credentials out of the artifact. Owner-only data at live/backlog refreshes hourly. Edit the sample issues and the render function in index.html. A single snapshot has a document size limit, so use a small project.`,capabilities:{db:{rules:[{path:``,read:`owner`,write:`owner`}]},connectors:{linear:{type:`linear`,every:`1h`,run:`owner`,requests:{backlog:{project:`Field guide`,fields:[`identifier`,`title`,`state`,`assignee`,`priority`],into:`live/backlog`}}}}},css:`
:root{--ink:#22243c;--accent:#513bbb;--paper:#f6f6fe;--wash:#e9e7ff}
header strong{font-family:monospace;font-size:17px}
#source{margin:14px 0 24px;color:var(--muted)}
#find{flex:1 1 250px}
article{display:grid;align-items:center;grid-template-columns:85px 1fr 130px 120px;gap:12px;padding:20px 4px;border-top:1px solid var(--line)}
article:first-child{border:none}
article code{color:var(--accent);font-weight:bold}
article .pill{justify-self:start}
article small{display:block;margin-top:4px}
@media(max-width:720px){article{grid-template-columns:76px 1fr;gap:6px}article .pill{grid-column:2}article span:last-child{grid-column:2;font-size:14px}}
`,body:`<header><strong>▥ &nbsp; Engineering / Linear</strong><small>Owner-only connection</small></header>
<h1>Issue triage</h1>
<p id="source">Sample issues · Connect Linear in Reslope to load your project.</p>
<section class="panel stack">
  <div class="row">
    <input type="search" id="find" placeholder="Search issue, ID or assignee" aria-label="Search issues">
    <button id="unassigned" aria-pressed="false">Unassigned only</button>
    <button id="refresh" class="primary" hidden>Refresh Linear</button>
  </div>
  <small id="status" role="status" hidden></small>
  <div id="issues">
    <article><code>FG-38</code><b>Fix duplicate pin on map<small>Urgent</small></b><span class="pill">In progress</span><span>Mina</span></article>
    <article><code>FG-41</code><b>Restore offline route labels<small>High</small></b><span class="pill">Todo</span><span>Unassigned</span></article>
    <article><code>FG-35</code><b>Improve trail search<small>Medium</small></b><span class="pill">Backlog</span><span>Remi</span></article>
    <article><code>FG-29</code><b>Add map scale control<small>Low</small></b><span class="pill">Backlog</span><span>Unassigned</span></article>
  </div>
</section>`,script:`const sample = [
  { identifier: "FG-38", title: "Fix duplicate pin on map", priority: 1, state: { name: "In progress" }, assignee: { name: "Mina" } },
  { identifier: "FG-41", title: "Restore offline route labels", priority: 2, state: { name: "Todo" } },
  { identifier: "FG-35", title: "Improve trail search", priority: 3, state: { name: "Backlog" }, assignee: { name: "Remi" } },
  { identifier: "FG-29", title: "Add map scale control", priority: 4, state: { name: "Backlog" } }
];
let issues = sample;
let unassigned = false;
const priorities = ["No priority", "Urgent", "High", "Medium", "Low"];
function render() {
  const query = $("#find").value.trim().toLowerCase();
  const list = issues.filter(issue => (!unassigned || !issue.assignee?.name) &&
    [issue.identifier, issue.title, issue.assignee?.name].join(" ").toLowerCase().includes(query));
  list.sort((a,b) => (a.priority || 5) - (b.priority || 5));
  $("#issues").replaceChildren(...list.map(issue => {
    const row = node("article", "");
    const title = node("b", issue.title || "Untitled");
    title.append(node("small", priorities[issue.priority] || priorities[0]));
    row.append(node("code", issue.identifier), title, node("span", issue.state?.name || "No state", "pill"),
      node("span", issue.assignee?.name || "Unassigned"));
    return row;
  }));
  if (!list.length) $("#issues").append(node("p", issues.length ? "No matching issues." : "No issues in this snapshot."));
}
$("#find").oninput = render;
$("#unassigned").onclick = () => {
  unassigned = !unassigned;
  $("#unassigned").setAttribute("aria-pressed", unassigned);
  render();
};
function status(text) {
  $("#status").hidden = false;
  $("#status").textContent = text;
}
function fallback() {
  issues = sample;
  $("#source").textContent = "Sample issues · No saved snapshot available. Check the Linear connection and owner access.";
  render();
}
async function connect() {
  try {
    const db = await window.reslope?.use("db");
    if (!db) return;
    db.doc("live/backlog").onSnapshot(snapshot => {
      const data = snapshot.data();
      if (!Array.isArray(data?.issues)) return fallback();
      issues = data.issues.filter(issue => typeof issue?.identifier === "string");
      $("#source").textContent = "Linear snapshot · " + (data.fetchedAt || "Unknown time") + (data.truncated ? " · Partial results" : "");
      render();
    }, fallback);
  } catch { return fallback(); }
  try {
    const live = await window.reslope.use("connectors");
    const user = await window.reslope.use("user");
    if (!live || !await user?.isOwner()) return;
    const refresh = $("#refresh");
    refresh.hidden = false;
    refresh.onclick = async () => {
      refresh.disabled = true;
      status("Refreshing…");
      try {
        await live.run("linear");
        status("Refresh requested. The snapshot updates when available.");
      } catch (error) {
        status(error.code === "rate_limited" ? "Try again in a minute." : "Refresh unavailable. Check owner approval.");
      } finally { refresh.disabled = false; }
    };
  } catch { status("Manual refresh unavailable."); }
}
render();
connect();`}),_=[{name:`Active teams`,unit:``,values:[410,470,454,521,590,638,618,693,795,812,871,962]},{name:`Retention`,unit:`%`,values:[72,71,73,76,79,79,76,81,83,85,84,86]},{name:`Sessions`,unit:`k`,values:[12,15,14,17,20,24,23,25,29,30,32,38]}],v=i({id:`kpi-dashboard`,title:`KPI dashboard`,description:`Explore monthly product metrics and inspect changes from the previous month with a reusable chart component.`,aliases:[`analytics`,`key performance indicators`,`KPI explorer`,`interactive chart`,`web component`,`data visualization`,`metrics dashboard`,`visualize trends`,`plot metrics`,`customer growth`,`product usage`,`user adoption`,`active users`,`retention rate`,`sessions`,`monthly performance`],instructions:`Edit metrics and months in index.html, keeping one nonnegative number per month. To reuse the component, copy the month-bars styles and MonthBars class with its registration, then call .plot(labels, values, unit). Listen for the month event to read the selected index.`,css:`
:root{--paper:#141927;--ink:#f6f7ff;--muted:#b1bad3;--line:#353c51;--accent:#bdb2ff;--wash:#282e43}
nav{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin:26px 0}
nav button{background:#22293d;text-align:left;padding:20px;border-radius:16px}
nav button[aria-pressed=true]{color:#201642}
nav b{font-size:clamp(28px,4vw,44px);display:block;letter-spacing:-.04em}
section{border:1px solid var(--line);padding:24px;border-radius:16px}
#detail{color:#b5ebce}
month-bars{display:flex;align-items:end;gap:clamp(3px,1.1vw,14px)}
month-bars button{background:transparent!important;color:inherit!important;flex:1;border:0;text-align:center;padding:0;font-size:13px}
month-bars i{display:block;width:100%;background:#7167ba;border-radius:6px 6px 0 0;margin:8px 0}
month-bars [aria-pressed=true] i,month-bars button:hover i{background:#b5ebce}
@media(max-width:660px){nav{grid-template-columns:1fr;gap:8px;margin:16px 0}nav button{display:flex;justify-content:space-between;align-items:center;padding:8px 14px}section{padding:14px}month-bars{display:grid;grid-template-columns:repeat(6,1fr);gap:8px}month-bars i{zoom:.6}}
`,body:`<header><strong>◭ &nbsp; Prism Analytics</strong><small>Sample data · Jan–Dec</small></header>
<h1>Product pulse</h1>
<nav aria-label="Metric">${_.map((e,t)=>`<button aria-pressed="${t===0}">${e.name}<b>${e.values.at(-1)}${e.unit}</b></button>`).join(``)}</nav>
<section class="stack">
  <h2 id="metric">Active teams</h2>
  <output id="detail">Dec · 962 (+91 vs. Nov)</output>
  <month-bars id="chart">${_[0].values.map((e,t)=>`<button aria-pressed="${t===11}">${e}<i style="height:${Math.round(210*e/962)}px"></i>${`Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec`.split(` `)[t]}</button>`).join(``)}</month-bars>
  <small>Select a month to inspect its change.</small>
</section>`,script:`// Reusable component. plot() accepts parallel arrays of labels and values.
class MonthBars extends HTMLElement {
  plot(labels, values, unit = "") {
    const peak = Math.max(1, ...values);
    this.replaceChildren(...values.map((value, index) => {
      const button = document.createElement("button");
      const bar = document.createElement("i");
      bar.style.height = Math.round(210 * value / peak) + "px";
      button.append(String(value) + unit, bar, labels[index]);
      button.setAttribute("aria-label", labels[index] + " " + value + unit);
      button.onclick = () => {
        for (const child of this.children) child.setAttribute("aria-pressed", child === button);
        this.dispatchEvent(new CustomEvent("month", { detail: index }));
      };
      return button;
    }));
    this.lastElementChild?.click();
  }
}
customElements.define("month-bars", MonthBars);

const metrics = ${JSON.stringify(_,null,2)};
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const chart = $("#chart");
let active;
chart.addEventListener("month", event => {
  const i = event.detail;
  const value = active.values[i];
  const delta = value - active.values[i-1];
  const change = i ? " (" + (delta > 0 ? "+" : "") + delta + (active.unit === "%" ? " pp" : active.unit) + " vs. " + months[i-1] + ")" : " · First month";
  $("#detail").textContent = months[i] + " · " + value + active.unit + change;
});
$("nav").replaceChildren(...metrics.map(metric => {
  const button = node("button", metric.name);
  button.dataset.metric = metric.name;
  const last = metric.values.at(-1);
  button.append(node("b", last === undefined ? "—" : last + metric.unit));
  button.onclick = () => {
    active = metric;
    for (const child of $("nav").children) child.setAttribute("aria-pressed", child === button);
    $("#metric").textContent = metric.name;
    $("#detail").textContent = "No observations.";
    chart.plot(months, metric.values, metric.unit);
  };
  return button;
}));
if ($("nav button")) $("nav button").click();
else $("section").textContent = "No metrics yet.";`}),ee=i({id:`meeting-notes`,title:`Meeting notes and decisions`,description:`Capture decisions during a team meeting and check off the follow-ups assigned to each participant.`,aliases:[`meeting minutes`,`decision log`,`agenda`,`team sync`,`action items`,`weekly standup`,`record decisions`,`meeting outcomes`,`discussion summary`,`follow up tasks`,`call recap`,`follow ups`,`planning meeting`],instructions:`Edit the meeting summary, decisions list and action labels in index.html. Add another checkbox label for each follow-up. The progress counter reads the checklist. Copy new notes into the source before reloading.`,css:`
:root{--paper:#f2eee7;--ink:#392e23;--accent:#7e4729;--line:#e4dacf}
main{max-width:1020px}
article{background:#fffdf7;border:1px solid var(--line);box-shadow:0 8px 22px #473c2c08;padding:clamp(18px,4vw,50px)}
h1,h2{font-family:Georgia,serif;font-weight:normal}h1{font-size:clamp(40px,6vw,68px)}
h2{font-size:27px}
section{display:grid;grid-template-columns:1.15fr 1fr;gap:8%;border-top:1px solid var(--line);padding-top:26px;margin-top:14px}
ol{padding-left:22px;margin:0}li{padding-left:6px;margin-bottom:12px}li::marker{color:var(--accent);font-weight:700}
#actions label{display:flex;align-items:center;gap:12px;border-top:1px solid var(--line);font-size:16px;cursor:pointer;padding:4px 0}
#actions label:has(:checked) span{text-decoration:line-through;color:var(--muted)}
#actions small{display:block;font-weight:400}
@media(max-width:720px){section{grid-template-columns:1fr;gap:32px}}
`,body:`<header><strong>✎ &nbsp; Studio notebook</strong><small>Sample notes · Session only</small></header>
<article class="stack">
  <span class="kicker">Tuesday, 9 June &nbsp; / &nbsp; 30 min</span>
  <h1>Field guide review</h1>
  <p>Rae, Lou and Jules met to choose a print format and line up a production test.</p>
  <section>
    <div class="stack">
      <h2>Decisions</h2>
      <ol id="decisions" aria-live="polite">
        <li>Keep the guide pocket-sized. Test a stitched spine with a foldout map.</li>
        <li>Start with 50 copies for the visitor desk.</li>
      </ol>
      <form class="stack"><label>New decision<textarea id="decision" rows="2" required maxlength="300"></textarea></label>
        <button class="primary" id="record">Record decision</button></form>
    </div>
    <div class="stack">
      <h2>Follow-ups</h2><small id="count" role="status">1 of 3 complete</small>
      <div id="actions">
        <label><input type="checkbox"><span>Send map artwork<small>Rae · 10 Jun</small></span></label>
        <label><input type="checkbox"><span>Request paper samples<small>Lou · 11 Jun</small></span></label>
        <label><input type="checkbox" checked><span>Confirm print budget<small>Jules · 9 Jun</small></span></label>
      </div>
    </div>
  </section>
</article>`,script:`function count() {
  const actions = [...document.querySelectorAll("#actions input")];
  $("#count").textContent = actions.filter(input => input.checked).length + " of " + actions.length + " complete";
}
$("#actions").onchange = count;
$("form").onsubmit = event => {
  event.preventDefault();
  const decision = $("#decision").value.trim();
  if (decision) {
    $("#decisions").append(node("li", decision));
    $("#decision").value = "";
  }
  $("#decision").focus();
};
count();`}),te=i({id:`incident-review`,title:`Incident review`,description:`Replay a service outage minute by minute, inspect the evidence behind each decision and track corrective actions.`,aliases:[`postmortem`,`incident timeline`,`root cause analysis`,`retrospective`,`service disruption`,`outage review`,`SRE`,`downtime`,`site down`,`failure analysis`,`prevent recurrence`,`corrective action`,`service recovery`,`incident response`],instructions:`Edit events in the index.html script and the impact and follow-up text in the markup. Use one time zone and order entries chronologically. The selected entry controls the evidence pane. Checkmarks are session-only.`,css:`
:root{--paper:#f6f6f7;--ink:#242830;--accent:#a6381c;--wash:#fce8db}
header strong{font-family:monospace;font-size:17px}
.hero{background:#292e39;color:#fff;border-radius:14px;padding:clamp(18px,4vw,42px);display:grid;gap:14px}
.hero b{color:#ffb993}
section{display:grid;grid-template-columns:1fr 1fr;gap:22px;align-items:start;margin-top:24px}
#events{display:grid;border-left:2px solid #c2c7cf;margin-left:6px;gap:10px}
#events button{position:relative;background:transparent;border:none;text-align:left;margin-left:18px}
#events button::before{content:"";position:absolute;left:-25px;top:17px;background:#9da4b3;border:2px solid var(--paper);width:9px;height:9px;border-radius:50%}
#events button[aria-pressed=true]{background:var(--wash);color:var(--accent)}
#events button[aria-pressed=true]::before{background:var(--accent)}
time{font:14px monospace;padding-right:12px}
#followup label{display:flex;gap:10px;align-items:center}
#followup input:checked+span{text-decoration:line-through}
@media(max-width:720px){section{grid-template-columns:1fr}#events{gap:4px}#events button{padding:10px}}
`,body:`<header><strong>INC–042</strong><small>Sample review · Session only</small></header>
<div class="hero">
  <b class="kicker">Resolved &nbsp; / &nbsp; 26 minutes &nbsp; / &nbsp; 12 April</b>
  <h1>Search indexing delay</h1>
  <p>New posts took up to 26 minutes to appear after a worker rollout reduced concurrency.</p>
</div>
<section>
  <div class="stack"><h2>Timeline · UTC</h2>
    <div id="events">
      <button aria-pressed="true"><time>13:02</time>Worker rollout</button>
      <button><time>13:09</time>Lag alert</button>
      <button><time>13:15</time>Cause isolated</button>
      <button><time>13:19</time>Rollback</button>
      <button><time>13:28</time>Recovered</button>
    </div>
  </div>
  <div class="stack">
    <div class="panel stack" id="evidence" aria-live="polite"><h2>Worker rollout</h2><p>Release 42 changed the indexing pool from eight workers to two. Queue age began to climb.</p></div>
    <div class="panel" id="followup">
      <div class="row"><h2>Prevention</h2><span class="pill" role="status" id="remaining">2 open</span></div>
      <label><input type="checkbox"><span>Add a queue lag release gate · Inez</span></label>
      <label><input type="checkbox"><span>Test pool defaults in staging · Bo</span></label>
    </div>
  </div>
</section>`,script:`const events = [
  ["13:02", "Worker rollout", "Release 42 changed the indexing pool from eight workers to two. Queue age began to climb."],
  ["13:09", "Lag alert", "Oldest pending job passed five minutes. Search reads remained healthy, but new posts were missing."],
  ["13:15", "Cause isolated", "The rollout used the development default for pool size. Throughput fell below the arrival rate."],
  ["13:19", "Rollback", "The on-call engineer restored the previous pool size and watched the queue begin to drain."],
  ["13:28", "Recovered", "Queue age fell below 15 seconds. A newly published test post appeared in search immediately."],
];
$("#events").replaceChildren(...events.map(([time, title, detail]) => {
  const button = node("button", title);
  button.prepend(node("time", time));
  button.onclick = () => {
    for (const other of $("#events").children) other.setAttribute("aria-pressed", other === button);
    $("#evidence").replaceChildren(node("h2", title), node("p", detail));
  };
  return button;
}));
$("#evidence").textContent = "No timeline entries yet.";
$("#events button")?.click();
function count() {
  $("#remaining").textContent = document.querySelectorAll("#followup input:not(:checked)").length + " open";
}
$("#followup").onchange = count;
count();`}),ne=[{name:`Onboarding`,team:`Growth`,start:1,end:2,goal:`Help new teams publish a first project in under ten minutes.`,lead:`Uma`},{name:`Partner API`,team:`Platform`,start:1,end:3,goal:`Move three pilot partners from file imports to the API.`,lead:`Ira`},{name:`Saved views`,team:`Product`,start:2,end:4,goal:`Let operators reopen their daily filters with one tap.`,lead:`Maya`},{name:`Team invites`,team:`Growth`,start:3,end:5,goal:`Make invitation acceptance visible to the sender.`,lead:`Uma`},{name:`Usage events`,team:`Platform`,start:4,end:6,goal:`Reconcile usage totals across two independent sources.`,lead:`Oli`},{name:`Field notes`,team:`Product`,start:5,end:6,goal:`Record feedback on the go, including without a signal.`,lead:`Maya`}],re=i({id:`product-roadmap`,title:`Product roadmap`,description:`Plan a six-month release timeline, filter by team and explore the outcome and lead for each initiative.`,aliases:[`Gantt chart`,`release plan`,`milestones`,`product strategy`,`project timeline`,`schedule`,`feature planning`,`quarterly releases`,`team priorities`,`feature delivery`,`product initiatives`],instructions:`Replace initiatives in index.html. Number start and end months from 1 through 6 inclusive. Edit months and the half-year title for your calendar. Adjust the team colors in the stylesheet.`,css:`
:root{--paper:#fffaf2;--ink:#322746;--accent:#674097;--line:#e4dfd6}
.top{justify-content:space-between;margin-bottom:24px}
.top label{display:flex;align-items:center;gap:10px}
#months,.lane{display:grid;grid-template-columns:repeat(6,1fr)}
#months span{text-align:center;font-weight:600;color:var(--muted);font-size:14px}
.lane{background:linear-gradient(90deg,var(--line) 1px,transparent 1px) 0 0 / calc(100% / 6) 100%;padding:6px 0}
.lane button{text-align:left;margin-inline:4px;padding:12px 16px;background:#d9ecfe;color:#144879;border:2px solid transparent}
.lane button[data-team=Growth]{background:#ffe3c0;color:#733d0a}
.lane button[data-team=Product]{background:#ede2fb;color:#603788}
.lane button[aria-pressed=true]{border-color:currentColor}
.lane small{display:block;color:inherit;font-weight:400}
#milestone{border-left:4px solid var(--accent);padding-left:18px}
@media(max-width:620px){.lane{display:block;background:none}.lane button{margin:0;width:100%}#months{display:none}}
`,body:`<header><strong>✳ &nbsp; Loop Product</strong><small>Sample plan · First half</small></header>
<div class="top row"><h1>Release horizon</h1><label>Team<select id="team"><option>All teams</option></select></label></div>
<section class="panel stack">
  <div id="months"><span>Jan</span><span>Feb</span><span>Mar</span><span>Apr</span><span>May</span><span>Jun</span></div>
  <div id="timeline">${ne.map(e=>`
    <div class="lane"><button data-team="${e.team}" style="grid-column:${e.start}/${e.end+1}">${e.name}<small>${e.team}</small></button></div>`).join(``)}
  </div>
  <aside id="milestone" aria-live="polite"><b>Onboarding · Uma</b><p>Help new teams publish a first project in under ten minutes.</p></aside>
</section>`,script:`const initiatives = ${JSON.stringify(ne,null,2)};
const months = ["Jan","Feb","Mar","Apr","May","Jun"];
$("#months").replaceChildren(...months.map(month => node("span", month)));
for (const team of new Set(initiatives.map(item => item.team))) $("#team").add(new Option(team, team));
function render() {
  const items = initiatives.filter(item => !$("#team").selectedIndex || item.team === $("#team").value);
  $("#timeline").replaceChildren(...items.map(item => {
    const lane = node("div", "", "lane");
    const button = node("button", item.name);
    button.style.gridColumn = item.start + " / " + (item.end + 1);
    button.dataset.team = item.team;
    const range = months[item.start-1] + "–" + months[item.end-1];
    button.append(node("small", item.team + " · " + range));
    button.onclick = () => {
      for (const other of document.querySelectorAll(".lane button")) other.setAttribute("aria-pressed", button === other);
      $("#milestone").replaceChildren(node("b", item.name + " · " + item.lead + " · " + range), node("p", item.goal));
    };
    lane.append(button);
    return lane;
  }));
  $("#milestone").textContent = "No initiatives planned.";
  $("#timeline button")?.click();
}
$("#team").onchange = render;
render();`}),ie=i({id:`slide-deck`,title:`Launch slide deck`,description:`Present a proposal in five slides, from the customer problem through the pilot results and the decision.`,aliases:[`quarterly business review deck`,`leadership presentation`,`QBR for leadership`,`presentation`,`pitch deck`,`slides`,`product launch`,`strategy talk`,`keynote`,`slide show`],instructions:`Edit the five article elements in index.html, including the pilot figures and decision criteria. Clone an article to add a slide. Navigation, position and keyboard shortcuts follow the article order. Adjust the cover drawing in the SVG.`,css:`
:root{--paper:#172b2c;--ink:#f9f5dc;--muted:#bed2ca;--accent:#d9f493;--line:#44605b}
main{display:flex;flex-direction:column;min-height:min(100svh,900px)}
header{margin:0}header strong{font-size:20px}
article{display:grid;grid-template-columns:1.15fr 1fr;align-items:center;gap:5%;padding:6% 0;margin:auto 0}
article h1,article h2{font:normal clamp(48px,7.8vw,96px)/.99 Georgia,serif;letter-spacing:-.055em}
article p{max-width:32em;font-size:clamp(17px,2vw,22px);color:var(--muted);margin-top:24px}
article b{display:block;margin-bottom:22px;color:var(--accent)}
svg{width:100%;display:block}
figure{border-radius:18px;background:#d9f493;color:#172b2c;display:grid;align-content:center;gap:12px;padding:10%;aspect-ratio:1.1}
figure strong{font:normal clamp(56px,8vw,106px)/1 Georgia,serif;letter-spacing:-.06em}
figure span{font-size:20px;border-top:1px solid #172b2c;padding-top:14px}
nav{display:flex;gap:10px;align-items:center;border-top:1px solid var(--line);padding-top:18px}
nav button{background:transparent;border-radius:100px;padding-inline:20px}
#next{background:var(--accent);color:#172b2c}
#position{margin-right:auto}
@media(max-width:650px){article{grid-template-columns:1fr;gap:24px;padding:30px 0}svg,figure{max-width:300px;margin:auto}figure{aspect-ratio:auto;padding:22px}nav button{padding-inline:15px}}
`,body:`<header><strong>∙∕∙ Relay</strong><small>Launch council &nbsp; / &nbsp; Sample deck</small></header>
<article>
  <div><b class="kicker">01 &nbsp; / &nbsp; The opportunity</b>
    <h1>One shift<br>to the next.</h1>
    <p>A shared handoff for the people who keep the city moving.</p>
  </div>
  <svg viewBox="0 0 440 400" role="img" aria-label="Two interlocking paths through a city grid">
    <defs><pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="#70938b"/></pattern></defs>
    <rect width="440" height="400" fill="url(#grid)"/>
    <g fill="none" stroke-width="52" stroke-linecap="round">
      <path d="M55 342V151a100 100 0 0 1 200 0v90" stroke="#ff9668"/>
      <path d="M385 58v191a100 100 0 0 1-200 0v-90" stroke="#d9f493"/>
    </g>
    <g fill="#172b2c"><circle cx="55" cy="342" r="10"/><circle cx="385" cy="58" r="10"/></g>
  </svg>
</article>
<article hidden>
  <div><b class="kicker">02 &nbsp; / &nbsp; Friction</b><h2>The handoff gap.</h2>
    <p>Teams chase details across chats and paper logs. When a shift ends, the context goes with it.</p></div>
  <figure><strong>14 min</strong><span>Median time to reconstruct open work in 24 observed handoffs.</span></figure>
</article>
<article hidden>
  <div><b class="kicker">03 &nbsp; / &nbsp; Design</b><h2>Carry the work forward.</h2>
    <p>The outgoing lead writes a short brief. The next lead accepts each item before the first dispatch.</p></div>
  <figure><span>01 &nbsp; Flag an open job</span><span>02 &nbsp; Name the next owner</span><span>03 &nbsp; Confirm receipt</span></figure>
</article>
<article hidden>
  <div><b class="kicker">04 &nbsp; / &nbsp; Pilot</b><h2>Back on the road.</h2>
    <p>Across 24 more handoffs at the same depot, the median fell from 14 to 6 minutes. Another site will help test the result.</p></div>
  <figure><strong>8 min</strong><span>Saved at the median handoff in the pilot.</span></figure>
</article>
<article hidden>
  <div><b class="kicker">05 &nbsp; / &nbsp; Decision</b><h2>Open a second depot.</h2>
    <p>Approve two weeks of staff time. Compare handoff time and missed jobs before a wider rollout.</p></div>
  <figure><span>Owner &nbsp; / &nbsp; Field operations</span><span>Start &nbsp; / &nbsp; 3 May</span><span>Review &nbsp; / &nbsp; 17 May</span></figure>
</article>
<nav aria-label="Slides"><span class="kicker" id="position" aria-live="polite">1 / 5</span>
  <button id="prev" disabled>← Back</button><button id="next">Next →</button>
</nav>`,script:`const slides = [...document.querySelectorAll("article")];
let current = 0;
function show(index) {
  current = Math.max(0, Math.min(index, slides.length - 1));
  slides.forEach((slide, i) => slide.hidden = i !== current);
  $("#position").textContent = (current + 1) + " / " + slides.length;
  $("#prev").disabled = current === 0;
  $("#next").disabled = current === slides.length - 1;
}
$("#next").onclick = () => show(current + 1);
$("#prev").onclick = () => show(current - 1);
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const keys = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: slides.length - 1 };
  if (Object.hasOwn(keys, event.key)) {
    event.preventDefault();
    show(keys[event.key]);
  }
});
show(0);`}),ae=i({id:`report`,title:`Quarterly business report`,description:`Compare revenue by region, review monthly growth and open the calculation notes behind the quarter.`,aliases:[`quarterly results`,`executive summary`,`business review`,`sales report`,`financial reporting`,`quarterly summary`],instructions:`In index.html replace the regions object with three monthly revenue amounts per region and prior-quarter totals in USD. Update the dates, findings and methodology in the markup. Bar heights and growth rates calculate automatically.`,css:`
:root{--paper:#faf7ef;--ink:#292721;--muted:#68645b;--line:#d8d2c2;--accent:#904025}
header{border-bottom:3px double var(--ink)}
header strong{font:italic 26px Georgia,serif}
h1{font:clamp(42px,6vw,78px)/1.03 Georgia,serif;letter-spacing:-.05em;max-width:15em}
nav{margin:24px 0}
button{background:transparent;border-radius:30px;min-width:80px}
section{display:grid;grid-template-columns:1fr 1.4fr;border-block:1px solid var(--line);padding:24px 0;gap:30px}
#revenue{display:block;font:clamp(46px,6vw,76px)/1.25 Georgia,serif;letter-spacing:-.04em}
#change{color:var(--accent);font-weight:bold}
#months{display:flex;align-items:flex-end;gap:16px;text-align:center}
#months div{flex:1;font-size:14px}
#months i{background:repeating-linear-gradient(120deg,#c87754 0 4px,#e49976 4px 6px);display:block;margin:6px 0}
#months div:last-child i{background:var(--accent)}
footer{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:24px}
footer p,details{max-width:52ch}
summary{font-weight:600;min-height:44px;padding:10px 0;margin-bottom:8px}
@media(max-width:690px){section,footer{grid-template-columns:1fr;gap:18px}#months{gap:8px}button{min-width:auto}}
`,body:`<header><strong>The Orchard Review</strong><small>Q2 &nbsp; / &nbsp; Sample figures in USD</small></header>
<h1>Repeat orders lifted the spring quarter.</h1>
<nav id="regions" class="row" aria-label="Sales region"><button aria-pressed="true">All regions</button><button>East</button><button>West</button></nav>
<section>
  <div aria-live="polite"><span class="kicker" id="scope">All regions · Revenue</span><strong id="revenue">$195,000</strong><p id="change">+25% vs. Q1</p></div>
  <figure id="months" aria-label="Monthly revenue">
    <div>$54,000<i style="height:95px"></i>Apr</div><div>$61,000<i style="height:107px"></i>May</div><div>$80,000<i style="height:140px"></i>Jun</div>
  </figure>
</section>
<footer>
  <div class="stack"><h2>What changed</h2><p>The June reorder campaign brought both regions to their strongest month. Keep the reminder in place and compare margin on the next cohort.</p></div>
  <details><summary>Calculation notes</summary>Revenue includes shipped orders net of returns. Growth compares the quarter total to the previous three months, rounded to one decimal place.</details>
</footer>`,script:`const regions = {
  East: { months: [30000, 35000, 46000], prior: 86000 },
  West: { months: [24000, 26000, 34000], prior: 70000 },
};
const money = value => "$" + value.toLocaleString("en-US");
const sum = values => values.reduce((a, b) => a + b, 0);
function show(name) {
  const rows = name === "All regions" ? Object.values(regions) : [regions[name]];
  const labels = ["Apr", "May", "Jun"];
  const months = labels.map((_, i) => sum(rows.map(row => row.months[i])));
  const total = sum(months);
  const prior = sum(rows.map(row => row.prior));
  $("#scope").textContent = name + " · Revenue";
  $("#revenue").textContent = money(total);
  $("#change").textContent = prior ? (total > prior ? "+" : "") + Number(((total / prior - 1) * 100).toFixed(1)) + "% vs. Q1" : "No prior revenue";
  $("#months").replaceChildren(...months.map((value, i) => {
    const column = node("div", money(value));
    const bar = node("i", "");
    bar.style.height = 140 * value / Math.max(1, ...months) + "px";
    column.append(bar, labels[i]);
    return column;
  }));
  for (const button of $("#regions").children) button.setAttribute("aria-pressed", button.dataset.region === name);
}
$("#regions").replaceChildren(...["All regions", ...Object.keys(regions)].map(name => {
  const button = node("button", name);
  button.dataset.region = name;
  button.onclick = () => show(name);
  return button;
}));
show("All regions");`}),oe=[{title:`Test the signup flow`,owner:`Ara`,status:`To do`},{title:`Prepare welcome email`,owner:`Milo`,status:`To do`},{title:`Record a walkthrough`,owner:`Eden`,status:`In progress`},{title:`Polish empty states`,owner:`Ara`,status:`In progress`},{title:`Choose five pilot teams`,owner:`Milo`,status:`Done`},{title:`Confirm launch date`,owner:`Eden`,status:`Done`}],se=[ie,ae,u,p,m,i({id:`project-tracker`,title:`Project tracker`,description:`Run a three-column Kanban board, assign new tasks and move work to completion with a live progress meter.`,aliases:[`kanban`,`project management`,`sprint board`,`task list`,`track projects`,`todo`,`project status`,`to-do list`,`mark done`,`assign work`,`overdue tasks`,`deadlines`,`blocked work`,`project progress`,`task board`],instructions:`In index.html replace tasks with titles, owners and one of the three status names. Update the sprint heading and lane colors. Use the status menus to move cards by keyboard or touch. The board resets on reload.`,css:`
:root{--paper:#f8f8fb;--ink:#252541;--accent:#5848b4;--wash:#eeeaff}
.top{display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between}
progress{display:block;margin-top:5px;accent-color:var(--accent);height:12px}
form{margin:24px 0}
#task{flex:2 1 200px}#owner{flex:1 1 100px}
#board{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
section{background:#eaebf2;border-radius:14px;padding:14px}
section:nth-child(2){background:#eee9fb}section:nth-child(3){background:#e0f0ed}
section h2{font-size:16px;padding:4px}
article{padding:18px;background:white;border-radius:12px;box-shadow:0 2px 3px #2030480d}
article select{border-radius:8px;font-size:14px;padding:8px;margin-left:auto}
article span{flex:1 1 60px}
@media(max-width:800px){#board{grid-template-columns:1fr}form button{flex:auto}}
`,body:`<header><strong>◒ &nbsp; Kite &nbsp; / &nbsp; Sprint 04</strong><small>Sample board · Session only</small></header>
<div class="top"><h1>Pilot launch</h1>
  <div><b id="progress" aria-live="polite">2 of 6 done</b><progress aria-label="Tasks done" max="6" value="2"></progress></div>
</div>
<form class="row">
  <input id="task" placeholder="New task" aria-label="Task title" maxlength="120" required>
  <input id="owner" placeholder="Owner" aria-label="Owner" maxlength="40">
  <button id="add" class="primary">+ Add task</button>
</form>
<div id="board">${[`To do`,`In progress`,`Done`].map(e=>`
  <section class="stack"><h2>${e}</h2>
    ${oe.filter(t=>t.status===e).map(t=>`<article class="stack"><b>${t.title}</b><div class="row"><span>${t.owner}</span><select aria-label="Status"><option>${e}</option></select></div></article>`).join(`
    `)}
  </section>`).join(``)}
</div>`,script:`const tasks = ${JSON.stringify(oe,null,2)};
const stages = ["To do", "In progress", "Done"];
function render(moved) {
  let focus;
  const done = tasks.filter(task => task.status === "Done").length;
  $("progress").max = tasks.length || 1;
  $("progress").value = done;
  $("#progress").textContent = done + " of " + tasks.length + " done";
  $("#board").replaceChildren(...stages.map(stage => {
    const column = node("section", "", "stack");
    const items = tasks.filter(task => task.status === stage);
    column.append(node("h2", stage + "  ·  " + items.length));
    if (!items.length) column.append(node("small", "No tasks here."));
    for (const task of items) {
      const card = node("article", "", "stack");
      const row = node("div", "", "row");
      const select = node("select", "");
      select.setAttribute("aria-label", "Move " + task.title);
      for (const status of stages) select.add(new Option(status, status));
      select.value = stage;
      select.onchange = () => { task.status = select.value; render(task); };
      if (moved === task) focus = select;
      row.append(node("span", task.owner), select);
      card.append(node("b", task.title), row);
      column.append(card);
    }
    return column;
  }));
  focus?.focus();
}
$("form").onsubmit = event => {
  event.preventDefault();
  const title = $("#task").value.trim();
  if (!title) return $("#task").focus();
  tasks.unshift({ title, owner: $("#owner").value.trim() || "Unassigned", status: stages[0] });
  $("form").reset();
  render();
  $("#task").focus();
};
render();`}),v,re,ee,te,l,h,g,s],y=Date.now(),b=6e4,x=60*b,S=24*x,C={maya:{id:`usr_maya`,displayName:`Maya Chen`,email:`maya@studio.test`,avatarUrl:null,tone:2},leo:{id:`usr_leo`,displayName:`Leo Novak`,email:`leo@studio.test`,avatarUrl:null,tone:1},priya:{id:`usr_priya`,displayName:`Priya Nair`,email:`priya@studio.test`,avatarUrl:null,tone:5},sam:{id:`usr_sam`,displayName:`Sam Patel`,email:`sam@studio.test`,avatarUrl:null,tone:3},agent:{id:`usr_agent`,displayName:`Design Agent`,email:`agent@studio.test`,avatarUrl:null,tone:4}},ce=[{id:`srv_studio`,name:`Reslope Studio`,address:`studio.reslope.test`,baseUrl:`https://studio.reslope.test`,account:`maya@studio.test`,person:`Maya Chen`,signedIn:!0,shared:!0,unreadCount:2},{id:`srv_studio_admin`,name:`Reslope Studio`,address:`studio.reslope.test`,baseUrl:`https://studio.reslope.test`,account:`maya.admin@studio.test`,person:`Maya Chen (Admin)`,signedIn:!0,shared:!0,unreadCount:0},{id:`srv_local`,name:`This Mac`,address:`local.reslope.localhost`,baseUrl:`http://local.reslope.localhost`,account:`Local library`,person:`Maya Chen`,here:!0,unreadCount:0},{id:`srv_origin`,name:`Origin Personal`,address:`origin.reslope.test`,baseUrl:`https://origin.reslope.test`,account:`maya@personal.test`,person:`Maya Chen`,signedIn:!0,unreadCount:1},{id:`srv_acme`,name:`Acme Engineering`,address:`artifacts.acme.test`,baseUrl:`https://artifacts.acme.test`,account:`sam@acme.test`,person:`Sam Patel`,signedIn:!0,unreadCount:0}];y-10*S,y-9*S,y-40*S,y-28*S,y-14*S;var le=[{siteId:`site_croissant`,slug:`croissant-cup`,title:`The Croissant Cup`,description:`Four friends racing to five active days a week — workout timer, lift tracker, and Saturday bakery standings.`,kind:`single`,visibility:`unlisted`,audience:`link`,pinned:!0,folderId:`fld_apps`,tags:[`project:reslope`,`type:app`,`fitness`,`club`],createdAt:y-3*S,updatedAt:y-8*b,authorId:C.maya.id,authorName:C.maya.displayName,uses:[`db`,`user`,`comments`],canvasColor:`#101012`,canvasDarkColor:`#101012`,accentHex:`#facc15`,accentSecondaryHex:`#b45309`,likes:{count:16,liked:!0},officialVersionId:`ver_cr_v2`,versions:[{id:`ver_cr_v2`,number:2,createdAt:y-8*b,authorId:C.maya.id,authorName:C.maya.displayName,official:!0,byteSize:908e3,fileCount:1,entry:`index.html`,note:`Added dark workout mode and live Cup standings`},{id:`ver_cr_v1`,number:1,createdAt:y-3*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:842e3,fileCount:1,entry:`index.html`,note:`Initial workout race for Hackney Breakfast Club`}],files:[`index.html`],thumbnailVersion:`ver_cr_v2`,iconVersion:`ic_cr2`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`,`srv_studio_admin`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_q4_nav`,slug:`q4-design-review`,title:`Q4 Navigation & Sidebar Review`,description:`Unified rail geometry, pinned shortcuts, and responsive drawer gestures across Web, Desktop, and Mobile.`,kind:`folder`,visibility:`private`,audience:`team`,pinned:!0,folderId:`fld_design`,tags:[`project:reslope`,`type:design-review`,`navigation`,`sidebar`],createdAt:y-12*S,updatedAt:y-22*b,authorId:C.maya.id,authorName:C.maya.displayName,uses:[`comments`,`downloads`],canvasColor:`#fafafa`,canvasDarkColor:`#111214`,accentHex:`#74e1db`,accentSecondaryHex:`#0f766e`,likes:{count:12,liked:!0},officialVersionId:`ver_q4_v3`,versions:[{id:`ver_q4_v3`,number:3,createdAt:y-22*b,authorId:C.maya.id,authorName:C.maya.displayName,official:!0,byteSize:428400,fileCount:6,entry:`index.html`,note:`Aligned pinned icon corners to 8px`},{id:`ver_q4_v2`,number:2,createdAt:y-2*S,authorId:C.leo.id,authorName:C.leo.displayName,official:!1,byteSize:412100,fileCount:6,entry:`index.html`,note:`Added Android Material 3 tones`},{id:`ver_q4_v1`,number:1,createdAt:y-12*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:38e4,fileCount:5,entry:`index.html`,note:`Initial cross-platform audit`}],files:[`index.html`,`tokens.html`,`assets/rail.svg`,`assets/drawer.svg`,`styles.css`,`reslope.json`],thumbnailVersion:`ver_q4_v3`,iconVersion:`ic3`,serverIds:[`srv_studio`,`srv_local`,`srv_studio_admin`],desktopMove:{server:`Reslope Studio`,state:`not-sent`,notSent:1,maySend:!0}},{siteId:`site_dark_tel`,slug:`dark-canvas-telemetry`,title:`Runtime Telemetry · Dark Canvas`,description:`Sandboxed bridge latency, preview arrival timing, and adaptive dark-edge contrast verification.`,kind:`single`,visibility:`private`,audience:`team`,pinned:!0,folderId:`fld_eng`,tags:[`project:reslope`,`type:report`,`performance`,`dark-mode`],createdAt:y-9*S,updatedAt:y-2*x,authorId:C.leo.id,authorName:C.leo.displayName,uses:[`comments`],canvasColor:`#0e1116`,canvasDarkColor:`#0e1116`,accentHex:`#38bdf8`,accentSecondaryHex:`#1d4ed8`,likes:{count:7,liked:!1},officialVersionId:null,versions:[{id:`ver_tel_v2`,number:2,createdAt:y-2*x,authorId:C.leo.id,authorName:C.leo.displayName,official:!1,byteSize:184200,fileCount:1,entry:`index.html`},{id:`ver_tel_v1`,number:1,createdAt:y-9*S,authorId:C.leo.id,authorName:C.leo.displayName,official:!1,byteSize:162900,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_tel_v2`,iconVersion:`ic2`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`both-changed`,notSent:1,maySend:!0}},{siteId:`site_launch`,slug:`launch-checklist-live`,title:`Release 0.5 Launch Readiness`,description:`Live release readiness tracker with shared database state, connector refresh, and QA sign-offs.`,kind:`single`,visibility:`unlisted`,audience:`link`,pinned:!0,folderId:null,tags:[`project:reslope`,`type:plan`,`release`,`live-data`],createdAt:y-6*S,updatedAt:y-4*x,authorId:C.priya.id,authorName:C.priya.displayName,uses:[`db`,`user`,`connectors`,`comments`],liveSetup:!0,canvasColor:`#faf8f4`,canvasDarkColor:`#141416`,accentHex:`#16a34a`,accentSecondaryHex:`#15803d`,likes:{count:9,liked:!0},officialVersionId:`ver_rel_v4`,versions:[{id:`ver_rel_v4`,number:4,createdAt:y-4*x,authorId:C.priya.id,authorName:C.priya.displayName,official:!0,byteSize:96500,fileCount:1,entry:`index.html`},{id:`ver_rel_v3`,number:3,createdAt:y-2*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:91200,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_rel_v4`,iconVersion:`ic4`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`newer-there`,maySend:!0}},{siteId:`site_mobile_spec`,slug:`mobile-gesture-spec`,title:`Mobile Blur Drawer & Gestures`,description:`Interactive spec for iOS liquid glass and Android Material 3 edge-swipe drawer physics, detents, and floating controls.`,kind:`single`,visibility:`public`,audience:`public`,pinned:!0,folderId:`fld_design`,tags:[`project:reslope`,`type:prototype`,`mobile`,`ios`,`android`],createdAt:y-5*S,updatedAt:y-7*x,authorId:C.maya.id,authorName:C.maya.displayName,uses:[`comments`],canvasColor:`#0f292e`,canvasDarkColor:`#0c2024`,accentHex:`#74e1db`,accentSecondaryHex:`#0d9488`,likes:{count:18,liked:!1},officialVersionId:null,versions:[{id:`ver_mob_v2`,number:2,createdAt:y-7*x,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:128e3,fileCount:1,entry:`index.html`},{id:`ver_mob_v1`,number:1,createdAt:y-5*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:110400,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_tel_v2`,iconVersion:`ic2`,serverIds:[`srv_studio`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_arch_pdf`,slug:`architecture-brief`,title:`Self-Hosting Architecture Brief`,description:`Single-droplet deployment guide, PostgreSQL migrations, S3/local storage layout, and sandbox threat model.`,kind:`document`,visibility:`private`,audience:`private`,pinned:!1,folderId:null,tags:[`project:reslope`,`type:reference`,`architecture`],createdAt:y-16*S,updatedAt:y-+S,authorId:C.sam.id,authorName:C.sam.displayName,uses:[`comments`],canvasColor:`#f3f4f6`,canvasDarkColor:`#18181b`,accentHex:`#6366f1`,accentSecondaryHex:`#4338ca`,likes:{count:4,liked:!1},officialVersionId:null,versions:[{id:`ver_arch_v1`,number:1,createdAt:y-+S,authorId:C.sam.id,authorName:C.sam.displayName,official:!1,byteSize:184e4,fileCount:1,entry:`index.html`}],files:[`architecture-brief.pdf`],thumbnailVersion:`ver_arch_v1`,serverIds:[`srv_studio`,`srv_local`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_cli_guide`,slug:`cli-reference-guide`,title:`Reslope CLI v0.5 Field Guide`,description:`Commands, device sign-in, chunked uploads, templates, and JSON output contracts for scripting and agents.`,kind:`single`,visibility:`public`,audience:`public`,pinned:!1,folderId:`fld_eng`,tags:[`project:reslope`,`type:guide`,`cli`,`agents`],createdAt:y-18*S,updatedAt:y-2*S,authorId:C.leo.id,authorName:C.leo.displayName,uses:[`comments`],canvasColor:`#f8fafc`,canvasDarkColor:`#14161a`,accentHex:`#0ea5e9`,accentSecondaryHex:`#0369a1`,likes:{count:6,liked:!1},officialVersionId:`ver_cli_v3`,versions:[{id:`ver_cli_v3`,number:3,createdAt:y-2*S,authorId:C.leo.id,authorName:C.leo.displayName,official:!0,byteSize:74800,fileCount:1,entry:`index.html`},{id:`ver_cli_v2`,number:2,createdAt:y-8*S,authorId:C.leo.id,authorName:C.leo.displayName,official:!1,byteSize:68100,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_cli_v3`,serverIds:[`srv_studio`,`srv_origin`]},{siteId:`site_onboarding`,slug:`onboarding-funnel-q4`,title:`First Share in 30 Seconds · Funnel`,description:`Drop-to-link conversion funnel and empty-state copy iterations for first-time workspaces.`,kind:`single`,visibility:`private`,audience:`private`,pinned:!1,folderId:null,tags:[`project:reslope`,`type:proposal`,`onboarding`],createdAt:y-3*S,updatedAt:y-3*S,authorId:C.maya.id,authorName:C.maya.displayName,draft:!0,uses:[`comments`],canvasColor:`#ffffff`,canvasDarkColor:`#161618`,accentHex:`#f59e0b`,accentSecondaryHex:`#b45309`,likes:{count:2,liked:!1},officialVersionId:null,versions:[{id:`ver_onb_v2`,number:2,createdAt:y-3*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:52300,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_onb_v2`,serverIds:[`srv_studio`]},{siteId:`site_brand`,slug:`brand-identity-board`,title:`Brand Identity & Accent Palette`,description:`OKLCH neutral zinc scale, #74e1db brand teal, WCAG AA contrast matrix, and avatar tone ramps.`,kind:`folder`,visibility:`public`,audience:`public`,pinned:!1,folderId:`fld_mkt`,tags:[`project:reslope`,`type:reference`,`design-system`],createdAt:y-21*S,updatedAt:y-5*S,authorId:C.maya.id,authorName:C.maya.displayName,uses:[`comments`],canvasColor:`#eefaf8`,canvasDarkColor:`#101c1c`,accentHex:`#74e1db`,accentSecondaryHex:`#0f766e`,likes:{count:11,liked:!0},officialVersionId:null,versions:[{id:`ver_brd_v1`,number:1,createdAt:y-5*S,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:218e3,fileCount:4,entry:`index.html`}],files:[`index.html`,`swatches.html`,`logo.svg`,`tokens.css`],thumbnailVersion:`ver_brd_v1`,serverIds:[`srv_studio`,`srv_origin`]},{siteId:`site_legacy`,slug:`legacy-reader-audit`,title:`Legacy Toolbar Audit (v0.2)`,description:`Historical audit of the pre-floating reader bar. Superseded by Q4 Navigation & Sidebar Review.`,kind:`single`,visibility:`private`,audience:`team`,pinned:!1,folderId:`fld_design`,tags:[`project:reslope`,`type:design-review`,`navigation`],createdAt:y-45*S,updatedAt:y-30*S,authorId:C.sam.id,authorName:C.sam.displayName,retired:{reason:`Replaced by the unified floating reader group in 0.4`,replacementSlug:`q4-design-review`},uses:[`comments`],canvasColor:`#f4f4f5`,canvasDarkColor:`#18181b`,accentHex:`#71717a`,accentSecondaryHex:`#3f3f46`,likes:{count:1,liked:!1},officialVersionId:null,versions:[{id:`ver_leg_v1`,number:1,createdAt:y-30*S,authorId:C.sam.id,authorName:C.sam.displayName,official:!1,byteSize:44100,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_leg_v1`,serverIds:[`srv_studio`]}],ue=(e,t,n,r,i,a={})=>{let o=le.find(t=>t.slug===e),s=`ver_${t}`;return{...o,siteId:`site_${t}`,slug:t,title:n,folderId:r,pinned:!1,officialVersionId:null,draft:!1,updatedAt:y-i,createdAt:y-i,thumbnailVersion:s,desktopMove:void 0,versions:[{...o.versions[0],id:s,number:1,createdAt:y-i,official:!1,note:void 0}],...a}},de=(e,t,n,r,i,a,o)=>ue(`croissant-cup`,e,t,`fld_games`,i*S,{description:n,tags:[`type:game`,r],uses:[`comments`],iconVersion:`ic_${e}`,canvasColor:a,canvasDarkColor:a,accentHex:o,accentSecondaryHex:a}),fe=[de(`sunset-sprint`,`Sunset Sprint`,`Dodge traffic on the coast highway.`,`racing`,1,`#211338`,`#ff9562`),de(`lunar-drift`,`Lunar Drift`,`Land softly on the moon with a single tank of fuel.`,`space`,3,`#0d1644`,`#91d7ff`),de(`petal-pairs`,`Petal Pairs`,`Find six matching pairs in the garden.`,`puzzle`,5,`#143d2c`,`#ffb9cd`),de(`stack-city`,`Stack City`,`Time each drop to build a ten-story tower.`,`arcade`,6,`#102b5c`,`#ffbd41`),de(`echo-loop`,`Echo Loop`,`Watch the lights and play back the pattern.`,`memory`,8,`#121513`,`#cfff34`)];le.push(ue(`croissant-cup`,`neon-reaper`,`Neon Reaper`,`fld_games`,12*b,{description:`Fight through the night market with a red mech. Destroy three ICE pylons and face KRONOS-IX.`,canvasColor:`#061319`,canvasDarkColor:`#061319`,accentHex:`#ff783e`,accentSecondaryHex:`#09545c`,tags:[`type:game`,`cyberpunk`,`mobile`],uses:[`comments`],iconVersion:`ic_neon`,versions:[{id:`ver_neon-reaper`,number:1,createdAt:y-12*b,authorId:C.maya.id,authorName:C.maya.displayName,official:!1,byteSize:2494642,fileCount:1,entry:`index.html`}]}),...fe,ue(`croissant-cup`,`espresso-dial`,`Espresso Dial-In`,`fld_apps`,14*x,{description:`Shot timer, grind clicks, and roast notes for morning espresso.`,canvasColor:`#1c1410`,canvasDarkColor:`#1c1410`,accentHex:`#f59e0b`,accentSecondaryHex:`#b45309`,tags:[`type:app`,`coffee`]}),ue(`croissant-cup`,`split-tab`,`Split the Tab`,`fld_apps`,2*S,{description:`Quick dinner receipt splitter with tip presets and Venmo links.`,canvasColor:`#ecfdf5`,canvasDarkColor:`#0f1c17`,accentHex:`#10b981`,accentSecondaryHex:`#047857`,tags:[`type:app`,`utility`]}),ue(`croissant-cup`,`weekend-vinyl`,`Weekend Vinyl`,`fld_apps`,4*S,{description:`Crate shelf and random Side-A record picker for Sunday mornings.`,canvasColor:`#1e1b4b`,canvasDarkColor:`#141232`,accentHex:`#fb7185`,accentSecondaryHex:`#be123c`,tags:[`type:app`,`music`]}),ue(`launch-checklist-live`,`weekly-metrics`,`Weekly Metrics`,null,26*x,{description:`Active people and published artifacts by week.`,accentHex:`#a5b4fc`,accentSecondaryHex:`#4338ca`}),ue(`q4-design-review`,`interview-notes`,`Customer Interviews`,`fld_design`,30*x,{description:`What five teams said about sharing.`,accentHex:`#fda4af`,accentSecondaryHex:`#be123c`}),ue(`launch-checklist-live`,`pricing-calculator`,`Pricing Calculator`,null,4*S,{description:`Compare seats and storage.`,accentHex:`#fcd34d`,accentSecondaryHex:`#b45309`}),ue(`brand-identity-board`,`launch-poster`,`Launch Poster`,`fld_mkt`,6*S,{description:`The poster for the release.`,accentHex:`#c4b5fd`,accentSecondaryHex:`#6d28d9`})),y-55*b,y-14*b,C.leo.id,C.leo.displayName,C.leo.tone,y-55*b,y-55*b,C.maya.id,C.maya.displayName,C.maya.tone,y-14*b,y-14*b,y-3*x,y-2*x,C.priya.id,C.priya.displayName,C.priya.tone,y-3*x,y-3*x,y-2*S,y-+S,C.agent.id,C.agent.displayName,C.agent.tone,y-+S,y-+S,y-95*b,y-95*b,C.sam.id,C.sam.displayName,C.sam.tone,y-95*b,y-95*b,y-4*x,y-4*x,C.priya.id,C.priya.displayName,C.priya.tone,y-4*x,y-4*x,y-18*b,y-9*b,C.leo.id,C.leo.displayName,C.leo.tone,y-18*b,y-18*b,C.maya.id,C.maya.displayName,C.maya.tone,y-9*b,y-9*b,y-6*x,y-6*x,C.leo.id,C.leo.displayName,C.leo.tone,y-6*x,y-6*x,y-55*b,y-95*b,y-3*x,y-+S;function pe(e){if(!e)return[];let t=[];return e.db&&t.push(`db`),e.user&&t.push(`user`),e.comments&&t.push(`comments`),(Array.isArray(e.connectors)&&e.connectors.length||e.connectors&&typeof e.connectors==`object`&&Object.keys(e.connectors).length)&&t.push(`connectors`),t}[...se.map((e,t)=>{let n=Object.keys(e.files),r=Object.values(e.files).reduce((e,t)=>e+t.length,0);return{id:`builtin-${e.id}`,title:e.title,description:e.description,kind:n.length===1?`single`:`folder`,scope:`builtin`,versionId:`ver_builtin_${e.id}`,canManage:!1,aliases:[...e.aliases],capabilities:pe(e.capabilities),matches:[],files:n,fileCount:n.length,byteSize:r,entry:`index.html`,instructions:e.instructions,previewHtml:e.previewHtml,previewSlug:`q4-design-review`,updatedAt:y-(t+1)*S}}),y-6*S,y-9*S];var me=function(e,t,n){let r=Promise.resolve();function i(e){let t=new Event(`vite:preloadError`,{cancelable:!0});if(t.payload=e,window.dispatchEvent(t),!t.defaultPrevented)throw e}return r.then(t=>{for(let e of t||[])e.status===`rejected`&&i(e.reason);return e().catch(i)})};function he(e){let t=Object.values(e).filter(e=>typeof e==`number`);return Object.entries(e).filter(([e,n])=>t.indexOf(+e)===-1).map(([e,t])=>t)}function ge(e,t=`|`){return e.map(e=>Le(e)).join(t)}function _e(e,t){return typeof t==`bigint`?t.toString():t}function ve(e){return new pt(e)}function ye(e){return e==null}function be(e){let t=+!!e.startsWith(`^`),n=e.endsWith(`$`)?e.length-1:e.length;return e.slice(t,n)}function xe(e,t){let n=e/t,r=Math.round(n),i=4*2**-52*Math.max(Math.abs(n),1);return Math.abs(n-r)<i?0:n-r}function Se(e,t,n){Object.defineProperty(e,t,{value:n,writable:!0,enumerable:!0,configurable:!0})}function Ce(e){let t=Object.getOwnPropertyDescriptor(e,`shape`);return t?.get?t.get.raw:t?.value}function we(e){return Ce(e._zod.def)??e._zod.def.shape}function Te(e,t,n){Object.defineProperty(e,t,{get(){let e=n();return Se(this,t,e),e},enumerable:!0,configurable:!0})}function Ee(e,t,n){t in e?Se(e,t,n):e[t]=n}function De(e,t,n,r){let i=we(t);for(let a of n){let n=Object.getOwnPropertyDescriptor(i,a);n.enumerable&&(n.get?Te(e,a,()=>{let e=t._zod.def.shape[a];return r?r(e,a):e}):Ee(e,a,r?r(n.value,a):n.value))}}function Oe(e,t){for(let n of Reflect.ownKeys(t)){let r=Object.getOwnPropertyDescriptor(t,n);r.enumerable&&(r.get?Te(e,n,()=>t[n]):Ee(e,n,r.value))}}function ke(...e){let t={};for(let n of e){let e=Object.getOwnPropertyDescriptors(n);Object.assign(t,e)}return Object.defineProperties({},t)}function Ae(e){return JSON.stringify(e)}function je(e){return e.toLowerCase().trim().replace(/[^\w\s-]/g,``).replace(/[\s_-]+/g,`-`).replace(/^-+|-+$/g,``)}function Me(e){return typeof e==`object`&&!!e&&!Array.isArray(e)}function Ne(e){if(Me(e)===!1)return!1;let t=e.constructor;if(t===void 0||typeof t!=`function`)return!0;let n=t.prototype;return Me(n)!==!1&&Object.prototype.hasOwnProperty.call(n,`isPrototypeOf`)!==!1}function Pe(e){return Ne(e)?{...e}:Array.isArray(e)?[...e]:e instanceof Map?new Map(e):e instanceof Set?new Set(e):e}function Fe(e){return e.replace(/[.*+?^${}()|[\]\\]/g,`\\$&`)}function Ie(e,t,n){let r=new e._zod.constr(t??e._zod.def);return(!t||n?.parent)&&(r._zod.parent=e),r}function w(e){let t=e;if(!t)return{};if(typeof t==`string`)return{error:()=>t};if(t?.message!==void 0){if(t?.error!==void 0)throw Error("Cannot specify both `message` and `error` params");t.error=t.message}return delete t.message,typeof t.error==`string`?{...t,error:()=>t.error}:t}function Le(e){return typeof e==`bigint`?e.toString()+`n`:typeof e==`string`?`"${e}"`:`${e}`}function Re(e){return Object.keys(e).filter(t=>e[t]._zod.optin!==void 0&&e[t]._zod.optout===`optional`)}function ze(e,t){let n=e._zod.def,r=n.checks;if(r&&r.length>0)throw Error(`.pick() cannot be used on object schemas containing refinements`);let i={};return De(i,e,Be(e,t)),Ie(e,ke(n,{shape:i,checks:[]}))}function Be(e,t){let n=we(e),r=[];for(let e of Reflect.ownKeys(t)){if(!Object.getOwnPropertyDescriptor(n,e)?.enumerable)throw Error(`Unrecognized key: "${String(e)}"`);t[e]&&r.push(e)}return r}function Ve(e,t){let n=e._zod.def,r=n.checks;if(r&&r.length>0)throw Error(`.omit() cannot be used on object schemas containing refinements`);let i=new Set(Be(e,t)),a={};return De(a,e,Reflect.ownKeys(we(e)).filter(e=>!i.has(e))),Ie(e,ke(n,{shape:a,checks:[]}))}function He(e,t){if(!Ne(t))throw Error(`Invalid input to extend: expected a plain object`);let n=e._zod.def.checks;if(n&&n.length>0){let n=we(e);for(let e of Reflect.ownKeys(t))if(Object.getOwnPropertyDescriptor(n,e)!==void 0)throw Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.")}return Ie(e,ke(e._zod.def,{shape:Ue(e,t)}))}function Ue(e,t){let n={};return De(n,e,Reflect.ownKeys(we(e))),Oe(n,t),n}function We(e,t){if(!Ne(t))throw Error(`Invalid input to safeExtend: expected a plain object`);return Ie(e,ke(e._zod.def,{shape:Ue(e,t)}))}function Ge(e,t){if(!t?._zod?.def)throw Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");if(e._zod.def.checks?.length)throw Error(`.merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.`);let n={};return De(n,e,Reflect.ownKeys(we(e))),De(n,t,Reflect.ownKeys(we(t))),Ie(e,ke(e._zod.def,{shape:n,get catchall(){return t._zod.def.catchall},checks:t._zod.def.checks??[]}))}function Ke(e,t,n,r=`partial`){let i=t._zod.def.checks;if(i&&i.length>0)throw Error(`.${r}() cannot be used on object schemas containing refinements`);let a=n?new Set(Be(t,n)):void 0,o={};return De(o,t,Reflect.ownKeys(we(t)),e&&((t,n)=>a&&!a.has(n)?t:new e({type:`optional`,innerType:t}))),Ie(t,ke(t._zod.def,{shape:o,checks:[]}))}function qe(e,t,n){let r=n?new Set(Be(t,n)):void 0,i={};return De(i,t,Reflect.ownKeys(we(t)),(t,n)=>r&&!r.has(n)?t:new e({type:`nonoptional`,innerType:t})),Ie(t,ke(t._zod.def,{shape:i}))}function Je(e,t=0){if(e.aborted===!0)return!0;for(let n=t;n<e.issues.length;n++)if(e.issues[n]?.continue!==!0)return!0;return!1}function Ye(e,t=0){if(e.aborted===!0)return!0;for(let n=t;n<e.issues.length;n++)if(e.issues[n]?.continue===!1)return!0;return!1}function Xe(e,t){return t.map(t=>{var n;return(n=t).path??(n.path=[]),t.path.unshift(e),t})}function Ze(e){return typeof e==`string`?e:e?.message}function Qe(e){let t=[];for(let n of e??[]){let e=n._zod.def;if(!/_(length|size)$|_equals$/.test(e.check))break;let r=e.maximum??e.length??e.size;r>=0&&t.push([r,n])}return t}function $e(e,t,n){var r;for(let i=t;i<e.length;i++)(r=e[i]).schema??(r.schema=n)}function et(e,t,n){var r;let i=e.inst?._zod?.traits;i?.has(`$ZodType`)&&(i.has(`$ZodCheck`)?(r=e).schema??(r.schema=e.inst):e.schema=e.inst);let a=e.schema===e.inst?void 0:e.schema?._zod.def?.error,o=e.message?e.message:Ze(e.inst?._zod.def?.error?.(e))??Ze(a?.(e))??Ze(t?.error?.(e))??Ze(n.customError?.(e))??Ze(n.localeError?.(e))??`Invalid input`,s={};for(let t of Object.keys(e))t!==`inst`&&t!==`schema`&&t!==`continue`&&t!==`input`&&t!==`__proto__`&&(s[t]=e[t]);return s.path??=[],s.message=o,t?.reportInput&&(s.input=e.input),s}function tt(e){let t=e.length;if(!yt.test(e))return t;let n=t;for(let r=0;r<t-1;r++)(e.charCodeAt(r)&64512)==55296&&(e.charCodeAt(r+1)&64512)==56320&&(n--,r++);return n}function nt(e){return Array.isArray(e)?`array`:typeof e==`string`?`string`:`unknown`}function rt(e){let t=typeof e;switch(t){case`number`:return Number.isNaN(e)?`nan`:`number`;case`object`:{if(e===null)return`null`;if(Array.isArray(e))return`array`;let t=e;if(t&&Object.getPrototypeOf(t)!==Object.prototype&&`constructor`in t&&t.constructor)return t.constructor.name}}return t}function it(...e){let[t,n,r]=e;return typeof t==`string`?{message:t,code:`custom`,input:n,inst:r}:{...t}}function at(e,t){for(let n in t){let r=Object.getOwnPropertyDescriptor(t,n);r.get?Object.defineProperty(e,n,{...r,enumerable:!1}):lt(e,n,r.value)}}function ot(e,t,n,r=!0){return Object.defineProperty(e,t,{configurable:!0,writable:!0,enumerable:r,value:n}),n}function st(e,t,n){return ot(e,t,n,!1)}function ct(e,t){for(let n in e){let r=e[n];Object.defineProperty(t,n,{configurable:!0,enumerable:!0,get(){return ot(this,n,r(this))},set(e){ot(this,n,e)}})}return t}function lt(e,t,n){Object.defineProperty(e,t,{configurable:!0,get(){return this==null?n:ot(this,t,n.bind(this))},set(e){ot(this,t,e)}})}function ut(e,t){let n=Object.getPrototypeOf(e);return t in n?void 0:n}function T(e,t,n){let r=Object.getPrototypeOf(e._zod);t in r&&bt!==e._zod?bt=void 0:(bt=e._zod,Object.defineProperty(r,t,{configurable:!0,get(){Object.defineProperty(this,t,St);let e=xt;xt=!1;try{let r=n(this);return xt?delete this[t]:Object.defineProperty(this,t,{configurable:!0,writable:!0,value:r}),xt||=e,r}catch(n){throw delete this[t],xt||=e,n}},set(e){Object.defineProperty(this,t,{configurable:!0,writable:!0,value:e})}}))}function dt(e,t,n,r){let i=ut(e,t);i&&Object.defineProperty(i,t,{configurable:!0,get(){let e={configurable:!0,writable:!0,enumerable:r,value:void 0};return Object.defineProperty(this,t,e),e.value=n(this),Object.defineProperty(this,t,e),e.value},set(e){Object.defineProperty(this,t,{configurable:!0,writable:!0,enumerable:r,value:e})}})}function ft(e){let t=()=>e;return t[Ct]=!0,t}var pt,mt,ht,gt,_t,vt,yt,bt,xt,St,Ct,wt=t((()=>{Nt(),pt=class{constructor(e){this._getter=e,this._value=void 0}get value(){let e=this._getter;return e!==void 0&&(this._value=e(),this._getter=void 0),this._value}},mt=`captureStackTrace`in Error?Error.captureStackTrace:(...e)=>{},ht=ve(()=>{if(Mt.jitless||typeof navigator<`u`&&navigator?.userAgent?.includes(`Cloudflare`))return!1;try{return Function(``),!0}catch{return!1}}),gt=new Set([`string`,`number`,`symbol`]),_t={safeint:[-(2**53-1),2**53-1],int32:[-0x80000000,0x7fffffff],uint32:[0,0xffffffff],float32:[-34028234663852886e22,34028234663852886e22],float64:[-Number.MAX_VALUE,Number.MAX_VALUE]},vt={int64:[BigInt(`-9223372036854775808`),BigInt(`9223372036854775807`)],uint64:[BigInt(0),BigInt(`18446744073709551615`)]},yt=/[\uD800-\uDBFF]/,xt=!1,St={configurable:!0,get(){xt=!0}},Ct=`~constantCatch`}));function Tt(e){let t=kt;if(t){let n=t.stackTraceLimit;if(typeof n==`number`){try{t.stackTraceLimit=0}catch{return kt=null,new e}try{return new e}finally{t.stackTraceLimit=n}}}return new e}function E(e,t,n,r){let i={};function a(e){this.def=e,this.constr=d,this.traits=new Set}a.prototype=i;let o=n,s=o&&new WeakSet;function c(n,r){if(!n._zod){Ot.value=new a(r);try{Object.defineProperty(n,"_zod",Ot)}finally{Ot.value=void 0}}else if(n._zod.traits.has(e))return;if(n._zod.traits.add(e),t(n,r),s){let e=Object.getPrototypeOf(n),t=n._zod.constr.prototype,r=e;for(;r&&r!==t;)r=Object.getPrototypeOf(r);let i=r??e;s.has(i)||(s.add(i),at(i,o))}let i=d.prototype;for(let e in i)Object.prototype.hasOwnProperty.call(i,e)&&(e in n||(n[e]=i[e].bind(n)))}let l=r?.Parent??Object;class u extends l{}Object.defineProperty(u,"name",{value:e});function d(e){let t=r?.Parent?Tt(u):this;c(t,e);let n=t._zod.deferred;if(n){for(let e of n)e();t._zod.deferred=void 0}let i=globalThis.__zod_globalConfig?.postProcessor;return i&&i(t),t}return Object.defineProperty(d,"init",{value:c}),Object.defineProperty(d,Symbol.hasInstance,{value:t=>r?.Parent&&t instanceof r.Parent?!0:t?._zod?.traits?.has(e)}),Object.defineProperty(d,"name",{value:e}),d}function Et(e){return e&&Object.assign(Mt,e),Mt}var Dt,Ot,kt,At,jt,Mt,Nt=t((()=>{wt(),Ot={value:void 0,enumerable:!1},kt=`captureStackTrace`in Error?Error:null,At=class extends Error{constructor(){super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`)}},jt=class extends Error{constructor(e){super(`Encountered unidirectional transform during encode: ${e}`),this.name=`ZodEncodeError`}},(Dt=globalThis).__zod_globalConfig??(Dt.__zod_globalConfig={}),Mt=globalThis.__zod_globalConfig}));function Pt(){let e=this._zod;return e.message??=JSON.stringify(e.def,_e,2),e.message}function Ft(e){this._zod.message=e}function It(e,t,n){return Object.prototype.hasOwnProperty.call(e,t)||(t===`__proto__`?Object.defineProperty(e,t,{value:n(),writable:!0,enumerable:!0,configurable:!0}):e[t]=n()),e[t]}function Lt(e,t=e=>e.message){let n={},r=[];for(let i of e.issues)i.path.length>0?It(n,i.path[0],()=>[]).push(t(i)):r.push(t(i));return{formErrors:r,fieldErrors:n}}function Rt(e,t=e=>e.message){let n={_errors:[]},r=(e,i=[])=>{for(let a of e.issues)if(a.code===`invalid_union`&&a.errors.length)a.errors.map(e=>r({issues:e},[...i,...a.path]));else if(a.code===`invalid_key`)r({issues:a.issues},[...i,...a.path]);else if(a.code===`invalid_element`)r({issues:a.issues},[...i,...a.path]);else{let e=[...i,...a.path];if(e.length===0)n._errors.push(t(a));else{let r=n,i=0;for(;i<e.length;){let n=e[i],o=i===e.length-1;if(n===`_errors`){o&&r._errors.push(t(a)),i++;continue}Object.prototype.hasOwnProperty.call(r,n)||Object.defineProperty(r,n,{value:{_errors:[]},enumerable:!0,writable:!0,configurable:!0});let s=r[n];o&&s._errors.push(t(a)),r=s,i++}}}};return r(e),n}var zt,Bt,Vt,Ht,Ut,Wt=t((()=>{Nt(),wt(),zt={get:Pt,set:Ft,enumerable:!0,configurable:!0},Bt={value:void 0,enumerable:!1},Vt=new WeakSet([Object.prototype,Error.prototype]),Ht=(e,t)=>{e.name=`$ZodError`,Bt.value=t,Object.defineProperty(e,"issues",Bt),Bt.value=void 0,Object.defineProperty(e,"message",zt);let n=Object.getPrototypeOf(e);Vt.has(n)||(Vt.add(n),Object.defineProperty(n,"toString",{configurable:!0,enumerable:!1,get(){let e=()=>this.message;return Object.defineProperty(this,"toString",{value:e,configurable:!0,writable:!0}),e},set(e){Object.defineProperty(this,"toString",{value:e,configurable:!0,writable:!0})}}))},Ut=E(`$ZodError`,Ht)}));function Gt(e,t){return{callee:t?.callee??e,Err:t?.Err}}function Kt(e,t,n){let r;return{success:!1,get error(){return r||(r=new e(t.map(e=>et(e,n,Et()))),t=void 0,n=void 0),r},set error(e){r=e,t=void 0,n=void 0}}}function qt(e,t,n){let r=n?{...n,async:!1,abortEarly:!0}:{async:!1,abortEarly:!0},i=e._zod.bag.fallbackRun,a;if(i?(r[$t]=!0,a=i({value:t,issues:[]},r)):a=e._zod.run({value:t,issues:[]},r),a instanceof Promise)throw new At;return a.issues.length===0}var Jt,Yt,Xt,Zt,Qt,$t,en,tn,nn,rn,an,on,sn,cn,ln,un,dn=t((()=>{Nt(),wt(),Jt=e=>{let t=(n,r,i,a)=>{let o=i?{...i,async:!1}:{async:!1},s=n._zod.run({value:r,issues:[]},o);if(s instanceof Promise)throw new At;if(s.issues.length){let n=new((a?.Err)??e)(s.issues.map(e=>et(e,o,Et())));throw mt(n,a?.callee??t),n}return s.value};return t},Yt=e=>{let t=async(n,r,i,a)=>{let o=i?{...i,async:!0}:{async:!0},s=n._zod.run({value:r,issues:[]},o);if(s instanceof Promise&&(s=await s),s.issues.length){let n=new((a?.Err)??e)(s.issues.map(e=>et(e,o,Et())));throw mt(n,a?.callee??t),n}return s.value};return t},Xt=e=>(t,n,r)=>{let i=r?{...r,async:!1}:{async:!1},a=t._zod.run({value:n,issues:[]},i);if(a instanceof Promise)throw new At;return a.issues.length?Kt(e,a.issues,i):{success:!0,data:a.value}},Zt=e=>async(t,n,r)=>{let i=r?{...r,async:!0}:{async:!0},a=t._zod.run({value:n,issues:[]},i);return a instanceof Promise&&(a=await a),a.issues.length?Kt(e,a.issues,i):{success:!0,data:a.value}},Qt=Symbol.for(`zod.compile.invalid`),$t=Symbol.for(`zod.compile.fallback`),en=((e,t,n)=>{let r=e._zod.bag.validator;if(r!==void 0){if(r(t)!==Qt)return!0;if(r.definite===!0&&n===void 0)return!1}return qt(e,t,n)}),tn=async(e,t,n)=>{let r=n?{...n,async:!0,abortEarly:!0}:{async:!0,abortEarly:!0},i=e._zod.run({value:t,issues:[]},r);return i instanceof Promise&&(i=await i),i.issues.length===0},nn=e=>{let t=Jt(e),n=(e,r,i,a)=>{let o=i?{...i,direction:`backward`}:{direction:`backward`};return t(e,r,o,Gt(n,a))};return n},rn=e=>{let t=Jt(e),n=(e,r,i,a)=>t(e,r,i,Gt(n,a));return n},an=e=>{let t=Yt(e),n=async(e,r,i,a)=>{let o=i?{...i,direction:`backward`}:{direction:`backward`};return await t(e,r,o,Gt(n,a))};return n},on=e=>{let t=Yt(e),n=async(e,r,i,a)=>await t(e,r,i,Gt(n,a));return n},sn=e=>(t,n,r)=>{let i=r?{...r,direction:`backward`}:{direction:`backward`};return Xt(e)(t,n,i)},cn=e=>(t,n,r)=>Xt(e)(t,n,r),ln=e=>async(t,n,r)=>{let i=r?{...r,direction:`backward`}:{direction:`backward`};return Zt(e)(t,n,i)},un=e=>async(t,n,r)=>Zt(e)(t,n,r)}));function fn(e){return RegExp(`^[a-zA-Z0-9_-]{${e}}$`)}function pn(){return new RegExp(On,`u`)}function mn(e){return RegExp(`^${e}$`)}function hn(e){let t=`(?:[01]\\d|2[0-3]):[0-5]\\d`;return typeof e.precision==`number`?e.precision===-1?`${t}`:e.precision===0?`${t}:[0-5]\\d`:`${t}:[0-5]\\d\\.\\d{${e.precision}}`:e.seconds?`${t}:[0-5]\\d(?:\\.\\d+)?`:`${t}(?::[0-5]\\d(?:\\.\\d+)?)?`}function gn(e){return RegExp(`^${hn(e)}$`)}function _n(e){let t=[`Z`];e.offset&&t.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);let n=`${hn({precision:e.precision,seconds:!0})}(?:${t.join(`|`)})`,r=e.local?`${n}|${hn({precision:e.precision})}`:n;return RegExp(`^${Ln}T(?:${r})$`)}var vn,yn,bn,xn,Sn,Cn,wn,Tn,En,Dn,On,kn,An,jn,Mn,Nn,Pn,Fn,In,Ln,Rn,zn,Bn,Vn,Hn,Un,Wn=t((()=>{vn=/^[cC][0-9a-z]{6,}$/,yn=/^[0-9a-z]+$/,bn=/^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/,xn=/^[0-9a-vA-V]{20}$/,Sn=/^[A-Za-z0-9]{27}$/,Cn=/^[a-zA-Z0-9_-]{21}$/,wn=/^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/,Tn=/^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/,En=e=>e?RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${e}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`):/^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/,Dn=/^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/,On=`^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`,kn=/^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/,An=/^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/,jn=/^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/,Mn=/^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/,Nn=/^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/,Pn=/^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/,Fn=/^https?$/,In=/^\+[1-9]\d{6,14}$/,Ln=`(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`,Rn=mn(Ln),zn=/^[\s\S]{0,}$/,Bn=/^-?\d+(?:\.\d+)?$/,Vn=/^(?:true|false)$/i,Hn=/^[^A-Z]*$/,Un=/^[^a-z]*$/})),D,Gn,Kn,qn,Jn,Yn,Xn,Zn,Qn,$n,er,tr,nr,rr,ir,ar,or,sr,cr=t((()=>{Nt(),Wn(),wt(),D=E(`$ZodCheck`,(e,t)=>{var n;e._zod??={},e._zod.def=t,(n=e._zod).onattach??(n.onattach=[])}),Gn=e=>{let t=e.value;return!ye(t)&&t.length!==void 0},Kn={number:`number`,bigint:`bigint`,object:`date`},qn=E(`$ZodCheckLessThan`,(e,t)=>{D.init(e,t);let n=Kn[typeof t.value];e._zod.check=r=>{(t.inclusive?r.value<=t.value:r.value<t.value)||r.issues.push({origin:Kn[typeof r.value]??n,code:`too_big`,maximum:typeof t.value==`object`?t.value.getTime():t.value,input:r.value,inclusive:t.inclusive,inst:e,continue:!t.abort})}}),Jn=E(`$ZodCheckGreaterThan`,(e,t)=>{D.init(e,t);let n=Kn[typeof t.value];e._zod.check=r=>{(t.inclusive?r.value>=t.value:r.value>t.value)||r.issues.push({origin:Kn[typeof r.value]??n,code:`too_small`,minimum:typeof t.value==`object`?t.value.getTime():t.value,input:r.value,inclusive:t.inclusive,inst:e,continue:!t.abort})}}),Yn=E(`$ZodCheckMultipleOf`,(e,t)=>{D.init(e,t),e._zod.check=n=>{if(typeof n.value!=typeof t.value)throw Error(`Cannot mix number and bigint in multiple_of check.`);(typeof n.value==`bigint`?t.value!==BigInt(0)&&n.value%t.value===BigInt(0):xe(n.value,t.value)===0)||n.issues.push({origin:typeof n.value,code:`not_multiple_of`,divisor:t.value,input:n.value,inst:e,continue:!t.abort})}}),Xn=E(`$ZodCheckNumberFormat`,(e,t)=>{D.init(e,t),t.format=t.format||`float64`;let n=t.format?.includes(`int`),r=n?`int`:`number`,[i,a]=_t[t.format];e._zod.check=o=>{let s=o.value;if(n){if(!Number.isInteger(s)){o.issues.push({expected:r,format:t.format,code:`invalid_type`,continue:!1,input:s,inst:e});return}if(!Number.isSafeInteger(s)){s>0?o.issues.push({input:s,code:`too_big`,maximum:2**53-1,note:`Integers must be within the safe integer range.`,inst:e,origin:r,inclusive:!0,continue:!t.abort}):o.issues.push({input:s,code:`too_small`,minimum:-(2**53-1),note:`Integers must be within the safe integer range.`,inst:e,origin:r,inclusive:!0,continue:!t.abort});return}}s<i&&o.issues.push({origin:`number`,input:s,code:`too_small`,minimum:i,inclusive:!0,inst:e,continue:!t.abort}),s>a&&o.issues.push({origin:`number`,input:s,code:`too_big`,maximum:a,inclusive:!0,inst:e,continue:!t.abort})}}),Zn=E(`$ZodCheckMaxLength`,(e,t)=>{var n;D.init(e,t),(n=e._zod.def).when??(n.when=Gn),e._zod.check=n=>{let r=n.value,i=r.length;if((typeof r==`string`&&i>t.maximum?tt(r):i)<=t.maximum)return;let a=nt(r);n.issues.push({origin:a,code:`too_big`,maximum:t.maximum,inclusive:!0,input:r,inst:e,continue:!t.abort})}}),Qn=E(`$ZodCheckMinLength`,(e,t)=>{var n;D.init(e,t),(n=e._zod.def).when??(n.when=Gn),e._zod.check=n=>{let r=n.value,i=r.length;if((typeof r==`string`&&i>=t.minimum&&i<t.minimum*2?tt(r):i)>=t.minimum)return;let a=nt(r);n.issues.push({origin:a,code:`too_small`,minimum:t.minimum,inclusive:!0,input:r,inst:e,continue:!t.abort})}}),$n=E(`$ZodCheckLengthEquals`,(e,t)=>{var n;D.init(e,t),(n=e._zod.def).when??(n.when=Gn),e._zod.check=n=>{let r=n.value,i=r.length,a=typeof r==`string`&&i>=t.length&&i<=t.length*2?tt(r):i;if(a===t.length)return;let o=nt(r),s=a>t.length;n.issues.push({origin:o,...s?{code:`too_big`,maximum:t.length}:{code:`too_small`,minimum:t.length},inclusive:!0,exact:!0,input:n.value,inst:e,continue:!t.abort})}}),er=E(`$ZodCheckStringFormat`,(e,t)=>{var n,r;D.init(e,t),t.pattern?(n=e._zod).check??(n.check=n=>{t.pattern.lastIndex=0,t.pattern.test(n.value)||n.issues.push({origin:`string`,code:`invalid_format`,format:t.format,input:n.value,...t.pattern?{pattern:t.pattern.toString()}:{},inst:e,continue:!t.abort})}):(r=e._zod).check??(r.check=()=>{})}),tr=E(`$ZodCheckRegex`,(e,t)=>{er.init(e,t),e._zod.check=n=>{t.pattern.lastIndex=0,t.pattern.test(n.value)||n.issues.push({origin:`string`,code:`invalid_format`,format:`regex`,input:n.value,pattern:t.pattern.toString(),inst:e,continue:!t.abort})}}),nr=E(`$ZodCheckLowerCase`,(e,t)=>{t.pattern??=Hn,er.init(e,t)}),rr=E(`$ZodCheckUpperCase`,(e,t)=>{t.pattern??=Un,er.init(e,t)}),ir=E(`$ZodCheckIncludes`,(e,t)=>{D.init(e,t);let n=Fe(t.includes);t.pattern=new RegExp(typeof t.position==`number`?`^.{${t.position},}${n}`:n),e._zod.check=n=>{n.value.includes(t.includes,t.position)||n.issues.push({origin:`string`,code:`invalid_format`,format:`includes`,includes:t.includes,input:n.value,inst:e,continue:!t.abort})}}),ar=E(`$ZodCheckStartsWith`,(e,t)=>{D.init(e,t);let n=RegExp(`^${Fe(t.prefix)}.*`);t.pattern??=n,e._zod.check=n=>{n.value.startsWith(t.prefix)||n.issues.push({origin:`string`,code:`invalid_format`,format:`starts_with`,prefix:t.prefix,input:n.value,inst:e,continue:!t.abort})}}),or=E(`$ZodCheckEndsWith`,(e,t)=>{D.init(e,t);let n=RegExp(`.*${Fe(t.suffix)}$`);t.pattern??=n,e._zod.check=n=>{n.value.endsWith(t.suffix)||n.issues.push({origin:`string`,code:`invalid_format`,format:`ends_with`,suffix:t.suffix,input:n.value,inst:e,continue:!t.abort})}}),sr=E(`$ZodCheckOverwrite`,(e,t)=>{D.init(e,t),e._zod.check=e=>{e.value=t.tx(e.value)}})})),lr,ur=t((()=>{lr=class{constructor(e=[],t={}){this.content=[],this.indent=0,this.args=e,this.closed=t}indented(e){this.indent+=1;try{e(this)}finally{--this.indent}}write(e){if(typeof e==`function`){e(this,{execution:`sync`}),e(this,{execution:`async`});return}let t=e.split(`
`).filter(e=>e),n=Math.min(...t.map(e=>e.length-e.trimStart().length)),r=t.map(e=>e.slice(n)).map(e=>` `.repeat(this.indent*2)+e);for(let e of r)this.content.push(e)}compile(){let e=Function,t=this?.content??[``];return new e(...Object.keys(this.closed),`return function (${this.args.join(`, `)}) {\n${t.join(`
`)}\n};`)(...Object.values(this.closed))}}})),dr,fr=t((()=>{dr={major:4,minor:6,patch:7}}));async function pr(e,t){let n={async:!0};return Hr(await e._zod.run({value:t,issues:[]},n),n)}function mr(e){return{validate:t=>{let n={async:!1};try{let r=e._zod.run({value:t,issues:[]},n);if(!(r instanceof Promise))return Hr(r,n)}catch{}return pr(e,t)},vendor:`zod`,version:1}}function hr(e){try{return typeof URL<`u`&&typeof URL.canParse==`function`?URL.canParse(e):(new URL(e),!0)}catch{return!1}}function gr(e,t){return!(`normalize`in t)&&!(`hostname`in t)&&!(`protocol`in t)?hr(e)||2:_r(e,t)}function _r(e,t){if(!t.normalize&&t.protocol?.source===Fn.source&&!/^https?:\/\//i.test(e))return 1;try{if(typeof URL<`u`){let t=URL;if(typeof t.parse==`function`)return t.parse(e)??2}return new URL(e)}catch{return 2}}function vr(e){return e.replace(qr,``)}function yr(e,t){return t.lastIndex=0,t.test(e.hostname)}function br(e,t){return t.lastIndex=0,t.test(e.protocol.endsWith(`:`)?e.protocol.slice(0,-1):e.protocol)}function xr(e){return si.test(e)?hr(`http://[${e}]`):!1}function Sr(e){let t=e.split(`/`);if(t.length!==2)return!1;let[n,r]=t;if(!r)return!1;let i=Number(r);return`${i}`!==r||i<0||i>128?!1:xr(n)}function Cr(e){if(e===``)return!0;if(/\s/.test(e)||e.length%4!=0)return!1;try{return atob(e),!0}catch{return!1}}function wr(e){if(!pi.test(e))return!1;let t=e.replace(/[-_]/g,e=>e===`-`?`+`:`/`);return Cr(t.padEnd(Math.ceil(t.length/4)*4,`=`))}function Tr(e,t=null){try{let n=e.split(`.`);if(n.length!==3)return!1;let[r]=n;if(!r)return!1;let i=JSON.parse(atob(r));return!(`typ`in i&&i?.typ!==`JWT`||!i.alg||t&&(!(`alg`in i)||i.alg!==t))}catch{return!1}}function Er(e,t){let n=Qe(e._zod.def.checks);if(!n.length)return;let r=Math.min(...n.map(e=>e[0])),i=e._zod.parse;e._zod.parse=(n,a)=>{let o=t(n.value);if(o>r&&!a?.skipChecks&&a?.direction!==`backward`){for(let[t,r]of Qe(e._zod.def.checks))if(o>t&&r._zod.def.when(n)){let t=n.issues.length;return r._zod.check(n),n.issues[t].continue=!1,$e(n.issues,t,e),n}}return i(n,a)}}function Dr(e,t,n){e.issues.length&&t.issues.push(...Xe(n,e.issues)),t.value[n]=e.value}function Or(e,t,n,r,i,a){let o=n in r,s=a===`optional`;if(o||!s||i!==`optional`){if(e.issues.length){if(i!==void 0&&s&&!o)return;t.issues.push(...Xe(n,e.issues))}!o&&i===void 0?e.issues.length||t.issues.push({code:`invalid_type`,expected:`nonoptional`,input:void 0,path:[n]}):e.value===void 0?(o||i===`defaulted`&&!s)&&(t.value[n]=void 0):t.value[n]=e.value}}function kr(e){let t=Object.keys(e.shape),n=Object.getOwnPropertySymbols(e.shape),r=n.length?n:wi,i=r.length?[...t,...r]:t;for(let t of i)if(!e.shape?.[t]?._zod?.traits?.has(`$ZodType`))throw Error(`Invalid element at key "${String(t)}": expected a Zod schema`);let a=Re(e.shape);return{...e,allKeys:i,symbolKeys:r,keySet:new Set(t),numKeys:t.length,optionalKeys:new Set(a)}}function Ar(e,t,n,r,i,a,o){let s=[],c=i.keySet,l=i.catchall._zod,u=l.def.type,d=l.optin,f=l.optout,p=0;for(let i in t){if(o&&n.issues.length!==p){if(Je(n,p))break;p=n.issues.length}if(c.has(i))continue;if(i===`__proto__`){u===`never`&&s.push(i);continue}if(u===`never`){s.push(i);continue}let a=l.run({value:t[i],issues:[]},r);a instanceof Promise?e.push(a.then(e=>Or(e,n,i,t,d,f))):Or(a,n,i,t,d,f)}return s.length&&n.issues.push({code:`unrecognized_keys`,keys:s,input:t,inst:a,continue:!0}),e.length?Promise.all(e).then(()=>n):n}function jr(e,t,n,r){for(let n of e)if(n.issues.length===0)return t.value=n.value,t;let i=e.filter(e=>!Je(e));return i.length===1?(t.value=i[0].value,i[0]):(t.issues.push({code:`invalid_union`,input:t.value,inst:n,errors:e.map(e=>e.issues.map(e=>et(e,r,Et())))}),t)}function Mr(e){let t=new Map;for(let n of e.options){let r=n._zod.propValues?.[e.discriminator];if(!r||r.size===0)throw Error(`Invalid discriminated union option at index "${e.options.indexOf(n)}"`);for(let e of r)if(t.has(e)){if(e!==void 0)throw Error(`Duplicate discriminator value "${String(e)}"`);t.set(e,null)}else t.set(e,n)}return t}function Nr(e,t){if(e===t||e instanceof Date&&t instanceof Date&&+e==+t)return{valid:!0,data:e};if(Ne(e)&&Ne(t)){let n=Object.keys(t),r=Object.keys(e).filter(e=>n.indexOf(e)!==-1),i={...e,...t};Object.prototype.hasOwnProperty.call(i,`__proto__`)&&delete i.__proto__;for(let n of r){if(n===`__proto__`)continue;let r=Nr(e[n],t[n]);if(!r.valid)return{valid:!1,mergeErrorPath:[n,...r.mergeErrorPath]};i[n]=r.data}return{valid:!0,data:i}}if(Array.isArray(e)&&Array.isArray(t)){if(e.length!==t.length)return{valid:!1,mergeErrorPath:[]};let n=[];for(let r=0;r<e.length;r++){let i=Nr(e[r],t[r]);if(!i.valid)return{valid:!1,mergeErrorPath:[r,...i.mergeErrorPath]};n.push(i.data)}return{valid:!0,data:n}}return{valid:!1,mergeErrorPath:[]}}function Pr(e,t,n){let r=new Map,i,a=new Map,o=(e,t)=>{let n;if(e.code===`unrecognized_keys`&&!e.path?.length)i??=e,n=e.keys;else if(e.code===`invalid_key`&&e.origin===`record`&&e.path?.length===1){let t=String(e.path[0]);a.has(t)||a.set(t,e),n=[t]}else return!1;for(let e of n)r.has(e)||r.set(e,{}),r.get(e)[t]=!0;return!0};for(let n of t.issues)o(n,`l`)||e.issues.push(n);for(let t of n.issues)o(t,`r`)||e.issues.push(t);let s=[...r].filter(([,e])=>e.l&&e.r).map(([e])=>e);if(s.length){let t=i?s.filter(e=>i.keys.includes(e)):[];t.length&&e.issues.push({...i,keys:t});for(let n of s)!t.includes(n)&&a.has(n)&&e.issues.push(a.get(n))}let c=Nr(t.value,n.value);if(!c.valid){if(Je(e))return e;throw Error(`Unmergable intersection. Error path: ${JSON.stringify(c.mergeErrorPath)}`)}return e.value=c.data,e}function Fr(e,t){return e.value=t.issues.length?void 0:t.value,e}function Ir(e,t){return e.value===void 0&&(e.value=t.defaultValue),e}function Lr(e,t){return!e.issues.length&&e.value===void 0&&e.issues.push({code:`invalid_type`,expected:`nonoptional`,input:e.value,inst:t}),e}function Rr(e,t,n,r){return t.issues.length?(e.value=n.catchValue({...t,value:e.value,error:{issues:t.issues.map(e=>et(e,r,Et()))},input:e.value}),e):(e.value=t.value,t.memo&&(e.memo=!0),e)}function zr(e,t,n){return e.issues.some(e=>e.code!==`unrecognized_keys`)?(e.aborted=!0,e):t._zod.run({value:e.value,issues:e.issues},n)}function Br(e){return e.memo||(e.value=Object.freeze(e.value)),e}function Vr(e,t,n,r){if(!e){let e={code:`custom`,input:n,inst:r,path:[...r._zod.def.path??[]],continue:!r._zod.def.abort};r._zod.def.params&&(e.params=r._zod.def.params),t.issues.push(it(e))}}var O,Hr,Ur,k,Wr,Gr,Kr,qr,Jr,Yr,Xr,Zr,Qr,$r,ei,ti,ni,ri,ii,ai,oi,si,ci,li,ui,di,fi,pi,mi,hi,gi,_i,vi,yi,bi,xi,Si,Ci,wi,Ti,Ei,Di,Oi,ki,Ai,ji,Mi,Ni,Pi,Fi,Ii,Li,Ri,zi,Bi,Vi,Hi,Ui=t((()=>{cr(),Nt(),ur(),Wn(),wt(),fr(),O=E(`$ZodType`,(e,t)=>{var n;e??={},e._zod.def=t,e._zod.bag=e._zod.bag||{},e._zod.version=dr;let r=e._zod.def.checks,i=e._zod.traits.has(`$ZodCheck`)?[e,...r??[]]:r?.length?[...r]:[];for(let t of i)for(let n of t._zod.onattach)n(e);if(i.length===0)(n=e._zod).deferred??(n.deferred=[]),e._zod.deferred?.push(()=>{e._zod.run=e._zod.parse});else{let t=(t,n,r)=>{if(t.memo)return t;let i=Je(t),a;for(let o of n){if(o._zod.def.when){if(Ye(t)||!o._zod.def.when(t))continue}else if(i)continue;let n=t.issues.length,s=o._zod.check(t);if(s instanceof Promise&&r?.async===!1)throw new At;if(a||s instanceof Promise)a=(a??Promise.resolve()).then(async()=>{await s,t.issues.length!==n&&($e(t.issues,n,e),i||=Je(t,n))});else{if(t.issues.length===n)continue;$e(t.issues,n,e),i||=Je(t,n)}}return a?a.then(()=>t):t},n=(n,r,a)=>{if(Je(n))return n.aborted=!0,n;let o=t(r,i,a);if(o instanceof Promise){if(a.async===!1)throw new At;return o.then(t=>e._zod.parse(t,a))}return e._zod.parse(o,a)};e._zod.run=(r,a)=>{if(a.skipChecks)return e._zod.parse(r,a);if(a.direction===`backward`){let t=e._zod.parse({value:r.value,issues:[]},{...a,skipChecks:!0});return t instanceof Promise?t.then(e=>n(e,r,a)):n(t,r,a)}let o=e._zod.parse(r,a);if(o instanceof Promise){if(a.async===!1)throw new At;return o.then(e=>t(e,i,a))}return t(o,i,a)}}},{get"~standard"(){return st(this,`~standard`,mr(this))},set"~standard"(e){ot(this,`~standard`,e)}}),Hr=(e,t)=>e.issues.length?{issues:e.issues.map(e=>et(e,t,Et()))}:{value:e.value},Ur=E(`$ZodString`,(e,t)=>{O.init(e,t),e._zod.pattern=t.pattern??zn,e._zod.parse=(n,r)=>{if(t.coerce)try{n.value=String(n.value)}catch{}return typeof n.value==`string`||n.issues.push({expected:`string`,code:`invalid_type`,input:n.value,inst:e}),n}}),k=E(`$ZodStringFormat`,(e,t)=>{er.init(e,t),Ur.init(e,t)}),Wr=E(`$ZodGUID`,(e,t)=>{t.pattern??=Tn,k.init(e,t)}),Gr=E(`$ZodUUID`,(e,t)=>{if(t.version){let e={v1:1,v2:2,v3:3,v4:4,v5:5,v6:6,v7:7,v8:8}[t.version];if(e===void 0)throw Error(`Invalid UUID version: "${t.version}"`);t.pattern??=En(e)}else t.pattern??=En();k.init(e,t)}),Kr=E(`$ZodEmail`,(e,t)=>{t.pattern??=Dn,k.init(e,t)}),qr=/[\t\n\r]/g,Jr=E(`$ZodURL`,(e,t)=>{k.init(e,t),e._zod.check=n=>{try{let r=n.value.trim(),i=gr(r,t);if(i===1){n.issues.push({code:`invalid_format`,format:`url`,note:`Invalid URL format`,input:n.value,inst:e,continue:!t.abort});return}if(i===2){n.issues.push({code:`invalid_format`,format:`url`,input:n.value,inst:e,continue:!t.abort});return}if(i===!0){n.value=vr(r);return}t.hostname&&!yr(i,t.hostname)&&n.issues.push({code:`invalid_format`,format:`url`,note:`Invalid hostname`,pattern:t.hostname.source,input:n.value,inst:e,continue:!t.abort}),t.protocol&&!br(i,t.protocol)&&n.issues.push({code:`invalid_format`,format:`url`,note:`Invalid protocol`,pattern:t.protocol.source,input:n.value,inst:e,continue:!t.abort}),n.value=t.normalize?i.href:vr(r);return}catch{n.issues.push({code:`invalid_format`,format:`url`,input:n.value,inst:e,continue:!t.abort})}}}),Yr=E(`$ZodEmoji`,(e,t)=>{t.pattern??=pn(),k.init(e,t)}),Xr=E(`$ZodNanoID`,(e,t)=>{if(t.length!==void 0&&(!Number.isInteger(t.length)||t.length<1))throw Error(`Invalid nanoid length: ${t.length}`);t.pattern??=t.length===void 0?Cn:fn(t.length),k.init(e,t)}),Zr=E(`$ZodCUID`,(e,t)=>{t.pattern??=vn,k.init(e,t)}),Qr=E(`$ZodCUID2`,(e,t)=>{t.pattern??=yn,k.init(e,t)}),$r=E(`$ZodULID`,(e,t)=>{t.pattern??=bn,k.init(e,t)}),ei=E(`$ZodXID`,(e,t)=>{t.pattern??=xn,k.init(e,t)}),ti=E(`$ZodKSUID`,(e,t)=>{t.pattern??=Sn,k.init(e,t)}),ni=E(`$ZodISODateTime`,(e,t)=>{t.pattern??=_n(t),k.init(e,t)}),ri=E(`$ZodISODate`,(e,t)=>{t.pattern??=Rn,k.init(e,t)}),ii=E(`$ZodISOTime`,(e,t)=>{t.pattern??=gn(t),k.init(e,t)}),ai=E(`$ZodISODuration`,(e,t)=>{t.pattern??=wn,k.init(e,t)}),oi=E(`$ZodIPv4`,(e,t)=>{t.pattern??=kn,k.init(e,t)}),si=/^[0-9a-fA-F:.]+$/,ci=E(`$ZodIPv6`,(e,t)=>{t.pattern??=An,k.init(e,t),e._zod.check=n=>{xr(n.value)||n.issues.push({code:`invalid_format`,format:`ipv6`,input:n.value,inst:e,continue:!t.abort})}}),li=E(`$ZodCIDRv4`,(e,t)=>{t.pattern??=jn,k.init(e,t)}),ui=E(`$ZodCIDRv6`,(e,t)=>{t.pattern??=Mn,k.init(e,t),e._zod.check=n=>{Sr(n.value)||n.issues.push({code:`invalid_format`,format:`cidrv6`,input:n.value,inst:e,continue:!t.abort})}}),di=/^[0-9a-zA-Z+/]*={0,2}$/,fi=E(`$ZodBase64`,(e,t)=>{t.pattern??=di,k.init(e,t),e._zod.check=n=>{Cr(n.value)||n.issues.push({code:`invalid_format`,format:`base64`,input:n.value,inst:e,continue:!t.abort})}}),pi=/^[A-Za-z0-9_-]*$/,mi=E(`$ZodBase64URL`,(e,t)=>{t.pattern??=pi,k.init(e,t),e._zod.check=n=>{wr(n.value)||n.issues.push({code:`invalid_format`,format:`base64url`,input:n.value,inst:e,continue:!t.abort})}}),hi=E(`$ZodE164`,(e,t)=>{t.pattern??=In,k.init(e,t)}),gi=E(`$ZodJWT`,(e,t)=>{k.init(e,t),e._zod.check=n=>{Tr(n.value,t.alg)||n.issues.push({code:`invalid_format`,format:`jwt`,input:n.value,inst:e,continue:!t.abort})}}),_i=E(`$ZodNumber`,(e,t)=>{O.init(e,t),e._zod.pattern=Bn,e._zod.parse=(n,r)=>{if(t.coerce)try{n.value=Number(n.value)}catch{}let i=n.value;if(typeof i==`number`&&!Number.isNaN(i)&&Number.isFinite(i))return n;let a=typeof i==`number`?Number.isNaN(i)?`NaN`:Number.isFinite(i)?void 0:String(i):void 0;return n.issues.push({expected:`number`,code:`invalid_type`,input:i,inst:e,...a?{received:a}:{}}),n}}),vi=E(`$ZodNumberFormat`,(e,t)=>{Xn.init(e,t),_i.init(e,t)}),yi=E(`$ZodBoolean`,(e,t)=>{O.init(e,t),e._zod.pattern=Vn,e._zod.parse=(n,r)=>{if(t.coerce)try{n.value=!!n.value}catch{}let i=n.value;return typeof i==`boolean`||n.issues.push({expected:`boolean`,code:`invalid_type`,input:i,inst:e}),n}}),bi=E(`$ZodUnknown`,(e,t)=>{O.init(e,t),e._zod.parse=e=>e}),xi=E(`$ZodNever`,(e,t)=>{O.init(e,t),e._zod.parse=(t,n)=>(t.issues.push({expected:`never`,code:`invalid_type`,input:t.value,inst:e}),t)}),Si=e=>Array.isArray(e)?e.length:-1,Ci=E(`$ZodArray`,(e,t)=>{O.init(e,t);let n=Mt.memoizer;n?.attach(e),e._zod.parse=(r,i)=>{let a=r.value;if(!Array.isArray(a))return r.issues.push({expected:`array`,code:`invalid_type`,input:a,inst:e}),r;r.value=n?n.alloc(e,r,Array(a.length),i):Array(a.length);let o=[],s=i?.abortEarly;for(let e=0;e<a.length;e++){let n=a[e],c=t.element._zod.run({value:n,issues:[]},i);if(c instanceof Promise)o.push(c.then(t=>Dr(t,r,e)));else if(Dr(c,r,e),s&&c.issues.length!==0&&Je(c))break}return o.length?Promise.all(o).then(()=>r):r},Er(e,Si)}),wi=[],Ti=E(`$ZodObject`,(e,t)=>{O.init(e,t);let n=Object.getOwnPropertyDescriptor(t,`shape`),r=n?.get?n.get.raw:t.shape??{};if(r){let e=()=>{let n={...r};return Object.defineProperty(t,"shape",{value:n}),e.raw=n,n};e.raw=r,Object.defineProperty(t,"shape",{get:e})}let i=ve(()=>kr(t));T(e,`propValues`,e=>{let t=e.def.shape,n={};for(let e in t){let r=t[e]._zod;if(r.values){Object.prototype.hasOwnProperty.call(n,e)||Se(n,e,new Set);for(let t of r.values)n[e].add(t);r.optin!==void 0&&n[e].add(void 0)}}return n});let a=Me,o=t.catchall,s,c=Mt.memoizer;c?.attach(e),e._zod.parse=(t,n)=>{s??=i.value;let r=t.value;if(!a(r))return t.issues.push({expected:`object`,code:`invalid_type`,input:r,inst:e}),t;t.value=c?c.alloc(e,t,{},n):{};let l=[],u=s.shape,d=n?.abortEarly,f=t.issues.length;for(let e of s.allKeys){if(d&&t.issues.length!==f){if(Je(t,f))break;f=t.issues.length}if(e===`__proto__`)continue;let i=u[e],a=i._zod.optin,o=i._zod.optout,s=i._zod.run({value:r[e],issues:[]},n);s instanceof Promise?l.push(s.then(n=>Or(n,t,e,r,a,o))):Or(s,t,e,r,a,o)}return o?Ar(l,r,t,n,i.value,e,d===!0):l.length?Promise.all(l).then(()=>t):t}}),Ei=E(`$ZodObjectJIT`,(e,t)=>{Ti.init(e,t);let n=e._zod.parse,r=ve(()=>kr(t)),i=Mt.memoizer,a=t=>{let n=r.value,a=n.symbolKeys,o=new lr([`payload`,`ctx`],{shape:t,inst:e,memo:i,syms:a}),s=e=>`shape[${e}]._zod.run({ value: input[${e}], issues: [] }, ctx)`,c=(e,t)=>`
          let ${e}_ab = false;
          for (let i = 0; i < ${e}.issues.length; i++) {
            const iss = ${e}.issues[i];
            iss.path = iss.path ? [${t}, ...iss.path] : [${t}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${e}_ab = true;
          }
          if (${e}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;o.write(`const input = payload.value;`);let l=Object.create(null),u=0;for(let e of n.allKeys)l[e]=`key_${u++}`;o.write(i?`const newResult = memo.alloc(inst, payload, {}, ctx);`:`const newResult = {};`);for(let e of n.allKeys){if(e===`__proto__`)continue;let n=l[e],r=typeof e==`symbol`?`syms[${a.indexOf(e)}]`:Ae(e),i=`${r} in input`,u=t[e],d=u?._zod?.optin,f=d!==void 0,p=u?._zod?.optout===`optional`;if(o.write(`const ${n} = ${s(r)};`),f&&p){let e=d===`optional`?`${n}_present`:`${n}.value !== undefined || ${n}_present`;o.write(`
        const ${n}_present = ${i};
        if (!${n}.issues.length || ${n}_present) {
          if (${n}.issues.length) {${c(n,r)}
          }

          if (${e}) {
            newResult[${r}] = ${n}.value;
          }
        }

      `)}else f?(o.write(`
        if (${n}.issues.length) {${c(n,r)}
        }
      `),d===`defaulted`?o.write(`newResult[${r}] = ${n}.value;`):o.write(`
        if (${n}.value !== undefined || ${i}) {
          newResult[${r}] = ${n}.value;
        }
      `)):o.write(`
        const ${n}_present = ${i};
        if (${n}.issues.length) {${c(n,r)}
        }
        if (!${n}_present && !${n}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${r}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${n}_present) {
          newResult[${r}] = ${n}.value;
        }

      `)}return o.write(`payload.value = newResult;`),o.write(`return payload;`),o.compile()},o,s=Me,c=!Mt.jitless,l=c&&ht.value,u=t.catchall,d;e._zod.parse=(i,f)=>{d??=r.value;let p=i.value;return s(p)?c&&l&&f?.async===!1&&f.jitless!==!0?(o||=a(t.shape),i=o(i,f),u?Ar([],p,i,f,d,e,f?.abortEarly===!0):i):n(i,f):(i.issues.push({expected:`object`,code:`invalid_type`,input:p,inst:e}),i)}}),Di=E(`$ZodUnion`,(e,t)=>{O.init(e,t),T(e,`optin`,e=>e.def.options.some(e=>e._zod.optin===`defaulted`)?`defaulted`:e.def.options.some(e=>e._zod.optin!==void 0)?`optional`:void 0),T(e,`optout`,e=>e.def.options.some(e=>e._zod.optout===`optional`)?`optional`:void 0),T(e,`values`,e=>{if(e.def.options.every(e=>e._zod.values))return new Set(e.def.options.flatMap(e=>Array.from(e._zod.values)))}),T(e,`pattern`,e=>{if(e.def.options.every(e=>e._zod.pattern)){let t=e.def.options.map(e=>e._zod.pattern);return RegExp(`^(${t.map(e=>be(e.source)).join(`|`)})$`)}});let n=t.options.length===1?t.options[0]._zod.run:null;e._zod.parse=(r,i)=>{if(n)return n(r,i);let a=!1,o=[];for(let e of t.options){let t=e._zod.run({value:r.value,issues:[]},i);if(t instanceof Promise)o.push(t),a=!0;else{if(t.issues.length===0)return t;o.push(t)}}return a?Promise.all(o).then(t=>jr(t,r,e,i)):jr(o,r,e,i)}}),Oi=E(`$ZodDiscriminatedUnion`,(e,t)=>{t.inclusive=!1,Di.init(e,t);let n=e._zod.parse;T(e,`propValues`,e=>{let t={},n=0;for(let r of e.def.options){let i=r._zod.propValues;if(!i||Object.keys(i).length===0)throw Error(`Invalid discriminated union option at index "${e.def.options.indexOf(r)}"`);i[e.def.discriminator]?.has(void 0)&&n++;for(let[e,n]of Object.entries(i)){Object.prototype.hasOwnProperty.call(t,e)||Se(t,e,new Set);for(let r of n)t[e].add(r)}}return!e.def.unionFallback&&n>1&&t[e.def.discriminator]?.delete(void 0),t}),t.options.forEach((e,n)=>{let r=Ce(e._zod.def);if(r&&!Object.prototype.hasOwnProperty.call(r,t.discriminator))throw Error(`Invalid discriminated union option at index "${n}"`)});let r=ve(()=>Mr(t));e._zod.parse=(i,a)=>{let o=i.value;if(!Me(o))return i.issues.push({code:`invalid_type`,expected:`object`,input:o,inst:e}),i;let s=o?.[t.discriminator],c=r.value.get(s);return c&&(s!==void 0||a.direction!==`backward`)?c._zod.run(i,a):t.unionFallback||a.direction===`backward`?n(i,a):(i.issues.push({code:`invalid_union`,errors:[],note:`No matching discriminator`,discriminator:t.discriminator,options:Array.from(r.value.keys()).filter(e=>r.value.get(e)!==null),input:o,path:[t.discriminator],inst:e}),i)}}),ki=E(`$ZodIntersection`,(e,t)=>{O.init(e,t),e._zod.parse=(e,n)=>{let r=e.value,i=t.left._zod.run({value:r,issues:[]},n),a=t.right._zod.run({value:r,issues:[]},n);return i instanceof Promise||a instanceof Promise?Promise.all([i,a]).then(([t,n])=>Pr(e,t,n)):Pr(e,i,a)}}),Ai=E(`$ZodEnum`,(e,t)=>{O.init(e,t);let n=he(t.entries),r=new Set(n);e._zod.values=r,T(e,`pattern`,e=>{let t=he(e.def.entries).filter(e=>gt.has(typeof e));return RegExp(t.length?`^(${t.map(e=>Fe(e.toString())).join(`|`)})$`:`^[^\\s\\S]$`)}),e._zod.parse=(t,i)=>{let a=t.value;return r.has(a)||t.issues.push({code:`invalid_value`,values:n,input:a,inst:e}),t}}),ji=E(`$ZodLiteral`,(e,t)=>{O.init(e,t);let n=new Set(t.values);e._zod.values=n,T(e,`pattern`,e=>{let t=e.def.values;return RegExp(t.length?`^(${t.map(e=>typeof e==`string`?Fe(e):e?Fe(e.toString()):String(e)).join(`|`)})$`:`^[^\\s\\S]$`)}),e._zod.parse=(r,i)=>{let a=r.value;return n.has(a)||r.issues.push({code:`invalid_value`,values:t.values,input:a,inst:e}),r}}),Mi=E(`$ZodTransform`,(e,t)=>{O.init(e,t),e._zod.optin=`optional`,Mt.memoizer?.guard(e),e._zod.parse=(n,r)=>{if(r.direction===`backward`)throw new jt(e.constructor.name);let i=t.transform(n.value,n);if(r.async)return(i instanceof Promise?i:Promise.resolve(i)).then(e=>(n.value=e,n));if(i instanceof Promise)throw new At;return n.value=i,n}}),Ni=E(`$ZodOptional`,(e,t)=>{O.init(e,t),T(e,`optin`,e=>e.def.innerType._zod.optin===`defaulted`?`defaulted`:`optional`),e._zod.optout=`optional`,T(e,`values`,e=>{let t=e.def.innerType._zod.values;return t?new Set([...t,void 0]):void 0}),T(e,`pattern`,e=>{let t=e.def.innerType._zod.pattern;return t?RegExp(`^(${be(t.source)})?$`):void 0}),e._zod.parse=(e,n)=>{if(e.value===void 0){if(t.innerType._zod.optin!==`defaulted`)return e;let r=t.innerType._zod.run({value:e.value,issues:[]},n);return r instanceof Promise?r.then(t=>Fr(e,t)):Fr(e,r)}return t.innerType._zod.run(e,n)}}),Pi=E(`$ZodExactOptional`,(e,t)=>{Ni.init(e,t),T(e,`values`,e=>e.def.innerType._zod.values),T(e,`pattern`,e=>e.def.innerType._zod.pattern),e._zod.parse=(e,n)=>t.innerType._zod.run(e,n)}),Fi=E(`$ZodNullable`,(e,t)=>{O.init(e,t),T(e,`optin`,e=>e.def.innerType._zod.optin),T(e,`optout`,e=>e.def.innerType._zod.optout),T(e,`pattern`,e=>{let t=e.def.innerType._zod.pattern;return t?RegExp(`^(${be(t.source)}|null)$`):void 0}),T(e,`values`,e=>e.def.innerType._zod.values?new Set([...e.def.innerType._zod.values,null]):void 0),e._zod.parse=(e,n)=>e.value===null?e:t.innerType._zod.run(e,n)}),Ii=E(`$ZodDefault`,(e,t)=>{O.init(e,t),e._zod.optin=`defaulted`,T(e,`values`,e=>e.def.innerType._zod.values),e._zod.parse=(e,n)=>{if(n.direction===`backward`)return t.innerType._zod.run(e,n);if(e.value===void 0)return e.value=t.defaultValue,e;let r=t.innerType._zod.run(e,n);return r instanceof Promise?r.then(e=>Ir(e,t)):Ir(r,t)}}),Li=E(`$ZodPrefault`,(e,t)=>{O.init(e,t),e._zod.optin=`defaulted`,T(e,`values`,e=>e.def.innerType._zod.values),e._zod.parse=(e,n)=>(n.direction===`backward`||e.value===void 0&&(e.value=t.defaultValue),t.innerType._zod.run(e,n))}),Ri=E(`$ZodNonOptional`,(e,t)=>{O.init(e,t),T(e,`values`,e=>{let t=e.def.innerType._zod.values;return t?new Set([...t].filter(e=>e!==void 0)):void 0}),e._zod.parse=(n,r)=>{let i=t.innerType._zod.run(n,r);return i instanceof Promise?i.then(t=>Lr(t,e)):Lr(i,e)}}),zi=E(`$ZodCatch`,(e,t)=>{O.init(e,t),T(e,`optin`,e=>e.def.innerType._zod.optin===`defaulted`?`defaulted`:`optional`),T(e,`optout`,e=>e.def.innerType._zod.optout),T(e,`values`,e=>e.def.innerType._zod.values),e._zod.parse=(e,n)=>{if(n.direction===`backward`)return t.innerType._zod.run(e,n);let r=t.innerType._zod.run({value:e.value,issues:[]},n);return r instanceof Promise?r.then(r=>Rr(e,r,t,n)):Rr(e,r,t,n)}}),Bi=E(`$ZodPipe`,(e,t)=>{O.init(e,t),T(e,`values`,e=>e.def.in._zod.values),T(e,`optin`,e=>e.def.in._zod.optin),T(e,`optout`,e=>e.def.out._zod.optout),T(e,`propValues`,e=>e.def.in._zod.propValues),e._zod.parse=(e,n)=>{if(n.direction===`backward`){let r=t.out._zod.run(e,n);return r instanceof Promise?r.then(e=>zr(e,t.in,n)):zr(r,t.in,n)}let r=t.in._zod.run(e,n);return r instanceof Promise?r.then(e=>zr(e,t.out,n)):zr(r,t.out,n)}}),Vi=E(`$ZodReadonly`,(e,t)=>{O.init(e,t),T(e,`propValues`,e=>e.def.innerType._zod.propValues),T(e,`values`,e=>e.def.innerType._zod.values),T(e,`optin`,e=>e.def.innerType?._zod?.optin),T(e,`optout`,e=>e.def.innerType?._zod?.optout),e._zod.parse=(e,n)=>{if(n.direction===`backward`)return t.innerType._zod.run(e,n);let r=t.innerType._zod.run(e,n);return r instanceof Promise?r.then(Br):Br(r)}}),Hi=E(`$ZodCustom`,(e,t)=>{D.init(e,t),O.init(e,t),e._zod.parse=(e,t)=>e,e._zod.check=n=>{let r=n.value,i=t.fn(r);if(i instanceof Promise)return i.then(t=>Vr(t,n,r,e));Vr(i,n,r,e)}})}));function Wi(e){return typeof e==`object`&&!!e}function Gi(e){return e.map(e=>e.path?{...e,path:e.path.slice()}:{...e})}function Ki(e,t,n){let r=ea.get(e);if(r!==void 0)return r?ra:ta;if(t.has(e))return ra;t.add(e);let i=ta,a=e=>{if(i!==ra&&e?._zod){let r=Ki(e,t,n);r>i&&(i=r)}},o=(e,r)=>{let i=ta;for(let a of Reflect.ownKeys(e)){let o=Object.getOwnPropertyDescriptor(e,a);if(r&&!o.enumerable)continue;let s=o.get?na:o.value?._zod?Ki(o.value,t,n):ta;s>i&&(i=s)}return i},s=e=>{e>i&&(i=e)},c=e._zod.def;switch(c.type){case`object`:{let e=Ce(c);s(e?o(e,!0):na),a(c.catchall);break}case`array`:a(c.element);break;case`tuple`:for(let e of c.items)a(e);a(c.rest);break;case`record`:case`map`:a(c.keyType),a(c.valueType);break;case`set`:a(c.valueType);break;case`union`:for(let e of c.options)a(e);break;case`intersection`:a(c.left),a(c.right);break;case`optional`:case`nullable`:case`default`:case`prefault`:case`catch`:case`readonly`:case`nonoptional`:case`promise`:case`success`:a(c.innerType);break;case`pipe`:a(c.in),a(c.out);break;case`function`:a(c.input),a(c.output);break;case`lazy`:{let r=c._cachedInner??(n?e._zod.innerType:void 0);s(r?Ki(r,t,!1):na);break}case`template_literal`:case`string`:case`number`:case`int`:case`boolean`:case`bigint`:case`symbol`:case`undefined`:case`null`:case`void`:case`never`:case`any`:case`unknown`:case`date`:case`nan`:case`enum`:case`literal`:case`file`:case`transform`:case`custom`:break;default:for(let e in c){let t=Object.getOwnPropertyDescriptor(c,e);if(!t||t.get)continue;let n=t.value;if(n&&typeof n==`object`){if(n._zod)a(n);else if(Array.isArray(n))for(let e of n)a(e)}}}return t.delete(e),qi(e,i)}function qi(e,t){return t!==na&&ea.set(e,t===ra),t}function Ji(e,t){let n=e.buckets.get(t);return n||(n=new WeakMap,e.buckets.set(t,n)),n}function Yi(){return oa}function Xi(e,t){let n=e[Qi]?.backEdges;return n!==void 0&&Wi(t)&&n.has(t)}var Zi,Qi,$i,ea,ta,na,ra,ia,aa,oa,sa=t((()=>{wt(),Zi=class extends Error{constructor(){super(`Cannot parse a reference cycle that closes through a transform`),this.name=`ZodCyclicError`}},Qi=`~memo`,$i=[],ea=new WeakMap,ta=0,na=1,ra=2,aa=[],oa={alloc(e,t,n){let r=ia;if(!r)return n;ia=void 0;let i={value:n,issues:null};return r.set(t.value,i),aa.push(i),n},guard(e){var t;(t=e._zod).deferred??(t.deferred=[]),e._zod.deferred.push(()=>{let t=e._zod.parse,n=(e,n)=>{if(n.direction!==`backward`&&Xi(n,e.value))throw new Zi;return t(e,n)};e._zod.parse=n,e._zod.run===t&&(e._zod.run=n)})},attach(e){var t;let n,r=!1,i,a;(t=e._zod).deferred??(t.deferred=[]),e._zod.deferred.push(()=>{let t=e._zod.parse,o=(s,c)=>{if(n===void 0){let i=Ki(e,new Set,!1);if(i===ta)return e._zod.parse=t,e._zod.run===o&&(e._zod.run=t),t(s,c);i===ra||r?n=!0:r=!0}let l=s.value;if(!Wi(l))return t(s,c);let u=c[Qi];u||(u={buckets:new WeakMap,backEdges:void 0},c[Qi]=u);let d;i===c?d=a:(d=Ji(u,e),i=c,a=d);let f=d.get(l);if(f)return s.value=f.value,f.issues?f.issues.length&&s.issues.push(...Gi(f.issues)):(s.memo=!0,u.backEdges??(u.backEdges=new WeakSet),u.backEdges.add(f.value)),s;ia=d;let p=aa.length,m=t(s,c);ia=void 0;let h=aa.length>p?aa.pop():void 0;return m instanceof Promise?m.then(e=>(h&&(h.issues=e.issues.length?Gi(e.issues):$i),e)):(h&&(h.issues=m.issues.length?Gi(m.issues):$i),m)};e._zod.parse=o,e._zod.run===t&&(e._zod.run=o)})}}}));function ca(){return{localeError:la()}}var la,ua=t((()=>{wt(),la=()=>{let e={string:{unit:`characters`,verb:`to have`},file:{unit:`bytes`,verb:`to have`},array:{unit:`items`,verb:`to have`},set:{unit:`items`,verb:`to have`},map:{unit:`entries`,verb:`to have`}};function t(t){return e[t]??null}let n={regex:`input`,email:`email address`,url:`URL`,emoji:`emoji`,uuid:`UUID`,uuidv4:`UUIDv4`,uuidv6:`UUIDv6`,nanoid:`nanoid`,guid:`GUID`,cuid:`cuid`,cuid2:`cuid2`,ulid:`ULID`,xid:`XID`,ksuid:`KSUID`,datetime:`ISO datetime`,date:`ISO date`,time:`ISO time`,duration:`ISO duration`,ipv4:`IPv4 address`,ipv6:`IPv6 address`,mac:`MAC address`,cidrv4:`IPv4 range`,cidrv6:`IPv6 range`,base64:`base64-encoded string`,base64url:`base64url-encoded string`,json_string:`JSON string`,e164:`E.164 number`,currency_code:`currency code`,credit_card:`credit card number`,iban:`IBAN`,jwt:`JWT`,template_literal:`input`},r={nan:`NaN`};function i(e,t){return e===`number`&&typeof t==`number`&&!Number.isFinite(t)?String(t):r[e]??e}return e=>{switch(e.code){case`invalid_type`:return`Invalid input: expected ${i(e.expected)}, received ${i(rt(e.input),e.input)}`;case`invalid_value`:return e.values.length===1?`Invalid input: expected ${Le(e.values[0])}`:`Invalid option: expected one of ${ge(e.values,`|`)}`;case`too_big`:{let n=e.exact?`exactly `:e.inclusive?`<=`:`<`,r=t(e.origin);return r?`Too big: expected ${e.origin??`value`} to have ${n}${e.maximum.toString()} ${r.unit??`elements`}`:`Too big: expected ${e.origin??`value`} to be ${n}${e.maximum.toString()}`}case`too_small`:{let n=e.exact?`exactly `:e.inclusive?`>=`:`>`,r=t(e.origin);return r?`Too small: expected ${e.origin} to have ${n}${e.minimum.toString()} ${r.unit}`:`Too small: expected ${e.origin} to be ${n}${e.minimum.toString()}`}case`invalid_format`:{let t=e;return t.format===`starts_with`?`Invalid string: must start with "${t.prefix}"`:t.format===`ends_with`?`Invalid string: must end with "${t.suffix}"`:t.format===`includes`?`Invalid string: must include "${t.includes}"`:t.format===`regex`?`Invalid string: must match pattern ${t.pattern}`:`Invalid ${n[t.format]??e.format}`}case`not_multiple_of`:return`Invalid number: must be a multiple of ${e.divisor}`;case`unrecognized_keys`:return`Unrecognized key${e.keys.length>1?`s`:``}: ${ge(e.keys,`, `)}`;case`invalid_key`:return`Invalid key in ${e.origin}`;case`invalid_union`:return e.options&&Array.isArray(e.options)&&e.options.length>0?`Invalid discriminator value. Expected ${e.options.map(e=>`'${e}'`).join(` | `)}`:e.inclusive===!1?`Invalid input: more than one option matched`:`Invalid input`;case`invalid_element`:return`Invalid value in ${e.origin}`;default:return`Invalid input`}}}}));function da(){return new pa}var fa,pa,ma,ha=t((()=>{pa=class{constructor(){this._map=new WeakMap,this._idmap=new Map}add(e,...t){let n=t[0];return this._map.set(e,n),n&&typeof n==`object`&&`id`in n&&this._idmap.set(n.id,e),this}clear(){return this._map=new WeakMap,this._idmap=new Map,this}remove(e){let t=this._map.get(e);return t&&typeof t==`object`&&`id`in t&&this._idmap.delete(t.id),this._map.delete(e),this}get(e){let t=e._zod.parent;if(t){let n={...this.get(t)??{}};delete n.id;let r={...n,...this._map.get(e)};return Object.keys(r).length?r:void 0}return this._map.get(e)}has(e){return this._map.has(e)}},(fa=globalThis).__zod_globalRegistry??(fa.__zod_globalRegistry=da()),ma=globalThis.__zod_globalRegistry})),ga=t((()=>{}));function _a(e){return e.checks&&=[...e.checks],e}function va(e,t){return new e(_a({type:`string`,...w(t)}))}function ya(e,t){return new e({type:`string`,format:`email`,check:`string_format`,abort:!1,...w(t)})}function ba(e,t){return new e({type:`string`,format:`guid`,check:`string_format`,abort:!1,...w(t)})}function xa(e,t){return new e({type:`string`,format:`uuid`,check:`string_format`,abort:!1,...w(t)})}function Sa(e,t){return new e({type:`string`,format:`uuid`,check:`string_format`,abort:!1,version:`v4`,...w(t)})}function Ca(e,t){return new e({type:`string`,format:`uuid`,check:`string_format`,abort:!1,version:`v6`,...w(t)})}function wa(e,t){return new e({type:`string`,format:`uuid`,check:`string_format`,abort:!1,version:`v7`,...w(t)})}function Ta(e,t){return new e({type:`string`,format:`url`,check:`string_format`,abort:!1,...w(t)})}function Ea(e,t){return new e({type:`string`,format:`emoji`,check:`string_format`,abort:!1,...w(t)})}function Da(e,t){return new e({type:`string`,format:`nanoid`,check:`string_format`,abort:!1,...w(t)})}function Oa(e,t){return new e({type:`string`,format:`cuid`,check:`string_format`,abort:!1,...w(t)})}function ka(e,t){return new e({type:`string`,format:`cuid2`,check:`string_format`,abort:!1,...w(t)})}function Aa(e,t){return new e({type:`string`,format:`ulid`,check:`string_format`,abort:!1,...w(t)})}function ja(e,t){return new e({type:`string`,format:`xid`,check:`string_format`,abort:!1,...w(t)})}function Ma(e,t){return new e({type:`string`,format:`ksuid`,check:`string_format`,abort:!1,...w(t)})}function Na(e,t){return new e({type:`string`,format:`ipv4`,check:`string_format`,abort:!1,...w(t)})}function Pa(e,t){return new e({type:`string`,format:`ipv6`,check:`string_format`,abort:!1,...w(t)})}function Fa(e,t){return new e({type:`string`,format:`cidrv4`,check:`string_format`,abort:!1,...w(t)})}function Ia(e,t){return new e({type:`string`,format:`cidrv6`,check:`string_format`,abort:!1,...w(t)})}function La(e,t){return new e({type:`string`,format:`base64`,check:`string_format`,abort:!1,...w(t)})}function Ra(e,t){return new e({type:`string`,format:`base64url`,check:`string_format`,abort:!1,...w(t)})}function za(e,t){return new e({type:`string`,format:`e164`,check:`string_format`,abort:!1,...w(t)})}function Ba(e,t){return new e({type:`string`,format:`jwt`,check:`string_format`,abort:!1,...w(t)})}function Va(e,t){return new e({type:`string`,format:`datetime`,check:`string_format`,offset:!1,local:!1,precision:null,...w(t)})}function Ha(e,t){return new e({type:`string`,format:`date`,check:`string_format`,...w(t)})}function Ua(e,t){return new e({type:`string`,format:`time`,check:`string_format`,precision:null,...w(t)})}function Wa(e,t){return new e({type:`string`,format:`duration`,check:`string_format`,...w(t)})}function Ga(e,t){return new e(_a({type:`number`,checks:[],...w(t)}))}function Ka(e,t){return new e({type:`number`,check:`number_format`,abort:!1,format:`safeint`,...w(t)})}function qa(e,t){return new e({type:`boolean`,...w(t)})}function Ja(e){return new e({type:`unknown`})}function Ya(e,t){return new e({type:`never`,...w(t)})}function Xa(e,t){return new qn({check:`less_than`,...w(t),value:e,inclusive:!1})}function Za(e,t){return new qn({check:`less_than`,...w(t),value:e,inclusive:!0})}function Qa(e,t){return new Jn({check:`greater_than`,...w(t),value:e,inclusive:!1})}function $a(e,t){return new Jn({check:`greater_than`,...w(t),value:e,inclusive:!0})}function eo(e,t){return new Yn({check:`multiple_of`,...w(t),value:e})}function to(e,t){return new Zn({check:`max_length`,...w(t),maximum:e})}function no(e,t){return new Qn({check:`min_length`,...w(t),minimum:e})}function ro(e,t){return new $n({check:`length_equals`,...w(t),length:e})}function io(e,t){return new tr({check:`string_format`,format:`regex`,...w(t),pattern:e})}function ao(e){return new nr({check:`string_format`,format:`lowercase`,...w(e)})}function oo(e){return new rr({check:`string_format`,format:`uppercase`,...w(e)})}function so(e,t){return new ir({check:`string_format`,format:`includes`,...w(t),includes:e})}function co(e,t){return new ar({check:`string_format`,format:`starts_with`,...w(t),prefix:e})}function lo(e,t){return new or({check:`string_format`,format:`ends_with`,...w(t),suffix:e})}function uo(e){return new sr({check:`overwrite`,tx:e})}function fo(e){return uo(t=>t.normalize(e))}function po(){return uo(e=>e.trim())}function mo(){return uo(e=>e.toLowerCase())}function ho(){return uo(e=>e.toUpperCase())}function go(){return uo(e=>je(e))}function _o(e,t,n){return new e({type:`array`,element:t,...w(n)})}function vo(e,t,n){return new e({type:`custom`,check:`custom`,fn:t,...w(n)})}function yo(e,t){let n=bo(t=>(t.addIssue=e=>{if(typeof e==`string`)t.issues.push(it(e,t.value,n._zod.def));else{let r=e;r.fatal&&(r.continue=!1),r.code??=`custom`,`input`in r||(r.input=t.value),r.inst??=n,r.continue??=!n._zod.def.abort,t.issues.push(it(r))}},e(t.value,t)),t);return n}function bo(e,t){let n=new D({check:`custom`,...w(t)});return n._zod.check=e,n}var xo=t((()=>{cr(),wt()}));function So(e,...t){for(let n of t)for(let t of Reflect.ownKeys(n))Object.prototype.propertyIsEnumerable.call(n,t)&&Se(e,t,n[t]);return e}function Co(e){let t=e?.target??`draft-2020-12`;return t===`draft-4`&&(t=`draft-04`),t===`draft-7`&&(t=`draft-07`),{processors:e.processors??{},metadataRegistry:e?.metadata??ma,target:t,unrepresentable:e?.unrepresentable??`throw`,override:e?.override??(()=>{}),io:e?.io??`output`,counter:0,seen:new Map,sharedDefsExtractedFor:void 0,sharedEmitDoneFor:void 0,cycles:e?.cycles??`ref`,reused:e?.reused??`inline`,intersections:[],deferred:[],external:e?.external??void 0}}function wo(e,t,n,r,i){let a=typeof t.unrepresentable==`function`?t.unrepresentable({zodSchema:e,path:r.path,message:i}):t.unrepresentable;if(a===`any`)return!1;if(a===void 0||a===`throw`)throw Error(i);return Object.assign(n,a),!0}function A(e,t,n={path:[],schemaPath:[]}){var r;let i=e._zod.def,a=t.seen.get(e);if(a)return a.count++,n.schemaPath.includes(e)&&(a.cycle=n.path),a.schema;let o={schema:{},count:1,cycle:void 0,path:n.path};t.seen.set(e,o),t.sharedDefsExtractedFor=void 0,t.sharedEmitDoneFor=void 0;let s=e._zod.toJSONSchema?.();if(s)o.schema=s;else{let r={...n,schemaPath:[...n.schemaPath,e],path:n.path};if(e._zod.processJSONSchema)e._zod.processJSONSchema(t,o.schema,r);else{let n=o.schema,a=t.processors[i.type];if(!a)throw Error(`[toJSONSchema]: Non-representable type encountered: ${i.type}`);a(e,t,n,r)}let a=e._zod.parent;a&&(o.ref||=a,A(a,t,r),t.seen.get(a).isParent=!0)}let c=t.metadataRegistry.get(e);return c&&So(o.schema,c),t.io===`input`&&j(e)&&(delete o.schema.examples,delete o.schema.default),t.io===`input`&&`_prefault`in o.schema&&((r=o.schema).default??(r.default=o.schema._prefault)),delete o.schema._prefault,t.seen.get(e).schema}function To(e){return e.replace(/~/g,`~0`).replace(/\//g,`~1`)}function Eo(e,t){let n=e.seen.get(t);if(!n)throw Error(`Unprocessed schema. This is a bug in Zod.`);if(e.external&&e.sharedDefsExtractedFor===e.external)return;let r=new Map;for(let t of e.seen.entries()){let n=e.metadataRegistry.get(t[0])?.id;if(n){let e=r.get(n);if(e&&e!==t[0])throw Error(`Duplicate schema id "${n}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);r.set(n,t[0])}}let i=t=>{let r=e.target===`draft-2020-12`?`$defs`:`definitions`;if(e.external){let n=e.external.registry.get(t[0])?.id,i=e.external.uri??(e=>e);if(n)return{ref:i(n)};let a=t[1].defId??t[1].schema.id??`schema${e.counter++}`;return t[1].defId=a,{defId:a,ref:`${i(`__shared`)}#/${r}/${To(a)}`}}let i=`#/${r}/`;if(t[1]===n&&!t[1].schema.id)return{ref:`#`};let a=t[1].schema.id??`__schema${e.counter++}`;return{defId:a,ref:i+To(a)}},a=e=>{if(e[1].schema.$ref)return;let t=e[1],{ref:n,defId:r}=i(e);t.def={...t.schema},r&&(t.defId=r);let a=t.schema;for(let e in a)delete a[e];a.$ref=n};if(e.cycles===`throw`)for(let t of e.seen.entries()){let e=t[1];if(e.cycle)throw Error(`Cycle detected: #/${e.cycle?.join(`/`)}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`)}for(let n of e.seen.entries()){let r=n[1];if(t===n[0])a(n);else{if(e.external){let r=e.external.registry.get(n[0])?.id;if(t!==n[0]&&r){a(n);continue}}(e.metadataRegistry.get(n[0])?.id||r.cycle||r.count>1&&e.reused===`ref`)&&a(n)}}e.external&&(e.sharedDefsExtractedFor=e.external)}function Do(e){let t=e.anyOf;if(!Array.isArray(t)||t.length===0||e.type!==void 0)return;let n=[];for(let e of t){if(!e||typeof e!=`object`)return;Do(e);let t=Object.keys(e);if(t.length!==1||t[0]!==`type`)return;let r=e.type;for(let e of Array.isArray(r)?r:[r]){if(typeof e!=`string`)return;n.includes(e)||n.push(e)}}delete e.anyOf,e.type=n.length===1?n[0]:n}function Oo(e){let t=e.additionalProperties;return t===void 0||t===!1||typeof t!=`object`||!t?null:Object.keys(t).length?t:null}function ko(e){let t=[];for(let n of e){if(typeof n!=`object`||n.type!==`object`)return null;for(let e in n)if(!Mo.has(e))return null;t.push(n)}let n={},r=new Set;for(let e of t){for(let r in e.properties){if(Object.prototype.hasOwnProperty.call(n,r))continue;let e=[];for(let n of t){let t=n.properties?.[r]??Oo(n);t!=null&&(e.some(e=>JSON.stringify(e)===JSON.stringify(t))||e.push(t))}Se(n,r,e.length===1?e[0]:ko(e)??{allOf:e})}for(let t of e.required??[])r.add(t)}let i={type:`object`,properties:n};if(r.size&&(i.required=[...r]),t.every(e=>e.additionalProperties===!1))i.additionalProperties=!1;else{let e=[];for(let n of t){let t=Oo(n);t&&!e.some(e=>JSON.stringify(e)===JSON.stringify(t))&&e.push(t)}e.length===1?i.additionalProperties=e[0]:e.length>1&&(i.additionalProperties={allOf:e})}return i}function Ao(e){let t=e.allOf;if(!Array.isArray(t)||t.length<2)return;for(let t of Mo)if(t in e)return;let n=t.filter(e=>No.some(t=>Array.isArray(e[t]))),r=null;if(!n.length)r=ko(t);else{let e=n[0],i=No.find(t=>Array.isArray(e[t]));if(Object.keys(e).length!==1)return;let a=t.filter(t=>t!==e),o=e[i].map(e=>ko([...a,e]));if(o.some(e=>!e))return;r={[i]:o}}r&&(delete e.allOf,So(e,r))}function jo(e,t){let n=e.seen.get(t);if(!n)throw Error(`Unprocessed schema. This is a bug in Zod.`);let r=t=>{let n=e.seen.get(t);if(n.ref===null)return;let i=n.def??n.schema,a={...i},o=n.ref;if(n.ref=null,o){r(o);let n=e.seen.get(o),s=n.schema;if(s.$ref&&(e.target===`draft-07`||e.target===`draft-04`||e.target===`openapi-3.0`)?(i.allOf=i.allOf??[],i.allOf.push(s)):So(i,s),So(i,a),t._zod.parent===o)for(let e in i)e!==`$ref`&&e!==`allOf`&&(e in a||delete i[e]);if(s.$ref&&n.def)for(let e in i)e!==`$ref`&&e!==`allOf`&&e in n.def&&JSON.stringify(i[e])===JSON.stringify(n.def[e])&&delete i[e]}let s=t._zod.parent;if(s&&s!==o){r(s);let t=e.seen.get(s);if(t?.schema.$ref&&(i.$ref=t.schema.$ref,t.def))for(let e in i)e!==`$ref`&&e!==`allOf`&&e in t.def&&JSON.stringify(i[e])===JSON.stringify(t.def[e])&&delete i[e]}e.override({zodSchema:t,jsonSchema:i,path:n.path??[]})};if(!e.external||e.sharedEmitDoneFor!==e.external){for(let t of[...e.seen.entries()].reverse())r(t[0]);if(e.target!==`openapi-3.0`)for(let t of e.seen.entries())Do(t[1].def??t[1].schema);for(let t of e.deferred)t();if(e.intersections.length){let t=new Map;for(let n of e.seen.values())for(let e of[n.schema,n.def]){let n=e?.allOf;if(!Array.isArray(n))continue;let r=t.get(n);r?r.push(e):t.set(n,[e])}for(let n of e.intersections)for(let e of t.get(n)??[])Ao(e)}}let i={};if(e.target===`draft-2020-12`?i.$schema=`https://json-schema.org/draft/2020-12/schema`:e.target===`draft-07`?i.$schema=`http://json-schema.org/draft-07/schema#`:e.target===`draft-04`?i.$schema=`http://json-schema.org/draft-04/schema#`:e.target,e.external?.uri){let n=e.external.registry.get(t)?.id;if(!n)throw Error("Schema is missing an `id` property");i.$id=e.external.uri(n)}So(i,n.defId?n.schema:n.def??n.schema);let a=e.metadataRegistry.get(t)?.id;a!==void 0&&i.id===a&&delete i.id;let o=e.external?.defs??{};if(!e.external||e.sharedEmitDoneFor!==e.external)for(let t of e.seen.entries()){let e=t[1];e.def&&e.defId&&(e.def.id===e.defId&&delete e.def.id,Se(o,e.defId,e.def))}e.external&&(e.sharedEmitDoneFor=e.external),e.external||Object.keys(o).length>0&&(e.target===`draft-2020-12`?i.$defs=o:i.definitions=o);try{let n=JSON.parse(JSON.stringify(i));return Object.defineProperty(n,"~standard",{value:{...t[`~standard`],jsonSchema:{input:Fo(t,`input`,e.processors),output:Fo(t,`output`,e.processors)}},enumerable:!1,writable:!1}),n}catch{throw Error(`Error converting schema to JSON.`)}}function j(e,t){let n=t??{seen:new Set};if(n.seen.has(e))return!1;n.seen.add(e);let r=e._zod.def;if(r.type===`transform`)return!0;if(r.type===`array`)return j(r.element,n);if(r.type===`set`)return j(r.valueType,n);if(r.type===`lazy`)return j(r.getter(),n);if(r.type===`promise`||r.type===`optional`||r.type===`nonoptional`||r.type===`nullable`||r.type===`readonly`||r.type==="default"||r.type===`prefault`||r.type===`catch`)return j(r.innerType,n);if(r.type===`intersection`)return j(r.left,n)||j(r.right,n);if(r.type===`record`||r.type===`map`)return j(r.keyType,n)||j(r.valueType,n);if(r.type===`pipe`)return e._zod.traits.has(`$ZodCodec`)?!0:j(r.in,n)||j(r.out,n);if(r.type===`object`){for(let e in r.shape)if(j(r.shape[e],n))return!0;return!1}if(r.type===`union`){for(let e of r.options)if(j(e,n))return!0;return!1}if(r.type===`tuple`){for(let e of r.items)if(j(e,n))return!0;return!!(r.rest&&j(r.rest,n))}return!1}var Mo,No,Po,Fo,Io=t((()=>{ha(),wt(),Mo=new Set([`type`,`properties`,`required`,`additionalProperties`]),No=[`oneOf`,`anyOf`],Po=(e,t={})=>n=>{let r=Co({...n,processors:t});return A(e,r),Eo(r,e),jo(r,e)},Fo=(e,t,n={})=>r=>{let{libraryOptions:i,target:a}=r??{},o=Co({...i??{},target:a,io:t,processors:n});return A(e,o),Eo(o,e),jo(o,e)}}));function Lo(e){let t={},n=e._zod.def,r=e._zod.traits.has(`$ZodCheck`)?[e,...n.checks??[]]:n.checks??[];for(let e of r)Xo[e._zod.def.check]?.(t,e._zod.def);let i=e._zod.bag;i.minimum!==void 0&&Bo(t,`minimum`,i.minimum),i.exclusiveMinimum!==void 0&&Bo(t,`exclusiveMinimum`,i.exclusiveMinimum),i.maximum!==void 0&&Vo(t,`maximum`,i.maximum),i.exclusiveMaximum!==void 0&&Vo(t,`exclusiveMaximum`,i.exclusiveMaximum),i.multipleOf!==void 0&&Uo(t,i.multipleOf),i.format!==void 0&&(t.format??=i.format,i.format.includes(`int`)&&(t.isInt=!0)),i.mime&&Go(t,i.mime);for(let e of i.patterns??[])Wo(t,e);return t}function Ro(e){let t=e._zod.def;return t.type===`pipe`&&t.in._zod.traits.has(`$ZodTransform`)?Ro(t.out):t.type===`catch`?Ro(t.innerType):e._zod.optin}function zo(e,t,n,r,i){let a=!1,o=JSON.stringify(e,(e,t)=>typeof t==`bigint`?(a=!0,null):t);return a?(wo(t,n,r,i,`BigInt defaults cannot be represented in JSON Schema`),hs):JSON.parse(o)}var Bo,Vo,Ho,Uo,Wo,Go,Ko,qo,Jo,Yo,Xo,Zo,Qo,$o,es,ts,ns,rs,is,as,os,ss,cs,ls,us,ds,fs,ps,ms,hs,gs,_s,vs,ys,bs,xs,Ss=t((()=>{Wn(),Ui(),Io(),wt(),Bo=(e,t,n)=>{(e[t]===void 0||n>e[t])&&(e[t]=n)},Vo=(e,t,n)=>{(e[t]===void 0||n<e[t])&&(e[t]=n)},Ho=(e,t)=>{Bo(e,`minimum`,t),Vo(e,`maximum`,t)},Uo=(e,t)=>{e.multipleOf??=[],e.multipleOf.includes(t)||e.multipleOf.push(t)},Wo=(e,t)=>{e.patterns??=new Set,e.patterns.add(t)},Go=(e,t)=>{e.mime=e.mime?e.mime.filter(e=>t.includes(e)):[...t]},Ko=(e,t)=>{e.format=t,t.includes(`int`)&&(e.isInt=!0)},qo=(e,t)=>Bo(e,`minimum`,t.minimum),Jo=(e,t)=>Vo(e,`maximum`,t.maximum),Yo=e=>(t,n)=>{Ko(t,n.format);let[r,i]=e[n.format];Bo(t,`minimum`,r),Vo(t,`maximum`,i)},Xo={greater_than:(e,t)=>Bo(e,t.inclusive?`minimum`:`exclusiveMinimum`,t.value),less_than:(e,t)=>Vo(e,t.inclusive?`maximum`:`exclusiveMaximum`,t.value),multiple_of:(e,t)=>Uo(e,t.value),number_format:Yo(_t),bigint_format:Yo(vt),min_length:qo,max_length:Jo,length_equals:(e,t)=>Ho(e,t.length),min_size:qo,max_size:Jo,size_equals:(e,t)=>Ho(e,t.size),string_format:(e,t)=>{Ko(e,t.format),t.pattern&&Wo(e,t.pattern),(t.format===`base64`||t.format===`base64url`)&&(e.contentEncoding=t.format),(t.local||t.precision===-1)&&(e.laxFormat=!0)},mime_type:(e,t)=>Go(e,t.mime)},Zo={guid:`uuid`,url:`uri`,datetime:`date-time`,json_string:`json-string`,regex:``},Qo=new Map([[di,Nn],[pi,Pn]]),$o=e=>Qo.get(e)??e,es=(e,t,n,r)=>{let i=n;i.type=`string`;let{minimum:a,maximum:o,format:s,patterns:c,contentEncoding:l,laxFormat:u}=Lo(e);if(typeof a==`number`&&(i.minLength=a),typeof o==`number`&&(i.maxLength=o),s&&(i.format=Zo[s]??s,i.format===``&&delete i.format,(s===`time`||u)&&delete i.format),l&&(i.contentEncoding=l),c&&c.size>0){let e=[...c].map($o);e.length===1?i.pattern=e[0].source:e.length>1&&(i.allOf=[...e.map(e=>({...t.target===`draft-07`||t.target===`draft-04`||t.target===`openapi-3.0`?{type:`string`}:{},pattern:e.source}))])}},ts=(e,t,n,r)=>{let i=n,{minimum:a,maximum:o,multipleOf:s,exclusiveMaximum:c,exclusiveMinimum:l,isInt:u}=Lo(e);i.type=u?`integer`:`number`;let d=typeof l==`number`&&l>=(a??-1/0),f=typeof c==`number`&&c<=(o??1/0),p=t.target===`draft-04`||t.target===`openapi-3.0`;if(d?p?(i.minimum=l,i.exclusiveMinimum=!0):i.exclusiveMinimum=l:typeof a==`number`&&(i.minimum=a),f?p?(i.maximum=c,i.exclusiveMaximum=!0):i.exclusiveMaximum=c:typeof o==`number`&&(i.maximum=o),s){let n=new Set;for(let a of s)Number.isFinite(a)&&a!==0?n.add(Math.abs(a)):wo(e,t,i,r,`A multipleOf divisor of ${a} cannot be represented in JSON Schema`);let[a,...o]=n;a!==void 0&&(i.multipleOf=a),o.length&&(i.allOf=[...i.allOf??[],...o.map(e=>({multipleOf:e}))])}},ns=(e,t,n,r)=>{n.type=`boolean`},rs=(e,t,n,r)=>{n.not={}},is=(e,t,n,r)=>{},as=(e,t,n,r)=>{let i=he(e._zod.def.entries);i.length===0?n.not={}:(i.every(e=>typeof e==`number`)&&(n.type=`number`),i.every(e=>typeof e==`string`)&&(n.type=`string`),n.enum=i)},os=(e,t,n,r)=>{let i=e._zod.def;if(i.values.length===0){n.not={};return}let a=[];for(let o of i.values)if(o===void 0){if(wo(e,t,n,r,"Literal `undefined` cannot be represented in JSON Schema"))return}else if(typeof o==`bigint`){if(wo(e,t,n,r,`BigInt literals cannot be represented in JSON Schema`))return;a.push(Number(o))}else a.push(o);if(a.length!==0){if(a.length===1){let e=a[0];n.type=e===null?`null`:typeof e,t.target===`draft-04`||t.target===`openapi-3.0`?n.enum=[e]:n.const=e}else a.every(e=>typeof e==`number`)&&(n.type=`number`),a.every(e=>typeof e==`string`)&&(n.type=`string`),a.every(e=>typeof e==`boolean`)&&(n.type=`boolean`),a.every(e=>e===null)&&(n.type=`null`),n.enum=a}},ss=(e,t,n,r)=>{wo(e,t,n,r,`Custom types cannot be represented in JSON Schema`)},cs=(e,t,n,r)=>{wo(e,t,n,r,`Transforms cannot be represented in JSON Schema`)},ls=(e,t,n,r)=>{let i=n,a=e._zod.def,{minimum:o,maximum:s}=Lo(e);typeof o==`number`&&(i.minItems=o),typeof s==`number`&&(i.maxItems=s),i.type=`array`,i.items=A(a.element,t,{...r,path:[...r.path,`items`]})},us=(e,t,n,r)=>{let i=n,a=e._zod.def,o=a.shape;if(Object.getOwnPropertySymbols(o).length&&wo(e,t,i,r,`Symbol keys cannot be represented in JSON Schema`))return;i.type=`object`,i.properties={};for(let e in o)Se(i.properties,e,A(o[e],t,{...r,path:[...r.path,`properties`,e]}));let s=[];for(let e of Object.keys(o)){let n=a.shape[e];(t.io===`input`?Ro(n)===void 0:n._zod.optout===void 0)&&s.push(e)}s.length>0&&(i.required=s),a.catchall?._zod.def.type===`never`?i.additionalProperties=!1:a.catchall?a.catchall&&(i.additionalProperties=A(a.catchall,t,{...r,path:[...r.path,`additionalProperties`]})):t.io===`output`&&(i.additionalProperties=!1)},ds=(e,t,n,r)=>{let i=e._zod.def,a=i.inclusive===!1,o=i.options.map((e,n)=>A(e,t,{...r,path:[...r.path,a?`oneOf`:`anyOf`,n]}));a?n.oneOf=o:n.anyOf=o},fs=(e,t,n,r)=>{let i=e._zod.def,a=A(i.left,t,{...r,path:[...r.path,`allOf`,0]}),o=A(i.right,t,{...r,path:[...r.path,`allOf`,1]}),s=e=>`allOf`in e&&Object.keys(e).length===1,c=[...s(a)?a.allOf:[a],...s(o)?o.allOf:[o]];n.allOf=c,t.intersections.push(c)},ps=(e,t,n,r)=>{let i=e._zod.def,a=A(i.innerType,t,r),o=t.seen.get(e);t.target===`openapi-3.0`?(o.ref=i.innerType,n.nullable=!0):n.anyOf=[a,{type:`null`}]},ms=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);a.ref=i.innerType},hs=Symbol(),gs=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);a.ref=i.innerType;let o=zo(i.defaultValue,e,t,n,r);o!==hs&&(n.default=o)},_s=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);if(a.ref=i.innerType,t.io!==`input`)return;let o=zo(i.defaultValue,e,t,n,r);o!==hs&&(n._prefault=o)},vs=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);a.ref=i.innerType;let o;try{o=i.catchValue(void 0)}catch{wo(e,t,n,r,`Dynamic catch values are not supported in JSON Schema`);return}n.default=o},ys=(e,t,n,r)=>{let i=e._zod.def,a=i.in._zod.traits.has(`$ZodTransform`),o=t.io===`input`?a?i.out:i.in:i.out;A(o,t,r);let s=t.seen.get(e);s.ref=o},bs=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);a.ref=i.innerType,n.readOnly=!0},xs=(e,t,n,r)=>{let i=e._zod.def;A(i.innerType,t,r);let a=t.seen.get(e);a.ref=i.innerType}})),Cs=t((()=>{Nt(),dn(),Wt(),Ui(),sa(),cr(),fr(),wt(),Wn(),ua(),ha(),ur(),ga(),xo(),Io(),Ss()})),ws=t((()=>{Cs()}));function Ts(e,t,n){Object.defineProperty(e,t,{configurable:!0,enumerable:!1,get(){let e=n(this);return Object.defineProperty(this,t,{value:e,configurable:!0,writable:!0}),e},set(e){Object.defineProperty(this,t,{value:e,configurable:!0,writable:!0})}})}var Es,Ds,Os,ks=t((()=>{Cs(),wt(),Es=new WeakSet([Object.prototype,Error.prototype]),Ds=(e,t)=>{Ut.init(e,t),e.name=`ZodError`;let n=Object.getPrototypeOf(e);Es.has(n)||(Es.add(n),Ts(n,`format`,e=>t=>Rt(e,t)),Ts(n,`flatten`,e=>t=>Lt(e,t)),Ts(n,`addIssue`,e=>t=>{e.issues.push(t),e.message=JSON.stringify(e.issues,_e,2)}),Ts(n,`addIssues`,e=>t=>{e.issues.push(...t),e.message=JSON.stringify(e.issues,_e,2)}),Object.defineProperty(n,"isEmpty",{configurable:!0,enumerable:!1,get(){return this.issues.length===0}}))},Os=E(`ZodError`,Ds,void 0,{Parent:Error})})),As,js,Ms,Ns,Ps,Fs,Is,Ls,Rs,zs,Bs,Vs,Hs=t((()=>{Cs(),ks(),As=Jt(Os),js=Yt(Os),Ms=Xt(Os),Ns=Zt(Os),Ps=nn(Os),Fs=rn(Os),Is=an(Os),Ls=on(Os),Rs=sn(Os),zs=cn(Os),Bs=ln(Os),Vs=un(Os)}));function Us(){Mt.localeError||Et(ca())}function Ws(){Mt.memoizer||Et({memoizer:Yi()})}function M(e){return va(_c,e)}function Gs(e){return xa(wc,e)}function Ks(e){return Ga(Vc,e)}function qs(e){return Ka(Hc,e)}function Js(e){return qa(Uc,e)}function Ys(){return Ja(Wc)}function Xs(e){return Ya(Gc,e)}function Zs(e,t){return _o(Kc,e,t)}function Qs(e,t){let n={type:`object`,shape:e??{},...w(t)};return new qc(n)}function N(e,t){return new qc({type:`object`,shape:e,catchall:Xs(),...w(t)})}function $s(e,t){return new Jc({type:`union`,options:e,...w(t)})}function ec(e,t,n){return new Yc({type:`union`,options:t,discriminator:e,...w(n)})}function tc(e,t){return new Xc({type:`intersection`,left:e,right:t})}function nc(e,t){let n=Array.isArray(e)?Object.fromEntries(e.map(e=>[e,e])):e;return new Zc({type:`enum`,entries:n,...w(t)})}function rc(e,t){return new Qc({type:`literal`,values:Array.isArray(e)?e:[e],...w(t)})}function ic(e){return new $c({type:`transform`,transform:e})}function ac(e){return new el({type:`optional`,innerType:e})}function oc(e){return new tl({type:`optional`,innerType:e})}function sc(e){return new nl({type:`nullable`,innerType:e})}function cc(e,t){return new rl({type:`default`,innerType:e,get defaultValue(){return typeof t==`function`?t():Pe(t)}})}function lc(e,t){return new il({type:`prefault`,innerType:e,get defaultValue(){return typeof t==`function`?t():Pe(t)}})}function uc(e,t){return new al({type:`nonoptional`,innerType:e,...w(t)})}function dc(e,t){return new ol({type:`catch`,innerType:e,catchValue:typeof t==`function`?t:ft(t)})}function fc(e,t){return new sl({type:`pipe`,in:e,out:t})}function pc(e){return new cl({type:`readonly`,innerType:e})}function mc(e,t={}){return vo(ll,e,t)}function hc(e,t){return yo(e,t)}var P,gc,_c,F,vc,yc,bc,xc,Sc,Cc,wc,Tc,Ec,Dc,Oc,kc,Ac,jc,Mc,Nc,Pc,Fc,Ic,Lc,Rc,zc,Bc,Vc,Hc,Uc,Wc,Gc,Kc,qc,Jc,Yc,Xc,Zc,Qc,$c,el,tl,nl,rl,il,al,ol,sl,cl,ll,ul=t((()=>{Cs(),Ss(),Io(),ua(),ws(),Hs(),P=E(`ZodType`,(e,t)=>(Us(),O.init(e,t),e.def=t,e.type=t.type,e),{check(...e){let t=this.def;return this.clone(ke(t,{checks:[...t.checks??[],...e.map(e=>typeof e==`function`?{_zod:{check:e,def:{check:`custom`},onattach:[]}}:e)]}),{parent:!0})},with(...e){return this.check(...e)},clone(e,t){return Ie(this,e,t)},brand(){return this},register(e,t){return e.add(this,t),this},refine(e,t){return this.check(mc(e,t))},superRefine(e,t){return this.check(hc(e,t))},overwrite(e){return this.check(uo(e))},optional(){return ac(this)},exactOptional(){return oc(this)},nullable(){return sc(this)},nullish(){return ac(sc(this))},nonoptional(e){return uc(this,e)},array(){return Zs(this)},or(e){return $s([this,e])},and(e){return tc(this,e)},transform(e){return fc(this,ic(e))},default(e){return cc(this,e)},prefault(e){return lc(this,e)},catch(e){return dc(this,e)},pipe(e){return fc(this,e)},readonly(){return pc(this)},describe(e){let t=this.clone();return ma.add(t,{description:e}),t},meta(...e){if(e.length===0)return ma.get(this);let t=this.clone();return ma.add(t,e[0]),t},isOptional(){return this.safeParse(void 0).success},isNullable(){return this.safeParse(null).success},apply(e,...t){return t.length===0?e(this):e(this,...t)},get"~standard"(){return st(this,`~standard`,{...mr(this),jsonSchema:{input:Fo(this,`input`),output:Fo(this,`output`)}})},set"~standard"(e){ot(this,`~standard`,e)},parse:function e(t,n){return As(this,t,n,{callee:e})},parseAsync:async function e(t,n){return await js(this,t,n,{callee:e})},safeParse(e,t){return Ms(this,e,t)},async safeParseAsync(e,t){return Ns(this,e,t)},get spa(){return this?.safeParseAsync},set spa(e){ot(this,`spa`,e)},validate(e,t){return en(this,e,t)},validateAsync(e,t){return tn(this,e,t)},encode:function e(t,n){return Ps(this,t,n,{callee:e})},decode:function e(t,n){return Fs(this,t,n,{callee:e})},encodeAsync:async function e(t,n){return await Is(this,t,n,{callee:e})},decodeAsync:async function e(t,n){return await Ls(this,t,n,{callee:e})},safeEncode(e,t){return Rs(this,e,t)},safeDecode(e,t){return zs(this,e,t)},async safeEncodeAsync(e,t){return Bs(this,e,t)},async safeDecodeAsync(e,t){return Vs(this,e,t)},toJSONSchema(e){return Po(this,{})(e)},get description(){return ma.get(this)?.description},get _def(){return this._zod.def}}),gc=E(`_ZodString`,(e,t)=>{Ur.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>es(e,t,n,r)},ct({format:e=>Lo(e).format??null,minLength:e=>Lo(e).minimum??null,maxLength:e=>Lo(e).maximum??null},{regex(...e){return this.check(io(...e))},includes(...e){return this.check(so(...e))},startsWith(...e){return this.check(co(...e))},endsWith(...e){return this.check(lo(...e))},min(...e){return this.check(no(...e))},max(...e){return this.check(to(...e))},length(...e){return this.check(ro(...e))},nonempty(...e){return this.check(no(1,...e))},lowercase(e){return this.check(ao(e))},uppercase(e){return this.check(oo(e))},trim(){return this.check(po())},normalize(...e){return this.check(fo(...e))},toLowerCase(){return this.check(mo())},toUpperCase(){return this.check(ho())},slugify(){return this.check(go())}})),_c=E(`ZodString`,(e,t)=>{Ur.init(e,t),gc.init(e,t)},{email(e){return this.check(ya(Sc,e))},url(e){return this.check(Ta(Tc,e))},jwt(e){return this.check(Ba(Bc,e))},emoji(e){return this.check(Ea(Ec,e))},guid(e){return this.check(ba(Cc,e))},uuid(e){return this.check(xa(wc,e))},uuidv4(e){return this.check(Sa(wc,e))},uuidv6(e){return this.check(Ca(wc,e))},uuidv7(e){return this.check(wa(wc,e))},nanoid(e){return this.check(Da(Dc,e))},cuid(e){return this.check(Oa(Oc,e))},cuid2(e){return this.check(ka(kc,e))},ulid(e){return this.check(Aa(Ac,e))},base64(e){return this.check(La(Lc,e))},base64url(e){return this.check(Ra(Rc,e))},xid(e){return this.check(ja(jc,e))},ksuid(e){return this.check(Ma(Mc,e))},ipv4(e){return this.check(Na(Nc,e))},ipv6(e){return this.check(Pa(Pc,e))},cidrv4(e){return this.check(Fa(Fc,e))},cidrv6(e){return this.check(Ia(Ic,e))},e164(e){return this.check(za(zc,e))},datetime(e){return this.check(Va(vc,e))},date(e){return this.check(Ha(yc,e))},time(e){return this.check(Ua(bc,e))},duration(e){return this.check(Wa(xc,e))}}),F=E(`ZodStringFormat`,(e,t)=>{k.init(e,t),gc.init(e,t)}),vc=E(`ZodISODateTime`,(e,t)=>{ni.init(e,t),F.init(e,t)}),yc=E(`ZodISODate`,(e,t)=>{ri.init(e,t),F.init(e,t)}),bc=E(`ZodISOTime`,(e,t)=>{ii.init(e,t),F.init(e,t)}),xc=E(`ZodISODuration`,(e,t)=>{ai.init(e,t),F.init(e,t)}),Sc=E(`ZodEmail`,(e,t)=>{Kr.init(e,t),F.init(e,t)}),Cc=E(`ZodGUID`,(e,t)=>{Wr.init(e,t),F.init(e,t)}),wc=E(`ZodUUID`,(e,t)=>{Gr.init(e,t),F.init(e,t)}),Tc=E(`ZodURL`,(e,t)=>{Jr.init(e,t),F.init(e,t)}),Ec=E(`ZodEmoji`,(e,t)=>{Yr.init(e,t),F.init(e,t)}),Dc=E(`ZodNanoID`,(e,t)=>{Xr.init(e,t),F.init(e,t)}),Oc=E(`ZodCUID`,(e,t)=>{Zr.init(e,t),F.init(e,t)}),kc=E(`ZodCUID2`,(e,t)=>{Qr.init(e,t),F.init(e,t)}),Ac=E(`ZodULID`,(e,t)=>{$r.init(e,t),F.init(e,t)}),jc=E(`ZodXID`,(e,t)=>{ei.init(e,t),F.init(e,t)}),Mc=E(`ZodKSUID`,(e,t)=>{ti.init(e,t),F.init(e,t)}),Nc=E(`ZodIPv4`,(e,t)=>{oi.init(e,t),F.init(e,t)}),Pc=E(`ZodIPv6`,(e,t)=>{ci.init(e,t),F.init(e,t)}),Fc=E(`ZodCIDRv4`,(e,t)=>{li.init(e,t),F.init(e,t)}),Ic=E(`ZodCIDRv6`,(e,t)=>{ui.init(e,t),F.init(e,t)}),Lc=E(`ZodBase64`,(e,t)=>{fi.init(e,t),F.init(e,t)}),Rc=E(`ZodBase64URL`,(e,t)=>{mi.init(e,t),F.init(e,t)}),zc=E(`ZodE164`,(e,t)=>{hi.init(e,t),F.init(e,t)}),Bc=E(`ZodJWT`,(e,t)=>{gi.init(e,t),F.init(e,t)}),Vc=E(`ZodNumber`,(e,t)=>{_i.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ts(e,t,n,r),e.isFinite=!0},ct({minValue:e=>{let{minimum:t,exclusiveMinimum:n}=Lo(e);return Math.max(t??-1/0,n??-1/0)},maxValue:e=>{let{maximum:t,exclusiveMaximum:n}=Lo(e);return Math.min(t??1/0,n??1/0)},isInt:e=>{let{isInt:t,multipleOf:n}=Lo(e);return!!t||!!n?.some(Number.isSafeInteger)},format:e=>Lo(e).format??null},{gt(e,t){return this.check(Qa(e,t))},gte(e,t){return this.check($a(e,t))},min(e,t){return this.check($a(e,t))},lt(e,t){return this.check(Xa(e,t))},lte(e,t){return this.check(Za(e,t))},max(e,t){return this.check(Za(e,t))},int(e){return this.check(qs(e))},safe(e){return this.check(qs(e))},positive(e){return this.check(Qa(0,e))},nonnegative(e){return this.check($a(0,e))},negative(e){return this.check(Xa(0,e))},nonpositive(e){return this.check(Za(0,e))},multipleOf(e,t){return this.check(eo(e,t))},step(e,t){return this.check(eo(e,t))},finite(){return this}})),Hc=E(`ZodNumberFormat`,(e,t)=>{vi.init(e,t),Vc.init(e,t)}),Uc=E(`ZodBoolean`,(e,t)=>{yi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ns(e,t,n,r)}),Wc=E(`ZodUnknown`,(e,t)=>{bi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>is(e,t,n,r)}),Gc=E(`ZodNever`,(e,t)=>{xi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>rs(e,t,n,r)}),Kc=E(`ZodArray`,(e,t)=>{Ws(),Ci.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ls(e,t,n,r),e.element=t.element},{min(e,t){return this.check(no(e,t))},nonempty(e){return this.check(no(1,e))},max(e,t){return this.check(to(e,t))},length(e,t){return this.check(ro(e,t))},unwrap(){return this.element}}),qc=E(`ZodObject`,(e,t)=>{Ws(),Ei.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>us(e,t,n,r),dt(e,`shape`,e=>e._zod.def.shape,!1)},{keyof(){return nc(Object.keys(this._zod.def.shape))},catchall(e){return this.clone(ke(this._zod.def,{catchall:e}))},passthrough(){return this.clone(ke(this._zod.def,{catchall:Ys()}))},loose(){return this.clone(ke(this._zod.def,{catchall:Ys()}))},strict(){return this.clone(ke(this._zod.def,{catchall:Xs()}))},strip(){return this.clone(ke(this._zod.def,{catchall:void 0}))},extend(e){return He(this,e)},safeExtend(e){return We(this,e)},merge(e){return Ge(this,e)},pick(e){return ze(this,e)},omit(e){return Ve(this,e)},partial(...e){return Ke(el,this,e[0])},exactPartial(...e){return Ke(tl,this,e[0],`exactPartial`)},required(...e){return qe(al,this,e[0])}}),Jc=E(`ZodUnion`,(e,t)=>{Di.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ds(e,t,n,r),e.options=t.options}),Yc=E(`ZodDiscriminatedUnion`,(e,t)=>{Jc.init(e,t),Oi.init(e,t)}),Xc=E(`ZodIntersection`,(e,t)=>{ki.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>fs(e,t,n,r)}),Zc=E(`ZodEnum`,(e,t)=>{Ai.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>as(e,t,n,r),e.enum=t.entries,e.options=[...e._zod.values];let n=new Set(Object.keys(t.entries));e.extract=(e,r)=>{let i={};for(let r of e)if(n.has(r))i[r]=t.entries[r];else throw Error(`Key ${r} not found in enum`);return new Zc({...t,checks:[],...w(r),entries:i})},e.exclude=(e,r)=>{let i={...t.entries};for(let t of e)if(n.has(t))delete i[t];else throw Error(`Key ${t} not found in enum`);return new Zc({...t,checks:[],...w(r),entries:i})}}),Qc=E(`ZodLiteral`,(e,t)=>{ji.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>os(e,t,n,r),e.values=new Set(t.values),Object.defineProperty(e,"value",{get(){if(t.values.length>1)throw Error("This schema contains multiple valid literal values. Use `.values` instead.");return t.values[0]}})}),$c=E(`ZodTransform`,(e,t)=>{Ws(),Mi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>cs(e,t,n,r),e._zod.parse=(n,r)=>{if(r.direction===`backward`)throw new jt(e.constructor.name);n.addIssue=r=>{if(typeof r==`string`)n.issues.push(it(r,n.value,t));else{let t=r;t.fatal&&(t.continue=!1),t.code??=`custom`,`input`in t||(t.input=n.value),t.inst??=e,n.issues.push(it(t))}};let i=t.transform(n.value,n);return i instanceof Promise?i.then(e=>(n.value=e,n)):(n.value=i,n)}}),el=E(`ZodOptional`,(e,t)=>{Ni.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>xs(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),tl=E(`ZodExactOptional`,(e,t)=>{Pi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>xs(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),nl=E(`ZodNullable`,(e,t)=>{Fi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ps(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),rl=E(`ZodDefault`,(e,t)=>{Ii.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>gs(e,t,n,r),e.unwrap=()=>e._zod.def.innerType,e.removeDefault=e.unwrap}),il=E(`ZodPrefault`,(e,t)=>{Li.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>_s(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),al=E(`ZodNonOptional`,(e,t)=>{Ri.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ms(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),ol=E(`ZodCatch`,(e,t)=>{zi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>vs(e,t,n,r),e.unwrap=()=>e._zod.def.innerType,e.removeCatch=e.unwrap}),sl=E(`ZodPipe`,(e,t)=>{Bi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ys(e,t,n,r),e.in=t.in,e.out=t.out}),cl=E(`ZodReadonly`,(e,t)=>{Vi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>bs(e,t,n,r),e.unwrap=()=>e._zod.def.innerType}),ll=E(`ZodCustom`,(e,t)=>{Hi.init(e,t),P.init(e,t),e._zod.processJSONSchema=(t,n,r)=>ss(e,t,n,r)})})),dl=t((()=>{Cs()})),fl=t((()=>{Cs(),ul(),ws(),ks(),Hs(),dl(),Ss(),ha(),wt(),Ui(),ua()})),pl=t((()=>{fl(),fl()})),ml,hl,gl,_l,vl=t((()=>{pl(),ml=nc([`active`,`retired`,`superseded`]),hl=M().trim().max(300),gl=Qs({slug:M(),title:M(),url:M()}),_l=Ks().int().nonnegative(),ec(`state`,[N({state:rc(`active`),expectedRevision:_l,draft:Js().optional()}),N({state:rc(`retired`),expectedRevision:_l,reason:hl.optional()}),N({state:rc(`superseded`),expectedRevision:_l,reason:hl.optional(),replacementSlug:M().regex(/^[A-Za-z0-9_-]{1,200}$/)})]),Qs({lifecycle:Qs({state:ml,reason:hl.optional(),replacement:gl.optional()}),official:Qs({versionId:M(),number:Ks().int().positive()}).nullable(),selected:Qs({versionId:M(),role:nc([`official`,`latest`,`other`]),number:Ks().int().positive().optional()}).optional(),recommended:Qs({slug:M(),versionId:M(),basis:nc([`official`,`latest`,`replacement`])}).nullable(),draft:Js().optional(),revision:_l.optional()})})),yl,bl,xl=t((()=>{pl(),yl=N({userId:M().regex(/^[A-Za-z0-9_-]{1,128}$/),label:M().min(1).max(100),start:Ks().int().nonnegative(),end:Ks().int().positive()}),bl=Zs(yl).max(20)})),Sl,Cl,wl,Tl,El,Dl,Ol,kl,Al,jl,Ml,Nl,Pl,Fl,Il,Ll,Rl,zl,Bl,Vl,Hl,Ul,Wl,Gl,Kl,ql,Jl,Yl,Xl,Zl,Ql,$l,eu,tu,nu,ru,iu,au,ou,su,cu,lu,uu,du,fu,pu=t((()=>{pl(),xl(),Sl={body:1e4,quote:2e3,selector:2e3,pageSize:100},Cl=e=>M().min(1).max(e),wl=e=>Ks().int().positive().max(e),Tl=Cl(128),El=rc(1),Dl=nc([`open`,`resolved`]),Ol=nc([`activity`,`newest`,`oldest`]),kl=e=>({kind:rc(e)}),Al=ec(`kind`,[N(kl(`main`)),N({...kl(`share`),shareId:Tl})]),jl=Qs({siteId:Tl,versionId:Tl,entry:Al}),Ml=e=>N({x:e,y:e}),Nl=e=>({width:e,height:e}),Pl=Ks().finite().min(0).max(1),Fl=Ml(Pl),Il=Fl.extend(Nl(Pl.gt(0))).refine(({x:e,y:t,width:n,height:r})=>e+n<=1&&t+r<=1,`Region exceeds the page`),Ll=ec(`kind`,[N({...kl(`point`),point:Fl}),N({...kl(`rect`),rect:Il})]),Rl=M().max(200).optional(),zl=N({exact:Cl(Sl.quote),end:Cl(200).optional(),prefix:Rl,suffix:Rl}).optional(),Bl=Cl(1024),Vl=e=>({...kl(e),schemaVersion:El,filePath:Bl}),Hl=N({...Vl(`html`),selector:Cl(Sl.selector),quote:zl,rect:Il.optional(),viewport:N(Nl(wl(1e5)))}),Hl.omit({filePath:!0}),Ul=ec(`kind`,[N(Vl(`document`)),Hl,N({...Vl(`image`),region:Ll}),N({...Vl(`pdf`),page:wl(1e6),region:Ll,quote:zl})]),Wl=Ml(Ks().finite()).optional(),Gl=e=>N({type:rc(e)}),Kl={anchor:Ul,position:Wl},ql=[`comment`,`next`,`previous`,`reply`,`pins`,`close`],Jl=Ks().finite().min(-1e7).max(1e7),Yl=Ks().finite().min(0).max(1e7),Xl=N({threadId:Tl,x:Jl,y:Jl,width:Yl,height:Yl,edge:Jl,seen:Js()}),Zl=ec(`type`,[Gl(`ready`).extend({filePath:Bl.optional()}),Gl(`selected`).extend(Kl),Gl(`text-selected`).extend(Kl),Gl(`cancelled`),Gl(`places`).extend({places:Zs(Xl).max(320)}),Gl(`key`).extend({key:nc(ql)}),Gl(`located`).extend({threadId:Tl,outcome:nc([`exact`,`approximate`,`missing`])})]),N({protocol:rc(`artifact-comments`),schemaVersion:El,channelId:Gs(),scope:jl,event:Zl}),Ql=nc([`off`,`login`,`members`]),N({mainPolicy:Ql}),$l=Gs(),eu=nc([`plain`,`lightweight`]),tu={body:M().trim().max(Sl.body),mentions:bl.optional(),bodyFormat:eu.optional(),attachmentIds:Zs(Tl).max(4).refine(e=>e.length===new Set(e).size,`Duplicate attachment`).optional()},nu=`Comment needs text or an image`,ru=({body:e,attachmentIds:t})=>!!(e.length||t?.length),N({scope:jl,clientRequestId:$l,anchor:Ul,...tu,uniqueQuote:rc(!0).optional()}).refine(ru,nu).refine(({uniqueQuote:e,anchor:t})=>!e||t.kind===`html`&&t.quote&&!t.quote.end,`uniqueQuote needs a quote of a web page without an end`),N({clientRequestId:$l,...tu}).refine(ru,nu),iu=N({expectedRevision:wl(2**53-1)}),iu.extend({status:Dl}),iu.extend({versionId:Tl.nullable()}),iu.extend(tu).refine(e=>e.attachmentIds===void 0||ru(e),nu),au=M().regex(/^[0-9]+$/).transform(Number),ou=$s([Ks(),au]).pipe(Ks().int().min(1).max(Sl.pageSize)),su=N({cursor:Cl(2048).optional(),limit:ou.default(30)}),cu=rc(`true`).transform(()=>!0).optional(),lu=su.extend({shareId:Tl.optional(),status:Dl.optional(),q:M().trim().min(1).max(200).optional(),participated:cu,unread:cu,mentioned:cu,answered:cu}),uu=lu.extend({versionId:Tl}),uu.extend({history:cu}).refine(({shareId:e,history:t})=>!(e&&t),`History is only available for the main discussion`),lu.extend({authorUserId:Tl.optional(),sort:Ol.optional(),versionId:Tl.optional(),entry:rc(`main`).optional()}).refine(({shareId:e,entry:t})=>!(e&&t),`Choose main or a share, not both`),du=M().regex(/^[A-Za-z0-9_-]{1,128}$/),fu=nc([`image/png`,`image/jpeg`,`image/webp`]),N({id:du,name:M().max(255),mimeType:fu,byteSize:wl(5242880),...Nl(wl(8192))})})),mu,hu=t((()=>{mu={"admin-download":"`GET /api/v1/admin/artifacts/<slug>/download` gives an administrator any artifact for a recorded reason, also with a personal token that has the scope `artifacts`","admin-sharing":"At `sharing`, `main-sharing`, `shares` and `bindings` under `/api/v1/admin/artifacts/<slug>/` an administrator sees and changes who can open any artifact, for a recorded reason. A personal token needs the scope `artifacts`","admin-versions":"`GET /api/v1/admin/artifacts/<slug>/versions` lists the versions of any artifact for an administrator of the server, for a recorded reason. A personal token needs the scope `artifacts`","app-session":"`POST /api/v1/auth/app-session` opens a web session for the built-in client `reslope-app`, which signs in through the browser and returns to `127.0.0.1` or `[::1]`","app-sign-in-phone":"Sign-in for `reslope-app` may also return to exactly `dev.reslope.app:/signed-in`","artifact-icons":"An artifact in `GET /api/v1/feed` whose `reslope.json` names an icon has `iconVersion`, and `GET /api/icons/<slug>?v=<iconVersion>` gives the picture as a PNG","artifact-launch":"`GET /api/v1/artifacts/<slug>/launch` identifies a shortcut for the current account. Opening it checks access again","collection-entries":"With `entries=collections`, `GET /api/v1/feed` pages personal collections, including empty ones, with up to three visible previews each","comments-overview":"`GET /api/v1/artifacts/<slug>/comments/overview` gives the totals of the open threads, and where the 300 most recently updated ones are. `versionId` is required","comments-unique-quote":"With `uniqueQuote: true`, `POST /api/v1/artifacts/<slug>/comments` starts a thread only if the web page has the words in `anchor.quote.exact` exactly once. Otherwise it answers 422 with `quote_not_found` or `quote_not_unique`","exact-account":"`PUT /api/v1/tenants/<tenantId>/members` and `POST /api/v1/admin/artifacts/<slug>/owner` take `userId` beside `email`, and refuse if that account has not verified the address","expected-access":"With `expected_access=<workspace id>:<audience>` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact only if it goes to that workspace and opens to that audience. For a new version, there and at `POST /api/v1/artifacts/<slug>/versions`, `expected_access=<audience>` names who can open the artifact now. It excludes `visibility`. Otherwise they answer 409 with `access_changed`, and a package that already waits in the background fails with it","expected-account":"A request to `/api/v1` with the header `Reslope-Account: <account id>` is served for that account or refused","folder-tags":"A folder has `tags`, which only its owner sees. `PATCH /api/v1/me/folders/<id>` takes `tags`, `GET /api/v1/me/folders?tag=<tag>` finds the folders that have them, and `GET /api/v1/tags` counts them in `folders`. A server without this name ignores `tags`","library-search":"With `entries=search` and `q`, `GET /api/v1/feed` searches artifacts, collections and templates in one ordered list","mixed-feed":"With `entries=mixed`, `GET /api/v1/feed` pages and counts artifacts and collections together and returns up to three visible previews per collection","new-names":"Answers have new names beside the old ones, such as `artifacts` beside `sites` and `workspaceId` beside `tenantId`, and requests take either. `/api/v1/workspaces` serves what `/api/v1/tenants` does. A server without this name only has the old ones","notification-artifact":"A notification in `GET /api/v1/notifications` whose artifact the person can open has `artifact`, with its slug, version and picture","preview-address":"`GET /api/v1/artifacts/<slug>/preview-address` gives an address that shows one version without cookies, for a web view in an app","preview-frame":"In a frame on your app's own page, an HTML page at a `preview-address` answers `artifact:top-space` with `artifact:top-stays`, and goes on under the address in `artifact:preview-address` without a reload. Your page must have the server's public origin. A server without a fixed public address ignores both messages","publication-file":"`POST /api/v1/publications` also takes `multipart/form-data`: the JSON in the field `publication` and one file, as it is, in the field `file`","sharing-confirmation":"`GET /api/v1/artifacts/<slug>/sharing` names the `revision` of the main link, and `PUT` with `expectedRevision` is refused if it is out of date","start-private":"With `start=private` in the address, `POST /api/v1/artifacts` and `POST /api/v1/uploads/<versionId>/commit` publish a new artifact that nobody else can open until its owner changes that, whatever the default for new artifacts is. Its owner has to be signed in. It excludes `visibility` and `expected_access`. Those requests, another value and a new version answer 400, unless a 401 or 409 comes first. A commit of an upload that was already submitted answers 409 if the server cannot confirm that it starts private. A server without this name ignores it","template-address":"`GET /api/v1/templates/<id>` without `x-artifact-tenant` finds a saved template in any workspace of the person, and names the workspace in `workspaceId`","template-library":"`/api/v1/templates` supports task search, inspection, private copies and saving personal or workspace templates","template-records":"A saved template in `/api/v1/templates` has `sourceSlug`, `authorName` and `versionCreatedAt` of its version, and `thumbnailVersion` once there is a picture of it","token-notifications":"`GET` and `POST /api/v1/notifications` also accept a token of the person","token-read":'A personal token can be made that only reads: with `access: "read"` in `POST /api/v1/me/tokens`, or with `scopes: ["read"]` in `POST /api/v1/device/start`. The answer, the list and `GET /api/v1/auth/me` name the `access`. A server without this name can ignore `access` and make a token with full access',"token-scopes":"`scopes` in `POST /api/v1/device/start` asks for a personal token with extra powers: `sign-ins`, `workspaces` or `admin`","token-sign-out":"`DELETE /api/v1/me/tokens/current` ends the personal token that the request carries","upload-cancel":"`DELETE /api/v1/uploads/<versionId>` gives up an open upload","upload-list":"`GET /api/v1/uploads` lists your open uploads. The list and each upload show the target and progress. `GET /api/v1/operations/<key>` identifies the upload holding the key","workspace-admin-sharing":"The addresses of `admin-sharing` also serve an administrator of a workspace, for the artifacts in it, with a personal token that has the scope `artifacts`. The download does not","workspace-artifacts":"`GET /api/v1/tenants/<tenantId>/artifacts` finds any artifact in a workspace for its administrator, by title or slug. A personal token needs the scope `workspaces`"},Object.keys(mu).sort()})),gu,_u,vu,yu,bu,xu,Su=t((()=>{gu=`Reslope`,_u=`Reslope`,vu=[{path:`M21.7 5.64L8.94 1L7.39 5.27A7.4 7.4 0 0 1 15.67 11.01L20.83 8.04Z`,color:`#1a6dff`},{path:`M21.7 23L21.7 8.98L15.84 12.36A7.4 7.4 0 0 1 13.32 18.16Z`,color:`#ffc800`},{path:`M2.3 12.6a6.15 6.15 0 1 1 12.3 0a6.15 6.15 0 1 1-12.3 0Z`,color:`#ff3b30`}],yu=`#76ded3`,bu=`neutral`,xu={name:gu,shortName:_u,mark:vu,color:yu,theme:bu,badgeWidth:210}}));function Cu({L:e,C:t,H:n}){let r=n*Math.PI/180,i=t*Math.cos(r),a=t*Math.sin(r),o=(e+.3963377774*i+.2158037573*a)**3,s=(e-.1055613458*i-.0638541728*a)**3,c=(e-.0894841775*i-1.291485548*a)**3;return[4.0767416621*o-3.3077115913*s+.2309699292*c,-1.2684380046*o+2.6097574011*s-.3413193965*c,-.0041960863*o-.7034186147*s+1.707614701*c].map(e=>Math.min(1,Math.max(0,e)))}function wu(e){let[t,n,r]=e.slice(1).match(/../g).map(e=>parseInt(e,16)/255).map(e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4),i=Math.cbrt(.4122214708*t+.536301562*n+.0514459929*r),a=Math.cbrt(.2119034982*t+.6806995451*n+.1073969566*r),o=Math.cbrt(.0883024619*t+.2817188376*n+.6299787005*r),s=1.9779984951*i-2.428592205*a+.4505937099*o,c=.0259040371*i+.7827717662*a-.808675766*o;return{L:.2104542553*i+.793617785*a-.0040720468*o,C:Math.hypot(s,c),H:(Math.atan2(c,s)*180/Math.PI+360)%360}}function Tu(e){let[t,n,r]=Cu(e);return .2126*t+.7152*n+.0722*r}function Eu(e,t){let n=Tu(e),r=Tu(t);return(Math.max(n,r)+.05)/(Math.min(n,r)+.05)}function Du({L:e,C:t,H:n}){return[(e*100).toFixed(1),t.toFixed(3),n.toFixed(0)]}function Ou(e){let[t,n,r]=Du(e);return{L:Number(t)/100,C:Number(n),H:Number(r)}}function ku(e){let[t,n,r]=Du(e);return`oklch(${t}% ${n} ${r}${e.A===void 0?``:` / ${e.A}`})`}function Au(e,t=`neutral`){if(!Object.hasOwn(Ku,t))throw Error(`There is no theme "${t}". The themes are ${Object.keys(Ku).join(`, `)}.`);return Object.fromEntries(Object.entries(e).map(([e,n])=>[e,n.C<.02&&n.L>0&&n.L<1?Ku[t](n):n]))}function ju(e,t){let n={...e,L:.615};for(;t.some(e=>Eu(Ou(n),Ou(e))<3.05)&&n.L>.3;)n.L-=.005;return n}function Mu(e){return wu(e).L>=.72?e:qu(Ju(e))}function Nu({accent:e}){let t=Ju(e),n=ju(t,[{L:.95,C:.002,H:286},wu(Zu.light.muted)]);return{light:{background:{L:.992,C:0,H:0},foreground:I[900],card:Hu,"card-foreground":I[900],popover:Hu,"popover-foreground":I[900],primary:I[900],"primary-foreground":I[50],secondary:I[100],"secondary-foreground":I[800],muted:{L:.975,C:.001,H:286},"muted-foreground":{...I[500],L:.53},accent:{L:.95,C:.002,H:286},"accent-foreground":I[900],border:I[200],input:I[300],ring:n,sidebar:I[50],"sidebar-foreground":I[900],"sidebar-primary":I[900],"sidebar-primary-foreground":I[50],"sidebar-accent":I[100],"sidebar-accent-foreground":I[900],"sidebar-border":I[200],"sidebar-ring":n,brand:t,success:{L:.505,C:.13,H:150},warning:{L:.58,C:.13,H:70},"warning-foreground":{L:.52,C:.13,H:70},destructive:{L:.545,C:.2,H:25},"destructive-foreground":Hu},dark:{background:Uu,foreground:I[100],card:Wu(.178),"card-foreground":I[100],popover:Wu(.178),"popover-foreground":I[100],primary:I[50],"primary-foreground":I[900],secondary:Wu(.235),"secondary-foreground":I[100],muted:Wu(.145),"muted-foreground":I[400],accent:Wu(.24),"accent-foreground":I[100],border:Gu(.09),input:Gu(.14),ring:t,sidebar:Wu(.178),"sidebar-foreground":I[100],"sidebar-primary":I[50],"sidebar-primary-foreground":I[900],"sidebar-accent":Wu(.24),"sidebar-accent-foreground":I[100],"sidebar-border":Gu(.09),"sidebar-ring":t,brand:t,success:{L:.76,C:.15,H:150},warning:{L:.8,C:.14,H:80},"warning-foreground":{L:.8,C:.14,H:80},destructive:{L:.7,C:.17,H:25},"destructive-foreground":Wu(.178)}}}function Pu(e,t,n){let r=t===`light`,i=r?12:18;return[...Object.entries(e).map(([e,t])=>`--${e}: ${ku(t)};`),...Object.entries(n).map(([e,t])=>`--color-${e}: ${ku(t)};`),`--color-accent-subtle: color-mix(in oklch, var(--brand) ${r?14:22}%, transparent);`,...Object.entries({success:`success`,danger:`destructive`}).map(([e,t])=>`--color-${e}-subtle: color-mix(in oklch, var(--${t}) ${i}%, transparent);`),`--color-scrim: ${r?`oklch(14.1% 0.005 286 / .32)`:`oklch(0% 0 0 / .6)`};`,...Bu.map((e,t)=>`--color-avatar-${t}: ${ku(wu(e))};`),`--color-on-avatar: ${ku(Vu)};`]}function Fu(e){let t=e===`light`,n=e=>`oklch(0% 0 0 / ${e})`,r=e=>`oklch(${t?`14.1% 0.005 286`:`0% 0 0`} / ${e})`;return[`--shadow-xs: 0 1px 2px ${r(t?.06:.4)};`,`--shadow-sm: 0 1px 3px ${r(t?.08:.45)}, 0 0 0 1px ${r(t?.03:.2)};`,`--shadow-md: 0 4px 16px ${r(t?.1:.5)}, 0 1px 3px ${r(t?.06:.3)};`,`--shadow-lg: 0 16px 48px ${r(t?.16:.6)}, 0 2px 6px ${r(t?.06:.3)};`,`--shadow-overlay: 0 16px 40px -18px ${n(t?.4:.9)}, 0 2px 8px -2px ${n(t?.08:.5)};`,`--chevron: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${t?`%23777`:`%23aaa`}' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");`,`--glass: color-mix(in oklch, var(--card) ${t?76:86}%, transparent);`,`--glass-strong: color-mix(in oklch, var(--card) ${t?92:95}%, transparent);`,`--glass-panel: color-mix(in srgb, var(--card) ${Xu[e].own*100}%, transparent);`]}function Iu(e,t){return Object.fromEntries(Object.entries(Nu({accent:e})).map(([e,n])=>[e,Au(n,t)]))}function Lu({color:e=zu.accent,theme:t=zu.theme}={}){return e===zu.accent&&t===zu.theme?``:Ru(Iu(e,t),t,Iu(zu.accent,zu.theme)).replace(/\s+/g,` `).replace(/\s*([{};:,])\s*/g,`$1`).trim()}function Ru(e,t,n){function r(r){let i=Pu(e[r],r,Au(Yu[r],t));if(n){let e=new Set(Pu(n[r],r,Au(Yu[r],zu.theme)));return i.filter(t=>!e.has(t))}return[...i,...Fu(r),`color-scheme: ${r};`]}let i=r(`light`),a=r(`dark`),o=e=>`html[data-canvas-tone="${e}"] [data-on-canvas]`,s=(e,n)=>{let r=ku(Au(Xu[e],t).quiet);return`${n} { --muted-foreground: ${r}; --color-text-secondary: ${r}; }\n`};if(!i.length&&!a.length)return``;let c=`${o(`light`)}, :root {\n  ${i.join(`
  `)}\n}\n${o(`dark`)}, html[data-theme="dark"] {\n  ${a.join(`
  `)}\n}\n@media (prefers-color-scheme: dark) {\n  html:not([data-theme]) {\n    ${a.join(`
    `)}\n  }\n}\n`;return n&&t===zu.theme?c:c+s(`light`,`[data-on-canvas]`)+s(`dark`,`html[data-theme="dark"] [data-on-canvas]`)+`@media (prefers-color-scheme: dark) { ${s(`dark`,`html:not([data-theme]) [data-on-canvas]`).trim()} }\n`+s(`light`,o(`light`))+s(`dark`,o(`dark`))}var zu,Bu,Vu,I,Hu,Uu,Wu,Gu,Ku,qu,Ju,Yu,Xu,Zu,Qu=t((()=>{Su(),zu={accent:xu.color,theme:xu.theme},Bu=[`#a21caf`,`#4f46e5`,`#0f766e`,`#b45309`,`#6d28d9`,`#be185d`,`#1d4ed8`,`#3f6212`],Vu={L:1,C:0,H:0},I={50:{L:.985,C:0,H:0},100:{L:.967,C:.001,H:286},200:{L:.92,C:.004,H:286},300:{L:.871,C:.006,H:286},400:{L:.705,C:.015,H:286},500:{L:.552,C:.016,H:286},600:{L:.442,C:.017,H:286},800:{L:.274,C:.006,H:286},900:{L:.21,C:.006,H:286}},Hu={L:1,C:0,H:0},Uu={L:0,C:0,H:0},Wu=e=>({L:e,C:.003,H:286}),Gu=e=>({...Hu,A:e}),Ku={neutral:e=>e,warm:e=>({...e,C:e.C*1.6+.004,H:70}),cool:e=>({...e,C:e.C*2+.003,H:255})},qu=e=>`#`+Cu(e).map(e=>Math.round(255*(e<=.0031308?e*12.92:1.055*e**(1/2.4)-.055)).toString(16).padStart(2,`0`)).join(``),Ju=e=>{let t=wu(e);return{...t,L:Math.max(t.L,.72)}},Yu={light:{"bg-active":I[200],"border-strong":I[400],"border-field":{...I[400],L:.63},"text-secondary":I[600],"text-disabled":{...I[400],L:.55},tooltip:I[900],"on-tooltip":I[50]},dark:{"bg-active":I[800],"border-strong":I[600],"border-field":{...I[600],L:.565},"text-secondary":I[300],"text-disabled":{...I[600],L:.615},tooltip:I[800],"on-tooltip":I[50]}},Xu={light:{own:.66,quiet:{...I[600],L:.33}},dark:{own:.68,quiet:{...I[300],L:.93}}},Bu.map((e,t)=>[`on-avatar`,`avatar-`+t]),Zu={light:{background:`#f7f9fa`,card:`#ffffff`,popover:`#ffffff`,muted:`#ebeff1`,"bg-active":`#e1e6e8`,sheet:`#f1f4f5`,grouped:`#f7f9fa`,tone:`#e8ebec`,"text-disabled":`#6b6b74`},dark:{background:`#121316`,card:`#1e1f23`,popover:`#1e1f23`,muted:`#121316`,"bg-active":`#33353a`,sheet:`#1e1f23`,grouped:`#121316`,tone:`#2b2d31`,"text-disabled":`#858590`}}})),$u,ed,td=t((()=>{Su(),$u=xu.color,xu.theme,xu.name,ed=xu.mark})),nd=t((()=>{td(),Qu()})),rd=t((()=>{nd()})),id=t((()=>{nd()})),ad,od,sd,cd=t((()=>{vl(),pu(),hu(),Qu(),td(),rd(),id(),ad=[`x-real-ip`,`x-forwarded-for`],od=[`user-agent`,...ad,`sec-purpose`,`purpose`,`next-router-prefetch`],[...od],sd=[`page`,`pageSize`,`q`,`sort`,`kind`],[...sd]})),ld,ud,dd,fd=t((()=>{ld=(e,t)=>t?e.replace(/\{(\w+)\}/g,(e,n)=>n in t?String(t[n]):e):e,ud=(e,t,n)=>ld(t,n),dd=e=>(t,n)=>ud(e,t,n)})),pd,md,hd=t((()=>{pd={claude:`Claude Code`,codex:`Codex`,cursor:`Cursor`},md=Object.keys(pd)})),gd,_d,vd=t((()=>{fd(),gd=dd(`en`),_d={"disk-full":gd(`The disk is full.`),"in-use":gd(`Another copy of the app has this library open.`),newer:gd(`A newer version of the app has used this library. Update the app to open it.`),parts:gd(`A part of the app is missing or damaged. Install the app again.`),"no-room":gd(`Before a new version opens your library for the first time, the app makes a copy of the database. There is too little space for it.`),"no-copy":gd(`Before a new version opens your library for the first time, the app makes a copy of the database. This time it could not.`),linked:gd(`Before a new version opens your library for the first time, the app makes a copy of the database. It cannot do that here, because a folder of the database is a link to another place.`),"linked-restore":gd(`The app cannot put the copy back because the database or its copy contains a link to another place. Both are still in the data folder.`),"put-back":gd(`The database is as it was before the update.`),failed:gd(`The log says more.`)}}));function L(e,t={},...n){let r=document.createElement(e);for(let[e,n]of Object.entries(t))typeof n==`function`?r.addEventListener(e,n):n===!0?r.setAttribute(e,``):typeof n==`string`&&r.setAttribute(e,n);return r.append(...n.filter(e=>e!==!1&&e!=null)),r}function yd(e,t){let n=document.createElementNS(`http://www.w3.org/2000/svg`,e);for(let[e,r]of Object.entries(t))e!==`key`&&n.setAttribute(e,r);return n}function R(e,t=16,n=``){let r=yd(`svg`,{width:String(t),height:String(t),viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,"stroke-width":`2`,"stroke-linecap":`round`,"stroke-linejoin":`round`,"aria-hidden":`true`,class:n});return r.append(...{"arrow-left":[[`path`,{d:`m12 19-7-7 7-7`,key:`1l729n`}],[`path`,{d:`M19 12H5`,key:`x3x0zl`}]],check:[[`path`,{d:`M20 6 9 17l-5-5`,key:`1gmf2c`}]],"chevron-down":[[`path`,{d:`m6 9 6 6 6-6`,key:`qrunsl`}]],"chevron-left":[[`path`,{d:`m15 18-6-6 6-6`,key:`1wnfg3`}]],"chevron-right":[[`path`,{d:`m9 18 6-6-6-6`,key:`mthhwq`}]],"chevrons-up-down":[[`path`,{d:`m7 15 5 5 5-5`,key:`1hf1tw`}],[`path`,{d:`m7 9 5-5 5 5`,key:`sgt6xg`}]],circle:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}]],"circle-alert":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`line`,{x1:`12`,x2:`12`,y1:`8`,y2:`12`,key:`1pkeuh`}],[`line`,{x1:`12`,x2:`12.01`,y1:`16`,y2:`16`,key:`4dfq90`}]],"circle-arrow-up":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m16 12-4-4-4 4`,key:`177agl`}],[`path`,{d:`M12 16V8`,key:`1sbj14`}]],"circle-check":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m16 9-5.5 5.5L8 12`,key:`xofnsj`}]],"circle-x":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m15 9-6 6`,key:`1uzhvr`}],[`path`,{d:`m9 9 6 6`,key:`z0biqf`}]],"cloud-off":[[`path`,{d:`M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057`,key:`1uxyv8`}],[`path`,{d:`M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78`,key:`99tcn7`}],[`path`,{d:`m2 2 20 20`,key:`1ooewy`}]],copy:[[`rect`,{width:`14`,height:`14`,x:`8`,y:`8`,rx:`2`,ry:`2`,key:`17jyea`}],[`path`,{d:`M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2`,key:`zix9uf`}]],ellipsis:[[`circle`,{cx:`12`,cy:`12`,r:`1`,key:`41hilf`}],[`circle`,{cx:`19`,cy:`12`,r:`1`,key:`1wjl8i`}],[`circle`,{cx:`5`,cy:`12`,r:`1`,key:`1pcz8c`}]],globe:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20`,key:`13o1zl`}],[`path`,{d:`M2 12h20`,key:`9i4pu4`}]],info:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`M12 16v-4`,key:`1dtifu`}],[`path`,{d:`M12 8h.01`,key:`e9boi3`}]],"key-round":[[`path`,{d:`M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z`,key:`1s6t7t`}],[`circle`,{cx:`16.5`,cy:`7.5`,r:`.5`,fill:`currentColor`,key:`w0ekpg`}]],laptop:[[`path`,{d:`M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z`,key:`1pdavp`}],[`path`,{d:`M20.054 15.987H3.946`,key:`14rxg9`}]],"loader-circle":[[`path`,{d:`M21 12a9 9 0 1 1-6.219-8.56`,key:`13zald`}]],lock:[[`rect`,{width:`18`,height:`11`,x:`3`,y:`11`,rx:`2`,ry:`2`,key:`1w4ew1`}],[`path`,{d:`M7 11V7a5 5 0 0 1 10 0v4`,key:`fwvmzm`}]],"lock-open":[[`rect`,{width:`18`,height:`11`,x:`3`,y:`11`,rx:`2`,ry:`2`,key:`1w4ew1`}],[`path`,{d:`M7 11V7a5 5 0 0 1 9.9-1`,key:`1mm8w8`}]],"log-out":[[`path`,{d:`m16 17 5-5-5-5`,key:`1bji2h`}],[`path`,{d:`M21 12H9`,key:`dn1m92`}],[`path`,{d:`M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4`,key:`1uf3rs`}]],"maximize-2":[[`path`,{d:`M15 3h6v6`,key:`1q9fwt`}],[`path`,{d:`m21 3-7 7`,key:`1l2asr`}],[`path`,{d:`m3 21 7-7`,key:`tjx5ai`}],[`path`,{d:`M9 21H3v-6`,key:`wtvkvv`}]],"message-circle":[[`path`,{d:`M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719`,key:`1sd12s`}]],monitor:[[`rect`,{width:`20`,height:`14`,x:`2`,y:`3`,rx:`2`,key:`48i651`}],[`line`,{x1:`8`,x2:`16`,y1:`21`,y2:`21`,key:`1svkeh`}],[`line`,{x1:`12`,x2:`12`,y1:`17`,y2:`21`,key:`vw1qmm`}]],"panel-left":[[`rect`,{width:`18`,height:`18`,x:`3`,y:`3`,rx:`2`,key:`afitv7`}],[`path`,{d:`M9 3v18`,key:`fh3hqa`}]],plus:[[`path`,{d:`M5 12h14`,key:`1ays0h`}],[`path`,{d:`M12 5v14`,key:`s699le`}]],"rotate-ccw-clock":[[`path`,{d:`M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8`,key:`1357e3`}],[`path`,{d:`M3 3v5h5`,key:`1xhq8a`}],[`path`,{d:`M12 7v5l4 2`,key:`1fdv2h`}]],server:[[`rect`,{width:`20`,height:`8`,x:`2`,y:`2`,rx:`2`,ry:`2`,key:`ngkwjq`}],[`rect`,{width:`20`,height:`8`,x:`2`,y:`14`,rx:`2`,ry:`2`,key:`iecqi9`}],[`line`,{x1:`6`,x2:`6.01`,y1:`6`,y2:`6`,key:`16zg32`}],[`line`,{x1:`6`,x2:`6.01`,y1:`18`,y2:`18`,key:`nzw8ys`}]],settings:[[`path`,{d:`M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915`,key:`1i5ecw`}],[`circle`,{cx:`12`,cy:`12`,r:`3`,key:`1v7zrd`}]],share:[[`path`,{d:`M12 2v13`,key:`1km8f5`}],[`path`,{d:`m16 6-4-4-4 4`,key:`13yo43`}],[`path`,{d:`M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8`,key:`1b2hhj`}]],trash:[[`path`,{d:`M10 11v6`,key:`nco0om`}],[`path`,{d:`M14 11v6`,key:`outv1u`}],[`path`,{d:`M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6`,key:`miytrc`}],[`path`,{d:`M3 6h18`,key:`d0wm0j`}],[`path`,{d:`M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2`,key:`e791ji`}]],"triangle-alert":[[`path`,{d:`m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3`,key:`wmoenq`}],[`path`,{d:`M12 9v4`,key:`juzpu7`}],[`path`,{d:`M12 17h.01`,key:`p32p05`}]],"user-plus":[[`path`,{d:`M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2`,key:`1yyitq`}],[`circle`,{cx:`9`,cy:`7`,r:`4`,key:`nufk8`}],[`line`,{x1:`19`,x2:`19`,y1:`8`,y2:`14`,key:`1bvyxn`}],[`line`,{x1:`22`,x2:`16`,y1:`11`,y2:`11`,key:`1shjgl`}]],"user-round-check":[[`path`,{d:`M2 21a8 8 0 0 1 13.292-6`,key:`bjp14o`}],[`circle`,{cx:`10`,cy:`8`,r:`5`,key:`o932ke`}],[`path`,{d:`m16 19 2 2 4-4`,key:`1b14m6`}]],users:[[`path`,{d:`M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2`,key:`1yyitq`}],[`path`,{d:`M16 3.128a4 4 0 0 1 0 7.744`,key:`16gr8j`}],[`path`,{d:`M22 21v-2a4 4 0 0 0-3-3.87`,key:`kshegd`}],[`circle`,{cx:`9`,cy:`7`,r:`4`,key:`nufk8`}]],x:[[`path`,{d:`M18 6 6 18`,key:`1bl5f8`}],[`path`,{d:`m6 6 12 12`,key:`d8bk6v`}]]}[e].map(([e,t])=>yd(e,t))),r}var z,bd=t((()=>{z=(e,t,n,r={})=>L(`button`,{type:`button`,class:t,click:n,...r},...[e].flat())}));function xd({at:e,by:t}){let n=new Date(e).toDateString(),r=wd(e),i=new Date;i.setDate(i.getDate()-1);let a=n===new Date().toDateString()?B(`Changed today at {time}`,{time:r}):n===i.toDateString()?B(`Changed yesterday at {time}`,{time:r}):B(`Changed on {date}`,{date:new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`})});return t?B(`{changed} by {name}`,{changed:a,name:t}):a}function Sd(e){let t=Math.floor((Date.now()-e)/6e4);return t<1?B(`Compared just now`):t<60?t===1?B(`Compared 1 minute ago`):B(`Compared {n} minutes ago`,{n:t}):B(`Compared on {date}`,{date:new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`})})}function Cd(e,{mac:t,act:n,close:r,signIn:i,settings:a,draw:o}){let{title:s,versions:c,server:l=``,at:u,ending:d}=e,f=B(t?`This Mac`:`This computer`),p={title:s,server:l,here:f};u!==`choose`&&(Ed=``);let m=(t=e.press?.place,r=e.press?.move)=>e.press&&r&&n(r,t,e.press.state,e.press.seen,e.press.here),h=e=>({title:e.length>20&&e}),g=(e,t)=>z(e,`btn primary`,t,h(e)),_=(e,t)=>z(e,`btn`,t,h(e)),v=(e,t,n,r)=>L(`div`,{class:`fact`},R(e),L(`dt`,{},t,r&&L(`span`,{},` · `+r)),L(`dd`,{},n)),ee=(e,t,n)=>L(`div`,{class:`row option`},L(`div`,{class:`main`},L(`b`,{},e),L(`small`,{},t)),n),te=(e,t,n,r,i)=>L(`div`,{class:`banner`,"data-tone":e,role:e===`bad`?`alert`:`status`},R(t,18),L(`div`,{},n&&L(`b`,{},n),r,i)),ne=e.press?.seen===void 0?B(`{here} got a newer version, so nothing was sent. Look at what goes now, then send again.`,p):B(`{here} got a newer version, so nothing was sent. Look at both, then choose again.`,p);function re(){let t=e.places??[],n=t.find(({id:e})=>e===Ed)??t.find(({signedIn:e})=>e)??t[0];if(!n)return{body:[L(`p`,{},B(`There is no other server to send it to.`))],foot:[_(B(`Close`),r)]};let a={server:n.server,n:c};return{body:[d?.is===`newer-here`&&te(``,`info`,null,ne),L(`div`,{class:`rows clip`,role:`radiogroup`,"aria-label":B(`Account`)},...t.map(({id:e,server:t,account:r,signedIn:i})=>L(`label`,{class:`row choice`},L(`input`,{type:`radio`,name:`place`,value:e,checked:e===n.id,change:()=>{Ed=e,o(),document.querySelector(`.move input[name=place]:checked`)?.focus()}}),L(`div`,{class:`main wrap`},L(`b`,{},t),L(`small`,{},i?r:B(`{account} · Signed out`,{account:r})))))),L(`dl`,{},v(`lock`,B(`It is private there`),B(`Only you and the administrators of {server} can open it until you share it.`,a)),v(`server`,B(c===1?`Its version goes to {server}`:`All {n} versions go to {server}`,a),B(`The title, description and tags go only this first time.`)),v(`monitor`,B(`These stay on {here}`,p),B(`Comments, sharing, shared data, connections and the official mark.`)))],foot:[t.some(({id:e,server:t})=>e!==n.id&&t===n.server)&&L(`small`,{},n.account),_(B(`Cancel`),r),n.signedIn?g(B(`Send to {server}`,a),()=>m(n.id)):g(B(`Sign in to {server}`,a),()=>i(n.id))]}}function ie(){return{body:[d?.is===`stopped`&&te(``,`info`,null,B(`Stopped. Nothing was changed.`)),L(`dl`,{},v(`monitor`,B(`Only the newest version comes`),B(`With its title, description and tags. You can then open it without internet. A Word, Excel or PowerPoint file opens in another program.`)),v(`server`,B(`These stay on {server}`,p),B(`Older versions, comments, sharing, shared data, connections and the official mark.`)))],foot:[_(B(`Cancel`),r),z(B(`Get to {here}`,p),`btn primary`,()=>m(),{...h(B(`Get to {here}`,p)),"data-first":!0})]}}function ae(){let{n:t=1,total:r=1}=e,i=e.move===`take`?t<2?B(`Saving your version`):B(`Getting the version of {server}`,p):e.move===`get`||e.move===`first-get`?B(`Getting the newest version`):r>1?B(`Sending version {n} of {total}`,{n:t,total:r}):B(`Sending the newest version`);return{body:[L(`div`,{class:`going`},L(`p`,{role:`status`},i),L(`progress`,{"aria-label":i,max:String(r),value:r>1&&e.move!==`take`&&String(t-.5)})),L(`p`,{class:`lead`},B(`You can close this message. The transfer goes on while Reslope is open.`),r>1&&e.move!==`take`&&` `+B(`If you stop, the versions already on {server} stay there.`,p))],foot:[_(B(`Stop`),()=>n(`stop`))]}}function oe(o){let c=(e,t,...n)=>({body:[te(`bad`,`circle-alert`,e,t)],foot:n}),u=e.move===`first-get`,d=u||e.move===`get`||e.move===`take`,h=(e.move===`take`?B(`Your artifact was not changed.`):B(`Nothing was changed on {here}.`,p))+` `,v=t=>e.press?.seen===void 0?g(t,()=>m()):g(B(`Choose again`),()=>n(`compare`)),ee=s?v(B(`Try again`)):g(B(`Try again`),()=>n(`compare`)),ne=B(`The artifact is not on {here} yet.`,p)+` `,re=v(B(d?`Get again`:`Send again`)),ie=`skip`in o?o.skip:void 0,ae=`version`in o?o.version??1:1,oe=ie===`newest`?` `+B(`Make a smaller version. Then you can skip this one.`):ie?` `+B(`You can skip version {n}. It stays on {here}, and the newest version on {server} will still be complete.`,{n:ae,server:l,here:f}):``,se=typeof ie==`object`?g(B(`Skip version {n}`,{n:ae}),()=>n(`skip`,e.press?.place,e.press?.state,ie.id)):null;switch(o.is){case`refused`:{let{version:e=1,reason:t,first:i}=o;if(d)return c(B(u?`{here} did not take the artifact`:`{here} did not take the new version`,p),h+B(`{here} says: “{reason}”`,{here:f,reason:t}),_(B(`Close`),r),re);if(i&&e===1&&!o.nothing)return c(B(`{server} did not take version {n}`,{server:l,n:e}),B(`{server} says: “{reason}”`,{server:l,reason:t})+` `+B(`We could not confirm what arrived on {server}.`,p),_(B(`Close`),r),g(B(`Check again`),()=>n(`compare`)));let a=i?e>2?B(`Versions 1 to {n} are there.`,{n:e-1}):B(e===2?`Version 1 is there.`:`Nothing was sent.`):o.nothing?B(`Nothing was sent.`):B(`The versions that were sent before it are there.`);return c(B(`{server} did not take version {n}`,{server:l,n:e}),a+` `+B(`{server} says: “{reason}”`,{server:l,reason:t})+oe,_(B(`Close`),r),...se?[se]:[re])}case`too-large`:{let e=e=>B(`{size} MB`,{size:(e/1e6).toFixed(1).replace(`.0`,``)});return u?c(B(`“{name}” is too large to get`,{name:o.name}),h+B(`It has {size}, and an Office file can have at most {limit} the first time.`,{size:e(o.size),limit:e(o.limit)}),_(B(`Close`),r)):d?c(B(`“{name}” is too large for a copy`,{name:o.name}),B(`It has {size}, and an Office file can have at most {limit} the first time. So your version cannot be saved, and nothing was changed.`,{size:e(o.size),limit:e(o.limit)}),_(B(`Close`),r),re):c(B(`“{name}” is too large to send`,{name:o.name}),B(`It has {size}, and an Office file can have at most {limit} the first time. Nothing was sent.`,{size:e(o.size),limit:e(o.limit)})+oe,_(B(`Close`),r),...se?[se]:[])}case`library`:return c(B(`The library on {here} did not answer`,p),B(`Try again. If it happens again, restart the library in Settings.`),_(B(`Open Settings`),a),g(B(`Try again`),()=>n(`compare`)));case`file`:return c(B(`Get and Send do not work now`),B(`Reslope cannot read the file that remembers what is on which server. Your artifacts are safe. Put the file “{file}” back from a backup, then try again.`,{file:`links.json`}),_(B(t?`Show in Finder`:`Show in folder`),()=>n(`file`)),g(B(`Try again`),()=>n(`compare`)));case`gone`:return c(B(`You cannot open it on {server} any more`,p),B(`It was deleted there, or you lost access to it. Ask its owner to share it with you, then get it again.`),g(B(`Close`),r));case`away`:return o.why===`signed-out`?c(B(`You are signed out of {server}`,p),ne+B(`Sign in, then get it again.`),_(B(`Close`),r),g(B(`Sign in to {server}`,p),()=>i(e.place))):o.why===`busy`?c(B(`{server} is busy`,p),ne+B(`Wait a minute, then try again.`),_(B(`Close`),r),ee):c(B(`{server} did not answer`,p),ne+B(`Check your internet connection, then try again.`),_(B(`Close`),r),ee);case`other-account`:return o.account?c(B(`It is linked to another account on {server}`,p),B(`It is already on {here}, for {account}. Get and send its versions with that account.`,{here:f,account:o.account}),_(B(`Close`),r),g(B(`Use {account}`,{account:o.account}),()=>n(`pick`))):c(B(`It is linked to another account on {server}`,p),B(`It is already on {here}, for an account that is not in this app.`,p),_(B(`Close`),r),g(B(`Open on {here}`,p),()=>n(`here`)));case`other-gets`:return c(B(`Another account gets it now`),B(`{account} is getting it now. Wait until it is on {here}.`,{here:f,account:o.account??B(`Another account`)}),g(B(`Close`),r));case`linked-elsewhere`:return c(B(`Its copy on {here} is linked to another artifact`,p),B(`Nothing was replaced. Getting it again makes a new copy.`),_(B(`Close`),r),re);case`unsure`:return c(B(`Could not confirm it`),B(`{here} did not say whether it has the new version. Trying again writes nothing twice.`,p),_(B(`Close`),r),v(B(`Try again`)));default:return d?c(B(`The answer from {server} was cut off`,p),h+B(`Try again.`),_(B(`Close`),r),v(B(`Try again`))):c(B(`The Send did not finish`),B(`{here} and {server} may not have the same versions now. Compare them, then send the rest.`,p),_(B(`Close`),r),g(B(`Compare`),()=>n(`compare`)))}}function se(){let{link:t={there:!1},comparing:r,here:a,there:o,more:s,account:c,place:u}=e,{state:h,notSent:re=0,maySend:ie,notChecked:ae,checkedAt:oe}=t,se=e.onServer?_(B(`Open on {here}`,p),()=>n(`here`)):u&&t.there?_(B(`Open on {server}`,p),()=>n(`open`)):null,y={n:re,server:l,here:f},b=``,x=null,S=null,C=null,ce=``;if(ae){let e=h&&t.there?` `+B(`This is what was known last.`):``;b=B(ae===`offline`?`{server} did not answer.`:ae===`busy`?`{server} is busy. Wait a minute, then try again.`:`You are signed out of {server}.`,p)+e,x=ae===`signed-out`?g(B(`Sign in to {server}`,p),()=>i(u)):t.there?g(B(`Check again`),()=>n(`compare`)):g(B(`Try again`),()=>m())}else if(h===void 0)b=B(`The first transfer stopped early. Select Send to resume.`),x=g(B(`Send`),()=>m());else if(h===`not-sent`&&!t.there)b=B(`Not sent to {server} yet.`,p),x=g(B(`Send to {server}`,p),()=>m());else if(h===`same`)b=B(`Both have the same newest version.`),S=se;else if(h===`not-sent`)b=B(re===1?`1 version from {here} is not on {server} yet.`:`{n} versions from {here} are not on {server} yet.`,y),S=se,ie?x=g(re===1?B(`Send 1 version`):B(`Send {n} versions`,y),()=>m()):ce=B(`You can open it on {server}, but not change it there. So you can get versions, but not send them.`,p);else if(h===`gone-there`)b=B(`It was deleted on {server}, or you lost access to it. Your artifact on {here} is not affected.`,p),C=L(`div`,{class:`rows`},ee(B(`Send it again as a new artifact`),B(`It gets a new link on {server}. It is private there.`,p),_(B(`Send as new artifact`),()=>m())),ee(B(`Disconnect it from {server}`,p),B(`It stays on {here}. Reslope no longer looks for it on {server}.`,p),_(B(`Disconnect`),()=>n(`split`))));else if(h===`newer-there`)b=B(`{server} has a newer version. Only the newest one comes. Older ones stay on {server}.`,p),S=se,x=g(B(`Get newest version`),()=>m());else{let t=h===`both-changed`,i=!!e.press,s=e=>e?xd(e)+`. `:``;b=B(t?`It was changed on {here} and on {server}.`:`The version that both had is no longer on {here}. So Reslope cannot tell what is new here.`,p)+(i&&ie?` `+B(`Which one do you want as the newest on both?`):``),S=se,!i&&!r&&(x=g(B(`Check again`),()=>n(`compare`))),ie||(ce=B(`You can open it on {server}, but not change it there.`,p)),i&&(C=L(`div`,{class:`rows`},ie&&ee(B(`Your version from {here}`,p),s(a)+(t?re===1?B(`Your new version goes to {server}.`,p):B(`Your {n} new versions go to {server}.`,y):B(`Only your newest version goes to {server}.`,p))+` `+B(`The version there stays in its list of versions.`),_(B(`Keep mine`),()=>m(void 0,`keep`))),ee(B(`The version from {server}`,p),s(o)+B(`It comes to {here}. Yours is saved first, as a separate private artifact on {here}.`,p),_(B(`Take theirs`),()=>m(void 0,`take`)))))}let le=d?.is===`stopped`&&e.move!==`get`&&e.press?.seen===void 0?{n:d.n,total:d.total,server:l,first:d.first&&d.n>0}:void 0,ue=le&&{n:le.n,total:le.total,server:l},de=le&&ue?le.n?(le.first?B(`Stopped. {n} of {total} versions are on {server}.`,ue):B(`Stopped. {n} of {total} versions were sent.`,ue))+` `+B(`The next Send goes on from there.`):B(`Stopped.`):``,fe=d?.is===`taken`&&d.title,pe=d?.is===`got`?B(`The newest version is on {here}.`,p):d?.is===`taken`?B(`{here} now has the version of {server}.`,p)+(fe?` `+B(`Your version is saved as “{title}”, a separate private artifact on {here}.`,{title:fe,here:f}):``):``,me=de||(d?.is===`stopped`?e.move===`take`?B(`Stopped. Your artifact was not changed.`):B(`Stopped. Nothing was changed.`):d?.is===`changed-here`?B(`It was changed on {here} before the new version could come. Nothing was replaced.`,p):d?.is===`moved-on`?d.sent?B(`{server} got another version. Look at it and choose again.`,p):B(`{server} got another version while you were choosing. Nothing was changed. Look at it and choose again.`,p):d?.is===`newer-here`?ne:d?.is===`back`?B(`It is on {server} again. People who can open it there will see what you send.`,p):``);return{body:[me&&te(``,`info`,null,me),pe&&te(`good`,`circle-check`,null,pe,fe&&z(B(`Open your version`),`link`,()=>n(`mine`))),!(pe&&h===`same`)&&!(de&&h===`not-sent`&&!ae)&&L(`p`,{},b),ce&&L(`p`,{class:`lead`},ce),!C&&L(`dl`,{},a&&v(`monitor`,f,xd(a)),v(`server`,l,le?.first&&ue?le.n===1?B(`Has the first version`):B(`Has the first {n} versions`,ue):o?xd(o):!t.there&&h===`not-sent`&&!ae?B(`Nothing is there yet`):B(r?`Asking…`:`Not known now`),c)),C,s&&z(B(`Send to another server`),`link`,()=>n(`pick`))],foot:[L(`small`,{},r?B(`Comparing…`):oe?Sd(oe):``),S,x]}}let{body:y,foot:b}=u===`loading`?{body:[L(`p`,{class:`lead`,role:`status`},B(`One moment…`))],foot:[]}:u===`choose`?re():u===`get`?ie():u===`run`?ae():u===`links`?{body:[L(`p`,{},B(`It is on more than one server. Which one do you mean?`)),L(`div`,{class:`rows clip`},...(e.links??[]).map(({server:e,state:t,account:r},i,a)=>L(`button`,{type:`button`,class:`pick`,click:()=>n(`pick`,String(i))},L(`span`,{},L(`b`,{},e),r&&a.some((t,n)=>n!==i&&t.server===e)&&L(`small`,{},r),L(`small`,{},t?Td[t](e):B(`Not finished`))),R(`chevron-right`)))),e.more&&z(B(`Send to another server`),`link`,()=>n(`pick`))],foot:[_(B(`Close`),r)]}:u===`problem`&&d?oe(d):se(),x=s?u===`choose`?B(`Send “{title}” to a server`,p):e.move===`first-get`?B(`Get “{title}” to {here}`,p):B(l?`“{title}” on {server}`:`“{title}”`,p):B(`Get and Send`);return L(`div`,{class:`scrim move top`,click:e=>{e.target===e.currentTarget&&r()}},L(`div`,{class:`dialog`,role:`dialog`,"aria-labelledby":`moves`},L(`header`,{},L(`h2`,{id:`moves`,...u===`loading`&&{tabindex:`-1`,"data-first":!0}},x),z(R(`x`),`btn ghost icon`,r,{"aria-label":B(`Close`),"data-first":u!==`get`})),L(`div`,{class:`body`},...y),b.some(Boolean)&&L(`footer`,{},...b)))}var B,wd,Td,Ed,Dd=t((()=>{fd(),bd(),B=dd(`en`),wd=e=>new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}),Td={same:()=>B(`Same on both`),"not-sent":()=>B(`Changes not sent`),"newer-there":e=>B(`Newer on {server}`,{server:e}),"both-changed":()=>B(`Changed on both`),"unknown-here":()=>B(`Changed on both`),"gone-there":e=>B(`Not found on {server}`,{server:e})},Ed=``}));function Od(e,t){let n=(e,t)=>{let n=0;for(;n<e.length&&e[n]===t[n];)n++;return n},r=e=>[...e].reverse().join(``);return Math.max(...t.map(t=>n(r(e),r(t))))<Math.max(...t.map(t=>n(e,t)))}function kd(e){let[t,n,r]=e.map(e=>e/255).map(e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4);return .2126*t+.7152*n+.0722*r}function Ad(e,t){let[n,r]=[kd(e),kd(t)].sort((e,t)=>e-t);return(r+.05)/(n+.05)}function jd(e){let t=Pd(e),[n,r]=Ad(t,Md)>=Ad(t,Nd)?[Md,Nd]:[Nd,Md],i=e=>{let i=Id(t,n,e);return Ad(i,n)>=4.5?i:Id(t,r,e)},a=i(.08),o=i(.14),s=[.3,.2,.1,0].map(e=>Id(n,t,e)).find(e=>[t,a,o].every(t=>Ad(t,e)>=4.5))??n;return{back:e,text:Fd(n),quiet:Fd(s),line:Fd(Id(t,n,.14)),hover:Fd(a),press:Fd(o)}}var Md,Nd,Pd,Fd,Id,Ld,Rd=t((()=>{Md=[0,0,0],Nd=[255,255,255],Pd=e=>[1,3,5].map(t=>parseInt(e.slice(t,t+2),16)),Fd=e=>`#`+e.map(e=>e.toString(16).padStart(2,`0`)).join(``),Id=(e,t,n)=>e.map((e,r)=>Math.round(e+(t[r]-e)*n)),Ld=e=>e?`color-mix(in oklab, var(--card) 90%, ${e})`:`var(--card)`})),zd=n({});function Bd(e){clearTimeout(qf),Kf=e,e&&(qf=setTimeout(()=>{Kf=``,Vd()},4e3)),K===`add`?Vd():H(),e&&document.activeElement?.scrollIntoView?.({block:`nearest`})}function Vd(){document.querySelector(`.toast`)?.remove(),Kf&&Jp.before(Jf())}function Hd(e){return e.number<G.number?!1:(G=e,Xf&&(G.move=void 0),!0)}function V(e,t=null,n=!1){Yf++,Jd(),e!==`sign-in`&&(J=t,W.stopSignIn()),K=e,np=n,Vf=!1,Hf=Uf=null,q={address:e===`add`&&t?t.server:``},Kf=``,H(),document.querySelector(`[data-first]`)?.focus()}async function Ud(e,t,n=!1){let r=++Yf;q={...q,checking:!0},t&&(q.starting={look:t.look,step:`starting`,name:t.name,address:t.address,expected:n?void 0:t.account,another:n,isNew:!1},K=`sign-in`,Vf=!1),H();let i=await e().then(()=>!0,()=>!1);return await Zf(),r!==Yf||((i||t)&&V(G.signingIn?`sign-in`:null),i)}async function Wd(){let e=++Yf;q={...q,checking:!0},Kf=``,H();let t=await W.retry();await Zf(),e===Yf&&(q={address:``},Bd(t||G.trouble!==`down`?``:G.status?U(`{name} still answers with error {status}`,{name:Y()?.name??``,status:G.status}):U(`{name} still can’t be reached`,{name:Y()?.name??``})),document.activeElement===document.body&&Kp())}function Gd(e){V(null),W.open(e)}async function Kd(){let e=Yf;if(await Zf(),e!==Yf)return;let t=Y();t?.shared?qd(!0):t&&Ud(()=>W.addAccount(t.id),t,!0)}function qd(e){e&&(Jd(),ep()&&(J=null),G.reader?.said?.open===`more`&&vf(`more`,!1)),Vf=e,H(),(e&&document.querySelector(`.menu [aria-checked=true]`)||(e?document.querySelector(`.menu button`):rp()))?.focus()}function Jd(){G.move&&(G.move=void 0,Xf++,W.move(`close`,``,``,``,``).catch(()=>{}).then(()=>W.state()).finally(()=>{Xf--}).then(Bf,()=>{}))}function Yd(e){if(tp()){if(J?.server!==e.server)return Bd(U(`The link was not opened. Finish here, then open it again.`));J={...e,accounts:J.accounts}}else if(V(e.accounts.length?null:`add`,e.accounts.length===1?null:e),e.accounts.length===1)return void W.openLink(e.address,e.accounts[0]);Gf=Date.now()+1e3,Xd(document),setTimeout(()=>Xd(document),1010),K&&W.openLink(e.address,``)}function Xd(e){for(let t of e.querySelectorAll(`[data-early]`))Date.now()<Gf?t.setAttribute(`aria-disabled`,`true`):t.removeAttribute(`aria-disabled`)}function Zd(e){let t=G.servers.find(({id:t})=>t===e);if(!t)return V(`add`);Jd(),Ud(()=>W.signIn(t.id),t)}async function Qd(e,t){let n=++Yf;q={...q,address:e,checking:!0},H();let r=e.trim()?await W.check(e,t).catch(()=>({problem:`invalid`,address:e})):{problem:`empty`,address:e};if(n!==Yf)return;if(`problem`in r){let{problem:t,address:n,release:i,status:a,retryAfter:o}=r;q={address:e,problem:t,shown:n,release:i,status:a,busyUntil:o&&Date.now()+o*1e3}}else if(await Ud(W.add))return;else q={address:e,problem:`unsaved`};H();let i=document.querySelector(q.problem===`insecure`?`#allow`:`#address`);i.focus(),document.querySelector(`.acts`).scrollIntoView({block:`nearest`}),i.id===`address`&&i.setSelectionRange(i.value.length,i.value.length)}function $d(e){let{status:t,shown:n=``}=q,[r,i,a]=t?[`circle-alert`,fp(n,t),pp]:up[e];return L(`div`,{class:e===`insecure`?`msg warn`:`msg bad`,role:`alert`,id:`wrong`},R(r),L(`div`,{},L(`b`,{},e===`old`?ap(q.release):U(i,{address:n})),e===`busy`?L(`span`,{"data-left":!0,"aria-live":`off`},hp()):L(`span`,{},e===`insecure`?dp():a)))}function ef(){let{address:e,problem:t,checking:n}=q,r=t===`insecure`,i=L(`input`,{id:`address`,value:e,placeholder:`team.example.test`,autocomplete:`off`,spellcheck:`false`,readonly:n||!!J?.shortcut,"aria-invalid":t&&`true`,"aria-describedby":t&&`wrong`,"data-first":!J,input:()=>l()}),a=L(`input`,{id:`allow`,type:`checkbox`,change:()=>{o.disabled=!a.checked}}),o=L(`button`,{class:`btn primary`,disabled:r||n||t===`busy`&&!!nf(),"data-wait":t===`busy`,"data-early":!!J},n&&R(`loader-circle`,16,`spin`),U(n?`Checking…`:t&&!r?`Try again`:`Continue`)),s=t&&!n&&$d(t),c=r&&!n&&L(`label`,{class:`check`},a,U(`Connect without encryption to this server`));function l(){q={address:i.value};for(let e of[s,c])e&&e.remove();for(let e of[`aria-invalid`,`aria-describedby`])i.removeAttribute(e);o.removeAttribute(`data-wait`),o.disabled=!1,o.textContent=U(`Continue`)}return X(L(`h1`,{...J&&mp},U(`Add a server`)),L(`p`,{},J?.shortcut?U(`Reconnect the original account on {address} to open this shortcut. Continue only if you know this server.`,{address:J.server}):J?U(`A link in your browser leads to {address}. Continue only if you know this server.`,{address:J.server}):(np?U(`To send an artifact, add a server first.`)+` `:``)+U(`Enter the address you use for Reslope in the browser.`)),L(`form`,{class:`card`,submit:t=>{t.preventDefault(),J&&Date.now()<Gf||n||Qd(i.value,r&&a.checked&&i.value===e)}},L(`div`,{class:`field`},L(`label`,{for:`address`},U(`Server address`)),i),s,c,L(`div`,{class:`acts`},o,z(U(`Cancel`),`btn ghost`,()=>V(null)))))}function tf(e,{name:t,address:n,account:r=``,expected:i,release:a,status:o,isNew:s,there:c}){let l=(e,t,n,r)=>[Z(e,t),L(`h1`,{},n),L(`p`,{},r)],u=s?` `+U(`Nothing was added.`):``;switch(e){case`declined`:case`expired`:return l(`circle-x`,`danger`,U(`Sign-in wasn’t approved`),U(`{address} said the request was declined or timed out.`,{address:n})+u);case`timed-out`:return l(`circle-x`,`danger`,U(`Sign-in took too long`),U(`Your browser didn’t come back within ten minutes.`)+u);case`wrong-account`:return l(`user-round-check`,`warn`,U(`You signed in as {account}`,{account:r}),J?.shortcut?U(`Use the account that created this shortcut. Choose Switch account in your browser and sign in again.`):U(`This sign-in is for {expected} on {name}. In the browser, choose Switch account and sign in as that one.`,{name:t,expected:i??``}));case`already-signed-in`:return c?.ended?l(`key-round`,`warn`,U(`Your sign-in as {account} has ended`,{account:r}),U(`This account on {name} is already in the app. Sign in to it again, or choose another one in the browser.`,{name:t})):l(`user-round-check`,`warn`,U(`You’re already signed in as {account}`,{account:r}),U(`This account on {name} is already in the app. In the browser, choose Switch account and sign in as the other one.`,{name:t}));case`offline`:return o?l(`circle-alert`,`warn`,fp(n,o),pp):l(`cloud-off`,`warn`,U(`No answer from {address}`,{address:n}),U(`Check the address and your connection. Some servers can only be reached on a company network or VPN.`));case`busy`:return l(`circle-alert`,`warn`,U(`{name} is busy`,{name:t}),hp());case`too-old`:return l(`circle-arrow-up`,`warn`,ap(a),op);case`too-new`:return l(`circle-arrow-up`,`warn`,sp,cp);case`unsaved`:return l(lp[0],`warn`,lp[1],lp[2]);case`storage`:return l(`key-round`,`warn`,U(`Your sign-in can’t be kept safely`),G.mac?U(`The app keeps it only in the system’s keychain, and the keychain can’t be used right now.`):U(`The app keeps it only in a password store. Unlock yours, or set up GNOME Keyring or KWallet. Then try again.`));case`off`:return l(`circle-alert`,`warn`,U(`Sign-in isn’t set up on this server`),U(`Ask the person who runs the server to set up sign-in.`))}}function nf(){let e=Math.ceil((((K===`add`?q:G).busyUntil??0)-Date.now())/1e3),t=Math.ceil(e/60);return e>=3600?U(`{hours} h`,{hours:Math.floor(t/60)})+(t%60?` `+U(`{minutes} min`,{minutes:t%60}):``):e>0?`${Math.floor(e/60)}:${String(e%60).padStart(2,`0`)}`:``}function rf(){let e=document.querySelector(`[data-wait]`);e&&((document.querySelector(`[data-left]`)??document.querySelector(`.card > p`)).textContent=hp(),e.disabled=!!nf()||!!q.checking)}function af(){let e=Qf();return e?e.look??G.servers.find(t=>t.address===e.address)?.look:Y()?.look}function of(){let e=af(),t=e&&Object.keys(e).length?bf(e):Z(`globe`),n=z(U(`Cancel`),`btn ghost`,()=>V(null)),r=Qf();if(!r){let{name:e=``,address:r=``}=Y()??{};return X(t,L(`h1`,{},U(`Sign in to {name}`,{name:e})),L(`p`,{},U(`Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.`,{address:r})),L(`div`,{class:`acts`},yp(),n))}let{step:i,name:a,address:o,expected:s,account:c=``,release:l,another:u,there:d}=r;if(i===`starting`||i===`waiting`){let e=i===`waiting`;return X(t,L(`h1`,{...!e&&mp},u?U(`Add another account on {name}`,{name:a}):U(e?`Finish signing in with your browser`:`Preparing sign-in`)),L(`p`,{},J?.shortcut?U(`Sign in with the account that created this shortcut. Reslope will check your access before opening it.`):u?U(`Sign in as the other account in your browser and approve full access for Reslope. Then you return here.`):s?U(`Sign in to {name} as {expected} and approve full access for Reslope. Then you return here.`,{name:a,expected:s}):U(e?`We opened {address} in your browser. Sign in there and approve full access for Reslope. Then you return here.`:`Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.`,{address:o})),L(`div`,{class:`msg`,role:`status`},R(`loader-circle`,16,`spin`),L(`span`,{},e?U(`Waiting for your browser…`):U(`Waiting for {address}…`,{address:o}))),L(`div`,{class:`acts`},z(U(`Open the browser again`),`btn`,()=>void W.openBrowser(),{"data-first":e,disabled:!e}),!s&&z(U(`Copy link`),`btn ghost`,()=>void W.copyAddress().then(e=>Bd(U(e?`Copied`:`This link no longer works. Start the sign-in again.`))),{disabled:!e}),n))}if(i===`finishing`)return X(t,L(`h1`,mp,U(`Finishing your sign-in`)),L(`p`,{},U(`You’re back from your browser. Opening your account on {name}.`,{name:a})),L(`div`,{class:`msg`,role:`status`},R(`loader-circle`,16,`spin`),L(`span`,{},U(`Waiting for {address}…`,{address:o}))),L(`div`,{class:`acts`},n));if(i===`done`)return X(Z(`check`,`good`),L(`h1`,{},U(`Signed in to {name}`,{name:a})),L(`div`,{class:`rows`},L(`div`,{class:`row`},L(`i`,{class:`who`,"aria-hidden":`true`},[...c][0]?.toUpperCase()),L(`div`,{class:`main wrap`},L(`b`,{},...Gp(c)),L(`small`,{},l?`${o} · Reslope ${l}`:o)))),L(`div`,{class:`acts`},z(U(`Open {name}`,{name:a}),`btn primary`,()=>V(null),{"data-first":!0})));if(i===`already-signed-in`){let e=(e,t)=>z(U(`Try another account`),e,()=>void W.signInAgain(),{"data-first":t});return X(...tf(i,r),L(`div`,{class:`acts`},...d?.ended?[z(U(`Sign in again`),`btn primary`,()=>void Ud(()=>W.signIn(d.id),G.servers.find(({id:e})=>e===d.id)),{"data-first":!0}),e(`btn`,!1)]:[e(`btn primary`,!0),d&&z(U(`Open {name}`,{name:a}),`btn`,()=>Gd(d.id))]))}let f=![`too-old`,`too-new`,`off`].includes(i);return X(...tf(i,r),L(`div`,{class:`acts`},f&&gp(i,()=>void W.signInAgain()),f?n:z(U(`Back`),`btn`,()=>V(null),{"data-first":!0})))}function sf(e,t){Hf={id:t,what:e},H(),document.querySelector(`.dialog button`)?.focus()}function cf(e){tp()||sf(`sign-out`,e)}function lf(e){let{id:t=``,name:n=``,account:r=``,here:i}=Y()??{};return i?X(Z(`key-round`,`warn`),L(`h1`,{},U(`Sign in to your library again`)),L(`p`,{},U(`The library doesn’t know this app any more. Signing in starts the library again, and your page stays as it is.`)),L(`div`,{class:`acts`},vp(U(`Sign in`),()=>void Wd()))):X(...e?[Z(`key-round`,`warn`),L(`h1`,{},U(`Sign in to {name} again`,{name:n})),L(`p`,{},U(`Your session as {account} has expired. The account stays in the menu, and your settings are kept.`,{account:r}))]:[Z(`log-out`),L(`h1`,{},U(`Signed out of {name}`,{name:n})),L(`p`,{},U(`{account} stays in the menu. The artifacts stay on the server.`,{account:r}))],L(`div`,{class:`acts`},yp(),z(U(`Remove`),`btn ghost`,()=>sf(`remove`,t))))}async function uf(e=!1){Sp=await W.library(),Cp=Sp?.login===`off`&&(Cp||e),K!==`add`&&H()}function df({id:e,name:t}){let n=G.here??{is:`off`},[r,i]=n.is===`running`?[U(`The library is running`),U(`Since {time}`,{time:Np(n.since)})]:n.is===`starting`?n.slow===`stop`?jp:[U(`The library is starting…`),n.slow?Ap:U(`This usually takes a few seconds.`)]:n.is===`stopped`?[Op(n.reason)?U(`The library stopped at {time}`,{time:Np(n.at)}):U(`The library is not running`),_d[n.reason]]:Sp?.folder?[U(`The library is not running`),U(`It starts when you open it.`)]:[U(`No library yet`),U(`Open it to set it up.`)],a=(e,t,n,...r)=>L(`div`,{class:`row`,"data-id":e},L(`div`,{class:`main wrap whole`},L(`b`,{},t),L(`small`,{},n)),...r),{login:o,folder:s,used:c,free:l}=Sp??{},u=[c!==void 0&&U(`{size} used`,{size:c<1e6?U(`Less than 1 MB`):wp(c)}),l!==void 0&&U(`{size} free on this disk`,{size:wp(l)})];return L(`section`,{},L(`div`,{class:`sec`},L(`div`,{},L(`h2`,{},t),L(`p`,{},U(`Your library on this computer. It works without a server and without internet.`)))),L(`div`,{class:`rows`},a(e,L(`span`,{},L(`i`,{class:`light `+n.is,"aria-hidden":`true`}),r),i,(s||n.is===`stopped`)&&z(U(`Show log`),`btn sm`,()=>void W.showLog(),{"data-first":!0}),n.is===`off`?z(U(`Open`),`btn sm`,()=>Gd(e),{"aria-label":U(`Open {name}`,{name:t}),"data-first":!0}):z(U(`Restart`),n.is===`stopped`&&!kp(n.reason)?`btn sm primary`:`btn sm`,()=>void W.restart(),{disabled:n.is===`starting`&&n.slow!==`start`})),s&&a(`folder`,s,u.filter(Boolean).join(`, `),z(G.mac?U(`Show in Finder`):U(`Show in folder`),`btn sm`,()=>void W.showFolder())),G.mac&&a(`login`,U(`Open Reslope when you log in`),U(o===`approval`?`macOS asks for your approval first.`:Cp?`macOS has not allowed this. Look under Login Items in System Settings.`:`The library runs while Reslope runs. Closing the window keeps it running, quitting stops it.`),o===`approval`&&z(U(`Open System Settings`),`btn sm`,()=>void W.approveLogin()),L(`button`,{type:`button`,class:`sw`,role:`switch`,"aria-checked":String(!!o&&o!==`off`),"aria-label":U(`Open Reslope when you log in`),disabled:!o||o===`off`&&!s,click:()=>void W.openAtLogin(o===`off`).then(()=>uf(o===`off`))}))),s&&L(`p`,{class:`note`},U(`Include the data folder in your backups. Quit Reslope before you copy it by hand.`)))}async function ff(e,t){if(Ep)return;Ep=e,H();let n=pd[e],r=await(t?W.connectAgent(e):W.disconnectAgent(e)).then(()=>!0,()=>!1);Ep=null,await uf(),r?t&&document.activeElement===document.body&&document.querySelector(`#copy`)?.focus():Bd(U(t?`{name} could not be connected. Check that the library is running, then try again.`:`{name} is still connected, because the library did not answer. Try again when it is running.`,{name:n}))}function pf(e){let t=G.here?.is===`running`,n=e.find(({agent:e})=>e===Tp),r=pd[Tp],i={claude:U(`Run this in a terminal.`),codex:U(`Run this in a terminal.`),cursor:U(`Add this to ~/.cursor/mcp.json.`)}[Tp];return L(`section`,{},L(`div`,{class:`sec`},L(`div`,{},L(`h2`,{},U(`Connect an agent`)),L(`p`,{},G.mac?U(`A connected agent has full access to your library on this Mac. It can read, change and delete everything in it.`):U(`A connected agent has full access to your library on this computer. It can read, change and delete everything in it.`)))),e.length>0&&L(`div`,{class:`rows`},...e.map(({agent:e,since:t,used:n})=>L(`div`,{class:`row`,"data-id":`agent-`+e},L(`div`,{class:`main wrap whole`},L(`b`,{},pd[e]),L(`small`,{},t===void 0?U(`Connected`):[U(`Connected {time}`,{time:Np(t)}),n===void 0?U(`never used`):U(`last used {time}`,{time:Np(n)})].join(`, `))),z(Dp(U(`Disconnect`),Ep===e),`btn sm`,()=>void ff(e,!1),{"aria-disabled":Ep&&`true`,"aria-label":U(`Disconnect {name}`,{name:pd[e]})})))),L(`div`,{class:`seg`,role:`group`,"aria-label":U(`Agent`)},...md.map(e=>z(pd[e],``,()=>{Tp=e,H()},{"aria-pressed":String(e===Tp)}))),...n?[L(`p`,{class:`note`},i),L(`div`,{class:`code`},L(`pre`,{},n.text),z(R(`copy`),`btn ghost icon`,()=>void W.copyForAgent(Tp).then(()=>Bd(U(`Copied`))),{id:`copy`,"aria-label":U(`Copy`)})),L(`div`,{class:`msg`},R(`info`),L(`div`,{},L(`b`,{},U(`Reslope has to be running`)),L(`span`,{},G.mac?U(`The window can be closed. If you move the app to another folder, copy this again.`):U(`Keep Reslope open. You can minimize the window. If you move the app to another folder, copy this again.`))))]:[L(`div`,{class:`acts`},z(Dp(U(`Connect {name}`,{name:r}),Ep===Tp),`btn`,()=>void ff(Tp,!0),{"aria-disabled":Ep&&`true`,disabled:!t})),!t&&L(`p`,{class:`note`},U(`Open your library first.`))])}async function mf(){V(`servers`);let e=Yf;Sp?.agents||await uf();let t=document.querySelector(`.seg [aria-pressed=true]`);e===Yf&&t&&(t.focus({preventScroll:!0}),t.closest(`section`).scrollIntoView())}function hf(){let e=G.here;if(e?.is===`stopped`){let t=Mp(e.at),{reason:n,restarts:r,before:i}=e,a=z(U(`Show log`),`btn`,()=>void W.showLog());if(n===`no-room`||n===`no-copy`||n===`linked`)return X(Z(`copy`,`warn`),L(`h1`,{"data-say":!0},U(`Your library is not open yet`)),L(`p`,{"data-say":!0},_d[n]),L(`div`,{class:`msg`},R(`info`),L(`div`,{},L(`b`,{},U(`The copy is your way back`)),L(`span`,{},(n===`no-room`&&Sp?.free!==void 0?U(`This disk has {free} left.`,{free:wp(Sp.free)})+` `:``)+U(`Without a copy, you cannot go back to the version before if this one has a problem with your library.`)))),L(`div`,{class:`acts`},vp(U(`Try again`),()=>void Wd()),z(U(`Open without a copy`),`btn`,()=>void W.startWith(`no-copy`)),a));if(n===`put-back`)return X(Z(`rotate-ccw-clock`),L(`h1`,{"data-say":!0},U(`Your library is as before the update`)),L(`p`,{"data-say":!0},i?U(`To open it, install version {version} of the app again.`,{version:i}):U(`To open it, install the version from before the update again.`)),L(`div`,{class:`acts`},vp(U(`Get that version`),()=>void W.getVersionBefore()),z(U(`Try this version again`),`btn`,()=>void W.restart())));let o=Op(n)&&U(`The last of {count} restarts failed at {time}.`,{time:t,count:r}),s=_d[n];return X(Z(`triangle-alert`,`danger`),L(`h1`,{"data-say":!0},U(n===`disk-full`?`Your library stopped`:`Your library could not start`)),L(`p`,{"data-say":!0},[...n===`failed`?[o,s]:[s,o],Sp?.folder&&U(`Your library is still in the data folder.`)].filter(Boolean).join(` `)),L(`div`,{class:`acts`},vp(U(`Restart`),()=>void Wd(),!1,kp(n)?`btn`:void 0),a,Sp?.folder&&z(U(`Show data folder`),`btn ghost`,()=>void W.showFolder())),i!==void 0&&(n===`failed`||n===`newer`)&&L(`div`,{class:`msg`},R(`rotate-ccw-clock`),L(`div`,{},L(`b`,{},U(`You can go back to before the update`)),L(`span`,{},U(`The app has a copy of the database from then, and nothing you made is missing in it. The version from before the update can open it.`)),z(U(`Put the copy back`),`btn sm`,()=>void W.startWith(`put-back`)))),n===`disk-full`&&L(`div`,{class:`msg`},R(`info`),L(`div`,{},L(`b`,{},U(`Free some space before you restart`)),L(`span`,{},(Sp?.free===void 0?``:U(`This disk has {free} left.`,{free:wp(Sp.free)})+` `)+U(`Nothing can be saved in the library until it runs.`)))))}let{first:t=!1,step:n=`folder`,restart:r=0,slow:i}=e?.is===`starting`?e:{},a=z(U(`Show log`),`btn`,()=>void W.showLog());if(i===`stop`)return X(Z(`laptop`),L(`h1`,{"data-say":!0},jp[0]),L(`p`,{"data-say":!0},jp[1]),L(`div`,{class:`acts`},a));let o=[[`folder`,U(n===`folder`?t?`Creating the data folder`:`Looking for the data folder`:t?`Data folder created`:`Data folder found`)],...n===`copy`?[[`copy`,U(`Copying the database before the update`)]]:[],[`database`,U(t?`Creating the database`:`Starting the database`)],[`library`,U(`Opening the library`)]],s=o.findIndex(([e])=>e===n);return X(Z(`laptop`),L(`h1`,{},U(t?`Setting up your library`:r?`Restarting your library`:`Starting your library`)),t?L(`p`,{},G.mac?U(`Reslope keeps a library on this Mac. It works without a server and without internet.`):U(`Reslope keeps a library on this computer. It works without a server and without internet.`)):r?L(`p`,{},U(`It stopped by itself. This is restart {count} of 3.`,{count:r})):G.servers.length>1&&L(`p`,{},U(`Your servers are ready to use meanwhile.`)),L(`ul`,{class:`steps`},...o.map(([,e],t)=>L(`li`,{class:t<s?`ok`:t>s?`todo`:``,"aria-current":t===s&&`step`,"data-say":t===s},t<s?R(`check`):t>s?R(`circle`):R(`loader-circle`,16,`spin`),e))),i&&L(`p`,{"data-say":!0},Ap),i&&L(`div`,{class:`acts`},a,z(U(`Restart`),`btn`,()=>void W.restart())))}function gf(e){let{on:t,version:n}=e,r=e.is===`looking`||e.is===`loading`,i=e.is===`looking`?U(`Looking for a newer version…`):e.is===`newest`?U(`No newer version at {time}`,{time:Np(e.at)}):e.is===`silent`?U(`Could not look for a newer version at {time}`,{time:Np(e.at)}):e.is===`loading`?U(`Downloading version {version}. After the download, it is installed when you quit the app.`,{version:e.next}):e.is===`failed`?U(`Version {version} could not be downloaded.`,{version:e.next}):e.is===`ready`?U(`Version {version} is ready. It is installed when you quit the app.`,{version:e.next}):e.is===`found`?G.mac?U(`There is version {version}. To let the app update itself, move it to the Applications folder.`,{version:e.next}):U(`There is version {version}. Install it over this one.`,{version:e.next}):``,a=(e.is===`found`||e.is===`failed`)&&z(U(`Get version {version}`,{version:e.next}),`btn sm primary`,()=>void W.getUpdate(),{id:`update`}),o=e.is===`ready`?z(U(`Restart to update`),`btn sm primary`,()=>void W.getUpdate(),{id:`update`}):e.is!==`found`&&z(Dp(U(`Look now`),r),`btn sm`,()=>void W.lookForUpdate(),{"aria-disabled":r&&`true`});return L(`section`,{},L(`div`,{class:`sec`},L(`div`,{},L(`h2`,{},U(`Updates`)))),L(`div`,{class:`rows`},L(`div`,{class:`row`,"data-id":`version`},L(`div`,{class:`main wrap whole`},L(`b`,{},U(`Version {version}`,{version:n})),i&&L(`small`,{role:`status`},i)),o,a),L(`div`,{class:`row`,"data-id":`look`},L(`div`,{class:`main wrap whole`},L(`b`,{},U(`Look for updates`)),L(`small`,{},(G.mac?U(`At its start and once a day, the app asks GitHub for the newest version and downloads it.`):U(`At its start and once a day, the app asks GitHub for the newest version.`))+` `+U(`GitHub sees your internet address, but nothing about your servers.`))),L(`button`,{type:`button`,class:`sw`,role:`switch`,"aria-checked":String(t),"aria-label":U(`Look for updates`),click:()=>void W.lookByItself(!t)}))))}function _f(e){let[t]=e,{id:n,name:r,address:i}=t;return L(`section`,{},L(`div`,{class:`sec`},zp()&&Rp({...t,shared:!1}),L(`div`,{},L(`h3`,{},r),L(`p`,{},i)),L(`button`,{type:`button`,class:`btn sm`,"aria-label":U(`Add account on {address}`,{address:i}),click:()=>void Ud(()=>W.addAccount(n),t,!0)},R(`user-plus`),U(`Add account`))),L(`div`,{class:`rows`},...e.map(e=>{let{id:t,account:n,title:r,signedIn:i,saved:a}=e,o=i!==void 0,s=n??U(`No account`),c=o?i?U(`Signed in`):e.expired?U(`Session expired`):U(`Signed out`):a?``:U(`Until you quit`),l=(e,t,n,r)=>z(e,t+` sm`,r,{"aria-label":n});return L(`div`,{class:`row`,"data-id":t},L(`i`,{class:`who`,"aria-hidden":`true`},o?[...s][0].toUpperCase():R(`server`,14)),L(`div`,{class:`main wrap`},L(`b`,{},...Gp(s)),c&&L(`small`,{},c)),o&&!i?l(U(`Sign in`),`btn`,U(`Sign in to {name}`,{name:r}),()=>void Ud(()=>W.signIn(t),e)):l(U(`Open`),`btn`,U(`Open {name}`,{name:r}),()=>Gd(t)),i&&l(U(`Sign out`),`btn ghost`,U(`Sign out of {name}`,{name:r}),()=>sf(`sign-out`,t)),z(R(`trash`),`btn ghost icon`,()=>sf(`remove`,t),{"aria-label":U(`Remove {name}`,{name:r})}))})))}function vf(e,t,n=G.reader){n&&(e===`back`&&Jd(),W.readerAct(e,t,Math.round(document.querySelector(`.group`)?.getBoundingClientRect().left??0),n.at))}function yf({server:e,state:t=`same`,move:n,n:r,total:i=1}){if(r)return n===`first-get`||n===`get`||n===`take`?U(`Getting…`):i>1?U(`Sending {n} of {total}`,{n:r,total:i}):U(`Sending…`);let a={same:``,"not-sent":U(`Changes not sent`),"newer-there":U(`Newer on {server}`,{server:e}),"both-changed":U(`Changed on both`),"unknown-here":U(`Changed on both`),"gone-there":U(`Not found on {server}`,{server:e})}[t];return a&&L(`span`,{class:t!==`not-sent`&&t!==`newer-there`&&`alert`},a)}function bf({color:e=$u,mark:t}){let n=t??ed,r=L(`i`,{class:`who`,"aria-hidden":`true`,"data-mark":!0});r.style.setProperty(`--server-accent`,Mu(e));let i=yd(`svg`,{viewBox:`0 0 24 24`,width:`16`,height:`16`});for(let e of typeof n==`string`?[{path:n,color:`currentColor`}]:n)i.append(yd(`path`,{d:e.path,fill:e.color}));return r.append(i),r}function xf(){V(`servers`),document.querySelector(`#update`)?.focus()}function Sf(e){let t=G.servers,n=t.findIndex(({current:e})=>e),r=e=>t.at((n+e)%t.length),i=t.length<2;return L(`button`,{type:`button`,class:`tall`,id:`account`,disabled:i,"aria-hidden":i&&`true`,"aria-label":U(`Next account`),title:!i&&U(`Next account: {name}`,{name:r(1).title})+(t.length>2?`
`+U(`With Shift: {name}`,{name:r(-1).title}):``),click:e=>Gd(r(e.shiftKey?-1:1).id)},Rp(e))}function Cf(){let e=Y();if(!e&&G.trouble===`loading`)return L(`header`,{class:`strip`});if(K)return L(`header`,{class:`strip`},L(`button`,{type:`button`,class:`back`,click:()=>V(null)},R(`arrow-left`,14),L(`span`,{},e?e.here?U(`Back to the library`):U(`Back to {name}`,{name:e.name}):U(`Back`))));let t=e?G.servers.filter(({name:t,address:n})=>t===e.name&&n!==e.address).map(({address:e})=>e):[],n=e&&(t.length?L(`span`,{class:`twin`,"data-end":Od(e.address,t)},L(`bdi`,{},e.address)):!e.account&&e.address!==e.name&&L(`span`,{},e.address)),{reader:r}=G,i=!Bp();return L(`header`,{class:`strip`},(!r||G.sidebar)&&z([R(`panel-left`,18),!i&&L(`i`,{class:`marks`})],`tall`,()=>void W.toggleSidebar(),{id:`sidebar`,"aria-label":U(`Show or hide the sidebar`),title:Hp()}),r&&Ip(`back`,U(`Back`),[`chevron-left`]),...i?[e&&Sf(e),L(`button`,{type:`button`,class:`switch`,"aria-haspopup":`menu`,"aria-expanded":String(Vf),click:()=>qd(!Vf)},L(`b`,{},e?.name??U(`No server yet`)),n,e?.account&&e.account!==e.name&&L(`span`,{},e.account),L(`i`,{class:`marks`}),R(`ellipsis`,16))]:[],...r?[L(`bdi`,{class:`name`}),L(`span`,{class:`about`}),L(`i`,{class:`tab`}),L(`div`,{class:`group`,role:`group`,"aria-label":U(`Artifact actions`)},Ip(`comments`,U(`Comments`),[`message-circle`]),Ip(`share`,U(`Share`),[`share`],{"aria-haspopup":`dialog`}),Ip(`full`,U(`Full screen`),[`maximize-2`]),Ip(`more`,U(`More`),[`ellipsis`,`chevron-down`],{"aria-haspopup":`menu`}))]:[],!!Vp()&&i&&L(`button`,{type:`button`,class:`btn ghost sm`,id:`news`,title:U(`There is version {version}`,{version:Vp()}),click:xf},R(`circle-arrow-up`),U(`Update`)))}function wf({signedIn:e,expired:t,unread:n,here:r}){if(r&&G.here?.is===`stopped`)return[`alert`,U(`Stopped at {time}`,{time:Mp(G.here.at)})];if(r&&G.here?.is===`starting`)return[`busy`,U(`Starting`)];if(r&&G.here?.is===`off`)return[`off`,U(`Not running`)];if(e===!1)return[`alert`,U(t?`Session expired`:`Signed out`)];if(!n?.count)return null;let{count:i,more:a}=n;return[`unread`,i===1&&!a?U(`1 unread mention or reply`):U(`{count} unread mentions and replies`,{count:a?i+`+`:i})]}function Tf(){let e=G.mac?`⌘`:`Ctrl+`,t=(e,t,n,r)=>L(`button`,{type:`button`,role:`menuitem`,click:n},R(e),L(`span`,{},t),r&&L(`kbd`,{},r)),n=zp();return L(`div`,{class:`menu`,role:`menu`,"aria-label":U(`Servers`),keydown:Ef},...G.servers.flatMap((t,r,i)=>{let{id:a,name:o,address:s,account:c,title:l,shared:u,current:d}=t,f=i.some(e=>e.name===o&&e.address!==s),p=s!==o&&L(`small`,{class:f&&`whole`},s);return[u&&i[r-1]?.address!==s&&L(`div`,{class:`server`,role:`presentation`},L(`b`,{},o),p),L(`button`,{type:`button`,class:u?`conn under`:`conn`,role:`menuitemradio`,"data-id":a,"aria-checked":String(d),"aria-label":u&&l,title:Up(t),click:()=>Gd(a)},R(`check`,16,d?`on`:`off`),n&&Rp(t),L(`span`,{class:`what`},L(`span`,{class:`line`},...u?[L(`span`,{},...Gp(c??s))]:[L(`b`,{},o),p]),L(`i`,{class:`news`})),r<9&&L(`kbd`,{},e+(r+1)))]}),G.servers.length>0&&L(`hr`),t(`plus`,U(`Add server`),()=>V(`add`)),t(`settings`,U(`Settings`),()=>V(`servers`),e+`,`),!G.mac&&t(`ellipsis`,U(`All commands`),()=>{qd(!1),W.openMenu()},`F10`))}function Ef(e){let{key:t}=e,n=[...document.querySelectorAll(`.menu button`)],r=n.indexOf(document.activeElement),i={ArrowDown:r+1,ArrowUp:r-1,Home:0,End:-1}[t];t===`Tab`&&qd(!1),(i!==void 0||t===`Tab`)&&(e.preventDefault(),i!==void 0&&n.at(i%n.length)?.focus())}function Df(){let e=G.servers.find(({id:e})=>e===Hf?.id);if(!Hf||!e)return null;let{id:t,name:n,address:r,account:i,shared:a,signedIn:o}=e,{what:s}=Hf,c=s===`sign-out`,l=o!==void 0,u=()=>{Hf=null,H(),document.querySelector(K?`[data-id="${t}"] ${c?`.btn.ghost`:`.icon`}`:`main .btn.ghost`)?.focus()},d=(e,t)=>L(`li`,{},R(e),t);return L(`div`,{class:`scrim`,click:e=>{e.target===e.currentTarget&&u()}},L(`div`,{class:`dialog`,role:`alertdialog`,"aria-modal":`true`,"aria-labelledby":`asks`},L(`div`,{class:`body`},L(`h2`,{id:`asks`},U(c?`Sign out of {name}?`:l?`Remove this {name} account?`:`Remove {name}?`,{name:n})),L(`p`,{class:`lead`},...l&&i?Gp(i):[r]),l&&L(`p`,{class:`lead`},r),L(`ul`,{},d(`server`,U(`The artifacts stay on the server.`)),c?d(`users`,U(`The account stays in the menu.`)):d(`trash`,U(l?`What this app stored for this account on this computer is removed too, such as your sign-in and cookies.`:`What this app stored for this server on this computer is removed too, such as your sign-in and cookies.`)),c&&d(`trash`,U(`Unsent comments, pins and folders kept here are deleted.`)),!c&&l&&d(`users`,a?U(`Your other accounts stay.`):U(`It is the only account on {name} here, so the server leaves the app too.`,{name:n})))),L(`div`,{class:`acts`},z(U(`Cancel`),`btn`,u),z(U(c?`Sign out`:`Remove`),c?`btn primary`:`btn danger`,()=>{u(),c?W.signOut(t):W.remove(t)}))))}function Of(e){Vf=!1,Hf=null,Uf=e,H(),document.querySelector(`.dialog button`)?.focus()}function kf(){let e=()=>{Uf=null,H(),K&&Kp()},{what:t,from:n}=Uf,r=t===`leave`&&G.servers.find(e=>!e.current&&n.includes(e.id)),[i,a,o]=r?[U(`Discard unfinished work?`),U(`Opening the shortcut will discard an unfinished edit or upload in {account}.`,{account:r.title}),U(`Discard and open`)]:{leave:[U(`Leave this page?`),U(`Something on it is not finished, such as a title or an upload. It is lost when you leave.`),U(`Leave`)],reload:[U(`Reload this page?`),U(`Something on it is not finished, such as a title or an upload. It is lost when the page reloads.`),U(`Reload`)],quit:[U(`Quit Reslope?`),U(`Something is not finished, such as a title or an upload. It is lost when the app quits.`),U(`Quit`)]}[t];return L(`div`,{class:`scrim`,click:t=>{t.target===t.currentTarget&&e()}},L(`div`,{class:`dialog`,role:`alertdialog`,"aria-modal":`true`,"aria-labelledby":`leaves`,"aria-describedby":`loses`},L(`div`,{class:`body`},L(`h2`,{id:`leaves`},i),L(`p`,{class:`lead`,id:`loses`},a),t===`quit`&&L(`ul`,{},...G.servers.filter(({id:e})=>n.includes(e)).map(({name:e,address:t,account:n})=>L(`li`,{},R(`server`),[e,n??t].join(` · `))))),L(`div`,{class:`acts`},z(U(`Cancel`),`btn`,e),z(o,`btn danger`,()=>{W.leave(t,!0),Wf=void 0,e()}))))}function Af(e){if(!J||Date.now()<Gf)return;let{address:t}=J;J=null,H(),W.openLink(t,e)}function jf({server:e,accounts:t}){let n=()=>{J=null,H()},r=e.replace(/^https:\/\//,``),i=t.flatMap(e=>G.servers.find(t=>t.id===e)??[]);return L(`div`,{class:`scrim move`,click:e=>{e.target===e.currentTarget&&n()}},L(`div`,{class:`dialog`,role:`dialog`,"aria-labelledby":`opens`},L(`header`,{},L(`h2`,{id:`opens`,...mp},U(`Open with`)),z(R(`x`),`btn ghost icon`,n,{"aria-label":U(`Close`)})),L(`div`,{class:`body`},L(`p`,{},U(`A link in your browser leads to an artifact on {address}. Which account do you want to use?`,{address:r})),L(`div`,{class:`rows clip`},...i.map(({id:e,name:t,account:n=r,signedIn:i})=>L(`button`,{type:`button`,class:`pick`,"data-id":e,"data-early":!0,click:()=>Af(e)},L(`span`,{},L(`b`,{},t),L(`small`,{},i===!1?U(`{account} · Signed out`,{account:n}):n)),R(`chevron-right`)))))))}function Mf(e){let t=e.querySelector(`.group`),{said:n,silent:r,copies:i}=G.reader??{};if(!t)return;let[a,o,s,c]=[...t.children];t.hidden=!n;let l=e.querySelector(`.name`);if(l.textContent!==(n?.title??``)&&(l.textContent=l.title=n?.title??``),!n)return e.querySelector(`.about`).replaceChildren();let u=r||n.open===`dialog`||tp(),{open:d,unread:f=0,ready:p}=n.comments??{};a.hidden=!n.comments,o.hidden=!n.share,c.hidden=n.more===!1,a.disabled=u||!p,o.disabled=s.disabled=c.disabled=u,a.ariaExpanded=String(n.open===`comments`),o.ariaExpanded=String(n.open===`share`),c.ariaExpanded=String(n.open===`more`),a.title=a.ariaLabel=[U(`Comments`),[d!=null&&U(`{n} open`,{n:d}),f&&U(`{n} unread`,{n:f})].filter(Boolean).join(`, `)].filter(Boolean).join(`. `);let m=f>99?`99+`:String(f||``),h=a.querySelector(`.badge`);m!==(h?.textContent??``)&&(h?.remove(),m&&a.append(L(`i`,{class:`badge`},m)));let g=[n.word&&Lp[n.word],i&&yf(i)].filter(Boolean),_=L(`span`,{},...g.length?[L(`i`),L(`span`,{},...g.flatMap((e,t)=>t?[` · `,e]:[e]))]:[]),v=e.querySelector(`.about`);v.innerHTML!==_.innerHTML&&v.replaceChildren(..._.childNodes)}function Nf(e){clearTimeout(qp);let t=document.documentElement,n=!e&&G.reader?.said?.tab,r=n&&n.gone?n.gone-Date.now():1/0;if(n&&r>0&&(!n.gone||t.hasAttribute(`data-tab`))){t.toggleAttribute(`data-tab`,!0);for(let[e,r]of[[`left`,n.left+`px`],[`width`,n.width+`px`],[`back`,Ld(G.color)]])t.style.setProperty(`--tab-`+e,r);r<1/0&&(qp=setTimeout(()=>Nf(e),Math.min(r,1e3)))}else if(t.hasAttribute(`data-tab`)){t.toggleAttribute(`data-still`,!0),t.removeAttribute(`data-tab`);for(let e of document.querySelectorAll(`.group .tall`))getComputedStyle(e).color;t.removeAttribute(`data-still`)}}function Pf(e){let t=e.querySelector(`#sidebar`),n=e.querySelector(`.switch`),r=Y();t&&(t.disabled=!G.sidebar,t.ariaPressed=String(G.sidebar===`open`)),Mf(e);let i=(e,...t)=>{let n=L(`i`,{},...t);n.innerHTML!==e.innerHTML&&e.replaceChildren(...n.childNodes)},a=e.querySelector(`.marks`);if(a&&r){let e=G.servers.filter(e=>!n||!e.current).map(e=>[e.title,...wf(e)??[]]).filter(([,e])=>e===`alert`||e===`unread`),o=e.map(([e,,t])=>`${e}: ${t}`);!n&&Vp()&&o.push(U(`There is version {version}`,{version:Vp()})),(n??t).title=[n?Up(r):Hp(),...o].join(`
`),i(a,e.some(([,e])=>e===`alert`)?Wp(`alert`):o.length>0&&Wp(`unread`))}for(let t of e.querySelectorAll(`.conn`)){let e=G.servers.find(({id:e})=>e===t.dataset.id),[n,r]=e&&wf(e)||[];i(t.querySelector(`.news`),n&&Wp(n),r),e?.shared&&t.setAttribute(`aria-description`,r??``)}}function Ff(e,t){e.toggleAttribute(`inert`,t.hasAttribute(`inert`));let n=e.firstElementChild;for(let r of[...t.children]){let t=n;for(;t&&!t.isEqualNode(r);)t=t.nextElementSibling;if(!t)e.insertBefore(r,n);else{for(;n!==t;){let e=n;n=e.nextElementSibling,e.remove()}n=t.nextElementSibling}}for(;n;){let e=n;n=e.nextElementSibling,e.remove()}}function If({color:e,theme:t}={}){let n=(e??``)+(t??``);n!==Xp&&(Xp=n,Yp||(Yp=new CSSStyleSheet,document.adoptedStyleSheets.push(Yp)),Yp.replaceSync(Lu({color:e,theme:t})))}function H(){let e=$f(),t=Df()??(Uf?kf():ep()?jf(J):G.move?Cd(G.move,{mac:G.mac,act:(e,t=``,n=``,r=``,i=``)=>void W.move(e,t,n,r,i),close:()=>{Jd(),H()},signIn:Zd,settings:()=>V(`servers`),draw:H}):null);If(K===`sign-in`?af():K?void 0:Y()?.look);let n=[Cf(),e?Pp[e]():L(`div`)];if(K||n[1].setAttribute(`data-server`,Y()?.id??``),t)for(let e of Hf||Uf?n:n.slice(1))e.setAttribute(`inert`,``);document.documentElement.toggleAttribute(`data-mac`,G.mac),document.documentElement.toggleAttribute(`data-full`,!!G.reader?.said?.full);let{dataset:r,style:i}=document.documentElement,a=!e||e===`loading`?G.rail:void 0;for(let[t,n]of[[`rail`,a],[`slide`,a&&G.slide],[`waits`,a&&e?``:void 0]])n===void 0?delete r[t]:r[t]=n;n[0].toggleAttribute(`data-on-canvas`,a===`open`),i.setProperty(`--zoom`,String(G.zoom??1)),G.theme===`system`?delete document.documentElement.dataset.theme:document.documentElement.dataset.theme=G.theme;let o=!e&&G.color?jd(G.color):null;document.documentElement.toggleAttribute(`data-tint`,!!o);for(let[e,t]of Object.entries(o??{}))document.documentElement.style.setProperty(`--tint-`+e,t);Nf(!!e);let s=[...n,...Vf?[L(`div`,{class:`away`,click:()=>qd(!1)}),Tf()]:[],...t?[t]:[],...Kf?[Jf()]:[]];rf();for(let e of[document,...s])Pf(e),Xd(e);let c=e=>(e.closest(`[data-id]`)?.dataset.id??``)+` `+(e.ariaLabel??e.textContent),l=()=>[...document.querySelectorAll(`.row[data-id]`)],u=document.activeElement,d=document.querySelector(`.scroll`)?.scrollTop??0,f=l().findIndex(e=>e.contains(u)),p=l()[f]?.dataset.id,m=[...document.body.children].filter(e=>e!==Jp);for(let[e,t]of s.entries())m[e]?e===0&&m[0].querySelector(`.group`)&&t.querySelector(`.group`)?Ff(m[0],t):m[e].isEqualNode(t)||m[e].replaceWith(t):Jp.before(t);for(let e of m.slice(s.length))e.remove();let h=[...document.querySelectorAll(`[data-say]`)].map(({textContent:e})=>e).join(`. `);if(Jp.textContent!==h&&(Jp.textContent=h),e===`servers`&&e===Qp&&(document.querySelector(`.scroll`).scrollTop=d),e===Qp&&u instanceof HTMLButtonElement&&document.activeElement===document.body){let e=f<0?void 0:l().find(e=>e.dataset.id===p)??l().at(Math.min(f,l().length-1));([...document.querySelectorAll(`button`)].find(e=>c(e)===c(u))??e?.querySelector(`button`))?.focus({preventScroll:!0})}Wf&&Wf!==Uf?.what&&W.leave(Wf,!1),Wf=Uf?.what;let g=Vf||!!K||tp();g!==Zp&&W.cover(Zp=g);let _=e===`sign-in`?Qf()?.step:e===`here`?G.here?.is:void 0;t&&!t.contains(document.activeElement)&&document.activeElement===document.body&&t.querySelector(`[data-first]`)?.focus({preventScroll:!0}),!Vf&&(e!==Qp||_!==$p&&document.activeElement===document.body)&&Kp();let v=G.here&&(e===`servers`||e===`here`)&&(e!==Qp||G.here.is!==em);Qp=e,$p=_,em=G.here?.is,v&&uf(),Rf()}function Lf(){if(Vf||Hf||Uf||ep()||G.move)return;let e={focusVisible:!0};$f()&&document.activeElement?.closest(`.strip`)?(document.querySelector(`[data-first]:not(:disabled)`)??document.querySelector(`main button:enabled`))?.focus(e):rp()?.focus(e)}function Rf(){tm??=setTimeout(()=>{tm=void 0,!Zp&&!$f()&&document.hasFocus()&&!document.activeElement?.matches(`.strip button:enabled:not([hidden])`)&&W.cover(!1)},50)}function zf(e){let t=document.querySelector(`#`+e);t&&(t.disabled=!1),t?.focus({focusVisible:!0}),Rf()}function Bf(e){if(!Hd(e)||K===`add`&&!G.move)return;let t=document.activeElement!==document.body;H(),t&&document.activeElement===document.body&&document.querySelector(`[data-first]`)?.focus()}var U,W,G,K,Vf,Hf,Uf,Wf,q,J,Gf,Kf,qf,Jf,Yf,Xf,Zf,Y,Qf,$f,ep,tp,np,rp,ip,ap,op,sp,cp,lp,up,dp,fp,pp,X,Z,mp,hp,gp,_p,vp,yp,bp,xp,Sp,Cp,wp,Tp,Ep,Dp,Op,kp,Ap,jp,Mp,Np,Pp,Fp,Ip,Lp,Rp,zp,Bp,Vp,Hp,Up,Wp,Gp,Kp,qp,Jp,Yp,Xp,Zp,Qp,$p,em,tm,nm=t((()=>{cd(),fd(),hd(),vd(),bd(),Dd(),Rd(),U=dd(`en`),W=window.reslope,G={number:0,servers:[],trouble:null,sidebar:null,theme:`system`,signingIn:null,damaged:!1,mac:!0},K=null,Vf=!1,Hf=null,Uf=null,q={address:``},J=null,Gf=0,Kf=``,Jf=()=>Kf&&L(`div`,{class:`toast`,role:`status`},Kf),Yf=0,Xf=0,Zf=async()=>Hd(await W.state()),Y=()=>G.servers.find(e=>e.current),Qf=()=>q.starting??G.signingIn,$f=()=>K??G.trouble??(Y()?null:`welcome`),ep=()=>!K&&J,tp=()=>K===`add`||K===`sign-in`&&Qf()?.step!==`done`||!!Hf||!!Uf||!!ep()||!!G.move,np=!1,rp=()=>document.querySelector(`.switch, .back`)??document.querySelector(`.strip button:enabled`),ip=`0.3.1`,ap=e=>e?U(`This server runs Reslope {release}`,{release:e}):U(`This server runs an older Reslope`),op=U(`The server has to be on version {version} or newer. Ask the person who runs it to update it. Until then, use it in your browser.`,{version:ip}),sp=U(`This app is too old for this server`),cp=U(`Update the app. Until then, use the server in your browser.`),lp=[`circle-alert`,U(`The server couldn’t be saved`),U(`The app can’t write its list of servers on this computer. Check that there is free space, then try again.`)],up={unsaved:lp,empty:[`circle-alert`,U(`There is no address yet`),U(`Enter it as your browser shows it, for example team.example.test.`)],busy:[`circle-alert`,U(`{address} is busy`),``],invalid:[`circle-alert`,U(`This isn’t a web address`),U(`Enter it as your browser shows it, for example team.example.test.`)],insecure:[`lock-open`,U(`This address isn’t encrypted`),``],unreachable:[`cloud-off`,U(`No answer from {address}`),U(`Check the address and your connection. Some servers can only be reached on a company network or VPN.`)],moved:[`circle-alert`,U(`{address} sends you to another address`),U(`Open it in your browser, then enter the address that the browser shows.`)],other:[`circle-alert`,U(`This isn’t a Reslope server`),U(`Something answered at this address, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope.`)],old:[`circle-arrow-up`,ap(),op],new:[`circle-arrow-up`,sp,cp]},dp=()=>G.mac?U(`Anyone on the network between this Mac and the server can read your pages and your sign-in. Use an https:// address if the server has one.`):U(`Anyone on the network between this computer and the server can read your pages and your sign-in. Use an https:// address if the server has one.`),fp=(e,t)=>U(`{address} answers with error {status}`,{address:e,status:t}),pp=U(`The server isn’t working right now. Try again in a few minutes, or ask the person who runs it.`),X=(...e)=>L(`main`,{class:`center`},L(`div`,{class:`card`},...e)),Z=(e,t)=>L(`span`,{class:`glyph`,"data-tone":t},R(e,20)),mp={tabindex:`-1`,"data-first":!0},hp=()=>nf()?U(`It got too many requests. You can try again in {time}.`,{time:nf()}):U(`It got too many requests. You can try again now.`),gp=(e,t)=>z(U(`Try again`),`btn primary`,t,{"data-first":!0,"data-wait":e===`busy`,disabled:e===`busy`&&!!nf()}),setInterval(()=>{rf(),document.activeElement===document.body&&document.querySelector(`[data-wait]`)?.focus()},1e3),_p=e=>X(...tf(e,{name:``,address:``,...Y(),isNew:!1}),L(`div`,{class:`acts`},bp(U(`Try again`),e===`busy`))),vp=(e,t,n=!1,r=`btn primary`)=>L(`button`,{type:`button`,class:r,disabled:q.checking||n&&!!nf(),"data-first":!0,"data-wait":n,click:t},q.checking&&R(`loader-circle`,16,`spin`),q.checking?U(`Checking…`):e),yp=()=>vp(U(`Sign in`),()=>void Ud(()=>W.signIn(Y()?.id??``),Y())),bp=(e,t=!1)=>vp(e,()=>void Wd(),t),xp=(e,t,n,r,i=!1)=>L(`button`,{type:`button`,class:`pick`,"data-first":i,click:r},R(e,18),L(`span`,{},L(`b`,{},t),L(`small`,{},n)),R(`chevron-right`)),Sp=null,Cp=!1,wp=e=>e>=1e9?U(`{size} GB`,{size:(e/1e9).toFixed(1).replace(`.0`,``)}):U(`{size} MB`,{size:Math.round(e/1e6)}),Tp=`claude`,Ep=null,Dp=(e,t)=>[t&&R(`loader-circle`,14,`spin`),e],Op=e=>![`in-use`,`newer`,`parts`,`no-room`,`no-copy`,`linked`,`put-back`].includes(e),kp=e=>e===`newer`||e===`parts`,Ap=U(`This takes longer than usual. The log says what it is doing.`),jp=[U(`The library is still stopping`),U(`After that, it starts again.`)],Mp=e=>new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}),Np=e=>new Date(e).toDateString()===new Date().toDateString()?Mp(e):new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`}),Pp={here:hf,welcome:()=>X(L(`h1`,{},U(`Welcome to Reslope`)),L(`p`,{},G.here?U(`Keep a library on this computer, or add a server to see your team’s work.`):U(`Add a server to see your team’s work.`)),G.damaged&&L(`div`,{class:`msg warn`},R(`circle-alert`),L(`span`,{},U(`Your list of servers was damaged, so the app set it aside and started a new one. Add your servers again.`))),L(`div`,{class:`rows clip`},xp(`server`,U(`Add a server`),U(`Enter your server address`),()=>V(`add`),!0),...G.servers.filter(({here:e})=>e).map(({id:e,name:t})=>xp(`laptop`,t,U(`Works without a server and without internet`),()=>Gd(e))))),add:ef,"sign-in":of,loading:()=>L(`main`,{class:`center`},L(`div`,{class:`wait`,role:`status`},L(`span`,{class:`said`},U(`Loading…`)),...[1,2,3].map(()=>L(`div`,{},L(`i`),L(`i`))))),ended:()=>X(Z(`circle-alert`,`warn`),L(`h1`,{},U(`This page stopped working.`)),L(`p`,{},Y()?.here?U(`This can happen when the computer runs out of memory. Your library isn’t affected.`):U(`This can happen when the computer runs out of memory. The server isn’t affected.`)),L(`div`,{class:`acts`},bp(U(`Reload page`)))),down:()=>X(...G.status?[Z(`circle-alert`,`warn`),L(`h1`,{},fp(Y()?.address??``,G.status)),L(`p`,{},pp)]:[Z(`cloud-off`,`warn`),L(`h1`,{},Y()?.here?U(`The library doesn’t answer.`):U(`This server can’t be reached.`)),L(`p`,{},U(`Nothing here can be read until it’s back.`))],L(`div`,{class:`acts`},bp(U(`Try again`)),Y()?.here&&z(U(`Show log`),`btn`,()=>void W.showLog()))),"signed-out":()=>lf(!1),expired:()=>lf(!0),busy:()=>_p(`busy`),"too-old":()=>_p(`too-old`),"too-new":()=>_p(`too-new`),storage:()=>_p(`storage`),servers:()=>L(`main`,{class:`page`},L(`div`,{class:`head`},L(`h1`,{},U(`Settings`))),L(`div`,{class:`scroll`},L(`div`,{class:`col`},...G.servers.filter(({here:e})=>e).map(df),Sp?.agents&&pf(Sp.agents),L(`div`,{class:`sec`},L(`div`,{},L(`h2`,{},U(`Servers`)),L(`p`,{},G.mac?U(`Each account has its own browser session. Sign-ins are kept in the macOS keychain.`):U(`Each account has its own browser session. Sign-ins are kept in this computer’s password store.`))),L(`button`,{type:`button`,class:`btn`,"data-first":!0,click:()=>V(`add`)},R(`plus`),U(`Add server`))),...Map.groupBy(G.servers.filter(({here:e})=>!e),({address:e})=>e).values().map(_f),G.updates&&gf(G.updates))))},Ip=(e,t,n,r={})=>L(`button`,{type:`button`,class:`tall`,id:e,"aria-label":t,title:t,...r,click:t=>{let n=t.detail?Fp:G.reader;vf(e,n?.said?.open!==e,n)}},...n.map(e=>R(e,18))),Lp={older:U(`Older version`),draft:U(`Draft`),retired:U(`Retired`)},Rp=({here:e,name:t,account:n,shared:r,look:i})=>i?bf(i):L(`i`,{class:`who`,"aria-hidden":`true`},e?R(`laptop`,14):[...r&&n||t][0]?.toUpperCase()),zp=()=>G.servers.some(({look:e})=>e),Bp=()=>!!(G.reader||G.rail===`closed`),Vp=()=>G.updates?.is===`ready`||G.updates?.is===`found`?G.updates.next:void 0,Hp=()=>U(`Show or hide the sidebar`)+(G.mac?`  ⌘\\`:`  Ctrl+\\`),Up=({name:e,address:t,account:n})=>[e,t!==e&&t,n].filter(Boolean).join(` · `),Wp=e=>e===`off`?null:e===`busy`?R(`loader-circle`,13):e===`alert`?R(`triangle-alert`,13,`alert`):L(`i`,{class:`dot`}),Gp=e=>e.split(/(?=@)/).flatMap((e,t)=>t?[L(`wbr`),e]:[e]),Kp=e=>document.querySelector(`[data-first]`)?.focus(e),Jp=L(`div`,{class:`said`,role:`status`}),document.body.append(Jp),Xp=``,Zp=!1,Qp=null,addEventListener(`focus`,()=>{G.here&&K===`servers`&&uf()}),document.addEventListener(`keydown`,e=>{e.key===`Escape`&&(Vf?qd(!1):Hf||Uf?document.querySelector(`.dialog button`)?.click():ep()?(J=null,H()):G.move?(Jd(),H()):K&&V(null))}),document.addEventListener(`keydown`,e=>{e.key!==`Tab`||e.shiftKey||Zp||$f()||document.activeElement!==[...document.querySelectorAll(`.strip button:enabled`)].filter(e=>e.checkVisibility()).at(-1)||(e.preventDefault(),W.cover(!1))}),document.addEventListener(`pointerdown`,()=>{Fp=G.reader});for(let e of[`pointerup`,`pointercancel`])document.addEventListener(e,Rf);W.onShow(e=>e===`switch-account`?void Kd():e===`agents`?void mf():e===`add-to-send`?V(`add`,null,!0):e===`next-part`?Lf():e&&typeof e==`object`?`reader`in e?zf(e.reader):`signOut`in e?cf(e.signOut):Of(e):V(e)),W.onLink(Yd),W.onState(Bf),Zf().then(H)})),rm=new URLSearchParams(window.location.search),im=rm.get(`theme`)===`dark`?`dark`:`light`,am=document.createElement(`div`);am.id=`mac-lights`,am.setAttribute(`aria-hidden`,`true`),am.innerHTML=`<i></i><i></i><i></i>`,document.documentElement.appendChild(am);var om=document.createElement(`div`);om.id=`desktop-content-wrap`;var sm=document.createElement(`iframe`);sm.src=`./desktop-page.html?${new URLSearchParams({path:rm.get(`path`)??`/`,theme:im})}`,sm.title=`Reslope Desktop Library`,om.appendChild(sm),document.documentElement.appendChild(om);function cm(e){if(!e)return;if(/^#[0-9a-f]{6}$/i.test(e))return e;let t=e.match(/\d+/g);if(!(!t||t.length<3))return`#`+t.slice(0,3).map(e=>Number(e).toString(16).padStart(2,`0`)).join(``)}var lm=1,um=`srv_studio`,dm=null,fm=[{agent:`claude`,since:Date.now()-3456e5,used:Date.now()-15e5,text:`claude mcp add --transport http reslope http://127.0.0.1:4310/mcp`}],pm=`on`,Q={number:lm,servers:ce.map(e=>({id:e.id,name:e.name,address:e.address,title:e.name,account:e.here?void 0:e.account,here:e.here||void 0,current:e.id===um,shared:!!e.shared,signedIn:e.here?void 0:e.signedIn,expired:e.expired,saved:!0,unread:e.unreadCount>0?{count:e.unreadCount,more:!1}:void 0})),trouble:null,sidebar:`open`,theme:im,color:void 0,reader:void 0,signingIn:null,damaged:!1,mac:!0,here:{is:`running`,since:Date.now()-108e5},updates:{is:`newest`,version:`0.6.0`,on:!0,at:Date.now()-252e4},move:void 0},mm=new Set,hm=new Set,gm=new Set;function $(e={}){lm+=1,Q={...Q,...e,number:lm},Object.assign(Q,{rail:Q.trouble||Q.reader?void 0:Q.sidebar??void 0});for(let e of mm)e(structuredClone(Q))}function _m(e){sm.contentWindow?.postMessage({type:`site:desktop-cmd`,...e},`*`)}function vm(e,t){let n=le.find(t=>t.slug===e)??le[0],r=t??(um===`srv_local`?n.desktopMove?.state===`both-changed`?`both-changed`:`not-sent`:`get`);return r===`choose`?{title:n.title,versions:n.versions.length,at:`choose`,places:[{id:`srv_studio`,server:`Reslope Studio`,account:`maya@studio.test`,signedIn:!0},{id:`srv_origin`,server:`Origin Personal`,account:`maya@personal.test`,signedIn:!0},{id:`srv_acme`,server:`Acme Engineering`,account:`sam@acme.test`,signedIn:!0}],press:{move:`new`,seen:``,here:n.versions[0].id}}:r===`get`?{title:n.title,versions:n.versions.length,server:`Reslope Studio`,at:`get`,move:`first-get`,press:{move:`first-get`,place:`srv_studio`,seen:``,here:``}}:r===`both-changed`?{title:n.title,versions:n.versions.length,server:`Reslope Studio`,account:`maya@studio.test`,place:`srv_studio`,at:`link`,link:{there:!0,state:`both-changed`,notSent:1,maySend:!0,checkedAt:Date.now()-12e4},here:{at:Date.now()-108e4,by:`Maya Chen`},there:{at:Date.now()-27e5,by:`Leo Novak`},press:{move:`keep`,place:`srv_studio`,state:`both-changed`,seen:`ver_tel_v2`,here:`ver_tel_v2`}}:{title:n.title,versions:n.versions.length,server:`Reslope Studio`,account:`maya@studio.test`,place:`srv_studio`,at:`link`,link:{there:!0,state:`not-sent`,notSent:1,maySend:!0,checkedAt:Date.now()-9e4},here:{at:Date.now()-132e4,by:`Maya Chen`},there:{at:Date.now()-1728e5,by:`Leo Novak`},more:!0,press:{move:`send`,place:`srv_studio`,state:`not-sent`,seen:``,here:n.versions[0].id}}}var ym={onState:e=>{mm.add(e)},onShow:e=>{hm.add(e)},onLink:e=>{gm.add(e)},async state(){return structuredClone(Q)},async cover(e){om.style.pointerEvents=e?`none`:`auto`},async leave(){},async openLink(){},async open(e){um=e;let t=Q.servers.find(t=>t.id===e)?.expired?`expired`:null;$({servers:Q.servers.map(t=>({...t,current:t.id===e})),trouble:t,color:void 0,reader:void 0,sidebar:t?null:Q.sidebar??`open`}),t||_m({cmd:`switch-server`,serverId:e})},async toggleSidebar(){_m({cmd:`toggle-sidebar`})},async readerAct(e,t,n){_m({cmd:`reader-act`,act:e,on:t,x:n})},async openMenu(){},async check(e,t){let n=e.trim().replace(/^https?:\/\//,``).replace(/\/+$/,``);return!n||!n.includes(`.`)?{problem:`invalid`,address:e}:e.trim().startsWith(`http://`)&&!t?{problem:`insecure`,address:n}:(dm={name:n.split(`.`)[0].replace(/^\w/,e=>e.toUpperCase())+` Reslope`,address:n,signIn:!0},{name:dm.name,signIn:!0})},async add(){let e=dm??{name:`Team Reslope`,address:`team.example.test`};$({signingIn:{step:`waiting`,name:e.name,address:e.address,isNew:!0}}),setTimeout(()=>{let t=`srv_${Date.now().toString(36)}`;$({servers:[...Q.servers.map(e=>({...e,current:!1})),{id:t,name:e.name,address:e.address,title:e.name,account:`maya@`+e.address,current:!0,signedIn:!0,saved:!0,shared:!1}],signingIn:{step:`done`,name:e.name,address:e.address,account:`maya@`+e.address,release:`0.6.0`,isNew:!0}})},1200)},async remove(e){let t=Q.servers.filter(t=>t.id!==e);t.length&&!t.some(e=>e.current)&&(t[0].current=!0),$({servers:t,trouble:null})},async retry(){return $({trouble:null}),!0},async showLog(){},async library(){return{folder:`/Users/maya/Library/Application Support/Reslope/library`,used:184e6,free:1284e8,login:pm,agents:fm}},async restart(){$({here:{is:`starting`,step:`database`,first:!1,restart:1}}),setTimeout(()=>$({here:{is:`running`,since:Date.now()},trouble:null}),900)},async startWith(){$({here:{is:`running`,since:Date.now()},trouble:null})},async getVersionBefore(){},async showFolder(){},async connectAgent(e){let t={claude:`claude mcp add --transport http reslope http://127.0.0.1:4310/mcp`,codex:`codex mcp add reslope --url http://127.0.0.1:4310/mcp`,cursor:`{
  "mcpServers": {
    "reslope": {
      "url": "http://127.0.0.1:4310/mcp"
    }
  }
}`};fm=[...fm.filter(t=>t.agent!==e),{agent:e,since:Date.now(),text:t[e]}]},async disconnectAgent(e){fm=fm.filter(t=>t.agent!==e)},async copyForAgent(){},async lookByItself(e){Q.updates&&$({updates:{...Q.updates,on:e}})},async lookForUpdate(){Q.updates&&($({updates:{...Q.updates,is:`looking`}}),setTimeout(()=>{$({updates:{is:`ready`,version:`0.6.0`,next:`0.6.4`,on:Q.updates?.on??!0}})},900))},async getUpdate(){$({updates:{is:`newest`,version:`0.6.4`,on:Q.updates?.on??!0,at:Date.now()}})},async openAtLogin(e){pm=e?`on`:`off`},async approveLogin(){},async signIn(e){let t=Q.servers.find(t=>t.id===e);t&&($({signingIn:{step:`waiting`,name:t.name,address:t.address,expected:t.account,isNew:!1}}),setTimeout(()=>{$({servers:Q.servers.map(t=>t.id===e?{...t,signedIn:!0,expired:!1,current:!0}:{...t,current:!1}),trouble:null,signingIn:{step:`done`,name:t.name,address:t.address,account:t.account,release:`0.6.0`,isNew:!1}})},1e3))},async addAccount(e){let t=Q.servers.find(t=>t.id===e);t&&$({signingIn:{step:`waiting`,name:t.name,address:t.address,another:!0,isNew:!1}})},async signOut(e){$({servers:Q.servers.map(t=>t.id===e?{...t,signedIn:!1}:t),trouble:um===e?`signed-out`:Q.trouble})},async signInAgain(){Q.signingIn&&$({signingIn:{...Q.signingIn,step:`waiting`}})},async openBrowser(){},async copyAddress(){return!0},async stopSignIn(){Q.signingIn&&$({signingIn:null})},async move(e){if(e===`close`)$({move:void 0});else if(e===`stop`)$({move:Q.move?{...Q.move,at:`link`,ending:{is:`stopped`,n:0,total:1,first:!1}}:void 0});else if(e===`send`||e===`new`||e===`first-get`||e===`get`||e===`keep`||e===`take`){let t=Q.move;if(!t)return;$({move:{...t,at:`run`,move:e,n:1,total:2}}),setTimeout(()=>{$({move:{...t,at:`link`,link:{there:!0,state:`same`,checkedAt:Date.now()},ending:e===`first-get`||e===`get`?{is:`got`}:e===`take`?{is:`taken`,title:`${t.title} (local copy)`}:void 0}})},950)}else e===`pick`&&$({move:vm(`q4-design-review`,`choose`)})}};window.reslope=ym,window.addEventListener(`message`,e=>{let t=e.data;if(t&&typeof t==`object`){if(t.type===`site:desktop-content-state`)document.documentElement.toggleAttribute(`data-dialog`,!!t.dialog),$({sidebar:t.sidebar,color:cm(t.color),reader:t.reader}),window.parent.postMessage({type:`site:ready`},`*`);else if(t.type===`site:desktop-move`)$({move:vm(t.slug||`q4-design-review`)});else if(t.type===`site:navigate`&&typeof t.to==`string`){for(let e of hm)e(null);um!==`srv_studio`&&ym.open(`srv_studio`),setTimeout(()=>_m({cmd:`navigate`,to:t.to}),40)}else if(t.type===`site:desktop-glass`)document.documentElement.toggleAttribute(`data-glass`,!!t.on);else if(t.type===`site:desktop-show`)for(let e of hm)e(t.show);else if(t.type===`site:desktop-sign-out`)for(let e of hm)e({signOut:um});else t.type===`site:theme`&&(t.theme===`light`||t.theme===`dark`)&&($({theme:t.theme}),_m({cmd:`theme`,theme:t.theme}))}}),sm.addEventListener(`load`,()=>{_m({cmd:`window`,mac:Q.mac}),_m({cmd:`theme`,theme:Q.theme})}),me(()=>Promise.resolve().then(()=>(nm(),zd)),void 0,{}.url)})();