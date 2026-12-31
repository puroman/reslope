import { page } from "./page";

const risks = [
  { name: "Supplier concentration", owner: "Ari", impact: 5, likelihood: 4, plan: "Qualify a second supplier for castings." },
  { name: "Fulfillment delay", owner: "Lina", impact: 3, likelihood: 5, plan: "Reserve overflow shipping capacity." },
  { name: "Forecast drift", owner: "Theo", impact: 4, likelihood: 3, plan: "Reconcile the model with signed orders weekly." },
  { name: "Packaging waste", owner: "Noa", impact: 3, likelihood: 2, plan: "Trial returnable crates on local routes." },
  { name: "Scanner outages", owner: "Sam", impact: 2, likelihood: 2, plan: "Keep spare units in the dispatch office." },
];

function matrix() {
  const cells = [];
  for (let likelihood = 5; likelihood > 0; likelihood--) {
    cells.push(`<span>${likelihood}</span>`);
    for (let impact = 1; impact <= 5; impact++) {
      const score = likelihood * impact;
      const level = score >= 15 ? "high" : score >= 8 ? "medium" : "low";
      const count = risks.filter(risk => risk.impact === impact && risk.likelihood === likelihood).length;
      cells.push(`<button class="${level}" data-impact="${impact}" data-likelihood="${likelihood}" aria-label="Likelihood ${likelihood}, impact ${impact}">${count || ""}</button>`);
    }
  }
  return cells.join("\n") + "<span></span><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span>";
}

export const erm = page({
  id: "erm",
  title: "Enterprise risk register",
  description: "Filter a 5×5 risk matrix, review mitigation plans by owner and rescore exposure as conditions change.",
  aliases: ["ERM", "enterprise risk management", "heat map", "risk assessment", "risk matrix", "mitigation tracker", "governance",
    "hazard analysis", "probability and severity", "likelihood and impact", "risk scoring", "prioritize risks", "risk mitigation", "exposure assessment"],
  instructions: "Replace risks in the index.html script. Use integer likelihood and impact ratings from 1 to 5. The matrix counts risks by rating pair and sorts the register by their product. Edit the color bands in the styles. Changes reset on reload.",
  css: `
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
`,
  body: `<header><strong>▦ &nbsp; Controls / ERM</strong><small>Sample risks · Changes reset on reload</small></header>
<h1>Risk exposure</h1>
<section>
  <figure class="panel stack">
    <h2>Likelihood ↑</h2>
    <div id="matrix">${matrix()}</div>
    <b style="text-align:center">Impact →</b>
    <div class="row"><span class="pill low">1–7 Low</span><span class="pill medium">8–14 Medium</span><span class="pill high">15–25 High</span></div>
    <small>Each cell shows a risk count. Select one to filter the register.</small>
  </figure>
  <div class="panel stack">
    <div class="row"><h2 id="scope">All risks</h2><button id="all">Show all</button></div>
    <div id="register">${risks.map(risk => `<button><b class="pill">${risk.impact * risk.likelihood}</b><span>${risk.name}<small>${risk.owner} · ${risk.plan}</small></span></button>`).join("\n")}</div>
    <form id="review" class="stack" hidden>
      <strong id="selected"></strong>
      <div class="row"><label>Likelihood<select id="likelihood"></select></label><label>Impact<select id="impact"></select></label><output id="rating"></output></div>
      <button class="primary" id="apply">Apply rating</button>
    </form>
    <small id="feedback" role="status">Select a risk to reassess it.</small>
  </div>
</section>`,
  script: `const risks = ${JSON.stringify(risks, null, 2)};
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
render();`,
});
