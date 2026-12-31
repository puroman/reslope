import { page } from "./page";

export const erp = page({
  id: "erp",
  title: "ERP production planner",
  description: "Turn a build quantity into material requirements, check stock coverage and draft purchase orders for missing parts.",
  aliases: ["enterprise resource planning", "inventory", "procurement", "bill of materials", "MRP", "supply chain", "manufacturing", "stock control",
    "factory batch", "production run", "manufacture goods", "assembly components", "inventory shortages", "buy parts", "reorder materials", "warehouse stock", "purchasing"],
  instructions: "Change the parts array in index.html. Set units per assembly, stock on hand and unit cost in dollars. Edit the build quantity to plan a run. Orders stay in the session as incoming supply and never go to a supplier.",
  css: `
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
`,
  body: `<header><strong>▰ &nbsp; Bay 04 &nbsp; / &nbsp; Assembly</strong><small>Sample ERP · Session only</small></header>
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
<div class="panel"><h2>Purchase drafts</h2><div id="purchases" role="status"><p>No drafts for this run.</p></div></div>`,
  script: `const parts = [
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
plan();`,
});
