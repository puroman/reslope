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
count();`}),ne=[{name:`Onboarding`,team:`Growth`,start:1,end:2,goal:`Help new teams publish a first project in under ten minutes.`,lead:`Uma`},{name:`Partner API`,team:`Platform`,start:1,end:3,goal:`Move three pilot partners from file imports to the API.`,lead:`Ira`},{name:`Saved views`,team:`Product`,start:2,end:4,goal:`Let operators reopen their daily filters with one tap.`,lead:`Maya`},{name:`Team invites`,team:`Growth`,start:3,end:5,goal:`Make invitation acceptance visible to the sender.`,lead:`Uma`},{name:`Usage events`,team:`Platform`,start:4,end:6,goal:`Reconcile usage totals across two independent sources.`,lead:`Oli`},{name:`Field notes`,team:`Product`,start:5,end:6,goal:`Record feedback on the go, including without a signal.`,lead:`Maya`}],y=i({id:`product-roadmap`,title:`Product roadmap`,description:`Plan a six-month release timeline, filter by team and explore the outcome and lead for each initiative.`,aliases:[`Gantt chart`,`release plan`,`milestones`,`product strategy`,`project timeline`,`schedule`,`feature planning`,`quarterly releases`,`team priorities`,`feature delivery`,`product initiatives`],instructions:`Replace initiatives in index.html. Number start and end months from 1 through 6 inclusive. Edit months and the half-year title for your calendar. Adjust the team colors in the stylesheet.`,css:`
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
render();`}),b=i({id:`slide-deck`,title:`Launch slide deck`,description:`Present a proposal in five slides, from the customer problem through the pilot results and the decision.`,aliases:[`quarterly business review deck`,`leadership presentation`,`QBR for leadership`,`presentation`,`pitch deck`,`slides`,`product launch`,`strategy talk`,`keynote`,`slide show`],instructions:`Edit the five article elements in index.html, including the pilot figures and decision criteria. Clone an article to add a slide. Navigation, position and keyboard shortcuts follow the article order. Adjust the cover drawing in the SVG.`,css:`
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
show(0);`}),x=i({id:`report`,title:`Quarterly business report`,description:`Compare revenue by region, review monthly growth and open the calculation notes behind the quarter.`,aliases:[`quarterly results`,`executive summary`,`business review`,`sales report`,`financial reporting`,`quarterly summary`],instructions:`In index.html replace the regions object with three monthly revenue amounts per region and prior-quarter totals in USD. Update the dates, findings and methodology in the markup. Bar heights and growth rates calculate automatically.`,css:`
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
show("All regions");`}),re=[{title:`Test the signup flow`,owner:`Ara`,status:`To do`},{title:`Prepare welcome email`,owner:`Milo`,status:`To do`},{title:`Record a walkthrough`,owner:`Eden`,status:`In progress`},{title:`Polish empty states`,owner:`Ara`,status:`In progress`},{title:`Choose five pilot teams`,owner:`Milo`,status:`Done`},{title:`Confirm launch date`,owner:`Eden`,status:`Done`}],S=[b,x,u,p,m,i({id:`project-tracker`,title:`Project tracker`,description:`Run a three-column Kanban board, assign new tasks and move work to completion with a live progress meter.`,aliases:[`kanban`,`project management`,`sprint board`,`task list`,`track projects`,`todo`,`project status`,`to-do list`,`mark done`,`assign work`,`overdue tasks`,`deadlines`,`blocked work`,`project progress`,`task board`],instructions:`In index.html replace tasks with titles, owners and one of the three status names. Update the sprint heading and lane colors. Use the status menus to move cards by keyboard or touch. The board resets on reload.`,css:`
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
    ${re.filter(t=>t.status===e).map(t=>`<article class="stack"><b>${t.title}</b><div class="row"><span>${t.owner}</span><select aria-label="Status"><option>${e}</option></select></div></article>`).join(`
    `)}
  </section>`).join(``)}
</div>`,script:`const tasks = ${JSON.stringify(re,null,2)};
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
render();`}),v,y,ee,te,l,h,g,s],C=Date.now(),w=6e4,T=60*w,E=24*T,D={maya:{id:`usr_maya`,displayName:`Maya Chen`,email:`maya@studio.test`,avatarUrl:null,tone:2},leo:{id:`usr_leo`,displayName:`Leo Novak`,email:`leo@studio.test`,avatarUrl:null,tone:1},priya:{id:`usr_priya`,displayName:`Priya Nair`,email:`priya@studio.test`,avatarUrl:null,tone:5},sam:{id:`usr_sam`,displayName:`Sam Patel`,email:`sam@studio.test`,avatarUrl:null,tone:3},agent:{id:`usr_agent`,displayName:`Design Agent`,email:`agent@studio.test`,avatarUrl:null,tone:4}},ie=[{id:`srv_studio`,name:`Reslope Studio`,address:`studio.reslope.test`,baseUrl:`https://studio.reslope.test`,account:`maya@studio.test`,person:`Maya Chen`,signedIn:!0,shared:!0,unreadCount:2},{id:`srv_studio_admin`,name:`Reslope Studio`,address:`studio.reslope.test`,baseUrl:`https://studio.reslope.test`,account:`maya.admin@studio.test`,person:`Maya Chen (Admin)`,signedIn:!0,shared:!0,unreadCount:0},{id:`srv_local`,name:`This Mac`,address:`local.reslope.localhost`,baseUrl:`http://local.reslope.localhost`,account:`Local library`,person:`Maya Chen`,here:!0,unreadCount:0},{id:`srv_origin`,name:`Origin Personal`,address:`origin.reslope.test`,baseUrl:`https://origin.reslope.test`,account:`maya@personal.test`,person:`Maya Chen`,signedIn:!0,unreadCount:1},{id:`srv_acme`,name:`Acme Engineering`,address:`artifacts.acme.test`,baseUrl:`https://artifacts.acme.test`,account:`sam@acme.test`,person:`Sam Patel`,signedIn:!0,unreadCount:0}];C-10*E,C-9*E,C-40*E,C-28*E,C-14*E;var O=[{siteId:`site_croissant`,slug:`croissant-cup`,title:`The Croissant Cup`,description:`Four friends racing to five active days a week — workout timer, lift tracker, and Saturday bakery standings.`,kind:`single`,visibility:`unlisted`,audience:`link`,pinned:!0,folderId:`fld_apps`,tags:[`project:reslope`,`type:app`,`fitness`,`club`],createdAt:C-3*E,updatedAt:C-8*w,authorId:D.maya.id,authorName:D.maya.displayName,uses:[`db`,`user`,`comments`],canvasColor:`#101012`,canvasDarkColor:`#101012`,accentHex:`#facc15`,accentSecondaryHex:`#b45309`,likes:{count:16,liked:!0},officialVersionId:`ver_cr_v2`,versions:[{id:`ver_cr_v2`,number:2,createdAt:C-8*w,authorId:D.maya.id,authorName:D.maya.displayName,official:!0,byteSize:908e3,fileCount:1,entry:`index.html`,note:`Added dark workout mode and live Cup standings`},{id:`ver_cr_v1`,number:1,createdAt:C-3*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:842e3,fileCount:1,entry:`index.html`,note:`Initial workout race for Hackney Breakfast Club`}],files:[`index.html`],thumbnailVersion:`ver_cr_v2`,iconVersion:`ic_cr2`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`,`srv_studio_admin`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_q4_nav`,slug:`q4-design-review`,title:`Q4 Navigation & Sidebar Review`,description:`Unified rail geometry, pinned shortcuts, and responsive drawer gestures across Web, Desktop, and Mobile.`,kind:`folder`,visibility:`private`,audience:`team`,pinned:!0,folderId:`fld_design`,tags:[`project:reslope`,`type:design-review`,`navigation`,`sidebar`],createdAt:C-12*E,updatedAt:C-22*w,authorId:D.maya.id,authorName:D.maya.displayName,uses:[`comments`,`downloads`],canvasColor:`#fafafa`,canvasDarkColor:`#111214`,accentHex:`#74e1db`,accentSecondaryHex:`#0f766e`,likes:{count:12,liked:!0},officialVersionId:`ver_q4_v3`,versions:[{id:`ver_q4_v3`,number:3,createdAt:C-22*w,authorId:D.maya.id,authorName:D.maya.displayName,official:!0,byteSize:428400,fileCount:6,entry:`index.html`,note:`Aligned pinned icon corners to 8px`},{id:`ver_q4_v2`,number:2,createdAt:C-2*E,authorId:D.leo.id,authorName:D.leo.displayName,official:!1,byteSize:412100,fileCount:6,entry:`index.html`,note:`Added Android Material 3 tones`},{id:`ver_q4_v1`,number:1,createdAt:C-12*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:38e4,fileCount:5,entry:`index.html`,note:`Initial cross-platform audit`}],files:[`index.html`,`tokens.html`,`assets/rail.svg`,`assets/drawer.svg`,`styles.css`,`reslope.json`],thumbnailVersion:`ver_q4_v3`,iconVersion:`ic3`,serverIds:[`srv_studio`,`srv_local`,`srv_studio_admin`],desktopMove:{server:`Reslope Studio`,state:`not-sent`,notSent:1,maySend:!0}},{siteId:`site_dark_tel`,slug:`dark-canvas-telemetry`,title:`Runtime Telemetry · Dark Canvas`,description:`Sandboxed bridge latency, preview arrival timing, and adaptive dark-edge contrast verification.`,kind:`single`,visibility:`private`,audience:`team`,pinned:!0,folderId:`fld_eng`,tags:[`project:reslope`,`type:report`,`performance`,`dark-mode`],createdAt:C-9*E,updatedAt:C-2*T,authorId:D.leo.id,authorName:D.leo.displayName,uses:[`comments`],canvasColor:`#0e1116`,canvasDarkColor:`#0e1116`,accentHex:`#38bdf8`,accentSecondaryHex:`#1d4ed8`,likes:{count:7,liked:!1},officialVersionId:null,versions:[{id:`ver_tel_v2`,number:2,createdAt:C-2*T,authorId:D.leo.id,authorName:D.leo.displayName,official:!1,byteSize:184200,fileCount:1,entry:`index.html`},{id:`ver_tel_v1`,number:1,createdAt:C-9*E,authorId:D.leo.id,authorName:D.leo.displayName,official:!1,byteSize:162900,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_tel_v2`,iconVersion:`ic2`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`both-changed`,notSent:1,maySend:!0}},{siteId:`site_launch`,slug:`launch-checklist-live`,title:`Release 0.5 Launch Readiness`,description:`Live release readiness tracker with shared database state, connector refresh, and QA sign-offs.`,kind:`single`,visibility:`unlisted`,audience:`link`,pinned:!0,folderId:null,tags:[`project:reslope`,`type:plan`,`release`,`live-data`],createdAt:C-6*E,updatedAt:C-4*T,authorId:D.priya.id,authorName:D.priya.displayName,uses:[`db`,`user`,`connectors`,`comments`],liveSetup:!0,canvasColor:`#faf8f4`,canvasDarkColor:`#141416`,accentHex:`#16a34a`,accentSecondaryHex:`#15803d`,likes:{count:9,liked:!0},officialVersionId:`ver_rel_v4`,versions:[{id:`ver_rel_v4`,number:4,createdAt:C-4*T,authorId:D.priya.id,authorName:D.priya.displayName,official:!0,byteSize:96500,fileCount:1,entry:`index.html`},{id:`ver_rel_v3`,number:3,createdAt:C-2*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:91200,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_rel_v4`,iconVersion:`ic4`,serverIds:[`srv_studio`,`srv_local`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`newer-there`,maySend:!0}},{siteId:`site_mobile_spec`,slug:`mobile-gesture-spec`,title:`Mobile Blur Drawer & Gestures`,description:`Interactive spec for iOS liquid glass and Android Material 3 edge-swipe drawer physics, detents, and floating controls.`,kind:`single`,visibility:`public`,audience:`public`,pinned:!0,folderId:`fld_design`,tags:[`project:reslope`,`type:prototype`,`mobile`,`ios`,`android`],createdAt:C-5*E,updatedAt:C-7*T,authorId:D.maya.id,authorName:D.maya.displayName,uses:[`comments`],canvasColor:`#0f292e`,canvasDarkColor:`#0c2024`,accentHex:`#74e1db`,accentSecondaryHex:`#0d9488`,likes:{count:18,liked:!1},officialVersionId:null,versions:[{id:`ver_mob_v2`,number:2,createdAt:C-7*T,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:128e3,fileCount:1,entry:`index.html`},{id:`ver_mob_v1`,number:1,createdAt:C-5*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:110400,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_tel_v2`,iconVersion:`ic2`,serverIds:[`srv_studio`,`srv_origin`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_arch_pdf`,slug:`architecture-brief`,title:`Self-Hosting Architecture Brief`,description:`Single-droplet deployment guide, PostgreSQL migrations, S3/local storage layout, and sandbox threat model.`,kind:`document`,visibility:`private`,audience:`private`,pinned:!1,folderId:null,tags:[`project:reslope`,`type:reference`,`architecture`],createdAt:C-16*E,updatedAt:C-+E,authorId:D.sam.id,authorName:D.sam.displayName,uses:[`comments`],canvasColor:`#f3f4f6`,canvasDarkColor:`#18181b`,accentHex:`#6366f1`,accentSecondaryHex:`#4338ca`,likes:{count:4,liked:!1},officialVersionId:null,versions:[{id:`ver_arch_v1`,number:1,createdAt:C-+E,authorId:D.sam.id,authorName:D.sam.displayName,official:!1,byteSize:184e4,fileCount:1,entry:`index.html`}],files:[`architecture-brief.pdf`],thumbnailVersion:`ver_arch_v1`,serverIds:[`srv_studio`,`srv_local`],desktopMove:{server:`Reslope Studio`,state:`same`,maySend:!0}},{siteId:`site_cli_guide`,slug:`cli-reference-guide`,title:`Reslope CLI v0.5 Field Guide`,description:`Commands, device sign-in, chunked uploads, templates, and JSON output contracts for scripting and agents.`,kind:`single`,visibility:`public`,audience:`public`,pinned:!1,folderId:`fld_eng`,tags:[`project:reslope`,`type:guide`,`cli`,`agents`],createdAt:C-18*E,updatedAt:C-2*E,authorId:D.leo.id,authorName:D.leo.displayName,uses:[`comments`],canvasColor:`#f8fafc`,canvasDarkColor:`#14161a`,accentHex:`#0ea5e9`,accentSecondaryHex:`#0369a1`,likes:{count:6,liked:!1},officialVersionId:`ver_cli_v3`,versions:[{id:`ver_cli_v3`,number:3,createdAt:C-2*E,authorId:D.leo.id,authorName:D.leo.displayName,official:!0,byteSize:74800,fileCount:1,entry:`index.html`},{id:`ver_cli_v2`,number:2,createdAt:C-8*E,authorId:D.leo.id,authorName:D.leo.displayName,official:!1,byteSize:68100,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_cli_v3`,serverIds:[`srv_studio`,`srv_origin`]},{siteId:`site_onboarding`,slug:`onboarding-funnel-q4`,title:`First Share in 30 Seconds · Funnel`,description:`Drop-to-link conversion funnel and empty-state copy iterations for first-time workspaces.`,kind:`single`,visibility:`private`,audience:`private`,pinned:!1,folderId:null,tags:[`project:reslope`,`type:proposal`,`onboarding`],createdAt:C-3*E,updatedAt:C-3*E,authorId:D.maya.id,authorName:D.maya.displayName,draft:!0,uses:[`comments`],canvasColor:`#ffffff`,canvasDarkColor:`#161618`,accentHex:`#f59e0b`,accentSecondaryHex:`#b45309`,likes:{count:2,liked:!1},officialVersionId:null,versions:[{id:`ver_onb_v2`,number:2,createdAt:C-3*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:52300,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_onb_v2`,serverIds:[`srv_studio`]},{siteId:`site_brand`,slug:`brand-identity-board`,title:`Brand Identity & Accent Palette`,description:`OKLCH neutral zinc scale, #74e1db brand teal, WCAG AA contrast matrix, and avatar tone ramps.`,kind:`folder`,visibility:`public`,audience:`public`,pinned:!1,folderId:`fld_mkt`,tags:[`project:reslope`,`type:reference`,`design-system`],createdAt:C-21*E,updatedAt:C-5*E,authorId:D.maya.id,authorName:D.maya.displayName,uses:[`comments`],canvasColor:`#eefaf8`,canvasDarkColor:`#101c1c`,accentHex:`#74e1db`,accentSecondaryHex:`#0f766e`,likes:{count:11,liked:!0},officialVersionId:null,versions:[{id:`ver_brd_v1`,number:1,createdAt:C-5*E,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:218e3,fileCount:4,entry:`index.html`}],files:[`index.html`,`swatches.html`,`logo.svg`,`tokens.css`],thumbnailVersion:`ver_brd_v1`,serverIds:[`srv_studio`,`srv_origin`]},{siteId:`site_legacy`,slug:`legacy-reader-audit`,title:`Legacy Toolbar Audit (v0.2)`,description:`Historical audit of the pre-floating reader bar. Superseded by Q4 Navigation & Sidebar Review.`,kind:`single`,visibility:`private`,audience:`team`,pinned:!1,folderId:`fld_design`,tags:[`project:reslope`,`type:design-review`,`navigation`],createdAt:C-45*E,updatedAt:C-30*E,authorId:D.sam.id,authorName:D.sam.displayName,retired:{reason:`Replaced by the unified floating reader group in 0.4`,replacementSlug:`q4-design-review`},uses:[`comments`],canvasColor:`#f4f4f5`,canvasDarkColor:`#18181b`,accentHex:`#71717a`,accentSecondaryHex:`#3f3f46`,likes:{count:1,liked:!1},officialVersionId:null,versions:[{id:`ver_leg_v1`,number:1,createdAt:C-30*E,authorId:D.sam.id,authorName:D.sam.displayName,official:!1,byteSize:44100,fileCount:1,entry:`index.html`}],files:[`index.html`],thumbnailVersion:`ver_leg_v1`,serverIds:[`srv_studio`]}],k=(e,t,n,r,i,a={})=>{let o=O.find(t=>t.slug===e),s=`ver_${t}`;return{...o,siteId:`site_${t}`,slug:t,title:n,folderId:r,pinned:!1,officialVersionId:null,draft:!1,updatedAt:C-i,createdAt:C-i,thumbnailVersion:s,desktopMove:void 0,versions:[{...o.versions[0],id:s,number:1,createdAt:C-i,official:!1,note:void 0}],...a}},ae=(e,t,n,r,i,a,o)=>k(`croissant-cup`,e,t,`fld_games`,i*E,{description:n,tags:[`type:game`,r],uses:[`comments`],iconVersion:`ic_${e}`,canvasColor:a,canvasDarkColor:a,accentHex:o,accentSecondaryHex:a}),oe=[ae(`sunset-sprint`,`Sunset Sprint`,`Dodge traffic on the coast highway.`,`racing`,1,`#211338`,`#ff9562`),ae(`lunar-drift`,`Lunar Drift`,`Land softly on the moon with a single tank of fuel.`,`space`,3,`#0d1644`,`#91d7ff`),ae(`petal-pairs`,`Petal Pairs`,`Find six matching pairs in the garden.`,`puzzle`,5,`#143d2c`,`#ffb9cd`),ae(`stack-city`,`Stack City`,`Time each drop to build a ten-story tower.`,`arcade`,6,`#102b5c`,`#ffbd41`),ae(`echo-loop`,`Echo Loop`,`Watch the lights and play back the pattern.`,`memory`,8,`#121513`,`#cfff34`)];O.push(k(`croissant-cup`,`neon-reaper`,`Neon Reaper`,`fld_games`,12*w,{description:`Fight through the night market with a red mech. Destroy three ICE pylons and face KRONOS-IX.`,canvasColor:`#061319`,canvasDarkColor:`#061319`,accentHex:`#ff783e`,accentSecondaryHex:`#09545c`,tags:[`type:game`,`cyberpunk`,`mobile`],uses:[`comments`],iconVersion:`ic_neon`,versions:[{id:`ver_neon-reaper`,number:1,createdAt:C-12*w,authorId:D.maya.id,authorName:D.maya.displayName,official:!1,byteSize:2494642,fileCount:1,entry:`index.html`}]}),...oe,k(`croissant-cup`,`espresso-dial`,`Espresso Dial-In`,`fld_apps`,14*T,{description:`Shot timer, grind clicks, and roast notes for morning espresso.`,canvasColor:`#1c1410`,canvasDarkColor:`#1c1410`,accentHex:`#f59e0b`,accentSecondaryHex:`#b45309`,tags:[`type:app`,`coffee`]}),k(`croissant-cup`,`split-tab`,`Split the Tab`,`fld_apps`,2*E,{description:`Quick dinner receipt splitter with tip presets and Venmo links.`,canvasColor:`#ecfdf5`,canvasDarkColor:`#0f1c17`,accentHex:`#10b981`,accentSecondaryHex:`#047857`,tags:[`type:app`,`utility`]}),k(`croissant-cup`,`weekend-vinyl`,`Weekend Vinyl`,`fld_apps`,4*E,{description:`Crate shelf and random Side-A record picker for Sunday mornings.`,canvasColor:`#1e1b4b`,canvasDarkColor:`#141232`,accentHex:`#fb7185`,accentSecondaryHex:`#be123c`,tags:[`type:app`,`music`]}),k(`launch-checklist-live`,`weekly-metrics`,`Weekly Metrics`,null,26*T,{description:`Active people and published artifacts by week.`,accentHex:`#a5b4fc`,accentSecondaryHex:`#4338ca`}),k(`q4-design-review`,`interview-notes`,`Customer Interviews`,`fld_design`,30*T,{description:`What five teams said about sharing.`,accentHex:`#fda4af`,accentSecondaryHex:`#be123c`}),k(`launch-checklist-live`,`pricing-calculator`,`Pricing Calculator`,null,4*E,{description:`Compare seats and storage.`,accentHex:`#fcd34d`,accentSecondaryHex:`#b45309`}),k(`brand-identity-board`,`launch-poster`,`Launch Poster`,`fld_mkt`,6*E,{description:`The poster for the release.`,accentHex:`#c4b5fd`,accentSecondaryHex:`#6d28d9`})),C-55*w,C-14*w,D.leo.id,D.leo.displayName,D.leo.tone,C-55*w,C-55*w,D.maya.id,D.maya.displayName,D.maya.tone,C-14*w,C-14*w,C-3*T,C-2*T,D.priya.id,D.priya.displayName,D.priya.tone,C-3*T,C-3*T,C-2*E,C-+E,D.agent.id,D.agent.displayName,D.agent.tone,C-+E,C-+E,C-95*w,C-95*w,D.sam.id,D.sam.displayName,D.sam.tone,C-95*w,C-95*w,C-4*T,C-4*T,D.priya.id,D.priya.displayName,D.priya.tone,C-4*T,C-4*T,C-18*w,C-9*w,D.leo.id,D.leo.displayName,D.leo.tone,C-18*w,C-18*w,D.maya.id,D.maya.displayName,D.maya.tone,C-9*w,C-9*w,C-6*T,C-6*T,D.leo.id,D.leo.displayName,D.leo.tone,C-6*T,C-6*T,C-55*w,C-95*w,C-3*T,C-+E;function se(e){if(!e)return[];let t=[];return e.db&&t.push(`db`),e.user&&t.push(`user`),e.comments&&t.push(`comments`),(Array.isArray(e.connectors)&&e.connectors.length||e.connectors&&typeof e.connectors==`object`&&Object.keys(e.connectors).length)&&t.push(`connectors`),t}[...S.map((e,t)=>{let n=Object.keys(e.files),r=Object.values(e.files).reduce((e,t)=>e+t.length,0);return{id:`builtin-${e.id}`,title:e.title,description:e.description,kind:n.length===1?`single`:`folder`,scope:`builtin`,versionId:`ver_builtin_${e.id}`,canManage:!1,aliases:[...e.aliases],capabilities:se(e.capabilities),matches:[],files:n,fileCount:n.length,byteSize:r,entry:`index.html`,instructions:e.instructions,previewHtml:e.previewHtml,previewSlug:`q4-design-review`,updatedAt:C-(t+1)*E}}),C-6*E,C-9*E];var ce=function(e,t,n){let r=Promise.resolve();function i(e){let t=new Event(`vite:preloadError`,{cancelable:!0});if(t.payload=e,window.dispatchEvent(t),!t.defaultPrevented)throw e}return r.then(t=>{for(let e of t||[])e.status===`rejected`&&i(e.reason);return e().catch(i)})},le,ue,de,fe=t((()=>{le=(e,t)=>t?e.replace(/\{(\w+)\}/g,(e,n)=>n in t?String(t[n]):e):e,ue=(e,t,n)=>le(t,n),de=e=>(t,n)=>ue(e,t,n)})),pe,me,he=t((()=>{pe={claude:`Claude Code`,codex:`Codex`,cursor:`Cursor`},me=Object.keys(pe)})),A,ge,_e=t((()=>{fe(),A=de(`en`),ge={"disk-full":A(`The disk is full.`),"in-use":A(`Another copy of the app has this library open.`),newer:A(`A newer version of the app has used this library. Update the app to open it.`),parts:A(`A part of the app is missing or damaged. Install the app again.`),"no-room":A(`Before a new version opens your library for the first time, the app makes a copy of the database. There is too little space for it.`),"no-copy":A(`Before a new version opens your library for the first time, the app makes a copy of the database. This time it could not.`),linked:A(`Before a new version opens your library for the first time, the app makes a copy of the database. It cannot do that here, because a folder of the database is a link to another place.`),"put-back":A(`The database is as it was before the update.`),failed:A(`The log says more.`)}}));function j(e,t={},...n){let r=document.createElement(e);for(let[e,n]of Object.entries(t))typeof n==`function`?r.addEventListener(e,n):n===!0?r.setAttribute(e,``):typeof n==`string`&&r.setAttribute(e,n);return r.append(...n.filter(e=>e!==!1&&e!=null)),r}function M(e,t=16,n=``){let r=(e,t)=>{let n=document.createElementNS(`http://www.w3.org/2000/svg`,e);for(let[e,r]of Object.entries(t))e!==`key`&&n.setAttribute(e,r);return n},i=r(`svg`,{width:String(t),height:String(t),viewBox:`0 0 24 24`,fill:`none`,stroke:`currentColor`,"stroke-width":`2`,"stroke-linecap":`round`,"stroke-linejoin":`round`,"aria-hidden":`true`,class:n});return i.append(...{"arrow-left":[[`path`,{d:`m12 19-7-7 7-7`,key:`1l729n`}],[`path`,{d:`M19 12H5`,key:`x3x0zl`}]],check:[[`path`,{d:`M20 6 9 17l-5-5`,key:`1gmf2c`}]],"chevron-down":[[`path`,{d:`m6 9 6 6 6-6`,key:`qrunsl`}]],"chevron-left":[[`path`,{d:`m15 18-6-6 6-6`,key:`1wnfg3`}]],"chevron-right":[[`path`,{d:`m9 18 6-6-6-6`,key:`mthhwq`}]],"chevrons-up-down":[[`path`,{d:`m7 15 5 5 5-5`,key:`1hf1tw`}],[`path`,{d:`m7 9 5-5 5 5`,key:`sgt6xg`}]],circle:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}]],"circle-alert":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`line`,{x1:`12`,x2:`12`,y1:`8`,y2:`12`,key:`1pkeuh`}],[`line`,{x1:`12`,x2:`12.01`,y1:`16`,y2:`16`,key:`4dfq90`}]],"circle-arrow-up":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m16 12-4-4-4 4`,key:`177agl`}],[`path`,{d:`M12 16V8`,key:`1sbj14`}]],"circle-check":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m16 9-5.5 5.5L8 12`,key:`xofnsj`}]],"circle-x":[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`m15 9-6 6`,key:`1uzhvr`}],[`path`,{d:`m9 9 6 6`,key:`z0biqf`}]],"cloud-off":[[`path`,{d:`M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057`,key:`1uxyv8`}],[`path`,{d:`M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78`,key:`99tcn7`}],[`path`,{d:`m2 2 20 20`,key:`1ooewy`}]],copy:[[`rect`,{width:`14`,height:`14`,x:`8`,y:`8`,rx:`2`,ry:`2`,key:`17jyea`}],[`path`,{d:`M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2`,key:`zix9uf`}]],ellipsis:[[`circle`,{cx:`12`,cy:`12`,r:`1`,key:`41hilf`}],[`circle`,{cx:`19`,cy:`12`,r:`1`,key:`1wjl8i`}],[`circle`,{cx:`5`,cy:`12`,r:`1`,key:`1pcz8c`}]],globe:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20`,key:`13o1zl`}],[`path`,{d:`M2 12h20`,key:`9i4pu4`}]],info:[[`circle`,{cx:`12`,cy:`12`,r:`10`,key:`1mglay`}],[`path`,{d:`M12 16v-4`,key:`1dtifu`}],[`path`,{d:`M12 8h.01`,key:`e9boi3`}]],"key-round":[[`path`,{d:`M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z`,key:`1s6t7t`}],[`circle`,{cx:`16.5`,cy:`7.5`,r:`.5`,fill:`currentColor`,key:`w0ekpg`}]],laptop:[[`path`,{d:`M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z`,key:`1pdavp`}],[`path`,{d:`M20.054 15.987H3.946`,key:`14rxg9`}]],"loader-circle":[[`path`,{d:`M21 12a9 9 0 1 1-6.219-8.56`,key:`13zald`}]],lock:[[`rect`,{width:`18`,height:`11`,x:`3`,y:`11`,rx:`2`,ry:`2`,key:`1w4ew1`}],[`path`,{d:`M7 11V7a5 5 0 0 1 10 0v4`,key:`fwvmzm`}]],"lock-open":[[`rect`,{width:`18`,height:`11`,x:`3`,y:`11`,rx:`2`,ry:`2`,key:`1w4ew1`}],[`path`,{d:`M7 11V7a5 5 0 0 1 9.9-1`,key:`1mm8w8`}]],"log-out":[[`path`,{d:`m16 17 5-5-5-5`,key:`1bji2h`}],[`path`,{d:`M21 12H9`,key:`dn1m92`}],[`path`,{d:`M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4`,key:`1uf3rs`}]],"maximize-2":[[`path`,{d:`M15 3h6v6`,key:`1q9fwt`}],[`path`,{d:`m21 3-7 7`,key:`1l2asr`}],[`path`,{d:`m3 21 7-7`,key:`tjx5ai`}],[`path`,{d:`M9 21H3v-6`,key:`wtvkvv`}]],"message-circle":[[`path`,{d:`M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719`,key:`1sd12s`}]],monitor:[[`rect`,{width:`20`,height:`14`,x:`2`,y:`3`,rx:`2`,key:`48i651`}],[`line`,{x1:`8`,x2:`16`,y1:`21`,y2:`21`,key:`1svkeh`}],[`line`,{x1:`12`,x2:`12`,y1:`17`,y2:`21`,key:`vw1qmm`}]],"panel-left":[[`rect`,{width:`18`,height:`18`,x:`3`,y:`3`,rx:`2`,key:`afitv7`}],[`path`,{d:`M9 3v18`,key:`fh3hqa`}]],plus:[[`path`,{d:`M5 12h14`,key:`1ays0h`}],[`path`,{d:`M12 5v14`,key:`s699le`}]],"rotate-ccw-clock":[[`path`,{d:`M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8`,key:`1357e3`}],[`path`,{d:`M3 3v5h5`,key:`1xhq8a`}],[`path`,{d:`M12 7v5l4 2`,key:`1fdv2h`}]],server:[[`rect`,{width:`20`,height:`8`,x:`2`,y:`2`,rx:`2`,ry:`2`,key:`ngkwjq`}],[`rect`,{width:`20`,height:`8`,x:`2`,y:`14`,rx:`2`,ry:`2`,key:`iecqi9`}],[`line`,{x1:`6`,x2:`6.01`,y1:`6`,y2:`6`,key:`16zg32`}],[`line`,{x1:`6`,x2:`6.01`,y1:`18`,y2:`18`,key:`nzw8ys`}]],settings:[[`path`,{d:`M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915`,key:`1i5ecw`}],[`circle`,{cx:`12`,cy:`12`,r:`3`,key:`1v7zrd`}]],share:[[`path`,{d:`M12 2v13`,key:`1km8f5`}],[`path`,{d:`m16 6-4-4-4 4`,key:`13yo43`}],[`path`,{d:`M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8`,key:`1b2hhj`}]],trash:[[`path`,{d:`M10 11v6`,key:`nco0om`}],[`path`,{d:`M14 11v6`,key:`outv1u`}],[`path`,{d:`M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6`,key:`miytrc`}],[`path`,{d:`M3 6h18`,key:`d0wm0j`}],[`path`,{d:`M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2`,key:`e791ji`}]],"triangle-alert":[[`path`,{d:`m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3`,key:`wmoenq`}],[`path`,{d:`M12 9v4`,key:`juzpu7`}],[`path`,{d:`M12 17h.01`,key:`p32p05`}]],"user-plus":[[`path`,{d:`M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2`,key:`1yyitq`}],[`circle`,{cx:`9`,cy:`7`,r:`4`,key:`nufk8`}],[`line`,{x1:`19`,x2:`19`,y1:`8`,y2:`14`,key:`1bvyxn`}],[`line`,{x1:`22`,x2:`16`,y1:`11`,y2:`11`,key:`1shjgl`}]],"user-round-check":[[`path`,{d:`M2 21a8 8 0 0 1 13.292-6`,key:`bjp14o`}],[`circle`,{cx:`10`,cy:`8`,r:`5`,key:`o932ke`}],[`path`,{d:`m16 19 2 2 4-4`,key:`1b14m6`}]],users:[[`path`,{d:`M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2`,key:`1yyitq`}],[`path`,{d:`M16 3.128a4 4 0 0 1 0 7.744`,key:`16gr8j`}],[`path`,{d:`M22 21v-2a4 4 0 0 0-3-3.87`,key:`kshegd`}],[`circle`,{cx:`9`,cy:`7`,r:`4`,key:`nufk8`}]],x:[[`path`,{d:`M18 6 6 18`,key:`1bl5f8`}],[`path`,{d:`m6 6 12 12`,key:`d8bk6v`}]]}[e].map(([e,t])=>r(e,t))),i}var N,ve=t((()=>{N=(e,t,n,r={})=>j(`button`,{type:`button`,class:t,click:n,...r},...[e].flat())}));function ye({at:e,by:t}){let n=new Date(e).toDateString(),r=Se(e),i=new Date;i.setDate(i.getDate()-1);let a=n===new Date().toDateString()?P(`Changed today at {time}`,{time:r}):n===i.toDateString()?P(`Changed yesterday at {time}`,{time:r}):P(`Changed on {date}`,{date:new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`})});return t?P(`{changed} by {name}`,{changed:a,name:t}):a}function be(e){let t=Math.floor((Date.now()-e)/6e4);return t<1?P(`Compared just now`):t<60?t===1?P(`Compared 1 minute ago`):P(`Compared {n} minutes ago`,{n:t}):P(`Compared on {date}`,{date:new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`})})}function xe(e,{mac:t,act:n,close:r,signIn:i,settings:a,draw:o}){let{title:s,versions:c,server:l=``,at:u,ending:d}=e,f=P(t?`This Mac`:`This computer`),p={title:s,server:l,here:f};u!==`choose`&&(we=``);let m=(t=e.press?.place,r=e.press?.move)=>e.press&&r&&n(r,t,e.press.state,e.press.seen,e.press.here),h=e=>({title:e.length>20&&e}),g=(e,t)=>N(e,`btn primary`,t,h(e)),_=(e,t)=>N(e,`btn`,t,h(e)),v=(e,t,n,r)=>j(`div`,{class:`fact`},M(e),j(`dt`,{},t,r&&j(`span`,{},` · `+r)),j(`dd`,{},n)),ee=(e,t,n)=>j(`div`,{class:`row option`},j(`div`,{class:`main`},j(`b`,{},e),j(`small`,{},t)),n),te=(e,t,n,r,i)=>j(`div`,{class:`banner`,"data-tone":e,role:e===`bad`?`alert`:`status`},M(t,18),j(`div`,{},n&&j(`b`,{},n),r,i)),ne=e.press?.seen===void 0?P(`{here} got a newer version, so nothing was sent. Look at what goes now, then send again.`,p):P(`{here} got a newer version, so nothing was sent. Look at both, then choose again.`,p);function y(){let t=e.places??[],n=t.find(({id:e})=>e===we)??t.find(({signedIn:e})=>e)??t[0];if(!n)return{body:[j(`p`,{},P(`There is no other server to send it to.`))],foot:[_(P(`Close`),r)]};let a={server:n.server,n:c};return{body:[d?.is===`newer-here`&&te(``,`info`,null,ne),j(`div`,{class:`rows clip`,role:`radiogroup`,"aria-label":P(`Account`)},...t.map(({id:e,server:t,account:r,signedIn:i})=>j(`label`,{class:`row choice`},j(`input`,{type:`radio`,name:`place`,value:e,checked:e===n.id,change:()=>{we=e,o(),document.querySelector(`.move input[name=place]:checked`)?.focus()}}),j(`div`,{class:`main wrap`},j(`b`,{},t),j(`small`,{},i?r:P(`{account} · Signed out`,{account:r})))))),j(`dl`,{},v(`lock`,P(`It is private there`),P(`Only you and the administrators of {server} can open it until you share it.`,a)),v(`server`,P(c===1?`Its version goes to {server}`:`All {n} versions go to {server}`,a),P(`The title, description and tags go only this first time.`)),v(`monitor`,P(`These stay on {here}`,p),P(`Comments, sharing, shared data, connections and the official mark.`)))],foot:[t.some(({id:e,server:t})=>e!==n.id&&t===n.server)&&j(`small`,{},n.account),_(P(`Cancel`),r),n.signedIn?g(P(`Send to {server}`,a),()=>m(n.id)):g(P(`Sign in to {server}`,a),()=>i(n.id))]}}function b(){return{body:[d?.is===`stopped`&&te(``,`info`,null,P(`Stopped. Nothing was changed.`)),j(`dl`,{},v(`monitor`,P(`Only the newest version comes`),P(`With its title, description and tags. You can then open it without internet. A Word, Excel or PowerPoint file opens in another program.`)),v(`server`,P(`These stay on {server}`,p),P(`Older versions, comments, sharing, shared data, connections and the official mark.`)))],foot:[_(P(`Cancel`),r),N(P(`Get to {here}`,p),`btn primary`,()=>m(),{...h(P(`Get to {here}`,p)),"data-first":!0})]}}function x(){let{n:t=1,total:r=1}=e,i=e.move===`take`?t<2?P(`Saving your version`):P(`Getting the version of {server}`,p):e.move===`get`||e.move===`first-get`?P(`Getting the newest version`):r>1?P(`Sending version {n} of {total}`,{n:t,total:r}):P(`Sending the newest version`);return{body:[j(`div`,{class:`going`},j(`p`,{role:`status`},i),j(`progress`,{"aria-label":i,max:String(r),value:r>1&&e.move!==`take`&&String(t-.5)})),j(`p`,{class:`lead`},P(`You can close this message. The transfer goes on while Reslope is open.`),r>1&&e.move!==`take`&&` `+P(`If you stop, the versions already on {server} stay there.`,p))],foot:[_(P(`Stop`),()=>n(`stop`))]}}function re(o){let c=(e,t,...n)=>({body:[te(`bad`,`circle-alert`,e,t)],foot:n}),u=e.move===`first-get`,d=u||e.move===`get`||e.move===`take`,h=(e.move===`take`?P(`Your artifact was not changed.`):P(`Nothing was changed on {here}.`,p))+` `,v=t=>e.press?.seen===void 0?g(t,()=>m()):g(P(`Choose again`),()=>n(`compare`)),ee=s?v(P(`Try again`)):g(P(`Try again`),()=>n(`compare`)),ne=P(`The artifact is not on {here} yet.`,p)+` `,y=v(P(d?`Get again`:`Send again`)),b=`skip`in o?o.skip:void 0,x=`version`in o?o.version??1:1,re=b===`newest`?` `+P(`Make a smaller version. Then you can skip this one.`):b?` `+P(`You can skip version {n}. It stays on {here}, and the newest version on {server} will still be complete.`,{n:x,server:l,here:f}):``,S=typeof b==`object`?g(P(`Skip version {n}`,{n:x}),()=>n(`skip`,e.press?.place,e.press?.state,b.id)):null;switch(o.is){case`refused`:{let{version:e=1,reason:t,first:i}=o;if(d)return c(P(u?`{here} did not take the artifact`:`{here} did not take the new version`,p),h+P(`{here} says: “{reason}”`,{here:f,reason:t}),_(P(`Close`),r),y);if(i&&e===1&&!o.nothing)return c(P(`{server} did not take version {n}`,{server:l,n:e}),P(`{server} says: “{reason}”`,{server:l,reason:t})+` `+P(`We could not confirm what arrived on {server}.`,p),_(P(`Close`),r),g(P(`Check again`),()=>n(`compare`)));let a=i?e>2?P(`Versions 1 to {n} are there.`,{n:e-1}):P(e===2?`Version 1 is there.`:`Nothing was sent.`):o.nothing?P(`Nothing was sent.`):P(`The versions that were sent before it are there.`);return c(P(`{server} did not take version {n}`,{server:l,n:e}),a+` `+P(`{server} says: “{reason}”`,{server:l,reason:t})+re,_(P(`Close`),r),...S?[S]:[y])}case`too-large`:{let e=e=>P(`{size} MB`,{size:(e/1e6).toFixed(1).replace(`.0`,``)});return u?c(P(`“{name}” is too large to get`,{name:o.name}),h+P(`It has {size}, and an Office file can have at most {limit} the first time.`,{size:e(o.size),limit:e(o.limit)}),_(P(`Close`),r)):d?c(P(`“{name}” is too large for a copy`,{name:o.name}),P(`It has {size}, and an Office file can have at most {limit} the first time. So your version cannot be saved, and nothing was changed.`,{size:e(o.size),limit:e(o.limit)}),_(P(`Close`),r),y):c(P(`“{name}” is too large to send`,{name:o.name}),P(`It has {size}, and an Office file can have at most {limit} the first time. Nothing was sent.`,{size:e(o.size),limit:e(o.limit)})+re,_(P(`Close`),r),...S?[S]:[])}case`library`:return c(P(`The library on {here} did not answer`,p),P(`Try again. If it happens again, restart the library in Settings.`),_(P(`Open Settings`),a),g(P(`Try again`),()=>n(`compare`)));case`file`:return c(P(`Get and Send do not work now`),P(`Reslope cannot read the file that remembers what is on which server. Your artifacts are safe. Put the file “{file}” back from a backup, then try again.`,{file:`links.json`}),_(P(t?`Show in Finder`:`Show in folder`),()=>n(`file`)),g(P(`Try again`),()=>n(`compare`)));case`gone`:return c(P(`You cannot open it on {server} any more`,p),P(`It was deleted there, or you lost access to it. Ask its owner to share it with you, then get it again.`),g(P(`Close`),r));case`away`:return o.why===`signed-out`?c(P(`You are signed out of {server}`,p),ne+P(`Sign in, then get it again.`),_(P(`Close`),r),g(P(`Sign in to {server}`,p),()=>i(e.place))):o.why===`busy`?c(P(`{server} is busy`,p),ne+P(`Wait a minute, then try again.`),_(P(`Close`),r),ee):c(P(`{server} did not answer`,p),ne+P(`Check your internet connection, then try again.`),_(P(`Close`),r),ee);case`other-account`:return o.account?c(P(`It is linked to another account on {server}`,p),P(`It is already on {here}, for {account}. Get and send its versions with that account.`,{here:f,account:o.account}),_(P(`Close`),r),g(P(`Use {account}`,{account:o.account}),()=>n(`pick`))):c(P(`It is linked to another account on {server}`,p),P(`It is already on {here}, for an account that is not in this app.`,p),_(P(`Close`),r),g(P(`Open on {here}`,p),()=>n(`here`)));case`other-gets`:return c(P(`Another account gets it now`),P(`{account} is getting it now. Wait until it is on {here}.`,{here:f,account:o.account??P(`Another account`)}),g(P(`Close`),r));case`linked-elsewhere`:return c(P(`Its copy on {here} is linked to another artifact`,p),P(`Nothing was replaced. Getting it again makes a new copy.`),_(P(`Close`),r),y);case`unsure`:return c(P(`Could not confirm it`),P(`{here} did not say whether it has the new version. Trying again writes nothing twice.`,p),_(P(`Close`),r),v(P(`Try again`)));default:return d?c(P(`The answer from {server} was cut off`,p),h+P(`Try again.`),_(P(`Close`),r),v(P(`Try again`))):c(P(`The Send did not finish`),P(`{here} and {server} may not have the same versions now. Compare them, then send the rest.`,p),_(P(`Close`),r),g(P(`Compare`),()=>n(`compare`)))}}function S(){let{link:t={there:!1},comparing:r,here:a,there:o,more:s,account:c,place:u}=e,{state:h,notSent:y=0,maySend:b,notChecked:x,checkedAt:re}=t,S=e.onServer?_(P(`Open on {here}`,p),()=>n(`here`)):u&&t.there?_(P(`Open on {server}`,p),()=>n(`open`)):null,C={n:y,server:l,here:f},w=``,T=null,E=null,D=null,ie=``;if(x){let e=h&&t.there?` `+P(`This is what was known last.`):``;w=P(x===`offline`?`{server} did not answer.`:x===`busy`?`{server} is busy. Wait a minute, then try again.`:`You are signed out of {server}.`,p)+e,T=x===`signed-out`?g(P(`Sign in to {server}`,p),()=>i(u)):t.there?g(P(`Check again`),()=>n(`compare`)):g(P(`Try again`),()=>m())}else if(h===void 0)w=P(`The first transfer stopped early. Select Send to resume.`),T=g(P(`Send`),()=>m());else if(h===`not-sent`&&!t.there)w=P(`Not sent to {server} yet.`,p),T=g(P(`Send to {server}`,p),()=>m());else if(h===`same`)w=P(`Both have the same newest version.`),E=S;else if(h===`not-sent`)w=P(y===1?`1 version from {here} is not on {server} yet.`:`{n} versions from {here} are not on {server} yet.`,C),E=S,b?T=g(y===1?P(`Send 1 version`):P(`Send {n} versions`,C),()=>m()):ie=P(`You can open it on {server}, but not change it there. So you can get versions, but not send them.`,p);else if(h===`gone-there`)w=P(`It was deleted on {server}, or you lost access to it. Your artifact on {here} is not affected.`,p),D=j(`div`,{class:`rows`},ee(P(`Send it again as a new artifact`),P(`It gets a new link on {server}. It is private there.`,p),_(P(`Send as new artifact`),()=>m())),ee(P(`Disconnect it from {server}`,p),P(`It stays on {here}. Reslope no longer looks for it on {server}.`,p),_(P(`Disconnect`),()=>n(`split`))));else if(h===`newer-there`)w=P(`{server} has a newer version. Only the newest one comes. Older ones stay on {server}.`,p),E=S,T=g(P(`Get newest version`),()=>m());else{let t=h===`both-changed`,i=!!e.press,s=e=>e?ye(e)+`. `:``;w=P(t?`It was changed on {here} and on {server}.`:`The version that both had is no longer on {here}. So Reslope cannot tell what is new here.`,p)+(i&&b?` `+P(`Which one do you want as the newest on both?`):``),E=S,!i&&!r&&(T=g(P(`Check again`),()=>n(`compare`))),b||(ie=P(`You can open it on {server}, but not change it there.`,p)),i&&(D=j(`div`,{class:`rows`},b&&ee(P(`Your version from {here}`,p),s(a)+(t?y===1?P(`Your new version goes to {server}.`,p):P(`Your {n} new versions go to {server}.`,C):P(`Only your newest version goes to {server}.`,p))+` `+P(`The version there stays in its list of versions.`),_(P(`Keep mine`),()=>m(void 0,`keep`))),ee(P(`The version from {server}`,p),s(o)+P(`It comes to {here}. Yours is saved first, as a separate private artifact on {here}.`,p),_(P(`Take theirs`),()=>m(void 0,`take`)))))}let O=d?.is===`stopped`&&e.move!==`get`&&e.press?.seen===void 0?{n:d.n,total:d.total,server:l,first:d.first&&d.n>0}:void 0,k=O&&{n:O.n,total:O.total,server:l},ae=O&&k?O.n?(O.first?P(`Stopped. {n} of {total} versions are on {server}.`,k):P(`Stopped. {n} of {total} versions were sent.`,k))+` `+P(`The next Send goes on from there.`):P(`Stopped.`):``,oe=d?.is===`taken`&&d.title,se=d?.is===`got`?P(`The newest version is on {here}.`,p):d?.is===`taken`?P(`{here} now has the version of {server}.`,p)+(oe?` `+P(`Your version is saved as “{title}”, a separate private artifact on {here}.`,{title:oe,here:f}):``):``,ce=ae||(d?.is===`stopped`?e.move===`take`?P(`Stopped. Your artifact was not changed.`):P(`Stopped. Nothing was changed.`):d?.is===`changed-here`?P(`It was changed on {here} before the new version could come. Nothing was replaced.`,p):d?.is===`moved-on`?d.sent?P(`{server} got another version. Look at it and choose again.`,p):P(`{server} got another version while you were choosing. Nothing was changed. Look at it and choose again.`,p):d?.is===`newer-here`?ne:d?.is===`back`?P(`It is on {server} again. People who can open it there will see what you send.`,p):``);return{body:[ce&&te(``,`info`,null,ce),se&&te(`good`,`circle-check`,null,se,oe&&N(P(`Open your version`),`link`,()=>n(`mine`))),!(se&&h===`same`)&&!(ae&&h===`not-sent`&&!x)&&j(`p`,{},w),ie&&j(`p`,{class:`lead`},ie),!D&&j(`dl`,{},a&&v(`monitor`,f,ye(a)),v(`server`,l,O?.first&&k?O.n===1?P(`Has the first version`):P(`Has the first {n} versions`,k):o?ye(o):!t.there&&h===`not-sent`&&!x?P(`Nothing is there yet`):P(r?`Asking…`:`Not known now`),c)),D,s&&N(P(`Send to another server`),`link`,()=>n(`pick`))],foot:[j(`small`,{},r?P(`Comparing…`):re?be(re):``),E,T]}}let{body:C,foot:w}=u===`loading`?{body:[j(`p`,{class:`lead`,role:`status`},P(`One moment…`))],foot:[]}:u===`choose`?y():u===`get`?b():u===`run`?x():u===`links`?{body:[j(`p`,{},P(`It is on more than one server. Which one do you mean?`)),j(`div`,{class:`rows clip`},...(e.links??[]).map(({server:e,state:t,account:r},i,a)=>j(`button`,{type:`button`,class:`pick`,click:()=>n(`pick`,String(i))},j(`span`,{},j(`b`,{},e),r&&a.some((t,n)=>n!==i&&t.server===e)&&j(`small`,{},r),j(`small`,{},t?Ce[t](e):P(`Not finished`))),M(`chevron-right`)))),e.more&&N(P(`Send to another server`),`link`,()=>n(`pick`))],foot:[_(P(`Close`),r)]}:u===`problem`&&d?re(d):S(),T=s?u===`choose`?P(`Send “{title}” to a server`,p):e.move===`first-get`?P(`Get “{title}” to {here}`,p):P(l?`“{title}” on {server}`:`“{title}”`,p):P(`Get and Send`);return j(`div`,{class:`scrim move top`,click:e=>{e.target===e.currentTarget&&r()}},j(`div`,{class:`dialog`,role:`dialog`,"aria-labelledby":`moves`},j(`header`,{},j(`h2`,{id:`moves`,...u===`loading`&&{tabindex:`-1`,"data-first":!0}},T),N(M(`x`),`btn ghost icon`,r,{"aria-label":P(`Close`),"data-first":u!==`get`})),j(`div`,{class:`body`},...C),w.some(Boolean)&&j(`footer`,{},...w)))}var P,Se,Ce,we,Te=t((()=>{fe(),ve(),P=de(`en`),Se=e=>new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}),Ce={same:()=>P(`Same on both`),"not-sent":()=>P(`Changes not sent`),"newer-there":e=>P(`Newer on {server}`,{server:e}),"both-changed":()=>P(`Changed on both`),"unknown-here":()=>P(`Changed on both`),"gone-there":e=>P(`Not found on {server}`,{server:e})},we=``}));function Ee(e,t){let n=(e,t)=>{let n=0;for(;n<e.length&&e[n]===t[n];)n++;return n},r=e=>[...e].reverse().join(``);return Math.max(...t.map(t=>n(r(e),r(t))))<Math.max(...t.map(t=>n(e,t)))}function De(e){let[t,n,r]=e.map(e=>e/255).map(e=>e<=.04045?e/12.92:((e+.055)/1.055)**2.4);return .2126*t+.7152*n+.0722*r}function Oe(e,t){let[n,r]=[De(e),De(t)].sort((e,t)=>e-t);return(r+.05)/(n+.05)}function ke(e){let t=Me(e),[n,r]=Oe(t,Ae)>=Oe(t,je)?[Ae,je]:[je,Ae],i=e=>{let i=Pe(t,n,e);return Oe(i,n)>=4.5?i:Pe(t,r,e)},a=i(.08),o=i(.14),s=[.3,.2,.1,0].map(e=>Pe(n,t,e)).find(e=>[t,a,o].every(t=>Oe(t,e)>=4.5))??n;return{back:e,text:Ne(n),quiet:Ne(s),line:Ne(Pe(t,n,.14)),hover:Ne(a),press:Ne(o)}}var Ae,je,Me,Ne,Pe,Fe,Ie=t((()=>{Ae=[0,0,0],je=[255,255,255],Me=e=>[1,3,5].map(t=>parseInt(e.slice(t,t+2),16)),Ne=e=>`#`+e.map(e=>e.toString(16).padStart(2,`0`)).join(``),Pe=(e,t,n)=>e.map((e,r)=>Math.round(e+(t[r]-e)*n)),Fe=e=>e?`color-mix(in oklab, var(--card) 90%, ${e})`:`var(--card)`})),Le=n({});function Re(e){clearTimeout(Lt),K=e,e&&(Lt=setTimeout(()=>{K=``,ze()},4e3)),B===`add`?ze():I(),e&&document.activeElement?.scrollIntoView?.({block:`nearest`})}function ze(){document.querySelector(`.toast`)?.remove(),K&&In.before(Rt())}function Be(e){return e.number<z.number?!1:(z=e,zt&&(z.move=void 0),!0)}function F(e,t=null,n=!1){q++,Ke(),e!==`sign-in`&&(G=t,R.stopSignIn()),B=e,Gt=n,V=!1,H=U=null,W={address:e===`add`&&t?t.server:``},K=``,I(),document.querySelector(`[data-first]`)?.focus()}async function Ve(e,t,n=!1){let r=++q;W={...W,checking:!0},t&&(W.starting={step:`starting`,name:t.name,address:t.address,expected:n?void 0:t.account,another:n,isNew:!1},B=`sign-in`,V=!1),I();let i=await e().then(()=>!0,()=>!1);return await Bt(),r!==q||((i||t)&&F(z.signingIn?`sign-in`:null),i)}async function He(){let e=++q;W={...W,checking:!0},K=``,I();let t=await R.retry();await Bt(),e===q&&(W={address:``},Re(t||z.trouble!==`down`?``:z.status?L(`{name} still answers with error {status}`,{name:J()?.name??``,status:z.status}):L(`{name} still can’t be reached`,{name:J()?.name??``})),document.activeElement===document.body&&Pn())}function Ue(e){F(null),R.open(e)}async function We(){let e=q;if(await Bt(),e!==q)return;let t=J();t?.shared?Ge(!0):t&&Ve(()=>R.addAccount(t.id),t,!0)}function Ge(e){e&&(Ke(),Ut()&&(G=null),z.reader?.said?.open===`more`&&mt(`more`,!1)),V=e,I(),(e&&document.querySelector(`.menu [aria-checked=true]`)||(e?document.querySelector(`.menu button`):Kt()))?.focus()}function Ke(){z.move&&(z.move=void 0,zt++,R.move(`close`,``,``,``,``).catch(()=>{}).then(()=>R.state()).finally(()=>{zt--}).then(Pt,()=>{}))}function qe(e){if(Wt()){if(G?.server!==e.server)return Re(L(`The link was not opened. Finish here, then open it again.`));G={...e,accounts:G.accounts}}else if(F(e.accounts.length?null:`add`,e.accounts.length===1?null:e),e.accounts.length===1)return void R.openLink(e.address,e.accounts[0]);It=Date.now()+1e3,Je(document),setTimeout(()=>Je(document),1010),B&&R.openLink(e.address,``)}function Je(e){for(let t of e.querySelectorAll(`[data-early]`))Date.now()<It?t.setAttribute(`aria-disabled`,`true`):t.removeAttribute(`aria-disabled`)}function Ye(e){let t=z.servers.find(({id:t})=>t===e);if(!t)return F(`add`);Ke(),Ve(()=>R.signIn(t.id),t)}async function Xe(e,t){let n=++q;W={...W,address:e,checking:!0},I();let r=e.trim()?await R.check(e,t).catch(()=>({problem:`invalid`,address:e})):{problem:`empty`,address:e};if(n!==q)return;if(`problem`in r){let{problem:t,address:n,release:i,status:a,retryAfter:o}=r;W={address:e,problem:t,shown:n,release:i,status:a,busyUntil:o&&Date.now()+o*1e3}}else if(await Ve(R.add))return;else W={address:e,problem:`unsaved`};I();let i=document.querySelector(W.problem===`insecure`?`#allow`:`#address`);i.focus(),document.querySelector(`.acts`).scrollIntoView({block:`nearest`}),i.id===`address`&&i.setSelectionRange(i.value.length,i.value.length)}function Ze(e){let{status:t,shown:n=``}=W,[r,i,a]=t?[`circle-alert`,tn(n,t),nn]:$t[e];return j(`div`,{class:e===`insecure`?`msg warn`:`msg bad`,role:`alert`,id:`wrong`},M(r),j(`div`,{},j(`b`,{},e===`old`?Jt(W.release):L(i,{address:n})),e===`busy`?j(`span`,{"data-left":!0,"aria-live":`off`},an()):j(`span`,{},e===`insecure`?en():a)))}function Qe(){let{address:e,problem:t,checking:n}=W,r=t===`insecure`,i=j(`input`,{id:`address`,value:e,placeholder:`team.example.test`,autocomplete:`off`,spellcheck:`false`,readonly:n||!!G?.shortcut,"aria-invalid":t&&`true`,"aria-describedby":t&&`wrong`,"data-first":!G,input:()=>l()}),a=j(`input`,{id:`allow`,type:`checkbox`,change:()=>{o.disabled=!a.checked}}),o=j(`button`,{class:`btn primary`,disabled:r||n||t===`busy`&&!!et(),"data-wait":t===`busy`,"data-early":!!G},n&&M(`loader-circle`,16,`spin`),L(n?`Checking…`:t&&!r?`Try again`:`Continue`)),s=t&&!n&&Ze(t),c=r&&!n&&j(`label`,{class:`check`},a,L(`Connect without encryption to this server`));function l(){W={address:i.value};for(let e of[s,c])e&&e.remove();for(let e of[`aria-invalid`,`aria-describedby`])i.removeAttribute(e);o.removeAttribute(`data-wait`),o.disabled=!1,o.textContent=L(`Continue`)}return Y(j(`h1`,{...G&&rn},L(`Add a server`)),j(`p`,{},G?.shortcut?L(`Reconnect the original account on {address} to open this shortcut. Continue only if you know this server.`,{address:G.server}):G?L(`A link in your browser leads to {address}. Continue only if you know this server.`,{address:G.server}):(Gt?L(`To send an artifact, add a server first.`)+` `:``)+L(`Enter the address you use for Reslope in the browser.`)),j(`form`,{class:`card`,submit:t=>{t.preventDefault(),G&&Date.now()<It||n||Xe(i.value,r&&a.checked&&i.value===e)}},j(`div`,{class:`field`},j(`label`,{for:`address`},L(`Server address`)),i),s,c,j(`div`,{class:`acts`},o,N(L(`Cancel`),`btn ghost`,()=>F(null)))))}function $e(e,{name:t,address:n,account:r=``,expected:i,release:a,status:o,isNew:s,there:c}){let l=(e,t,n,r)=>[X(e,t),j(`h1`,{},n),j(`p`,{},r)],u=s?` `+L(`Nothing was added.`):``;switch(e){case`declined`:case`expired`:return l(`circle-x`,`danger`,L(`Sign-in wasn’t approved`),L(`{address} said the request was declined or timed out.`,{address:n})+u);case`timed-out`:return l(`circle-x`,`danger`,L(`Sign-in took too long`),L(`Your browser didn’t come back within ten minutes.`)+u);case`wrong-account`:return l(`user-round-check`,`warn`,L(`You signed in as {account}`,{account:r}),G?.shortcut?L(`Use the account that created this shortcut. Choose Switch account in your browser and sign in again.`):L(`This sign-in is for {expected} on {name}. In the browser, choose Switch account and sign in as that one.`,{name:t,expected:i??``}));case`already-signed-in`:return c?.ended?l(`key-round`,`warn`,L(`Your sign-in as {account} has ended`,{account:r}),L(`This account on {name} is already in the app. Sign in to it again, or choose another one in the browser.`,{name:t})):l(`user-round-check`,`warn`,L(`You’re already signed in as {account}`,{account:r}),L(`This account on {name} is already in the app. In the browser, choose Switch account and sign in as the other one.`,{name:t}));case`offline`:return o?l(`circle-alert`,`warn`,tn(n,o),nn):l(`cloud-off`,`warn`,L(`No answer from {address}`,{address:n}),L(`Check the address and your connection. Some servers can only be reached on a company network or VPN.`));case`busy`:return l(`circle-alert`,`warn`,L(`{name} is busy`,{name:t}),an());case`too-old`:return l(`circle-arrow-up`,`warn`,Jt(a),Yt);case`too-new`:return l(`circle-arrow-up`,`warn`,Xt,Zt);case`unsaved`:return l(Qt[0],`warn`,Qt[1],Qt[2]);case`storage`:return l(`key-round`,`warn`,L(`Your sign-in can’t be kept safely`),z.mac?L(`The app keeps it only in the system’s keychain, and the keychain can’t be used right now.`):L(`The app keeps it only in a password store. Unlock yours, or set up GNOME Keyring or KWallet. Then try again.`));case`off`:return l(`circle-alert`,`warn`,L(`Sign-in isn’t set up on this server`),L(`Ask the person who runs the server to set up sign-in.`))}}function et(){let e=Math.ceil((((B===`add`?W:z).busyUntil??0)-Date.now())/1e3),t=Math.ceil(e/60);return e>=3600?L(`{hours} h`,{hours:Math.floor(t/60)})+(t%60?` `+L(`{minutes} min`,{minutes:t%60}):``):e>0?`${Math.floor(e/60)}:${String(e%60).padStart(2,`0`)}`:``}function tt(){let e=document.querySelector(`[data-wait]`);e&&((document.querySelector(`[data-left]`)??document.querySelector(`.card > p`)).textContent=an(),e.disabled=!!et()||!!W.checking)}function nt(){let e=N(L(`Cancel`),`btn ghost`,()=>F(null)),t=Vt();if(!t){let{name:t=``,address:n=``}=J()??{};return Y(X(`globe`),j(`h1`,{},L(`Sign in to {name}`,{name:t})),j(`p`,{},L(`Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.`,{address:n})),j(`div`,{class:`acts`},ln(),e))}let{step:n,name:r,address:i,expected:a,account:o=``,release:s,another:c,there:l}=t;if(n===`starting`||n===`waiting`){let t=n===`waiting`;return Y(X(`globe`),j(`h1`,{...!t&&rn},c?L(`Add another account on {name}`,{name:r}):L(t?`Finish signing in with your browser`:`Preparing sign-in`)),j(`p`,{},G?.shortcut?L(`Sign in with the account that created this shortcut. Reslope will check your access before opening it.`):c?L(`Sign in as the other account in your browser and approve full access for Reslope. Then you return here.`):a?L(`Sign in to {name} as {expected} and approve full access for Reslope. Then you return here.`,{name:r,expected:a}):L(t?`We opened {address} in your browser. Sign in there and approve full access for Reslope. Then you return here.`:`Your browser opens {address}. Sign in there and approve full access for Reslope. Then you return here.`,{address:i})),j(`div`,{class:`msg`,role:`status`},M(`loader-circle`,16,`spin`),j(`span`,{},t?L(`Waiting for your browser…`):L(`Waiting for {address}…`,{address:i}))),j(`div`,{class:`acts`},N(L(`Open the browser again`),`btn`,()=>void R.openBrowser(),{"data-first":t,disabled:!t}),!a&&N(L(`Copy link`),`btn ghost`,()=>void R.copyAddress().then(e=>Re(L(e?`Copied`:`This link no longer works. Start the sign-in again.`))),{disabled:!t}),e))}if(n===`finishing`)return Y(X(`globe`),j(`h1`,rn,L(`Finishing your sign-in`)),j(`p`,{},L(`You’re back from your browser. Opening your account on {name}.`,{name:r})),j(`div`,{class:`msg`,role:`status`},M(`loader-circle`,16,`spin`),j(`span`,{},L(`Waiting for {address}…`,{address:i}))),j(`div`,{class:`acts`},e));if(n===`done`)return Y(X(`check`,`good`),j(`h1`,{},L(`Signed in to {name}`,{name:r})),j(`div`,{class:`rows`},j(`div`,{class:`row`},j(`i`,{class:`who`,"aria-hidden":`true`},[...o][0]?.toUpperCase()),j(`div`,{class:`main wrap`},j(`b`,{},...Nn(o)),j(`small`,{},s?`${i} · Reslope ${s}`:i)))),j(`div`,{class:`acts`},N(L(`Open {name}`,{name:r}),`btn primary`,()=>F(null),{"data-first":!0})));if(n===`already-signed-in`){let e=(e,t)=>N(L(`Try another account`),e,()=>void R.signInAgain(),{"data-first":t});return Y(...$e(n,t),j(`div`,{class:`acts`},...l?.ended?[N(L(`Sign in again`),`btn primary`,()=>void Ve(()=>R.signIn(l.id),z.servers.find(({id:e})=>e===l.id)),{"data-first":!0}),e(`btn`,!1)]:[e(`btn primary`,!0),l&&N(L(`Open {name}`,{name:r}),`btn`,()=>Ue(l.id))]))}let u=![`too-old`,`too-new`,`off`].includes(n);return Y(...$e(n,t),j(`div`,{class:`acts`},u&&on(n,()=>void R.signInAgain()),u?e:N(L(`Back`),`btn`,()=>F(null),{"data-first":!0})))}function rt(e,t){H={id:t,what:e},I(),document.querySelector(`.dialog button`)?.focus()}function it(e){Wt()||rt(`sign-out`,e)}function at(e){let{id:t=``,name:n=``,account:r=``,here:i}=J()??{};return i?Y(X(`key-round`,`warn`),j(`h1`,{},L(`Sign in to your library again`)),j(`p`,{},L(`The library doesn’t know this app any more. Signing in starts the library again, and your page stays as it is.`)),j(`div`,{class:`acts`},cn(L(`Sign in`),()=>void He()))):Y(...e?[X(`key-round`,`warn`),j(`h1`,{},L(`Sign in to {name} again`,{name:n})),j(`p`,{},L(`Your session as {account} has expired. The account stays in the menu, and your settings are kept.`,{account:r}))]:[X(`log-out`),j(`h1`,{},L(`Signed out of {name}`,{name:n})),j(`p`,{},L(`{account} stays in the menu. The artifacts stay on the server.`,{account:r}))],j(`div`,{class:`acts`},ln(),N(L(`Remove`),`btn ghost`,()=>rt(`remove`,t))))}async function ot(e=!1){Z=await R.library(),fn=Z?.login===`off`&&(fn||e),B!==`add`&&I()}function st({id:e,name:t}){let n=z.here??{is:`off`},[r,i]=n.is===`running`?[L(`The library is running`),L(`Since {time}`,{time:Sn(n.since)})]:n.is===`starting`?n.slow===`stop`?bn:[L(`The library is starting…`),n.slow?yn:L(`This usually takes a few seconds.`)]:n.is===`stopped`?[_n(n.reason)?L(`The library stopped at {time}`,{time:Sn(n.at)}):L(`The library is not running`),ge[n.reason]]:Z?.folder?[L(`The library is not running`),L(`It starts when you open it.`)]:[L(`No library yet`),L(`Open it to set it up.`)],a=(e,t,n,...r)=>j(`div`,{class:`row`,"data-id":e},j(`div`,{class:`main wrap whole`},j(`b`,{},t),j(`small`,{},n)),...r),{login:o,folder:s,used:c,free:l}=Z??{},u=[c!==void 0&&L(`{size} used`,{size:c<1e6?L(`Less than 1 MB`):pn(c)}),l!==void 0&&L(`{size} free on this disk`,{size:pn(l)})];return j(`section`,{},j(`div`,{class:`sec`},j(`div`,{},j(`h2`,{},t),j(`p`,{},L(`Your library on this computer. It works without a server and without internet.`)))),j(`div`,{class:`rows`},a(e,j(`span`,{},j(`i`,{class:`light `+n.is,"aria-hidden":`true`}),r),i,(s||n.is===`stopped`)&&N(L(`Show log`),`btn sm`,()=>void R.showLog(),{"data-first":!0}),n.is===`off`?N(L(`Open`),`btn sm`,()=>Ue(e),{"aria-label":L(`Open {name}`,{name:t}),"data-first":!0}):N(L(`Restart`),n.is===`stopped`&&!vn(n.reason)?`btn sm primary`:`btn sm`,()=>void R.restart(),{disabled:n.is===`starting`&&n.slow!==`start`})),s&&a(`folder`,s,u.filter(Boolean).join(`, `),N(z.mac?L(`Show in Finder`):L(`Show in folder`),`btn sm`,()=>void R.showFolder())),z.mac&&a(`login`,L(`Open Reslope when you log in`),L(o===`approval`?`macOS asks for your approval first.`:fn?`macOS has not allowed this. Look under Login Items in System Settings.`:`The library runs while Reslope runs. Closing the window keeps it running, quitting stops it.`),o===`approval`&&N(L(`Open System Settings`),`btn sm`,()=>void R.approveLogin()),j(`button`,{type:`button`,class:`sw`,role:`switch`,"aria-checked":String(!!o&&o!==`off`),"aria-label":L(`Open Reslope when you log in`),disabled:!o||o===`off`&&!s,click:()=>void R.openAtLogin(o===`off`).then(()=>ot(o===`off`))}))),s&&j(`p`,{class:`note`},L(`Include the data folder in your backups. Quit Reslope before you copy it by hand.`)))}async function ct(e,t){if(hn)return;hn=e,I();let n=pe[e],r=await(t?R.connectAgent(e):R.disconnectAgent(e)).then(()=>!0,()=>!1);hn=null,await ot(),r?t&&document.activeElement===document.body&&document.querySelector(`#copy`)?.focus():Re(L(t?`{name} could not be connected. Check that the library is running, then try again.`:`{name} is still connected, because the library did not answer. Try again when it is running.`,{name:n}))}function lt(e){let t=z.here?.is===`running`,n=e.find(({agent:e})=>e===mn),r=pe[mn],i={claude:L(`Run this in a terminal.`),codex:L(`Run this in a terminal.`),cursor:L(`Add this to ~/.cursor/mcp.json.`)}[mn];return j(`section`,{},j(`div`,{class:`sec`},j(`div`,{},j(`h2`,{},L(`Connect an agent`)),j(`p`,{},z.mac?L(`A connected agent has full access to your library on this Mac. It can read, change and delete everything in it.`):L(`A connected agent has full access to your library on this computer. It can read, change and delete everything in it.`)))),e.length>0&&j(`div`,{class:`rows`},...e.map(({agent:e,since:t,used:n})=>j(`div`,{class:`row`,"data-id":`agent-`+e},j(`div`,{class:`main wrap whole`},j(`b`,{},pe[e]),j(`small`,{},t===void 0?L(`Connected`):[L(`Connected {time}`,{time:Sn(t)}),n===void 0?L(`never used`):L(`last used {time}`,{time:Sn(n)})].join(`, `))),N(gn(L(`Disconnect`),hn===e),`btn sm`,()=>void ct(e,!1),{"aria-disabled":hn&&`true`,"aria-label":L(`Disconnect {name}`,{name:pe[e]})})))),j(`div`,{class:`seg`,role:`group`,"aria-label":L(`Agent`)},...me.map(e=>N(pe[e],``,()=>{mn=e,I()},{"aria-pressed":String(e===mn)}))),...n?[j(`p`,{class:`note`},i),j(`div`,{class:`code`},j(`pre`,{},n.text),N(M(`copy`),`btn ghost icon`,()=>void R.copyForAgent(mn).then(()=>Re(L(`Copied`))),{id:`copy`,"aria-label":L(`Copy`)})),j(`div`,{class:`msg`},M(`info`),j(`div`,{},j(`b`,{},L(`Reslope has to be running`)),j(`span`,{},z.mac?L(`The window can be closed. If you move the app to another folder, copy this again.`):L(`Keep Reslope open. You can minimize the window. If you move the app to another folder, copy this again.`))))]:[j(`div`,{class:`acts`},N(gn(L(`Connect {name}`,{name:r}),hn===mn),`btn`,()=>void ct(mn,!0),{"aria-disabled":hn&&`true`,disabled:!t})),!t&&j(`p`,{class:`note`},L(`Open your library first.`))])}async function ut(){F(`servers`);let e=q;Z?.agents||await ot();let t=document.querySelector(`.seg [aria-pressed=true]`);e===q&&t&&(t.focus({preventScroll:!0}),t.closest(`section`).scrollIntoView())}function dt(){let e=z.here;if(e?.is===`stopped`){let t=xn(e.at),{reason:n,restarts:r,before:i}=e,a=N(L(`Show log`),`btn`,()=>void R.showLog());if(n===`no-room`||n===`no-copy`||n===`linked`)return Y(X(`copy`,`warn`),j(`h1`,{"data-say":!0},L(`Your library is not open yet`)),j(`p`,{"data-say":!0},ge[n]),j(`div`,{class:`msg`},M(`info`),j(`div`,{},j(`b`,{},L(`The copy is your way back`)),j(`span`,{},(n===`no-room`&&Z?.free!==void 0?L(`This disk has {free} left.`,{free:pn(Z.free)})+` `:``)+L(`Without a copy, you cannot go back to the version before if this one has a problem with your library.`)))),j(`div`,{class:`acts`},cn(L(`Try again`),()=>void He()),N(L(`Open without a copy`),`btn`,()=>void R.startWith(`no-copy`)),a));if(n===`put-back`)return Y(X(`rotate-ccw-clock`),j(`h1`,{"data-say":!0},L(`Your library is as before the update`)),j(`p`,{"data-say":!0},i?L(`To open it, install version {version} of the app again.`,{version:i}):L(`To open it, install the version from before the update again.`)),j(`div`,{class:`acts`},cn(L(`Get that version`),()=>void R.getVersionBefore()),N(L(`Try this version again`),`btn`,()=>void R.restart())));let o=_n(n)&&L(`The last of {count} restarts failed at {time}.`,{time:t,count:r}),s=ge[n];return Y(X(`triangle-alert`,`danger`),j(`h1`,{"data-say":!0},L(n===`disk-full`?`Your library stopped`:`Your library could not start`)),j(`p`,{"data-say":!0},[...n===`failed`?[o,s]:[s,o],Z?.folder&&L(`Your library is still in the data folder.`)].filter(Boolean).join(` `)),j(`div`,{class:`acts`},cn(L(`Restart`),()=>void He(),!1,vn(n)?`btn`:void 0),a,Z?.folder&&N(L(`Show data folder`),`btn ghost`,()=>void R.showFolder())),i!==void 0&&(n===`failed`||n===`newer`)&&j(`div`,{class:`msg`},M(`rotate-ccw-clock`),j(`div`,{},j(`b`,{},L(`You can go back to before the update`)),j(`span`,{},L(`The app has a copy of the database from then, and nothing you made is missing in it. The version from before the update can open it.`)),N(L(`Put the copy back`),`btn sm`,()=>void R.startWith(`put-back`)))),n===`disk-full`&&j(`div`,{class:`msg`},M(`info`),j(`div`,{},j(`b`,{},L(`Free some space before you restart`)),j(`span`,{},(Z?.free===void 0?``:L(`This disk has {free} left.`,{free:pn(Z.free)})+` `)+L(`Nothing can be saved in the library until it runs.`)))))}let{first:t=!1,step:n=`folder`,restart:r=0,slow:i}=e?.is===`starting`?e:{},a=N(L(`Show log`),`btn`,()=>void R.showLog());if(i===`stop`)return Y(X(`laptop`),j(`h1`,{"data-say":!0},bn[0]),j(`p`,{"data-say":!0},bn[1]),j(`div`,{class:`acts`},a));let o=[[`folder`,L(n===`folder`?t?`Creating the data folder`:`Looking for the data folder`:t?`Data folder created`:`Data folder found`)],...n===`copy`?[[`copy`,L(`Copying the database before the update`)]]:[],[`database`,L(t?`Creating the database`:`Starting the database`)],[`library`,L(`Opening the library`)]],s=o.findIndex(([e])=>e===n);return Y(X(`laptop`),j(`h1`,{},L(t?`Setting up your library`:r?`Restarting your library`:`Starting your library`)),t?j(`p`,{},z.mac?L(`Reslope keeps a library on this Mac. It works without a server and without internet.`):L(`Reslope keeps a library on this computer. It works without a server and without internet.`)):r?j(`p`,{},L(`It stopped by itself. This is restart {count} of 3.`,{count:r})):z.servers.length>1&&j(`p`,{},L(`Your servers are ready to use meanwhile.`)),j(`ul`,{class:`steps`},...o.map(([,e],t)=>j(`li`,{class:t<s?`ok`:t>s?`todo`:``,"aria-current":t===s&&`step`,"data-say":t===s},t<s?M(`check`):t>s?M(`circle`):M(`loader-circle`,16,`spin`),e))),i&&j(`p`,{"data-say":!0},yn),i&&j(`div`,{class:`acts`},a,N(L(`Restart`),`btn`,()=>void R.restart())))}function ft(e){let{on:t,version:n}=e,r=e.is===`looking`||e.is===`loading`,i=e.is===`looking`?L(`Looking for a newer version…`):e.is===`newest`?L(`No newer version at {time}`,{time:Sn(e.at)}):e.is===`silent`?L(`Could not look for a newer version at {time}`,{time:Sn(e.at)}):e.is===`loading`?L(`Downloading version {version}. After the download, it is installed when you quit the app.`,{version:e.next}):e.is===`failed`?L(`Version {version} could not be downloaded.`,{version:e.next}):e.is===`ready`?L(`Version {version} is ready. It is installed when you quit the app.`,{version:e.next}):e.is===`found`?z.mac?L(`There is version {version}. To let the app update itself, move it to the Applications folder.`,{version:e.next}):L(`There is version {version}. Install it over this one.`,{version:e.next}):``,a=(e.is===`found`||e.is===`failed`)&&N(L(`Get version {version}`,{version:e.next}),`btn sm primary`,()=>void R.getUpdate(),{id:`update`}),o=e.is===`ready`?N(L(`Restart to update`),`btn sm primary`,()=>void R.getUpdate(),{id:`update`}):e.is!==`found`&&N(gn(L(`Look now`),r),`btn sm`,()=>void R.lookForUpdate(),{"aria-disabled":r&&`true`});return j(`section`,{},j(`div`,{class:`sec`},j(`div`,{},j(`h2`,{},L(`Updates`)))),j(`div`,{class:`rows`},j(`div`,{class:`row`,"data-id":`version`},j(`div`,{class:`main wrap whole`},j(`b`,{},L(`Version {version}`,{version:n})),i&&j(`small`,{role:`status`},i)),o,a),j(`div`,{class:`row`,"data-id":`look`},j(`div`,{class:`main wrap whole`},j(`b`,{},L(`Look for updates`)),j(`small`,{},(z.mac?L(`At its start and once a day, the app asks GitHub for the newest version and downloads it.`):L(`At its start and once a day, the app asks GitHub for the newest version.`))+` `+L(`GitHub sees your internet address, but nothing about your servers.`))),j(`button`,{type:`button`,class:`sw`,role:`switch`,"aria-checked":String(t),"aria-label":L(`Look for updates`),click:()=>void R.lookByItself(!t)}))))}function pt(e){let[t]=e,{id:n,name:r,address:i}=t;return j(`section`,{},j(`div`,{class:`sec`},j(`div`,{},j(`h3`,{},r),j(`p`,{},i)),j(`button`,{type:`button`,class:`btn sm`,"aria-label":L(`Add account on {address}`,{address:i}),click:()=>void Ve(()=>R.addAccount(n),t,!0)},M(`user-plus`),L(`Add account`))),j(`div`,{class:`rows`},...e.map(e=>{let{id:t,account:n,title:r,signedIn:i,saved:a}=e,o=i!==void 0,s=n??L(`No account`),c=o?i?L(`Signed in`):e.expired?L(`Session expired`):L(`Signed out`):a?``:L(`Until you quit`),l=(e,t,n,r)=>N(e,t+` sm`,r,{"aria-label":n});return j(`div`,{class:`row`,"data-id":t},j(`i`,{class:`who`,"aria-hidden":`true`},o?[...s][0].toUpperCase():M(`server`,14)),j(`div`,{class:`main wrap`},j(`b`,{},...Nn(s)),c&&j(`small`,{},c)),o&&!i?l(L(`Sign in`),`btn`,L(`Sign in to {name}`,{name:r}),()=>void Ve(()=>R.signIn(t),e)):l(L(`Open`),`btn`,L(`Open {name}`,{name:r}),()=>Ue(t)),i&&l(L(`Sign out`),`btn ghost`,L(`Sign out of {name}`,{name:r}),()=>rt(`sign-out`,t)),N(M(`trash`),`btn ghost icon`,()=>rt(`remove`,t),{"aria-label":L(`Remove {name}`,{name:r})}))})))}function mt(e,t,n=z.reader){n&&(e===`back`&&Ke(),R.readerAct(e,t,Math.round(document.querySelector(`.group`)?.getBoundingClientRect().left??0),n.at))}function ht({server:e,state:t=`same`,move:n,n:r,total:i=1}){if(r)return n===`first-get`||n===`get`||n===`take`?L(`Getting…`):i>1?L(`Sending {n} of {total}`,{n:r,total:i}):L(`Sending…`);let a={same:``,"not-sent":L(`Changes not sent`),"newer-there":L(`Newer on {server}`,{server:e}),"both-changed":L(`Changed on both`),"unknown-here":L(`Changed on both`),"gone-there":L(`Not found on {server}`,{server:e})}[t];return a&&j(`span`,{class:t!==`not-sent`&&t!==`newer-there`&&`alert`},a)}function gt(){F(`servers`),document.querySelector(`#update`)?.focus()}function _t(e){let t=z.servers,n=t.findIndex(({current:e})=>e),r=e=>t.at((n+e)%t.length),i=t.length<2;return j(`button`,{type:`button`,class:`tall`,id:`account`,disabled:i,"aria-hidden":i&&`true`,"aria-label":L(`Next account`),title:!i&&L(`Next account: {name}`,{name:r(1).title})+(t.length>2?`
`+L(`With Shift: {name}`,{name:r(-1).title}):``),click:e=>Ue(r(e.shiftKey?-1:1).id)},Dn(e))}function vt(){let e=J();if(!e&&z.trouble===`loading`)return j(`header`,{class:`strip`});if(B)return j(`header`,{class:`strip`},j(`button`,{type:`button`,class:`back`,click:()=>F(null)},M(`arrow-left`,14),j(`span`,{},e?e.here?L(`Back to the library`):L(`Back to {name}`,{name:e.name}):L(`Back`))));let t=e?z.servers.filter(({name:t,address:n})=>t===e.name&&n!==e.address).map(({address:e})=>e):[],n=e&&(t.length?j(`span`,{class:`twin`,"data-end":Ee(e.address,t)},j(`bdi`,{},e.address)):!e.account&&e.address!==e.name&&j(`span`,{},e.address)),{reader:r}=z,i=!On();return j(`header`,{class:`strip`},(!r||z.sidebar)&&N([M(`panel-left`,18),!i&&j(`i`,{class:`marks`})],`tall`,()=>void R.toggleSidebar(),{id:`sidebar`,"aria-label":L(`Show or hide the sidebar`),title:An()}),r&&Tn(`back`,L(`Back`),[`chevron-left`]),...i?[e&&_t(e),j(`button`,{type:`button`,class:`switch`,"aria-haspopup":`menu`,"aria-expanded":String(V),click:()=>Ge(!V)},j(`b`,{},e?.name??L(`No server yet`)),n,e?.account&&e.account!==e.name&&j(`span`,{},e.account),j(`i`,{class:`marks`}),M(`ellipsis`,16))]:[],...r?[j(`bdi`,{class:`name`}),j(`span`,{class:`about`}),j(`i`,{class:`tab`}),j(`div`,{class:`group`,role:`group`,"aria-label":L(`Artifact actions`)},Tn(`comments`,L(`Comments`),[`message-circle`]),Tn(`share`,L(`Share`),[`share`],{"aria-haspopup":`dialog`}),Tn(`full`,L(`Full screen`),[`maximize-2`]),Tn(`more`,L(`More`),[`ellipsis`,`chevron-down`],{"aria-haspopup":`menu`}))]:[],!!kn()&&i&&j(`button`,{type:`button`,class:`btn ghost sm`,id:`news`,title:L(`There is version {version}`,{version:kn()}),click:gt},M(`circle-arrow-up`),L(`Update`)))}function yt({signedIn:e,expired:t,unread:n,here:r}){if(r&&z.here?.is===`stopped`)return[`alert`,L(`Stopped at {time}`,{time:xn(z.here.at)})];if(r&&z.here?.is===`starting`)return[`busy`,L(`Starting`)];if(r&&z.here?.is===`off`)return[`off`,L(`Not running`)];if(e===!1)return[`alert`,L(t?`Session expired`:`Signed out`)];if(!n?.count)return null;let{count:i,more:a}=n;return[`unread`,i===1&&!a?L(`1 unread mention or reply`):L(`{count} unread mentions and replies`,{count:a?i+`+`:i})]}function bt(){let e=z.mac?`⌘`:`Ctrl+`,t=(e,t,n,r)=>j(`button`,{type:`button`,role:`menuitem`,click:n},M(e),j(`span`,{},t),r&&j(`kbd`,{},r));return j(`div`,{class:`menu`,role:`menu`,"aria-label":L(`Servers`),keydown:xt},...z.servers.flatMap((t,n,r)=>{let{id:i,name:a,address:o,account:s,title:c,shared:l,current:u}=t,d=r.some(e=>e.name===a&&e.address!==o),f=o!==a&&j(`small`,{class:d&&`whole`},o);return[l&&r[n-1]?.address!==o&&j(`div`,{class:`server`,role:`presentation`},j(`b`,{},a),f),j(`button`,{type:`button`,class:l?`conn under`:`conn`,role:`menuitemradio`,"data-id":i,"aria-checked":String(u),"aria-label":l&&c,title:jn(t),click:()=>Ue(i)},M(`check`,16,u?`on`:`off`),j(`span`,{class:`what`},j(`span`,{class:`line`},...l?[j(`span`,{},...Nn(s??o))]:[j(`b`,{},a),f]),j(`i`,{class:`news`})),n<9&&j(`kbd`,{},e+(n+1)))]}),z.servers.length>0&&j(`hr`),t(`plus`,L(`Add server`),()=>F(`add`)),t(`settings`,L(`Settings`),()=>F(`servers`),e+`,`),!z.mac&&t(`ellipsis`,L(`All commands`),()=>{Ge(!1),R.openMenu()},`F10`))}function xt(e){let{key:t}=e,n=[...document.querySelectorAll(`.menu button`)],r=n.indexOf(document.activeElement),i={ArrowDown:r+1,ArrowUp:r-1,Home:0,End:-1}[t];t===`Tab`&&Ge(!1),(i!==void 0||t===`Tab`)&&(e.preventDefault(),i!==void 0&&n.at(i%n.length)?.focus())}function St(){let e=z.servers.find(({id:e})=>e===H?.id);if(!H||!e)return null;let{id:t,name:n,address:r,account:i,shared:a,signedIn:o}=e,{what:s}=H,c=s===`sign-out`,l=o!==void 0,u=()=>{H=null,I(),document.querySelector(B?`[data-id="${t}"] ${c?`.btn.ghost`:`.icon`}`:`main .btn.ghost`)?.focus()},d=(e,t)=>j(`li`,{},M(e),t);return j(`div`,{class:`scrim`,click:e=>{e.target===e.currentTarget&&u()}},j(`div`,{class:`dialog`,role:`alertdialog`,"aria-modal":`true`,"aria-labelledby":`asks`},j(`div`,{class:`body`},j(`h2`,{id:`asks`},L(c?`Sign out of {name}?`:l?`Remove this {name} account?`:`Remove {name}?`,{name:n})),j(`p`,{class:`lead`},...l&&i?Nn(i):[r]),l&&j(`p`,{class:`lead`},r),j(`ul`,{},d(`server`,L(`The artifacts stay on the server.`)),c?d(`users`,L(`The account stays in the menu.`)):d(`trash`,L(l?`What this app stored for this account on this computer is removed too, such as your sign-in and cookies.`:`What this app stored for this server on this computer is removed too, such as your sign-in and cookies.`)),c&&d(`trash`,L(`Unsent comments, pins and folders kept here are deleted.`)),!c&&l&&d(`users`,a?L(`Your other accounts stay.`):L(`It is the only account on {name} here, so the server leaves the app too.`,{name:n})))),j(`div`,{class:`acts`},N(L(`Cancel`),`btn`,u),N(L(c?`Sign out`:`Remove`),c?`btn primary`:`btn danger`,()=>{u(),c?R.signOut(t):R.remove(t)}))))}function Ct(e){V=!1,H=null,U=e,I(),document.querySelector(`.dialog button`)?.focus()}function wt(){let e=()=>{U=null,I(),B&&Pn()},{what:t,from:n}=U,r=t===`leave`&&z.servers.find(e=>!e.current&&n.includes(e.id)),[i,a,o]=r?[L(`Discard unfinished work?`),L(`Opening the shortcut will discard an unfinished edit or upload in {account}.`,{account:r.title}),L(`Discard and open`)]:{leave:[L(`Leave this page?`),L(`Something on it is not finished, such as a title or an upload. It is lost when you leave.`),L(`Leave`)],reload:[L(`Reload this page?`),L(`Something on it is not finished, such as a title or an upload. It is lost when the page reloads.`),L(`Reload`)],quit:[L(`Quit Reslope?`),L(`Something is not finished, such as a title or an upload. It is lost when the app quits.`),L(`Quit`)]}[t];return j(`div`,{class:`scrim`,click:t=>{t.target===t.currentTarget&&e()}},j(`div`,{class:`dialog`,role:`alertdialog`,"aria-modal":`true`,"aria-labelledby":`leaves`,"aria-describedby":`loses`},j(`div`,{class:`body`},j(`h2`,{id:`leaves`},i),j(`p`,{class:`lead`,id:`loses`},a),t===`quit`&&j(`ul`,{},...z.servers.filter(({id:e})=>n.includes(e)).map(({name:e,address:t,account:n})=>j(`li`,{},M(`server`),[e,n??t].join(` · `))))),j(`div`,{class:`acts`},N(L(`Cancel`),`btn`,e),N(o,`btn danger`,()=>{R.leave(t,!0),Ft=void 0,e()}))))}function Tt(e){if(!G||Date.now()<It)return;let{address:t}=G;G=null,I(),R.openLink(t,e)}function Et({server:e,accounts:t}){let n=()=>{G=null,I()},r=e.replace(/^https:\/\//,``),i=t.flatMap(e=>z.servers.find(t=>t.id===e)??[]);return j(`div`,{class:`scrim move`,click:e=>{e.target===e.currentTarget&&n()}},j(`div`,{class:`dialog`,role:`dialog`,"aria-labelledby":`opens`},j(`header`,{},j(`h2`,{id:`opens`,...rn},L(`Open with`)),N(M(`x`),`btn ghost icon`,n,{"aria-label":L(`Close`)})),j(`div`,{class:`body`},j(`p`,{},L(`A link in your browser leads to an artifact on {address}. Which account do you want to use?`,{address:r})),j(`div`,{class:`rows clip`},...i.map(({id:e,name:t,account:n=r,signedIn:i})=>j(`button`,{type:`button`,class:`pick`,"data-id":e,"data-early":!0,click:()=>Tt(e)},j(`span`,{},j(`b`,{},t),j(`small`,{},i===!1?L(`{account} · Signed out`,{account:n}):n)),M(`chevron-right`)))))))}function Dt(e){let t=e.querySelector(`.group`),{said:n,silent:r,copies:i}=z.reader??{};if(!t)return;let[a,o,s,c]=[...t.children];t.hidden=!n;let l=e.querySelector(`.name`);if(l.textContent!==(n?.title??``)&&(l.textContent=l.title=n?.title??``),!n)return e.querySelector(`.about`).replaceChildren();let u=r||n.open===`dialog`||Wt(),{open:d,unread:f=0,ready:p}=n.comments??{};a.hidden=!n.comments,o.hidden=!n.share,c.hidden=n.more===!1,a.disabled=u||!p,o.disabled=s.disabled=c.disabled=u,a.ariaExpanded=String(n.open===`comments`),o.ariaExpanded=String(n.open===`share`),c.ariaExpanded=String(n.open===`more`),a.title=a.ariaLabel=[L(`Comments`),[d!=null&&L(`{n} open`,{n:d}),f&&L(`{n} unread`,{n:f})].filter(Boolean).join(`, `)].filter(Boolean).join(`. `);let m=f>99?`99+`:String(f||``),h=a.querySelector(`.badge`);m!==(h?.textContent??``)&&(h?.remove(),m&&a.append(j(`i`,{class:`badge`},m)));let g=[n.word&&En[n.word],i&&ht(i)].filter(Boolean),_=j(`span`,{},...g.length?[j(`i`),j(`span`,{},...g.flatMap((e,t)=>t?[` · `,e]:[e]))]:[]),v=e.querySelector(`.about`);v.innerHTML!==_.innerHTML&&v.replaceChildren(..._.childNodes)}function Ot(e){clearTimeout(Fn);let t=document.documentElement,n=!e&&z.reader?.said?.tab,r=n&&n.gone?n.gone-Date.now():1/0;if(n&&r>0&&(!n.gone||t.hasAttribute(`data-tab`))){t.toggleAttribute(`data-tab`,!0);for(let[e,r]of[[`left`,n.left+`px`],[`width`,n.width+`px`],[`back`,Fe(z.color)]])t.style.setProperty(`--tab-`+e,r);r<1/0&&(Fn=setTimeout(()=>Ot(e),Math.min(r,1e3)))}else if(t.hasAttribute(`data-tab`)){t.toggleAttribute(`data-still`,!0),t.removeAttribute(`data-tab`);for(let e of document.querySelectorAll(`.group .tall`))getComputedStyle(e).color;t.removeAttribute(`data-still`)}}function kt(e){let t=e.querySelector(`#sidebar`),n=e.querySelector(`.switch`),r=J();t&&(t.disabled=!z.sidebar,t.ariaPressed=String(z.sidebar===`open`)),Dt(e);let i=(e,...t)=>{let n=j(`i`,{},...t);n.innerHTML!==e.innerHTML&&e.replaceChildren(...n.childNodes)},a=e.querySelector(`.marks`);if(a&&r){let e=z.servers.filter(e=>!n||!e.current).map(e=>[e.title,...yt(e)??[]]).filter(([,e])=>e===`alert`||e===`unread`),o=e.map(([e,,t])=>`${e}: ${t}`);!n&&kn()&&o.push(L(`There is version {version}`,{version:kn()})),(n??t).title=[n?jn(r):An(),...o].join(`
`),i(a,e.some(([,e])=>e===`alert`)?Mn(`alert`):o.length>0&&Mn(`unread`))}for(let t of e.querySelectorAll(`.conn`)){let e=z.servers.find(({id:e})=>e===t.dataset.id),[n,r]=e&&yt(e)||[];i(t.querySelector(`.news`),n&&Mn(n),r),e?.shared&&t.setAttribute(`aria-description`,r??``)}}function At(e,t){e.toggleAttribute(`inert`,t.hasAttribute(`inert`));let n=e.firstElementChild;for(let r of[...t.children]){let t=n;for(;t&&!t.isEqualNode(r);)t=t.nextElementSibling;if(!t)e.insertBefore(r,n);else{for(;n!==t;){let e=n;n=e.nextElementSibling,e.remove()}n=t.nextElementSibling}}for(;n;){let e=n;n=e.nextElementSibling,e.remove()}}function I(){let e=Ht(),t=St()??(U?wt():Ut()?Et(G):z.move?xe(z.move,{mac:z.mac,act:(e,t=``,n=``,r=``,i=``)=>void R.move(e,t,n,r,i),close:()=>{Ke(),I()},signIn:Ye,settings:()=>F(`servers`),draw:I}):null),n=[vt(),e?Cn[e]():j(`div`)];if(B||n[1].setAttribute(`data-server`,J()?.id??``),t)for(let e of H||U?n:n.slice(1))e.setAttribute(`inert`,``);document.documentElement.toggleAttribute(`data-mac`,z.mac),document.documentElement.toggleAttribute(`data-full`,!!z.reader?.said?.full);let{dataset:r,style:i}=document.documentElement,a=!e||e===`loading`?z.rail:void 0;for(let[t,n]of[[`rail`,a],[`slide`,a&&z.slide],[`waits`,a&&e?``:void 0]])n===void 0?delete r[t]:r[t]=n;n[0].toggleAttribute(`data-on-canvas`,a===`open`),i.setProperty(`--zoom`,String(z.zoom??1)),z.theme===`system`?delete document.documentElement.dataset.theme:document.documentElement.dataset.theme=z.theme;let o=!e&&z.color?ke(z.color):null;document.documentElement.toggleAttribute(`data-tint`,!!o);for(let[e,t]of Object.entries(o??{}))document.documentElement.style.setProperty(`--tint-`+e,t);Ot(!!e);let s=[...n,...V?[j(`div`,{class:`away`,click:()=>Ge(!1)}),bt()]:[],...t?[t]:[],...K?[Rt()]:[]];tt();for(let e of[document,...s])kt(e),Je(e);let c=e=>(e.closest(`[data-id]`)?.dataset.id??``)+` `+(e.ariaLabel??e.textContent),l=()=>[...document.querySelectorAll(`.row[data-id]`)],u=document.activeElement,d=document.querySelector(`.scroll`)?.scrollTop??0,f=l().findIndex(e=>e.contains(u)),p=l()[f]?.dataset.id,m=[...document.body.children].filter(e=>e!==In);for(let[e,t]of s.entries())m[e]?e===0&&m[0].querySelector(`.group`)&&t.querySelector(`.group`)?At(m[0],t):m[e].isEqualNode(t)||m[e].replaceWith(t):In.before(t);for(let e of m.slice(s.length))e.remove();let h=[...document.querySelectorAll(`[data-say]`)].map(({textContent:e})=>e).join(`. `);if(In.textContent!==h&&(In.textContent=h),e===`servers`&&e===Rn&&(document.querySelector(`.scroll`).scrollTop=d),e===Rn&&u instanceof HTMLButtonElement&&document.activeElement===document.body){let e=f<0?void 0:l().find(e=>e.dataset.id===p)??l().at(Math.min(f,l().length-1));([...document.querySelectorAll(`button`)].find(e=>c(e)===c(u))??e?.querySelector(`button`))?.focus({preventScroll:!0})}Ft&&Ft!==U?.what&&R.leave(Ft,!1),Ft=U?.what;let g=V||!!B||Wt();g!==Ln&&R.cover(Ln=g);let _=e===`sign-in`?Vt()?.step:e===`here`?z.here?.is:void 0;t&&!t.contains(document.activeElement)&&document.activeElement===document.body&&t.querySelector(`[data-first]`)?.focus({preventScroll:!0}),!V&&(e!==Rn||_!==zn&&document.activeElement===document.body)&&Pn();let v=z.here&&(e===`servers`||e===`here`)&&(e!==Rn||z.here.is!==Bn);Rn=e,zn=_,Bn=z.here?.is,v&&ot(),Mt()}function jt(){if(V||H||U||Ut()||z.move)return;let e={focusVisible:!0};Ht()&&document.activeElement?.closest(`.strip`)?(document.querySelector(`[data-first]:not(:disabled)`)??document.querySelector(`main button:enabled`))?.focus(e):Kt()?.focus(e)}function Mt(){Vn??=setTimeout(()=>{Vn=void 0,!Ln&&!Ht()&&document.hasFocus()&&!document.activeElement?.matches(`.strip button:enabled:not([hidden])`)&&R.cover(!1)},50)}function Nt(e){let t=document.querySelector(`#`+e);t&&(t.disabled=!1),t?.focus({focusVisible:!0}),Mt()}function Pt(e){if(!Be(e)||B===`add`&&!z.move)return;let t=document.activeElement!==document.body;I(),t&&document.activeElement===document.body&&document.querySelector(`[data-first]`)?.focus()}var L,R,z,B,V,H,U,Ft,W,G,It,K,Lt,Rt,q,zt,Bt,J,Vt,Ht,Ut,Wt,Gt,Kt,qt,Jt,Yt,Xt,Zt,Qt,$t,en,tn,nn,Y,X,rn,an,on,sn,cn,ln,un,dn,Z,fn,pn,mn,hn,gn,_n,vn,yn,bn,xn,Sn,Cn,wn,Tn,En,Dn,On,kn,An,jn,Mn,Nn,Pn,Fn,In,Ln,Rn,zn,Bn,Vn,Hn=t((()=>{fe(),he(),_e(),ve(),Te(),Ie(),L=de(`en`),R=window.reslope,z={number:0,servers:[],trouble:null,sidebar:null,theme:`system`,signingIn:null,damaged:!1,mac:!0},B=null,V=!1,H=null,U=null,W={address:``},G=null,It=0,K=``,Rt=()=>K&&j(`div`,{class:`toast`,role:`status`},K),q=0,zt=0,Bt=async()=>Be(await R.state()),J=()=>z.servers.find(e=>e.current),Vt=()=>W.starting??z.signingIn,Ht=()=>B??z.trouble??(J()?null:`welcome`),Ut=()=>!B&&G,Wt=()=>B===`add`||B===`sign-in`&&Vt()?.step!==`done`||!!H||!!U||!!Ut()||!!z.move,Gt=!1,Kt=()=>document.querySelector(`.switch, .back`)??document.querySelector(`.strip button:enabled`),qt=`0.3.1`,Jt=e=>e?L(`This server runs Reslope {release}`,{release:e}):L(`This server runs an older Reslope`),Yt=L(`The server has to be on version {version} or newer. Ask the person who runs it to update it. Until then, use it in your browser.`,{version:qt}),Xt=L(`This app is too old for this server`),Zt=L(`Update the app. Until then, use the server in your browser.`),Qt=[`circle-alert`,L(`The server couldn’t be saved`),L(`The app can’t write its list of servers on this computer. Check that there is free space, then try again.`)],$t={unsaved:Qt,empty:[`circle-alert`,L(`There is no address yet`),L(`Enter it as your browser shows it, for example team.example.test.`)],busy:[`circle-alert`,L(`{address} is busy`),``],invalid:[`circle-alert`,L(`This isn’t a web address`),L(`Enter it as your browser shows it, for example team.example.test.`)],insecure:[`lock-open`,L(`This address isn’t encrypted`),``],unreachable:[`cloud-off`,L(`No answer from {address}`),L(`Check the address and your connection. Some servers can only be reached on a company network or VPN.`)],moved:[`circle-alert`,L(`{address} sends you to another address`),L(`Open it in your browser, then enter the address that the browser shows.`)],other:[`circle-alert`,L(`This isn’t a Reslope server`),L(`Something answered at this address, but it isn’t Reslope. If Reslope lives under a path, include it: example.test/reslope.`)],old:[`circle-arrow-up`,Jt(),Yt],new:[`circle-arrow-up`,Xt,Zt]},en=()=>z.mac?L(`Anyone on the network between this Mac and the server can read your pages and your sign-in. Use an https:// address if the server has one.`):L(`Anyone on the network between this computer and the server can read your pages and your sign-in. Use an https:// address if the server has one.`),tn=(e,t)=>L(`{address} answers with error {status}`,{address:e,status:t}),nn=L(`The server isn’t working right now. Try again in a few minutes, or ask the person who runs it.`),Y=(...e)=>j(`main`,{class:`center`},j(`div`,{class:`card`},...e)),X=(e,t)=>j(`span`,{class:`glyph`,"data-tone":t},M(e,20)),rn={tabindex:`-1`,"data-first":!0},an=()=>et()?L(`It got too many requests. You can try again in {time}.`,{time:et()}):L(`It got too many requests. You can try again now.`),on=(e,t)=>N(L(`Try again`),`btn primary`,t,{"data-first":!0,"data-wait":e===`busy`,disabled:e===`busy`&&!!et()}),setInterval(()=>{tt(),document.activeElement===document.body&&document.querySelector(`[data-wait]`)?.focus()},1e3),sn=e=>Y(...$e(e,{name:``,address:``,...J(),isNew:!1}),j(`div`,{class:`acts`},un(L(`Try again`),e===`busy`))),cn=(e,t,n=!1,r=`btn primary`)=>j(`button`,{type:`button`,class:r,disabled:W.checking||n&&!!et(),"data-first":!0,"data-wait":n,click:t},W.checking&&M(`loader-circle`,16,`spin`),W.checking?L(`Checking…`):e),ln=()=>cn(L(`Sign in`),()=>void Ve(()=>R.signIn(J()?.id??``),J())),un=(e,t=!1)=>cn(e,()=>void He(),t),dn=(e,t,n,r,i=!1)=>j(`button`,{type:`button`,class:`pick`,"data-first":i,click:r},M(e,18),j(`span`,{},j(`b`,{},t),j(`small`,{},n)),M(`chevron-right`)),Z=null,fn=!1,pn=e=>e>=1e9?L(`{size} GB`,{size:(e/1e9).toFixed(1).replace(`.0`,``)}):L(`{size} MB`,{size:Math.round(e/1e6)}),mn=`claude`,hn=null,gn=(e,t)=>[t&&M(`loader-circle`,14,`spin`),e],_n=e=>![`in-use`,`newer`,`parts`,`no-room`,`no-copy`,`linked`,`put-back`].includes(e),vn=e=>e===`newer`||e===`parts`,yn=L(`This takes longer than usual. The log says what it is doing.`),bn=[L(`The library is still stopping`),L(`After that, it starts again.`)],xn=e=>new Date(e).toLocaleTimeString([],{hour:`2-digit`,minute:`2-digit`}),Sn=e=>new Date(e).toDateString()===new Date().toDateString()?xn(e):new Date(e).toLocaleString([],{dateStyle:`medium`,timeStyle:`short`}),Cn={here:dt,welcome:()=>Y(j(`h1`,{},L(`Welcome to Reslope`)),j(`p`,{},z.here?L(`Keep a library on this computer, or add a server to see your team’s work.`):L(`Add a server to see your team’s work.`)),z.damaged&&j(`div`,{class:`msg warn`},M(`circle-alert`),j(`span`,{},L(`Your list of servers was damaged, so the app set it aside and started a new one. Add your servers again.`))),j(`div`,{class:`rows clip`},dn(`server`,L(`Add a server`),L(`Enter your server address`),()=>F(`add`),!0),...z.servers.filter(({here:e})=>e).map(({id:e,name:t})=>dn(`laptop`,t,L(`Works without a server and without internet`),()=>Ue(e))))),add:Qe,"sign-in":nt,loading:()=>j(`main`,{class:`center`},j(`div`,{class:`wait`,role:`status`},j(`span`,{class:`said`},L(`Loading…`)),...[1,2,3].map(()=>j(`div`,{},j(`i`),j(`i`))))),ended:()=>Y(X(`circle-alert`,`warn`),j(`h1`,{},L(`This page stopped working.`)),j(`p`,{},J()?.here?L(`This can happen when the computer runs out of memory. Your library isn’t affected.`):L(`This can happen when the computer runs out of memory. The server isn’t affected.`)),j(`div`,{class:`acts`},un(L(`Reload page`)))),down:()=>Y(...z.status?[X(`circle-alert`,`warn`),j(`h1`,{},tn(J()?.address??``,z.status)),j(`p`,{},nn)]:[X(`cloud-off`,`warn`),j(`h1`,{},J()?.here?L(`The library doesn’t answer.`):L(`This server can’t be reached.`)),j(`p`,{},L(`Nothing here can be read until it’s back.`))],j(`div`,{class:`acts`},un(L(`Try again`)),J()?.here&&N(L(`Show log`),`btn`,()=>void R.showLog()))),"signed-out":()=>at(!1),expired:()=>at(!0),busy:()=>sn(`busy`),"too-old":()=>sn(`too-old`),"too-new":()=>sn(`too-new`),storage:()=>sn(`storage`),servers:()=>j(`main`,{class:`page`},j(`div`,{class:`head`},j(`h1`,{},L(`Settings`))),j(`div`,{class:`scroll`},j(`div`,{class:`col`},...z.servers.filter(({here:e})=>e).map(st),Z?.agents&&lt(Z.agents),j(`div`,{class:`sec`},j(`div`,{},j(`h2`,{},L(`Servers`)),j(`p`,{},z.mac?L(`Each account has its own browser session. Sign-ins are kept in the macOS keychain.`):L(`Each account has its own browser session. Sign-ins are kept in this computer’s password store.`))),j(`button`,{type:`button`,class:`btn`,"data-first":!0,click:()=>F(`add`)},M(`plus`),L(`Add server`))),...Map.groupBy(z.servers.filter(({here:e})=>!e),({address:e})=>e).values().map(pt),z.updates&&ft(z.updates))))},Tn=(e,t,n,r={})=>j(`button`,{type:`button`,class:`tall`,id:e,"aria-label":t,title:t,...r,click:t=>{let n=t.detail?wn:z.reader;mt(e,n?.said?.open!==e,n)}},...n.map(e=>M(e,18))),En={older:L(`Older version`),draft:L(`Draft`),retired:L(`Retired`)},Dn=({here:e,name:t,account:n,shared:r})=>j(`i`,{class:`who`},e?M(`laptop`,14):[...r&&n||t][0]?.toUpperCase()),On=()=>!!(z.reader||z.rail===`closed`),kn=()=>z.updates?.is===`ready`||z.updates?.is===`found`?z.updates.next:void 0,An=()=>L(`Show or hide the sidebar`)+(z.mac?`  ⌘\\`:`  Ctrl+\\`),jn=({name:e,address:t,account:n})=>[e,t!==e&&t,n].filter(Boolean).join(` · `),Mn=e=>e===`off`?null:e===`busy`?M(`loader-circle`,13):e===`alert`?M(`triangle-alert`,13,`alert`):j(`i`,{class:`dot`}),Nn=e=>e.split(/(?=@)/).flatMap((e,t)=>t?[j(`wbr`),e]:[e]),Pn=e=>document.querySelector(`[data-first]`)?.focus(e),In=j(`div`,{class:`said`,role:`status`}),document.body.append(In),Ln=!1,Rn=null,addEventListener(`focus`,()=>{z.here&&B===`servers`&&ot()}),document.addEventListener(`keydown`,e=>{e.key===`Escape`&&(V?Ge(!1):H||U?document.querySelector(`.dialog button`)?.click():Ut()?(G=null,I()):z.move?(Ke(),I()):B&&F(null))}),document.addEventListener(`keydown`,e=>{e.key!==`Tab`||e.shiftKey||Ln||Ht()||document.activeElement!==[...document.querySelectorAll(`.strip button:enabled`)].filter(e=>e.checkVisibility()).at(-1)||(e.preventDefault(),R.cover(!1))}),document.addEventListener(`pointerdown`,()=>{wn=z.reader});for(let e of[`pointerup`,`pointercancel`])document.addEventListener(e,Mt);R.onShow(e=>e===`switch-account`?void We():e===`agents`?void ut():e===`add-to-send`?F(`add`,null,!0):e===`next-part`?jt():e&&typeof e==`object`?`reader`in e?Nt(e.reader):`signOut`in e?it(e.signOut):Ct(e):F(e)),R.onLink(qe),R.onState(Pt),Bt().then(I)})),Un=new URLSearchParams(window.location.search),Wn=Un.get(`theme`)===`dark`?`dark`:`light`,Gn=document.createElement(`style`);Gn.textContent=`
  html, body { background: var(--background); }
  #desktop-content-wrap {
    position: fixed;
    inset: 44px 0 0 0;
    z-index: 0;
    background: var(--background);
  }
  #desktop-content-wrap iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: var(--background);
  }
  /* Over an open sidebar the page goes up to the top of the window, and the sidebar lets the window's material through. */
  html[data-rail] #desktop-content-wrap { top: 0; }
  html[data-rail] :is(#desktop-content-wrap, iframe), html[data-rail] body { background: transparent; }
  html[data-rail] { background: var(--muted); }
  html[data-rail][data-glass] { background: color-mix(in oklch, var(--muted) 86%, transparent); }
  /* A dialog of the page dims the name of the server too. */
  html[data-rail][data-dialog] #desktop-content-wrap { z-index: 11; }
  html[data-rail] #mac-lights { top: 16px; left: 16px; }
  /* An artifact in full screen has the whole screen, as macOS shows it, without the buttons of the window. */
  html[data-full] #desktop-content-wrap { top: 0; }
  html[data-mac][data-full] #mac-lights { display: none; }
  /* Keep page.ts strip and overlays cleanly above the embedded desktop-web view */
  body > .strip { position: relative; z-index: 10; }
  body > .center, body > .page { position: fixed; inset: 44px 0 0 0; z-index: 12; }
  body > .away { z-index: 18; }
  body > .menu { z-index: 20; }
  body > .scrim { z-index: 25; }
  body > .toast { z-index: 30; }
  /* Realistic macOS window traffic lights inside the 80px [data-mac] strip inset */
  #mac-lights {
    position: fixed;
    top: 15px;
    left: 14px;
    z-index: 15;
    display: none;
    gap: 8px;
    pointer-events: none;
  }
  html[data-mac] #mac-lights { display: flex; }
  #mac-lights i {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 0.5px rgba(0,0,0,0.18);
  }
  #mac-lights i:nth-child(1) { background: #ff5f57; }
  #mac-lights i:nth-child(2) { background: #febc2e; }
  #mac-lights i:nth-child(3) { background: #28c840; }
`,document.head.appendChild(Gn);var Kn=document.createElement(`div`);Kn.id=`mac-lights`,Kn.setAttribute(`aria-hidden`,`true`),Kn.innerHTML=`<i></i><i></i><i></i>`,document.documentElement.appendChild(Kn);var qn=document.createElement(`div`);qn.id=`desktop-content-wrap`;var Jn=document.createElement(`iframe`);Jn.src=`./desktop-page.html?${new URLSearchParams({path:Un.get(`path`)??`/`,theme:Wn})}`,Jn.title=`Reslope Desktop Library`,qn.appendChild(Jn),document.documentElement.appendChild(qn);function Yn(e){if(!e)return;if(/^#[0-9a-f]{6}$/i.test(e))return e;let t=e.match(/\d+/g);if(!(!t||t.length<3))return`#`+t.slice(0,3).map(e=>Number(e).toString(16).padStart(2,`0`)).join(``)}var Xn=1,Zn=`srv_studio`,Qn=null,$n=[{agent:`claude`,since:Date.now()-3456e5,used:Date.now()-15e5,text:`claude mcp add --transport http reslope http://127.0.0.1:4310/mcp`}],er=`on`,Q={number:Xn,servers:ie.map(e=>({id:e.id,name:e.name,address:e.address,title:e.name,account:e.here?void 0:e.account,here:e.here||void 0,current:e.id===Zn,shared:!!e.shared,signedIn:e.here?void 0:e.signedIn,expired:e.expired,saved:!0,unread:e.unreadCount>0?{count:e.unreadCount,more:!1}:void 0})),trouble:null,sidebar:`open`,theme:Wn,color:void 0,reader:void 0,signingIn:null,damaged:!1,mac:!0,here:{is:`running`,since:Date.now()-108e5},updates:{is:`newest`,version:`0.6.0`,on:!0,at:Date.now()-252e4},move:void 0},tr=new Set,nr=new Set,rr=new Set;function $(e={}){Xn+=1,Q={...Q,...e,number:Xn},Object.assign(Q,{rail:Q.trouble||Q.reader?void 0:Q.sidebar??void 0});for(let e of tr)e(structuredClone(Q))}function ir(e){Jn.contentWindow?.postMessage({type:`site:desktop-cmd`,...e},`*`)}function ar(e,t){let n=O.find(t=>t.slug===e)??O[0],r=t??(Zn===`srv_local`?n.desktopMove?.state===`both-changed`?`both-changed`:`not-sent`:`get`);return r===`choose`?{title:n.title,versions:n.versions.length,at:`choose`,places:[{id:`srv_studio`,server:`Reslope Studio`,account:`maya@studio.test`,signedIn:!0},{id:`srv_origin`,server:`Origin Personal`,account:`maya@personal.test`,signedIn:!0},{id:`srv_acme`,server:`Acme Engineering`,account:`sam@acme.test`,signedIn:!0}],press:{move:`new`,seen:``,here:n.versions[0].id}}:r===`get`?{title:n.title,versions:n.versions.length,server:`Reslope Studio`,at:`get`,move:`first-get`,press:{move:`first-get`,place:`srv_studio`,seen:``,here:``}}:r===`both-changed`?{title:n.title,versions:n.versions.length,server:`Reslope Studio`,account:`maya@studio.test`,place:`srv_studio`,at:`link`,link:{there:!0,state:`both-changed`,notSent:1,maySend:!0,checkedAt:Date.now()-12e4},here:{at:Date.now()-108e4,by:`Maya Chen`},there:{at:Date.now()-27e5,by:`Leo Novak`},press:{move:`keep`,place:`srv_studio`,state:`both-changed`,seen:`ver_tel_v2`,here:`ver_tel_v2`}}:{title:n.title,versions:n.versions.length,server:`Reslope Studio`,account:`maya@studio.test`,place:`srv_studio`,at:`link`,link:{there:!0,state:`not-sent`,notSent:1,maySend:!0,checkedAt:Date.now()-9e4},here:{at:Date.now()-132e4,by:`Maya Chen`},there:{at:Date.now()-1728e5,by:`Leo Novak`},more:!0,press:{move:`send`,place:`srv_studio`,state:`not-sent`,seen:``,here:n.versions[0].id}}}var or={onState:e=>{tr.add(e)},onShow:e=>{nr.add(e)},onLink:e=>{rr.add(e)},async state(){return structuredClone(Q)},async cover(e){qn.style.pointerEvents=e?`none`:`auto`},async leave(){},async openLink(){},async open(e){Zn=e;let t=Q.servers.find(t=>t.id===e)?.expired?`expired`:null;$({servers:Q.servers.map(t=>({...t,current:t.id===e})),trouble:t,color:void 0,reader:void 0,sidebar:t?null:Q.sidebar??`open`}),t||ir({cmd:`switch-server`,serverId:e})},async toggleSidebar(){ir({cmd:`toggle-sidebar`})},async readerAct(e,t,n){ir({cmd:`reader-act`,act:e,on:t,x:n})},async openMenu(){},async check(e,t){let n=e.trim().replace(/^https?:\/\//,``).replace(/\/+$/,``);return!n||!n.includes(`.`)?{problem:`invalid`,address:e}:e.trim().startsWith(`http://`)&&!t?{problem:`insecure`,address:n}:(Qn={name:n.split(`.`)[0].replace(/^\w/,e=>e.toUpperCase())+` Reslope`,address:n,signIn:!0},{name:Qn.name,signIn:!0})},async add(){let e=Qn??{name:`Team Reslope`,address:`team.example.test`};$({signingIn:{step:`waiting`,name:e.name,address:e.address,isNew:!0}}),setTimeout(()=>{let t=`srv_${Date.now().toString(36)}`;$({servers:[...Q.servers.map(e=>({...e,current:!1})),{id:t,name:e.name,address:e.address,title:e.name,account:`maya@`+e.address,current:!0,signedIn:!0,saved:!0,shared:!1}],signingIn:{step:`done`,name:e.name,address:e.address,account:`maya@`+e.address,release:`0.6.0`,isNew:!0}})},1200)},async remove(e){let t=Q.servers.filter(t=>t.id!==e);t.length&&!t.some(e=>e.current)&&(t[0].current=!0),$({servers:t,trouble:null})},async retry(){return $({trouble:null}),!0},async showLog(){},async library(){return{folder:`/Users/maya/Library/Application Support/Reslope/library`,used:184e6,free:1284e8,login:er,agents:$n}},async restart(){$({here:{is:`starting`,step:`database`,first:!1,restart:1}}),setTimeout(()=>$({here:{is:`running`,since:Date.now()},trouble:null}),900)},async startWith(){$({here:{is:`running`,since:Date.now()},trouble:null})},async getVersionBefore(){},async showFolder(){},async connectAgent(e){let t={claude:`claude mcp add --transport http reslope http://127.0.0.1:4310/mcp`,codex:`codex mcp add reslope --url http://127.0.0.1:4310/mcp`,cursor:`{
  "mcpServers": {
    "reslope": {
      "url": "http://127.0.0.1:4310/mcp"
    }
  }
}`};$n=[...$n.filter(t=>t.agent!==e),{agent:e,since:Date.now(),text:t[e]}]},async disconnectAgent(e){$n=$n.filter(t=>t.agent!==e)},async copyForAgent(){},async lookByItself(e){Q.updates&&$({updates:{...Q.updates,on:e}})},async lookForUpdate(){Q.updates&&($({updates:{...Q.updates,is:`looking`}}),setTimeout(()=>{$({updates:{is:`ready`,version:`0.6.0`,next:`0.6.3`,on:Q.updates?.on??!0}})},900))},async getUpdate(){$({updates:{is:`newest`,version:`0.6.3`,on:Q.updates?.on??!0,at:Date.now()}})},async openAtLogin(e){er=e?`on`:`off`},async approveLogin(){},async signIn(e){let t=Q.servers.find(t=>t.id===e);t&&($({signingIn:{step:`waiting`,name:t.name,address:t.address,expected:t.account,isNew:!1}}),setTimeout(()=>{$({servers:Q.servers.map(t=>t.id===e?{...t,signedIn:!0,expired:!1,current:!0}:{...t,current:!1}),trouble:null,signingIn:{step:`done`,name:t.name,address:t.address,account:t.account,release:`0.6.0`,isNew:!1}})},1e3))},async addAccount(e){let t=Q.servers.find(t=>t.id===e);t&&$({signingIn:{step:`waiting`,name:t.name,address:t.address,another:!0,isNew:!1}})},async signOut(e){$({servers:Q.servers.map(t=>t.id===e?{...t,signedIn:!1}:t),trouble:Zn===e?`signed-out`:Q.trouble})},async signInAgain(){Q.signingIn&&$({signingIn:{...Q.signingIn,step:`waiting`}})},async openBrowser(){},async copyAddress(){return!0},async stopSignIn(){Q.signingIn&&$({signingIn:null})},async move(e){if(e===`close`)$({move:void 0});else if(e===`stop`)$({move:Q.move?{...Q.move,at:`link`,ending:{is:`stopped`,n:0,total:1,first:!1}}:void 0});else if(e===`send`||e===`new`||e===`first-get`||e===`get`||e===`keep`||e===`take`){let t=Q.move;if(!t)return;$({move:{...t,at:`run`,move:e,n:1,total:2}}),setTimeout(()=>{$({move:{...t,at:`link`,link:{there:!0,state:`same`,checkedAt:Date.now()},ending:e===`first-get`||e===`get`?{is:`got`}:e===`take`?{is:`taken`,title:`${t.title} (local copy)`}:void 0}})},950)}else e===`pick`&&$({move:ar(`q4-design-review`,`choose`)})}};window.reslope=or,window.addEventListener(`message`,e=>{let t=e.data;if(t&&typeof t==`object`){if(t.type===`site:desktop-content-state`)document.documentElement.toggleAttribute(`data-dialog`,!!t.dialog),$({sidebar:t.sidebar,color:Yn(t.color),reader:t.reader}),window.parent.postMessage({type:`site:ready`},`*`);else if(t.type===`site:desktop-move`)$({move:ar(t.slug||`q4-design-review`)});else if(t.type===`site:navigate`&&typeof t.to==`string`){for(let e of nr)e(null);Zn!==`srv_studio`&&or.open(`srv_studio`),setTimeout(()=>ir({cmd:`navigate`,to:t.to}),40)}else if(t.type===`site:desktop-glass`)document.documentElement.toggleAttribute(`data-glass`,!!t.on);else if(t.type===`site:desktop-show`)for(let e of nr)e(t.show);else if(t.type===`site:desktop-sign-out`)for(let e of nr)e({signOut:Zn});else t.type===`site:theme`&&(t.theme===`light`||t.theme===`dark`)&&($({theme:t.theme}),ir({cmd:`theme`,theme:t.theme}))}}),Jn.addEventListener(`load`,()=>{ir({cmd:`window`,mac:Q.mac}),ir({cmd:`theme`,theme:Q.theme})}),ce(()=>Promise.resolve().then(()=>(Hn(),Le)),void 0,{}.url)})();