import { page } from "./page";

export const meeting = page({
  id: "meeting-notes",
  title: "Meeting notes and decisions",
  description: "Capture decisions during a team meeting and check off the follow-ups assigned to each participant.",
  aliases: ["meeting minutes", "decision log", "agenda", "team sync", "action items", "weekly standup", "record decisions",
    "meeting outcomes", "discussion summary", "follow up tasks", "call recap", "follow ups", "planning meeting"],
  instructions: "Edit the meeting summary, decisions list and action labels in index.html. Add another checkbox label for each follow-up. The progress counter reads the checklist. Copy new notes into the source before reloading.",
  css: `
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
`,
  body: `<header><strong>✎ &nbsp; Studio notebook</strong><small>Sample notes · Session only</small></header>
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
</article>`,
  script: `function count() {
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
count();`,
});

export const incident = page({
  id: "incident-review",
  title: "Incident review",
  description: "Replay a service outage minute by minute, inspect the evidence behind each decision and track corrective actions.",
  aliases: ["postmortem", "incident timeline", "root cause analysis", "retrospective", "service disruption", "outage review", "SRE",
    "downtime", "site down", "failure analysis", "prevent recurrence", "corrective action", "service recovery", "incident response"],
  instructions: "Edit events in the index.html script and the impact and follow-up text in the markup. Use one time zone and order entries chronologically. The selected entry controls the evidence pane. Checkmarks are session-only.",
  css: `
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
`,
  body: `<header><strong>INC–042</strong><small>Sample review · Session only</small></header>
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
</section>`,
  script: `const events = [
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
count();`,
});
