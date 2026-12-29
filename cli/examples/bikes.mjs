// Generate both revisions locally. No network, credentials or server needed.
import { mkdirSync, writeFileSync } from "node:fs";

const counts = [320, 410, 360, 490, 440, 730, 610];
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekend = counts[5] + counts[6];
const rows = counts.map((n, i) => `<tr><th>${days[i]}</th><td>${n}</td></tr>`).join("\n");

function report(summary) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bike traffic</title>
<style>
  body { font: 1rem/1.6 system-ui, sans-serif; margin: 3rem auto; max-width: 32rem; padding: 1rem; }
  table { width: 100%; text-align: left; font-variant-numeric: tabular-nums; }
  th, td { border-bottom: 1px solid #aaa; padding: .4rem; }
</style>
<h1>Bike traffic</h1>
<p>Daily crossings at North Bridge. Sample data.</p>
${summary}
<table>
<thead><tr><th>Day</th><th>Bikes</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</html>
`;
}

// An existing example may contain the reader's own changes.
mkdirSync("bike-report");
writeFileSync("bike-report/first.html", report(""), { flag: "wx" });
writeFileSync("bike-report/revised.html", report(`<p>Weekend total: <strong>${weekend}</strong> crossings.</p>`), { flag: "wx" });
console.log("Open bike-report/first.html and bike-report/revised.html in a browser.");
