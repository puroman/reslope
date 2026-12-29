import { page } from "./page";

export const intake = page({
  id: "service-intake",
  title: "Service request intake",
  description: "Log a request, classify it and advance it through a support queue. Switch from sample tickets to Reslope data with admin access.",
  aliases: ["help desk", "support tickets", "intake form", "service desk", "triage requests", "shared data", "request tracking"],
  instructions: "Edit the category options, stages and sample tickets in index.html. Sample changes stay in memory. In the Reslope reader choose Open admin queue to use the latest 50 requests in the tickets collection. Only data admins can read or write it by default. Review db.rules before changing access.",
  capabilities: { db: { rules: [{ path: "", read: "admin", write: "admin" }] } },
  css: `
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
`,
  body: `<header><strong>✚ &nbsp; Office support</strong><small id="mode">Sample tickets · Session only</small><button hidden id="open">Open admin queue</button></header>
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
</section>`,
  script: `const sample = [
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
discover();`,
});
