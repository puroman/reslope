import { page } from "./page";

const metrics = [
  { name: "Active teams", unit: "", values: [410, 470, 454, 521, 590, 638, 618, 693, 795, 812, 871, 962] },
  { name: "Retention", unit: "%", values: [72, 71, 73, 76, 79, 79, 76, 81, 83, 85, 84, 86] },
  { name: "Sessions", unit: "k", values: [12, 15, 14, 17, 20, 24, 23, 25, 29, 30, 32, 38] },
];

export const dashboard = page({
  id: "kpi-dashboard",
  title: "KPI dashboard",
  description: "Explore monthly product metrics and inspect changes from the previous month with a reusable chart component.",
  aliases: ["analytics", "key performance indicators", "KPI explorer", "interactive chart", "web component", "data visualization", "metrics dashboard",
    "visualize trends", "plot metrics", "customer growth", "product usage", "user adoption", "active users", "retention rate", "sessions", "monthly performance"],
  instructions: "Edit metrics and months in index.html, keeping one nonnegative number per month. To reuse the component, copy the month-bars styles and MonthBars class with its registration, then call .plot(labels, values, unit). Listen for the month event to read the selected index.",
  css: `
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
`,
  body: `<header><strong>◭ &nbsp; Prism Analytics</strong><small>Sample data · Jan–Dec</small></header>
<h1>Product pulse</h1>
<nav aria-label="Metric">${metrics.map((m,i) => `<button aria-pressed="${i===0}">${m.name}<b>${m.values.at(-1)}${m.unit}</b></button>`).join("")}</nav>
<section class="stack">
  <h2 id="metric">Active teams</h2>
  <output id="detail">Dec · 962 (+91 vs. Nov)</output>
  <month-bars id="chart">${metrics[0].values.map((v,i)=>`<button aria-pressed="${i===11}">${v}<i style="height:${Math.round(210*v/962)}px"></i>${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[i]}</button>`).join("")}</month-bars>
  <small>Select a month to inspect its change.</small>
</section>`,
  script: `// Reusable component. plot() accepts parallel arrays of labels and values.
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

const metrics = ${JSON.stringify(metrics, null, 2)};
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
else $("section").textContent = "No metrics yet.";`,
});
