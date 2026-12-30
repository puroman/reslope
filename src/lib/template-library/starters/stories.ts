import { page } from "./page";

export const deck = page({
  id: "slide-deck",
  title: "Launch slide deck",
  description: "Present a proposal in five slides, from the customer problem through the pilot results and the decision.",
  aliases: ["quarterly business review deck", "leadership presentation", "QBR for leadership", "presentation", "pitch deck", "slides", "product launch", "strategy talk", "keynote", "slide show"],
  instructions: "Edit the five article elements in index.html, including the pilot figures and decision criteria. Clone an article to add a slide. Navigation, position and keyboard shortcuts follow the article order. Adjust the cover drawing in the SVG.",
  css: `
:root{--paper:#172b2c;--ink:#f9f5dc;--muted:#bed2ca;--accent:#d9f493;--line:#44605b}
main{display:flex;flex-direction:column;min-height:min(100svh,900px)}
header{margin:0}header strong{font-size:20px}
article{display:grid;grid-template-columns:1.15fr 1fr;align-items:center;gap:5%;padding:6% 0;margin:auto 0}
article h1,article h2{font:normal clamp(48px,7.8vw,96px)/.99 Georgia,serif;letter-spacing:-.055em}
article p{max-width:32em;font-size:clamp(17px,2vw,22px);color:var(--muted);margin-top:24px}
article b{display:block;margin-bottom:22px;color:var(--accent)}
svg{width:100%;display:block}
figure{border-radius:18px;background:#d9f493;color:#172b2c;display:grid;align-content:center;gap:12px;padding:10%;aspect-ratio:1.1}
figure strong{font:normal clamp(56px,8vw,106px)/1 Georgia,serif;letter-spacing:-.06em}
figure span{font-size:20px;border-top:1px solid #172b2c;padding-top:14px}
nav{display:flex;gap:10px;align-items:center;border-top:1px solid var(--line);padding-top:18px}
nav button{background:transparent;border-radius:100px;padding-inline:20px}
#next{background:var(--accent);color:#172b2c}
#position{margin-right:auto}
@media(max-width:650px){article{grid-template-columns:1fr;gap:24px;padding:30px 0}svg,figure{max-width:300px;margin:auto}figure{aspect-ratio:auto;padding:22px}nav button{padding-inline:15px}}
`,
  body: `<header><strong>∙∕∙ Relay</strong><small>Launch council &nbsp; / &nbsp; Sample deck</small></header>
<article>
  <div><b class="kicker">01 &nbsp; / &nbsp; The opportunity</b>
    <h1>One shift<br>to the next.</h1>
    <p>A shared handoff for the people who keep the city moving.</p>
  </div>
  <svg viewBox="0 0 440 400" role="img" aria-label="Two interlocking paths through a city grid">
    <defs><pattern id="grid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.6" fill="#70938b"/></pattern></defs>
    <rect width="440" height="400" fill="url(#grid)"/>
    <g fill="none" stroke-width="52" stroke-linecap="round">
      <path d="M55 342V151a100 100 0 0 1 200 0v90" stroke="#ff9668"/>
      <path d="M385 58v191a100 100 0 0 1-200 0v-90" stroke="#d9f493"/>
    </g>
    <g fill="#172b2c"><circle cx="55" cy="342" r="10"/><circle cx="385" cy="58" r="10"/></g>
  </svg>
</article>
<article hidden>
  <div><b class="kicker">02 &nbsp; / &nbsp; Friction</b><h2>The handoff gap.</h2>
    <p>Teams chase details across chats and paper logs. When a shift ends, the context goes with it.</p></div>
  <figure><strong>14 min</strong><span>Median time to reconstruct open work in 24 observed handoffs.</span></figure>
</article>
<article hidden>
  <div><b class="kicker">03 &nbsp; / &nbsp; Design</b><h2>Carry the work forward.</h2>
    <p>The outgoing lead writes a short brief. The next lead accepts each item before the first dispatch.</p></div>
  <figure><span>01 &nbsp; Flag an open job</span><span>02 &nbsp; Name the next owner</span><span>03 &nbsp; Confirm receipt</span></figure>
</article>
<article hidden>
  <div><b class="kicker">04 &nbsp; / &nbsp; Pilot</b><h2>Back on the road.</h2>
    <p>Across 24 more handoffs at the same depot, the median fell from 14 to 6 minutes. Another site will help test the result.</p></div>
  <figure><strong>8 min</strong><span>Saved at the median handoff in the pilot.</span></figure>
</article>
<article hidden>
  <div><b class="kicker">05 &nbsp; / &nbsp; Decision</b><h2>Open a second depot.</h2>
    <p>Approve two weeks of staff time. Compare handoff time and missed jobs before a wider rollout.</p></div>
  <figure><span>Owner &nbsp; / &nbsp; Field operations</span><span>Start &nbsp; / &nbsp; 3 May</span><span>Review &nbsp; / &nbsp; 17 May</span></figure>
</article>
<nav aria-label="Slides"><span class="kicker" id="position" aria-live="polite">1 / 5</span>
  <button id="prev" disabled>← Back</button><button id="next">Next →</button>
</nav>`,
  script: `const slides = [...document.querySelectorAll("article")];
let current = 0;
function show(index) {
  current = Math.max(0, Math.min(index, slides.length - 1));
  slides.forEach((slide, i) => slide.hidden = i !== current);
  $("#position").textContent = (current + 1) + " / " + slides.length;
  $("#prev").disabled = current === 0;
  $("#next").disabled = current === slides.length - 1;
}
$("#next").onclick = () => show(current + 1);
$("#prev").onclick = () => show(current - 1);
document.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const keys = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: slides.length - 1 };
  if (Object.hasOwn(keys, event.key)) {
    event.preventDefault();
    show(keys[event.key]);
  }
});
show(0);`,
});

export const report = page({
  id: "report",
  title: "Quarterly business report",
  description: "Compare revenue by region, review monthly growth and open the calculation notes behind the quarter.",
  aliases: ["quarterly results", "executive summary", "business review", "sales report", "financial reporting", "quarterly summary"],
  instructions: "In index.html replace the regions object with three monthly revenue amounts per region and prior-quarter totals in USD. Update the dates, findings and methodology in the markup. Bar heights and growth rates calculate automatically.",
  css: `
:root{--paper:#faf7ef;--ink:#292721;--muted:#68645b;--line:#d8d2c2;--accent:#904025}
header{border-bottom:3px double var(--ink)}
header strong{font:italic 26px Georgia,serif}
h1{font:clamp(42px,6vw,78px)/1.03 Georgia,serif;letter-spacing:-.05em;max-width:15em}
nav{margin:24px 0}
button{background:transparent;border-radius:30px;min-width:80px}
section{display:grid;grid-template-columns:1fr 1.4fr;border-block:1px solid var(--line);padding:24px 0;gap:30px}
#revenue{display:block;font:clamp(46px,6vw,76px)/1.25 Georgia,serif;letter-spacing:-.04em}
#change{color:var(--accent);font-weight:bold}
#months{display:flex;align-items:flex-end;gap:16px;text-align:center}
#months div{flex:1;font-size:14px}
#months i{background:repeating-linear-gradient(120deg,#c87754 0 4px,#e49976 4px 6px);display:block;margin:6px 0}
#months div:last-child i{background:var(--accent)}
footer{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:24px}
footer p,details{max-width:52ch}
summary{font-weight:600;min-height:44px;padding:10px 0;margin-bottom:8px}
@media(max-width:690px){section,footer{grid-template-columns:1fr;gap:18px}#months{gap:8px}button{min-width:auto}}
`,
  body: `<header><strong>The Orchard Review</strong><small>Q2 &nbsp; / &nbsp; Sample figures in USD</small></header>
<h1>Repeat orders lifted the spring quarter.</h1>
<nav id="regions" class="row" aria-label="Sales region"><button aria-pressed="true">All regions</button><button>East</button><button>West</button></nav>
<section>
  <div aria-live="polite"><span class="kicker" id="scope">All regions · Revenue</span><strong id="revenue">$195,000</strong><p id="change">+25% vs. Q1</p></div>
  <figure id="months" aria-label="Monthly revenue">
    <div>$54,000<i style="height:95px"></i>Apr</div><div>$61,000<i style="height:107px"></i>May</div><div>$80,000<i style="height:140px"></i>Jun</div>
  </figure>
</section>
<footer>
  <div class="stack"><h2>What changed</h2><p>The June reorder campaign brought both regions to their strongest month. Keep the reminder in place and compare margin on the next cohort.</p></div>
  <details><summary>Calculation notes</summary>Revenue includes shipped orders net of returns. Growth compares the quarter total to the previous three months, rounded to one decimal place.</details>
</footer>`,
  script: `const regions = {
  East: { months: [30000, 35000, 46000], prior: 86000 },
  West: { months: [24000, 26000, 34000], prior: 70000 },
};
const money = value => "$" + value.toLocaleString("en-US");
const sum = values => values.reduce((a, b) => a + b, 0);
function show(name) {
  const rows = name === "All regions" ? Object.values(regions) : [regions[name]];
  const labels = ["Apr", "May", "Jun"];
  const months = labels.map((_, i) => sum(rows.map(row => row.months[i])));
  const total = sum(months);
  const prior = sum(rows.map(row => row.prior));
  $("#scope").textContent = name + " · Revenue";
  $("#revenue").textContent = money(total);
  $("#change").textContent = prior ? (total > prior ? "+" : "") + Number(((total / prior - 1) * 100).toFixed(1)) + "% vs. Q1" : "No prior revenue";
  $("#months").replaceChildren(...months.map((value, i) => {
    const column = node("div", money(value));
    const bar = node("i", "");
    bar.style.height = 140 * value / Math.max(1, ...months) + "px";
    column.append(bar, labels[i]);
    return column;
  }));
  for (const button of $("#regions").children) button.setAttribute("aria-pressed", button.dataset.region === name);
}
$("#regions").replaceChildren(...["All regions", ...Object.keys(regions)].map(name => {
  const button = node("button", name);
  button.dataset.region = name;
  button.onclick = () => show(name);
  return button;
}));
show("All regions");`,
});
