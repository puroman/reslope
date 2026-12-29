import { page } from "./page";

const tasks = [
  { title: "Test the signup flow", owner: "Ara", status: "To do" },
  { title: "Prepare welcome email", owner: "Milo", status: "To do" },
  { title: "Record a walkthrough", owner: "Eden", status: "In progress" },
  { title: "Polish empty states", owner: "Ara", status: "In progress" },
  { title: "Choose five pilot teams", owner: "Milo", status: "Done" },
  { title: "Confirm launch date", owner: "Eden", status: "Done" },
];

export const tracker = page({
  id: "project-tracker",
  title: "Project tracker",
  description: "Run a three-column Kanban board, assign new tasks and move work to completion with a live progress meter.",
  aliases: ["kanban", "project management", "sprint board", "task list", "track projects", "todo", "project status",
    "to-do list", "mark done", "assign work", "overdue tasks", "deadlines", "blocked work", "project progress", "task board"],
  instructions: "In index.html replace tasks with titles, owners and one of the three status names. Update the sprint heading and lane colors. Use the status menus to move cards by keyboard or touch. The board resets on reload.",
  css: `
:root{--paper:#f8f8fb;--ink:#252541;--accent:#5848b4;--wash:#eeeaff}
.top{display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between}
progress{display:block;margin-top:5px;accent-color:var(--accent);height:12px}
form{margin:24px 0}
#task{flex:2 1 200px}#owner{flex:1 1 100px}
#board{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
section{background:#eaebf2;border-radius:14px;padding:14px}
section:nth-child(2){background:#eee9fb}section:nth-child(3){background:#e0f0ed}
section h2{font-size:16px;padding:4px}
article{padding:18px;background:white;border-radius:12px;box-shadow:0 2px 3px #2030480d}
article select{border-radius:8px;font-size:14px;padding:8px;margin-left:auto}
article span{flex:1 1 60px}
@media(max-width:800px){#board{grid-template-columns:1fr}form button{flex:auto}}
`,
  body: `<header><strong>◒ &nbsp; Kite &nbsp; / &nbsp; Sprint 04</strong><small>Sample board · Session only</small></header>
<div class="top"><h1>Pilot launch</h1>
  <div><b id="progress" aria-live="polite">2 of 6 done</b><progress aria-label="Tasks done" max="6" value="2"></progress></div>
</div>
<form class="row">
  <input id="task" placeholder="New task" aria-label="Task title" maxlength="120" required>
  <input id="owner" placeholder="Owner" aria-label="Owner" maxlength="40">
  <button id="add" class="primary">+ Add task</button>
</form>
<div id="board">${["To do", "In progress", "Done"].map(status => `
  <section class="stack"><h2>${status}</h2>
    ${tasks.filter(task => task.status === status).map(task => `<article class="stack"><b>${task.title}</b><div class="row"><span>${task.owner}</span><select aria-label="Status"><option>${status}</option></select></div></article>`).join("\n    ")}
  </section>`).join("")}
</div>`,
  script: `const tasks = ${JSON.stringify(tasks, null, 2)};
const stages = ["To do", "In progress", "Done"];
function render(moved) {
  let focus;
  const done = tasks.filter(task => task.status === "Done").length;
  $("progress").max = tasks.length || 1;
  $("progress").value = done;
  $("#progress").textContent = done + " of " + tasks.length + " done";
  $("#board").replaceChildren(...stages.map(stage => {
    const column = node("section", "", "stack");
    const items = tasks.filter(task => task.status === stage);
    column.append(node("h2", stage + "  ·  " + items.length));
    if (!items.length) column.append(node("small", "No tasks here."));
    for (const task of items) {
      const card = node("article", "", "stack");
      const row = node("div", "", "row");
      const select = node("select", "");
      select.setAttribute("aria-label", "Move " + task.title);
      for (const status of stages) select.add(new Option(status, status));
      select.value = stage;
      select.onchange = () => { task.status = select.value; render(task); };
      if (moved === task) focus = select;
      row.append(node("span", task.owner), select);
      card.append(node("b", task.title), row);
      column.append(card);
    }
    return column;
  }));
  focus?.focus();
}
$("form").onsubmit = event => {
  event.preventDefault();
  const title = $("#task").value.trim();
  if (!title) return $("#task").focus();
  tasks.unshift({ title, owner: $("#owner").value.trim() || "Unassigned", status: stages[0] });
  $("form").reset();
  render();
  $("#task").focus();
};
render();`,
});
