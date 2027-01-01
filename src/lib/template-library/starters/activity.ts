import { activityScript } from "./activity-script";
import { page } from "./page";

const journal = "data/users/{self}/private/activities";
const sports = ["Run", "Strength", "Cycle", "Walk", "Swim", "Yoga", "Other"];

export const activity = page({
  id: "activity-club",
  title: "Saturday Club",
  aliases: ["workout tracker", "fitness competition", "gym log", "running club", "activity journal", "strength training", "exercise with friends"],
  description: "Log workouts privately, track sets and rest times, and share selected results with friends. Earn five stamps to choose Saturday’s breakfast.",
  instructions: "Keep the copy private. Invite each friend with Can use app. In index.html edit the club name, time zone and the number of minutes per stamp. Keep the sport names and input limits in sync with db.actions.logWorkout. Use the personal journal for logs, then let each member review results before sharing. No sample entries are saved.",
  capabilities: {
    user: {}, alerts: true,
    db: {
      rules: [
        { path: "", read: "interact", write: "owner" },
        { path: "data/users/{self}", read: "self", write: "self" },
        { path: "profile/{self}", write: "interact" },
        { path: "scores/{self}", write: "interact" },
      ],
      sharing: [{ collection: "activities", target: "scores", fields: ["sport", "day", "minutes"] }],
      actions: {
        logWorkout: {
          description: "Record one private workout. Reuse the same ID on retry. Use the club date in Europe/London, YYYY-MM-DD. Only the person can share a result in the app.",
          operation: "create", path: journal + "/{id}",
          input: {
            id: { type: "string" }, day: { type: "string", format: "date", maxLength: 10 },
            sport: { type: "string", enum: sports }, minutes: { type: "integer", min: 1, max: 1440 },
            note: { type: "string", maxLength: 500, optional: true },
          },
        },
        getProgress: { description: "List my personal workouts, including activities logged from the phone.", operation: "list", path: journal },
        getWorkout: { operation: "get", path: journal + "/{id}", input: { id: { type: "string" } } },
      },
    },
  },
  css: `
:root{--paper:#f9f6ee;--ink:#18372f;--muted:#53675f;--line:#d7ded4;--accent:#14583f;--wash:#d6f4c7}
main{max-width:520px;padding:22px 16px 60px}
header{margin-bottom:22px}header strong{letter-spacing:-.03em}
h1{font:italic 700 clamp(34px,10vw,46px)/1.08 Georgia,serif;letter-spacing:-.045em}
h2{font-size:21px}h3{font-size:17px}section,details{margin-top:22px}summary{font-weight:650}
fieldset{margin:0;padding:0;border:none}
input,select{width:100%;padding:11px 10px}
button{padding:10px 12px}button.primary{width:100%}
#message{display:block;padding:7px 0;min-height:36px}
#plot{display:flex;align-items:end;gap:5px;padding:16px 8px 10px;background:var(--accent);color:#fff;border-radius:18px;margin:15px 0 8px}
#plot div{display:grid;text-align:center;gap:5px;flex:1;font-size:13px}
#plot i{width:66%;background:#bff395;display:block;margin:auto;border-radius:7px 7px 2px 2px}
#plot b{color:#e3ffd4}#plot span{font-size:11px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}
#day::-webkit-calendar-picker-indicator{background:none;width:0;padding:0}
#rest{font-variant-numeric:tabular-nums;font-weight:700}#setList{padding:0;list-style:none;margin:0;font-size:14px}
#training{border-top:1px solid var(--line);padding-top:12px}
#players article,.entry{padding:14px 0;border-bottom:1px solid var(--line)}
#players article{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
#players span{display:inline-flex;gap:4px}
#players i{font-size:12px;font-weight:700;font-style:normal;text-align:center;line-height:24px;border-radius:50%;width:24px;background:#e5e8dc}
#players .stamp{color:white;background:var(--accent)}
.entry .row{margin-top:8px;gap:6px}.entry button{font-size:14px}
#board p{margin:6px 0}#board{border-top:1px solid var(--line);padding-top:20px}
#join{margin:12px 0}#join label{flex:1 1 130px}
#remove{background:#fff6ec;padding:12px;border-radius:12px}
`,
  body: `<header><strong>Saturday Club</strong><small id="mode">Sample · This visit only</small></header>
<h1>This week</h1>
<div id="plot" aria-label="Daily minutes"></div>
<div class="row"><strong id="total">0 min</strong><small id="week">Personal activity · Mon – Sun</small></div>
<small role="status" id="message"></small>
<button id="retry" hidden>Retry sync</button>
<section id="reconcile" hidden><h2>Review your unsynced change</h2>
  <p id="comparison"></p>
  <button id="discardLocal">Discard local change and use journal</button>
</section>
<form id="workout" class="panel">
  <fieldset class="stack" disabled>
    <div class="row"><h2 id="heading">Log activity</h2><span class="pill">Private</span></div>
    <div class="pair"><label>Activity<select id="sport">${sports.map(s => "<option>" + s + "</option>").join("")}</select></label>
    <label>Minutes<input type="number" id="minutes" min="1" max="1440" required value="20"></label></div>
    <div class="stack" id="training" hidden>
      <label>Exercise<input id="lift" value="Squat" maxlength="64"></label>
      <div class="pair"><label>Weight (kg)<input id="weight" type="number" min="0" max="2000" step=".25" value="25"></label>
        <label>Reps<input id="reps" type="number" min="1" max="1000" value="8"></label></div>
      <div class="pair"><label>Rest (sec)<input type="number" min="0" max="3600" value="60" id="seconds"></label>
        <label>Timer<output id="rest">Ready</output></label></div>
      <div class="row"><button id="complete" type="button">Complete set</button><button id="skip" type="button" hidden>Skip rest</button><b id="sets"></b></div>
      <ol id="setList"></ol>
    </div>
    <label>Club date<input type="date" id="day" required></label>
    <label>Personal note<input maxlength="500" id="note" placeholder="Optional"></label>
    <button class="primary" id="save">Save privately</button>
    <div id="duplicate" hidden>A similar entry already exists.
      <button type="button" id="different">Check entry</button>
      <button type="button" id="again">Save another</button>
    </div>
    <button hidden id="cancel" type="button">Discard changes</button>
  </fieldset>
</form>
<section id="imports" hidden><h2>From your device</h2><div id="incoming"></div></section>
<section id="board">
  <h2>The breakfast race</h2>
  <p id="rule">Earn a stamp for each weekday with 20 shared minutes. Most stamps picks Saturday’s bakery. Tied friends choose together.</p>
  <small id="clock"></small>
  <form class="row" id="join" hidden>
    <label>Visible to the club<input id="nickname" placeholder="Your nickname" required maxlength="32"></label>
    <button>Join standings</button>
  </form>
  <div id="players"></div>
  <p id="result" role="status"></p>
</section>
<section><h2>My journal</h2><small>Only a reviewed result can appear in the club.</small>
  <div id="history"></div>
</section>
<section class="stack" id="remove" hidden><b>Delete this activity and its shared result?</b>
  <div class="row"><button id="yes">Delete activity</button><button id="no">Keep it</button></div></section>
<details><summary>Timers, imports and privacy</summary>
  <p>In Reslope’s More menu, use App alerts to choose notifications, Wearable data to import activities and My data to review or withdraw shared results. Changing a shared activity removes its old score. Review the new result before sharing it again.</p>
</details>`,
  script: activityScript,
});
