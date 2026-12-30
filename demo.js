(() => {
  const AGENT_URL = "https://reslope.dev/llms.txt";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const feedback = $("#feedback");
  const announce = (msg) => {
    if (feedback) feedback.textContent = msg;
  };

  /* 1. Close mobile menu when a link inside is clicked or clicking outside */
  const navMenu = $("[data-nav-menu]");
  if (navMenu) {
    navMenu.addEventListener("click", (e) => {
      if (e.target.closest("a")) navMenu.open = false;
    });
    document.addEventListener("click", (e) => {
      if (navMenu.open && !navMenu.contains(e.target)) navMenu.open = false;
    });
  }

  /* 1b. Hero slop / apps / slides / dashboards / docs mode cycler (synced with hero preview) */
  const wordSwapBtn = $("#word-swap");
  const swapWordEl = $("#swap-word");
  const heroSlugEl = $("#hero-slug");
  const heroVerPills = $("#hero-ver-pills");
  const heroViews = $$("[data-hero-view]");
  const sideModeBtns = $$("[data-hero-mode]");

  const heroModes = [
    { id: "slop", text: "slop", tone: "amber", slug: "/s/bikes", showVersions: true, official: true, cmd: "reslope publish bikes.html", caption: "Mode 1 of 5 · Reports & versions — iterate with Codex and Claude" },
    { id: "apps", text: "apps", tone: "violet", slug: "/s/offsite-poll", showVersions: false, official: false, cmd: "reslope data set votes/{self}", caption: "Mode 2 of 5 · Interactive apps — form state saved in Artifact Data" },
    { id: "slides", text: "slides", tone: "sky", slug: "/s/q3-deck", showVersions: false, official: true, cmd: "reslope official q3-deck v6", caption: "Mode 3 of 5 · Slide decks — Office & PDF previews with pinned feedback" },
    { id: "dashboards", text: "dashboards", tone: "teal", slug: "/s/weekly-kpi", showVersions: false, official: false, cmd: "reslope connector run posthog", caption: "Mode 4 of 5 · Live dashboards — scheduled connectors refresh metrics" },
    { id: "docs", text: "docs", tone: "rose", slug: "/s/pg-runbook", showVersions: false, official: false, cmd: "reslope update pg-runbook --expected v3", caption: "Mode 5 of 5 · Engineering docs — cross-agent handoffs & full-text search" },
  ];

  let modeIdx = 0;
  let autoTimer = null;
  let playing = !reducedMotion;

  /* 2. Clipboard copy with graceful fallback */
  const copyDialog = $("#copy-dialog");
  const copyFallback = $("#copy-fallback");
  const copyDialogClose = $("#copy-dialog-close");
  if (copyDialogClose && copyDialog) {
    copyDialogClose.addEventListener("click", () => copyDialog.close());
  }

  async function copyText(text, triggerBtn, doneLabel, fallbackNode) {
    try {
      await navigator.clipboard.writeText(text);
      const labelEl = triggerBtn.querySelector("span") || triggerBtn;
      const original = labelEl.textContent;
      labelEl.textContent = doneLabel;
      announce(doneLabel);
      window.setTimeout(() => {
        if (labelEl.textContent === doneLabel) labelEl.textContent = original;
      }, 2000);
    } catch {
      if (fallbackNode) {
        const range = document.createRange();
        range.selectNodeContents(fallbackNode);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        announce("Selected text for copying.");
      } else if (copyDialog && copyFallback) {
        copyFallback.value = text;
        copyDialog.showModal();
        copyFallback.focus();
        copyFallback.select();
        announce("Clipboard unavailable. Text selected for copying.");
      }
    }
  }

  for (const btn of $$("[data-copy-agent]")) {
    btn.addEventListener("click", () => copyText(AGENT_URL, btn, "Copied agent link"));
  }

  const copyCmdBtn = $("#copy-cmd");
  const commandsEl = $("#commands");
  if (copyCmdBtn && commandsEl) {
    copyCmdBtn.addEventListener("click", () => {
      copyText(commandsEl.textContent.trim(), copyCmdBtn, "Copied", commandsEl);
    });
  }

  /* 3. Interactive Hero Workspace Preview (v1 / v2 / v3 + Day Filters + Right Panel Tabs) */
  const sheet = $("#artifact-sheet");
  const versionLabel = $("#version");
  const sideVer = $("#side-ver");
  const officialBadge = $("#official-badge");
  const totalEl = $("#total");
  const periodEl = $("#period");
  const captionEl = $("#caption");
  const dayFilters = $("#day-filters");
  const storyCaption = $("#story-caption");
  const storyPlayBtn = $("#story-play");
  const composerCmd = $("#composer-cmd");

  const cMaya = $("#c-maya");
  const cMayaStatus = $("#c-maya-status");
  const cCodex = $("#c-codex");
  const cClaude = $("#c-claude");

  const dayStates = {
    all: { total: "3,360", period: "crossings this week", caption: "Monday through Sunday · Enhanced by Claude" },
    weekdays: { total: "2,020", period: "weekday crossings", caption: "Monday through Friday · Enhanced by Claude" },
    weekend: { total: "1,340", period: "weekend crossings", caption: "Saturday and Sunday · Enhanced by Claude" },
  };

  let currentVersion = 1;

  function applyDayFilter(mode) {
    const state = dayStates[mode] || dayStates.all;
    sheet.dataset.view = mode;
    totalEl.textContent = state.total;
    periodEl.textContent = state.period;
    captionEl.textContent = state.caption;
    for (const btn of $$("[data-days]", dayFilters)) {
      btn.setAttribute("aria-pressed", String(btn.dataset.days === mode));
    }
  }

  function setVersion(v, fromUser = false) {
    currentVersion = Number(v);
    versionLabel.textContent = "Version " + currentVersion;
    if (sideVer) sideVer.textContent = "v" + currentVersion;
    officialBadge.hidden = currentVersion !== 3;

    for (const btn of $$("[data-version]")) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.version) === currentVersion));
    }
    for (const row of $$("[data-version-row]")) {
      row.setAttribute("aria-pressed", String(Number(row.dataset.versionRow) === currentVersion));
    }

    if (currentVersion === 1) {
      sheet.dataset.view = "all";
      totalEl.textContent = "3,360";
      periodEl.textContent = "crossings this week";
      captionEl.textContent = "Monday through Sunday · Published by Codex";
      dayFilters.hidden = true;
      storyCaption.textContent = "Step 1 of 3 · Codex publishes v1 privately at /s/bikes";
      composerCmd.textContent = "reslope publish bikes.html";
      cMaya.classList.remove("is-resolved");
      cMayaStatus.textContent = "Open";
      cCodex.classList.add("is-dim");
      cClaude.classList.add("is-dim");
    } else if (currentVersion === 2) {
      sheet.dataset.view = "weekend";
      totalEl.textContent = "1,340";
      periodEl.textContent = "weekend crossings";
      captionEl.textContent = "Saturday and Sunday highlighted · Revised by Codex";
      dayFilters.hidden = true;
      storyCaption.textContent = "Step 2 of 3 · Codex answers Maya’s comment and publishes v2";
      composerCmd.textContent = "reslope update bikes --expected v1";
      cMaya.classList.add("is-resolved");
      cMayaStatus.textContent = "Resolved";
      cCodex.classList.remove("is-dim");
      cClaude.classList.add("is-dim");
    } else {
      dayFilters.hidden = false;
      applyDayFilter("weekend");
      storyCaption.textContent = "Step 3 of 3 · Claude adds interactive filters in v3 (Official)";
      composerCmd.textContent = "reslope official bikes v3";
      cMaya.classList.add("is-resolved");
      cMayaStatus.textContent = "Resolved";
      cCodex.classList.remove("is-dim");
      cClaude.classList.remove("is-dim");
    }

    if (fromUser) stopAuto();
  }

  function updatePlayButton() {
    if (!storyPlayBtn) return;
    storyPlayBtn.textContent = playing ? "Pause" : "Play";
    storyPlayBtn.setAttribute("aria-label", playing ? "Pause walkthrough" : "Play walkthrough");
  }

  function stopAuto() {
    playing = false;
    if (autoTimer) {
      window.clearInterval(autoTimer);
      autoTimer = null;
    }
    updatePlayButton();
  }

  function setHeroMode(indexOrId, fromUser = false, animate = true) {
    const idx = typeof indexOrId === "number"
      ? ((indexOrId % heroModes.length) + heroModes.length) % heroModes.length
      : Math.max(0, heroModes.findIndex((m) => m.id === indexOrId));
    modeIdx = idx;
    const mode = heroModes[modeIdx];

    if (swapWordEl && wordSwapBtn) {
      swapWordEl.textContent = mode.text;
      wordSwapBtn.dataset.tone = mode.tone;
      wordSwapBtn.setAttribute("aria-label", `${mode.text}. Click to switch mode`);
      if (animate && !reducedMotion) {
        swapWordEl.classList.remove("is-rolling");
        void swapWordEl.offsetWidth;
        swapWordEl.classList.add("is-rolling");
      }
    }

    if (heroSlugEl) heroSlugEl.textContent = mode.slug;
    if (heroVerPills) heroVerPills.hidden = !mode.showVersions;
    if (officialBadge) {
      officialBadge.hidden = mode.showVersions ? currentVersion !== 3 : !mode.official;
    }
    if (composerCmd && !mode.showVersions) composerCmd.textContent = mode.cmd;
    if (storyCaption) storyCaption.textContent = mode.caption;

    for (const view of heroViews) {
      const show = view.dataset.heroView === mode.id;
      view.hidden = !show;
      if (show && animate && !reducedMotion) {
        view.classList.remove("is-entering");
        void view.offsetWidth;
        view.classList.add("is-entering");
      }
    }

    for (const btn of sideModeBtns) {
      const active = btn.dataset.heroMode === mode.id;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }

    if (fromUser) stopAuto();
  }

  function startAuto() {
    if (autoTimer) window.clearInterval(autoTimer);
    playing = true;
    updatePlayButton();
    autoTimer = window.setInterval(() => {
      setHeroMode(modeIdx + 1, false, true);
    }, 4200);
  }

  if (wordSwapBtn) {
    wordSwapBtn.addEventListener("click", () => setHeroMode(modeIdx + 1, true, true));
  }
  for (const btn of sideModeBtns) {
    btn.addEventListener("click", () => setHeroMode(btn.dataset.heroMode, true, true));
  }

  for (const btn of $$("[data-version]")) {
    btn.addEventListener("click", () => {
      setHeroMode("slop", true, false);
      setVersion(btn.dataset.version, true);
    });
  }
  for (const row of $$("[data-version-row]")) {
    row.addEventListener("click", () => {
      setHeroMode("slop", true, false);
      setVersion(row.dataset.versionRow, true);
    });
  }
  for (const btn of $$("[data-days]", dayFilters)) {
    btn.addEventListener("click", () => {
      stopAuto();
      applyDayFilter(btn.dataset.days);
    });
  }
  if (storyPlayBtn) {
    storyPlayBtn.addEventListener("click", () => {
      if (playing) stopAuto();
      else startAuto();
    });
  }

  for (const tab of $$("[data-panel-tab]")) {
    tab.addEventListener("click", () => {
      const target = tab.dataset.panelTab;
      for (const t of $$("[data-panel-tab]")) {
        t.setAttribute("aria-selected", String(t.dataset.panelTab === target));
      }
      for (const view of $$("[data-panel-view]")) {
        view.hidden = view.dataset.panelView !== target;
      }
    });
  }

  setVersion(1, false);
  setHeroMode(0, false, false);
  if (playing) startAuto();
  else updatePlayButton();

  /* 4a. Bento Card 1: Iterate with agents and humans */
  const iter = $("[data-iter-demo]");
  if (iter) {
    const iterStates = {
      1: { num: "$1.42M", chip: "Initial draft", who: "Codex", act: "published v1", note: "“Initial Q3 margin report saved privately.”" },
      2: { num: "$1.42M", chip: "EU 31% added", who: "Codex", act: "published v2 · Resolved", note: "“Added EU 31% breakdown and kept the same link.”" },
      3: { num: "$1.49M", chip: "Official ★", who: "Claude", act: "pinned v3 Official", note: "“Updated forecast figures and pinned for board review.”" },
    };
    const numEl = $("[data-iter-num]", iter);
    const chipEl = $("[data-iter-chip]", iter);
    const whoEl = $("[data-iter-who]", iter);
    const actEl = $("[data-iter-act]", iter);
    const noteEl = $("[data-iter-note]", iter);
    const btns = $$("[data-iter-v]", iter);
    for (const b of btns) {
      b.addEventListener("click", () => {
        const st = iterStates[b.dataset.iterV];
        if (!st) return;
        for (const x of btns) x.setAttribute("aria-pressed", String(x === b));
        numEl.textContent = st.num;
        chipEl.textContent = st.chip;
        whoEl.textContent = st.who;
        actEl.textContent = st.act;
        noteEl.textContent = st.note;
      });
    }
  }

  /* 4a2. Bento Card 2: Agent-first MCP/CLI/HTTP switcher */
  const af = $("[data-af-demo]");
  if (af) {
    const cmds = {
      mcp: 'reslope_publish("bikes")',
      cli: "reslope publish ./dist",
      http: "GET /for-agents.md",
    };
    const btns = $$("[data-af-mode]", af);
    const out = $("[data-af-cmd]", af);
    for (const b of btns) {
      b.addEventListener("click", () => {
        for (const x of btns) x.setAttribute("aria-pressed", String(x === b));
        if (out) out.textContent = cmds[b.dataset.afMode] || "";
      });
    }
  }

  /* 4b. Bento Card 3: Interactive Artifact Data mini-poll */
  const bPoll = $("[data-bento-poll]");
  if (bPoll) {
    const opts = $$("[data-bp-opt]", bPoll);
    const saved = $("[data-bp-saved]", bPoll);
    let activeIdx = 0;
    const renderBP = (bumped) => {
      const counts = opts.map((b, i) => Number(b.dataset.base) + (i === activeIdx ? 1 : 0));
      const total = counts.reduce((s, n) => s + n, 0) || 1;
      opts.forEach((b, i) => {
        b.setAttribute("aria-pressed", String(i === activeIdx));
        const fill = $(".app-fill", b);
        const val = $("[data-bp-val]", b);
        if (fill) fill.style.width = `${Math.round((counts[i] / total) * 100)}%`;
        if (val) val.textContent = String(counts[i]);
      });
      if (bumped && saved) saved.textContent = "Saved just now";
    };
    opts.forEach((b, i) => b.addEventListener("click", () => { activeIdx = i; renderBP(true); }));
  }

  /* 4c. Bento Card 5: Live data refresh */
  const bLive = $("[data-bento-live]");
  if (bLive) {
    const btn = $("[data-bl-refresh]", bLive);
    const numEl = $("[data-bl-num]", bLive);
    const deltaEl = $("[data-bl-delta]", bLive);
    const timeEl = $("[data-bl-time]", bLive);
    const areaEl = $("[data-bl-area]", bLive);
    const lineEl = $("[data-bl-line]", bLive);
    const snaps = [
      { n: "1,428", d: "+18%", p: "M4 76 C44 72, 68 48, 108 52 C148 56, 174 28, 214 32 C240 35, 258 18, 272 14" },
      { n: "1,472", d: "+21%", p: "M4 72 C44 64, 68 42, 108 44 C148 46, 174 22, 214 24 C240 26, 258 14, 272 10" },
      { n: "1,519", d: "+24%", p: "M4 68 C44 58, 68 38, 108 36 C148 34, 174 18, 214 18 C240 18, 258 10, 272 8" },
    ];
    let idx = 0;
    if (btn) {
      btn.addEventListener("click", () => {
        idx = (idx + 1) % snaps.length;
        const s = snaps[idx];
        numEl.textContent = s.n;
        deltaEl.textContent = s.d;
        timeEl.textContent = "Synced just now";
        if (lineEl) lineEl.setAttribute("d", s.p);
        if (areaEl) areaEl.setAttribute("d", `${s.p} L272 94 L4 94 Z`);
      });
    }
  }

  /* 4. Live Full-Text Search Card */
  const searchInput = $("#artifact-search");
  const searchCount = $("#search-count");
  const searchNone = $("#search-none");
  const searchItems = $$("#search-hits li[data-title]");

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    }[ch]));
  }

  function runSearch() {
    if (!searchInput) return;
    const q = searchInput.value.trim().toLowerCase();
    let matches = 0;
    for (const li of searchItems) {
      const title = li.dataset.title || "";
      const meta = li.dataset.meta || "";
      const haystack = (title + " " + meta).toLowerCase();
      const matched = !q || haystack.includes(q);
      const show = matched && matches < 3;
      if (matched) matches++;
      li.hidden = !show;
      li.classList.toggle("is-top", show && matches === 1);

      const strong = li.querySelector("strong");
      if (strong) {
        if (!q) {
          strong.textContent = title;
        } else {
          const idx = title.toLowerCase().indexOf(q);
          if (idx >= 0) {
            const before = escapeHtml(title.slice(0, idx));
            const hit = escapeHtml(title.slice(idx, idx + q.length));
            const after = escapeHtml(title.slice(idx + q.length));
            strong.innerHTML = `${before}<mark>${hit}</mark>${after}`;
          } else {
            strong.textContent = title;
          }
        }
      }
    }
    if (searchNone) searchNone.hidden = matches > 0;
    if (searchCount) {
      searchCount.textContent = matches === 1 ? "1 artifact" : `${matches} artifacts`;
    }
  }

  if (searchInput) {
    searchInput.addEventListener("input", runSearch);
    runSearch();
  }
})();
