// This script is embedded in the portable HTML starter, including its offline sample.
export const activityScript = String.raw`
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
`;
