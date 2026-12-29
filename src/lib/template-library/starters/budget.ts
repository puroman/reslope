import { page } from "./page";

const costs = [
  { name: "Space rental", amount: 2400, color: "#22564c" },
  { name: "Materials", amount: 1200, color: "#d77e3c" },
  { name: "Guest teachers", amount: 1800, color: "#8e85c8" },
  { name: "Catering", amount: 600, color: "#c1b66a" },
];

export const budget = page({
  id: "budget-planner",
  title: "Budget planner",
  description: "Model event costs, see the breakdown by category and test how spending changes the available budget.",
  aliases: ["expense calculator", "cost breakdown", "budgeting", "plan spending", "financial plan", "what if", "event budget",
    "money left", "remaining funds", "balance after expenses", "vendor payment", "paying suppliers", "spending limits", "cash allocation"],
  instructions: "Update the budget input and costs array in index.html. Enter whole USD amounts. The ring shows each category as a share of total spending. Reset returns to your starting amounts and reload clears the scenario.",
  css: `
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
`,
  body: `<header><strong>◉ &nbsp; Commons &nbsp; / &nbsp; Events</strong><small>Sample budget · Session only</small></header>
<h1>Summer workshops</h1>
<section>
  <figure class="stack">
    <div id="ring"><div><span class="kicker">Total cost</span><strong id="total">$6,000</strong></div></div>
    <output id="balance">$1,500 left</output>
  </figure>
  <form class="panel stack">
    <h2>Plan costs <small>USD</small></h2>
    <label><b>Budget</b><input id="budget" type="number" required min="0" max="1000000" value="7500"></label>
    <div id="costs" class="stack">${costs.map(item => `
      <label><i style="background:${item.color}"></i>${item.name}<input type="number" value="${item.amount}" required min="0" max="1000000"></label>`).join("")}
    </div>
    <button type="button" id="reset-scenario">Reset scenario</button>
  </form>
</section>`,
  script: `const costs = ${JSON.stringify(costs, null, 2)};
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
calculate();`,
});
