// All examples are local to the tab. No workspace connection or storage.
const get = selector => document.querySelector(selector);
const pieces = [...document.querySelectorAll(".piece")];
const peek = get("#peek");
const pause = get("#pause");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const edits = new Set();
let current = 0;
let active = 0;
let playing = !reduce.matches;
let timer;
let inView = false;
let hovering = false;
let touching = false;

function fitHeadline() {
  for (const span of document.querySelectorAll(".line > span")) {
    span.style.fontSize = "";
    const ratio = document.documentElement.clientWidth * .91 / span.offsetWidth;
    if (ratio < 1) span.style.fontSize = Math.floor(100 * ratio) + "%";
  }
}

function paint(svg, slug) {
  svg.querySelector("use").setAttribute("href", "#art-" + slug);
  svg.classList.toggle("changed", edits.has(slug));
}

function updateHint() {
  get("#hint-word").textContent = sets[current].word;
  get("#set-number").textContent = (current + 1) + " / " + sets.length;
}

function advance() {
  current = (current + 1) % sets.length;
  const { word, ending, covers } = sets[current];
  get(".fan").dataset.set = word;
  pieces.forEach((piece, i) => {
    const slug = covers[i];
    piece.ariaLabel = "Open " + examples[slug].title;
    const svg = piece.querySelector("svg");
    paint(svg, slug);
    if (!reduce.matches) {
      svg.animate([{ opacity: .35, transform: "translateY(5px)" }, { opacity: 1, transform: "none" }],
        { duration: 270, delay: i * 35, easing: "ease-out", fill: "backwards" });
    }
  });
  get("#term").textContent = word;
  updateHint();
  get("#landing").textContent = ending;
  get("#headline").ariaLabel = "All your " + word + ", " + ending;
  get("#swap").ariaLabel = word + ". Show next word";
  fitHeadline();
  if (!reduce.matches) {
    for (const part of [get("#term"), get("#landing")]) {
      part.animate([{ opacity: .2, transform: "translateY(.12em)" }, { opacity: 1, transform: "none" }],
        { duration: 320, easing: "cubic-bezier(.18,.85,.26,1)" });
    }
  }
}

function canAdvance() {
  return playing && inView && !document.hidden && !hovering && !touching &&
    !peek.open && !get("#manual").open && !get(".fan:focus-within, #swap:focus, #step:focus");
}
function schedule() {
  clearTimeout(timer);
  if (!canAdvance()) return;
  timer = setTimeout(() => {
    if (canAdvance()) advance();
    schedule();
  }, current === 0 ? 8000 : 6000);
}
function setPlaying(value) {
  playing = value;
  pause.title = pause.ariaLabel = playing ? "Pause changing words" : "Play changing words";
  pause.classList.toggle("stopped", !playing);
  schedule();
}
pause.onclick = () => setPlaying(!playing);
get("#swap").onclick = get("#step").onclick = () => {
  setPlaying(false);
  advance();
  get("#announcement").textContent = get("#headline").ariaLabel;
};
for (const target of document.querySelectorAll(".fan, #swap, #step")) {
  target.onpointerenter = event => {
    hovering = event.pointerType !== "touch";
    schedule();
  };
  target.onpointerleave = () => {
    hovering = false;
    schedule();
  };
  target.addEventListener("focusin", schedule);
  target.addEventListener("focusout", () => queueMicrotask(schedule));
  target.addEventListener("pointerdown", () => {
    touching = true;
    schedule();
  });
}
for (const event of ["pointerup", "pointercancel"]) {
  window.addEventListener(event, () => {
    if (!touching) return;
    touching = false;
    schedule();
  });
}
new IntersectionObserver(([entry]) => {
  inView = entry.isIntersecting;
  schedule();
}).observe(get("#headline"));
document.addEventListener("visibilitychange", schedule);
reduce.addEventListener("change", () => {
  if (reduce.matches) setPlaying(false);
});
window.addEventListener("resize", fitHeadline);
document.fonts.ready.then(fitHeadline);
setPlaying(playing);
get("#swap").disabled = false;
updateHint();
get(".motion").hidden = false;

function show(index) {
  const { covers } = sets[current];
  active = (index + covers.length) % covers.length;
  const slug = covers[active];
  const example = examples[slug];
  const changed = edits.has(slug);
  paint(get("#face"), slug);
  paint(pieces[active].querySelector("svg"), slug);
  get("#dt").textContent = example.title;
  get("#type").textContent = example.type;
  get("#subject").textContent = example.task;
  get("#address").textContent = "/s/" + slug;
  get("#widget").textContent = example.metric[Number(changed)];
  get("#fact").textContent = changed ? example.updated : example.fact;
  get("#edit").textContent = changed ? example.undo : example.act;
  get("#count").textContent = (active + 1) + " of " + covers.length;
}
pieces.forEach((piece, i) => {
  piece.disabled = false;
  piece.onpointerenter = e => piece.classList.toggle("lift", e.pointerType === "mouse");
  piece.onpointerleave = () => piece.classList.remove("lift");
  piece.onclick = () => {
    setPlaying(false);
    show(i);
    peek.showModal();
    peek.scrollTop = 0;
  };
});
get("#close").onclick = () => peek.close();
get("#prev").onclick = () => show(active - 1);
get("#next").onclick = () => show(active + 1);
get("#edit").onclick = () => {
  const slug = sets[current].covers[active];
  if (!edits.delete(slug)) edits.add(slug);
  show(active);
};
peek.onkeydown = event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    show(active + (event.key === "ArrowRight" ? 1 : -1));
  }
};
peek.onclick = event => {
  if (event.target === peek) peek.close();
};

function filter(days) {
  get(".report").dataset.view = days;
  const [total, period] = {
    all: ["3,360", "crossings this week"],
    weekdays: ["2,020", "weekday crossings"],
    weekend: ["1,340", "weekend crossings"],
  }[days];
  get("#total").textContent = total;
  get("#period").textContent = period;
  for (const button of document.querySelectorAll("[data-days]")) {
    button.setAttribute("aria-pressed", button.dataset.days === days);
  }
}
for (const button of document.querySelectorAll("[data-days]")) {
  button.onclick = () => filter(button.dataset.days);
}
const versions = document.querySelectorAll("[data-version]");
for (const button of versions) {
  button.disabled = false;
  button.onclick = () => {
    const version = button.dataset.version;
    for (const item of versions) item.setAttribute("aria-pressed", item === button);
    get("#version").textContent = "Version " + version;
    get("#caption").textContent = version === "1" ? "Monday through Sunday" : "Saturday and Sunday";
    get("#caption").hidden = version === "3";
    get(".filters div").hidden = version !== "3";
    filter(version === "1" ? "all" : "weekend");
  };
}

let dismiss;
function feedback(message) {
  clearTimeout(dismiss);
  get("#feedback").textContent = message;
  dismiss = setTimeout(() => get("#feedback").replaceChildren(), 3400);
}
const manual = get("#manual");
manual.onclose = schedule;
for (const button of document.querySelectorAll("[data-copy], #copy")) {
  button.hidden = false;
  button.onclick = async () => {
    const link = button.hasAttribute("data-copy");
    const value = link ? get("#guide").href : get("#commands").textContent;
    try {
      await navigator.clipboard.writeText(value);
      feedback(link ? "Link copied. Send it to your agent to get started." : "Commands copied.");
    } catch {
      if (link) {
        const field = manual.querySelector("input");
        field.value = value;
        manual.showModal();
        schedule();
        field.focus();
        field.select();
      } else {
        getSelection().selectAllChildren(get("#commands"));
        feedback("Commands selected. Copy them manually.");
      }
    }
  };
}
