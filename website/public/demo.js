// This page only changes the sample in memory. It never connects to a workspace.
const byId = id => document.getElementById(id);
const next = byId("next");
const initial = byId("note").textContent;
const caption = byId("summary").textContent;
const steps = [
  ["Draft", initial, "Publish privately →"],
  ["Private", "Version 1 is private. Invite Maya to comment on this report.", "Share with Maya →"],
  ["Maya can comment", "Maya asks, “Can you add the weekend total?” Give a second agent the link and ask it to apply her feedback.", "Revise with agent →"],
  ["Maya can comment", "Version 2 includes the weekend total. The address stayed the same and version 1 is still in the history.", "Restart demo ↺"],
];
let step = 0;
byId("controls").hidden = false;
next.addEventListener("click", () => {
  step = (step + 1) % steps.length;
  const [access, note, action] = steps[step];
  byId("access").textContent = access;
  byId("address").textContent = step ? "/s/bikes" : "traffic.html";
  byId("version").textContent = step ? (step === 3 ? " / v2" : " / v1") : "";
  byId("summary").textContent = step === 3 ? "Weekend total · 1,340 crossings" : caption;
  byId("demo").classList.toggle("revised", step === 3);
  byId("note").textContent = note;
  byId("count").textContent = "0" + (step + 1) + " / 04";
  next.textContent = action;
});

const copy = byId("copy");
copy.hidden = false;
copy.addEventListener("click", async () => {
  const commands = byId("commands");
  try {
    await navigator.clipboard.writeText(commands.textContent);
    copy.textContent = "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(commands);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    copy.textContent = "Selected · copy manually";
  }
});
