import { page } from "./page";

const initiatives = [
  { name: "Onboarding", team: "Growth", start: 1, end: 2, goal: "Help new teams publish a first project in under ten minutes.", lead: "Uma" },
  { name: "Partner API", team: "Platform", start: 1, end: 3, goal: "Move three pilot partners from file imports to the API.", lead: "Ira" },
  { name: "Saved views", team: "Product", start: 2, end: 4, goal: "Let operators reopen their daily filters with one tap.", lead: "Maya" },
  { name: "Team invites", team: "Growth", start: 3, end: 5, goal: "Make invitation acceptance visible to the sender.", lead: "Uma" },
  { name: "Usage events", team: "Platform", start: 4, end: 6, goal: "Reconcile usage totals across two independent sources.", lead: "Oli" },
  { name: "Field notes", team: "Product", start: 5, end: 6, goal: "Record feedback on the go, including without a signal.", lead: "Maya" },
];

export const roadmap = page({
  id: "product-roadmap",
  title: "Product roadmap",
  description: "Plan a six-month release timeline, filter by team and explore the outcome and lead for each initiative.",
  aliases: ["Gantt chart", "release plan", "milestones", "product strategy", "project timeline", "schedule",
    "feature planning", "quarterly releases", "team priorities", "feature delivery", "product initiatives"],
  instructions: "Replace initiatives in index.html. Number start and end months from 1 through 6 inclusive. Edit months and the half-year title for your calendar. Adjust the team colors in the stylesheet.",
  css: `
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
`,
  body: `<header><strong>✳ &nbsp; Loop Product</strong><small>Sample plan · First half</small></header>
<div class="top row"><h1>Release horizon</h1><label>Team<select id="team"><option>All teams</option></select></label></div>
<section class="panel stack">
  <div id="months"><span>Jan</span><span>Feb</span><span>Mar</span><span>Apr</span><span>May</span><span>Jun</span></div>
  <div id="timeline">${initiatives.map(item => `
    <div class="lane"><button data-team="${item.team}" style="grid-column:${item.start}/${item.end+1}">${item.name}<small>${item.team}</small></button></div>`).join("")}
  </div>
  <aside id="milestone" aria-live="polite"><b>Onboarding · Uma</b><p>Help new teams publish a first project in under ten minutes.</p></aside>
</section>`,
  script: `const initiatives = ${JSON.stringify(initiatives, null, 2)};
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
render();`,
});
