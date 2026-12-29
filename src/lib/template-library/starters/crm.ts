import { page } from "./page";

export const crm = page({
  id: "crm",
  title: "Sales CRM",
  description: "Find a customer, update a deal stage and record the next follow-up. The open pipeline total adjusts as deals close.",
  aliases: ["sales opportunities", "sales follow-up", "manage leads", "track deals", "customer relationship management", "sales pipeline", "deal tracker", "contacts", "accounts", "leads", "prospects"],
  instructions: "Edit the deals array and stages in index.html. Values are in USD. The list, editor and open balance use those records. Changes last until reload. To persist them, store records separately with restricted Reslope data rules.",
  css: `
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
`,
  body: `<header><strong>◈ &nbsp; Grove Sales</strong><small>Sample CRM · Changes reset on reload</small></header>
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
</section>`,
  script: `const deals = [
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
render();`,
});
