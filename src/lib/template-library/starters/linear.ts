import { page } from "./page";

export const linear = page({
  id: "linear-triage",
  title: "Linear issue triage",
  description: "Search a Linear project snapshot, spot unassigned work and request a refresh through an owner-approved connector.",
  aliases: ["connector", "Linear backlog", "sync issues", "unassigned bugs", "engineering triage", "issue tracker", "live data", "bug queue"],
  instructions: "Set capabilities.connectors.linear.requests.backlog.project to the exact Linear project name. The owner must connect and approve Linear in Reslope. Keep credentials out of the artifact. Owner-only data at live/backlog refreshes hourly. Edit the sample issues and the render function in index.html. A single snapshot has a document size limit, so use a small project.",
  capabilities: {
    db: { rules: [{ path: "", read: "owner", write: "owner" }] },
    connectors: {
      linear: {
        type: "linear", every: "1h", run: "owner",
        requests: {
          backlog: {
            project: "Field guide",
            fields: ["identifier", "title", "state", "assignee", "priority"],
            into: "live/backlog",
          },
        },
      },
    },
  },
  css: `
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
`,
  body: `<header><strong>▥ &nbsp; Engineering / Linear</strong><small>Owner-only connection</small></header>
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
</section>`,
  script: `const sample = [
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
connect();`,
});
