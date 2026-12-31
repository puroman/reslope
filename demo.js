(() => {
  const AGENT_URL = "https://reslope.dev/llms.txt";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const feedback = $("#feedback");
  const announce = (msg) => {
    if (feedback) feedback.textContent = msg;
  };

  /* 1. Close mobile menu */
  const navMenu = $("[data-nav-menu]");
  if (navMenu) {
    navMenu.addEventListener("click", (e) => {
      if (e.target.closest("a")) navMenu.open = false;
    });
    document.addEventListener("click", (e) => {
      if (navMenu.open && !navMenu.contains(e.target)) navMenu.open = false;
    });
  }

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

  /* 3. Synced Hero Headline + 5-Mode Workspace Preview */
  const wordSwapBtn = $("#word-swap");
  const swapWordEl = $("#swap-word");
  const heroSlugEl = $("#hero-slug");
  const heroVerPills = $("#hero-ver-pills");
  const heroViews = $$("[data-hero-view]");
  const sideModeBtns = $$("[data-hero-mode]");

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

  const heroModes = [
    { id: "slop", text: "slop", tone: "amber", slug: "/s/bikes", showVersions: true, official: true, cmd: "reslope publish bikes.html", caption: "Reports · Comment and revise at the same link" },
    { id: "apps", text: "apps", tone: "violet", slug: "/s/offsite-poll", showVersions: false, official: false, cmd: "reslope publish poll.html", caption: "Small apps · Save answers right inside Reslope" },
    { id: "slides", text: "slides", tone: "sky", slug: "/s/q3-deck", showVersions: false, official: true, cmd: "reslope official q3-deck v6", caption: "Slides · Upload PPTX or PDF and pin an official build" },
    { id: "dashboards", text: "dashboards", tone: "teal", slug: "/s/weekly-numbers", showVersions: false, official: false, cmd: "reslope connectors run stats", caption: "Live data · Numbers refresh automatically on a schedule" },
    { id: "docs", text: "docs", tone: "rose", slug: "/s/vacuum-runbook", showVersions: false, official: false, cmd: "reslope update runbook --expected v3", caption: "Docs · Start in one agent, continue in another" },
  ];

  const dayStates = {
    all: { total: "3,360", period: "crossings this week", caption: "Monday through Sunday · Updated by Claude" },
    weekdays: { total: "2,020", period: "weekday crossings", caption: "Monday through Friday · Updated by Claude" },
    weekend: { total: "1,340", period: "weekend crossings", caption: "Saturday and Sunday · Updated by Claude" },
  };

  let modeIdx = 0;
  let currentVersion = 1;
  let autoTimer = null;
  let playing = !reducedMotion;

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
      captionEl.textContent = "Monday through Sunday · Saved by Codex";
      dayFilters.hidden = true;
      composerCmd.textContent = "reslope publish bikes.html";
      cMaya.classList.remove("is-resolved");
      cMayaStatus.textContent = "Open";
      cCodex.classList.add("is-dim");
      cClaude.classList.add("is-dim");
    } else if (currentVersion === 2) {
      sheet.dataset.view = "weekend";
      totalEl.textContent = "1,340";
      periodEl.textContent = "weekend crossings";
      captionEl.textContent = "Saturday and Sunday · Updated by Codex";
      dayFilters.hidden = true;
      composerCmd.textContent = "reslope update bikes --expected v1";
      cMaya.classList.add("is-resolved");
      cMayaStatus.textContent = "Resolved";
      cCodex.classList.remove("is-dim");
      cClaude.classList.add("is-dim");
    } else {
      dayFilters.hidden = false;
      applyDayFilter("weekend");
      composerCmd.textContent = "reslope official bikes v3";
      cMaya.classList.add("is-resolved");
      cMayaStatus.textContent = "Resolved";
      cCodex.classList.remove("is-dim");
      cClaude.classList.remove("is-dim");
    }

    if (fromUser) stopAuto();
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

  /* 4. Bento Card 1: Iterate with people and agents */
  const iter = $("[data-iter-demo]");
  if (iter) {
    const states = {
      1: { spot: "Cantina 32", chip: "1 comment", sat: "Open", who: "Codex", act: "saved v1", via: "MCP", state: "Open", resolved: false, verTag: "v1 · draft", claude: false, note: "“Drafted the weekend plan from your notes.”" },
      2: { spot: "Taberna dos Mercadores", chip: "Updated in v2", sat: "Open", who: "Codex", act: "saved v2", via: "MCP", state: "Resolved", resolved: true, verTag: "v1 → v2", claude: false, note: "“Updated Friday dinner. Same link.”" },
      3: { spot: "Taberna dos Mercadores", chip: "Official ★", sat: "Booked", who: "Claude", act: "pinned v3 Official", via: "CLI", state: "Resolved", resolved: true, verTag: "v2 → v3", claude: true, note: "“Confirmed Saturday breakfast and pinned v3.”" },
    };
    const spotEl = $("[data-iter-spot]", iter);
    const chipEl = $("[data-iter-chip]", iter);
    const satEl = $("[data-iter-sat]", iter);
    const whoEl = $("[data-iter-who]", iter);
    const actEl = $("[data-iter-act]", iter);
    const viaEl = $("[data-iter-via]", iter);
    const stateEl = $("[data-iter-state]", iter);
    const verTagEl = $("[data-iter-ver-tag]", iter);
    const avEl = $("[data-iter-av]", iter);
    const noteEl = $("[data-iter-note]", iter);
    const btns = $$("[data-iter-v]", iter);

    for (const b of btns) {
      b.addEventListener("click", () => {
        const st = states[b.dataset.iterV];
        if (!st) return;
        for (const x of btns) x.setAttribute("aria-pressed", String(x === b));
        spotEl.textContent = st.spot;
        chipEl.textContent = st.chip;
        satEl.textContent = st.sat;
        whoEl.textContent = st.who;
        actEl.textContent = st.act;
        if (viaEl) viaEl.textContent = st.via;
        if (verTagEl) verTagEl.textContent = st.verTag;
        if (stateEl) {
          stateEl.textContent = st.state;
          stateEl.classList.toggle("is-resolved", st.resolved);
        }
        if (avEl) avEl.classList.toggle("is-claude", st.claude);
        noteEl.textContent = st.note;
      });
    }
  }

  /* 5. Bento Card 2: Agent Console + /activate OIDC approval */
  const af = $("[data-af-demo]");
  if (af) {
    const modes = {
      mcp: {
        cmd: "claude mcp add reslope https://host/mcp",
        status: "Open /activate · OAuth PKCE ready",
      },
      cli: {
        cmd: "reslope login --base https://host",
        status: "Confirm code in browser: K7M4-P9QX",
      },
      http: {
        cmd: "curl https://host/for-agents.md",
        status: "200 OK · OpenAPI + skill spec ready",
      },
    };
    const btns = $$("[data-af-mode]", af);
    const out = $("[data-af-cmd]", af);
    const statusOut = $("[data-af-status]", af);
    const approveBtn = $("[data-af-approve]", af);
    const subEl = $("[data-af-sub]", af);
    for (const b of btns) {
      b.addEventListener("click", () => {
        const m = modes[b.dataset.afMode];
        if (!m) return;
        for (const x of btns) x.setAttribute("aria-pressed", String(x === b));
        if (out) out.textContent = m.cmd;
        if (statusOut) statusOut.textContent = m.status;
      });
    }
    if (approveBtn) {
      approveBtn.addEventListener("click", () => {
        const next = approveBtn.getAttribute("aria-pressed") !== "true";
        approveBtn.setAttribute("aria-pressed", String(next));
        approveBtn.textContent = next ? "Allowed" : "Allow";
        if (subEl) subEl.textContent = next ? "Connected · Ready to publish" : "OIDC sign-in · Revoke anytime in Settings";
      });
    }
  }

  /* 6. Bento Card 3: Artifact Data poll + live JSON bar */
  const bPoll = $("[data-bento-poll]");
  if (bPoll) {
    const opts = $$("[data-bp-opt]", bPoll);
    const saved = $("[data-bp-saved]", bPoll);
    const jsonEl = $("[data-bp-json]", bPoll);
    let activeIdx = 0;
    const renderBP = (bumped) => {
      const counts = opts.map((b, i) => Number(b.dataset.base) + (i === activeIdx ? 1 : 0));
      const total = counts.reduce((s, n) => s + n, 0) || 1;
      opts.forEach((b, i) => {
        const pct = Math.round((counts[i] / total) * 100);
        b.setAttribute("aria-pressed", String(i === activeIdx));
        const bar = $(".ap-bar", b);
        const val = $("[data-bp-val]", b);
        const pctEl = $("[data-bp-pct]", b);
        if (bar) bar.style.width = `${pct}%`;
        if (val) val.textContent = String(counts[i]);
        if (pctEl) pctEl.textContent = `${pct}%`;
      });
      if (jsonEl) {
        const pick = opts[activeIdx]?.dataset.pick || "ramen";
        jsonEl.textContent = `db.set("votes/u_8k2", { pick: "${pick}" })`;
      }
      if (bumped && saved) {
        saved.innerHTML = '<i aria-hidden="true"></i>Saved just now';
      }
    };
    opts.forEach((b, i) => b.addEventListener("click", () => { activeIdx = i; renderBP(true); }));
  }

  /* 7. Bento Card 4: Connectors switches + live count & status */
  const connBox = $("[data-conn-demo]");
  if (connBox) {
    const countEl = $("[data-conn-count]", connBox);
    const switches = $$(".ios-switch", connBox);
    const syncConn = () => {
      let live = 0;
      for (const sw of switches) {
        const on = sw.getAttribute("aria-checked") === "true";
        if (on) live++;
        const row = sw.closest(".conn-row");
        const st = row && $(".conn-status", row);
        if (st) {
          st.classList.toggle("is-ok", on);
          st.textContent = on ? (st.dataset.ok || "200 OK") : "Paused";
        }
      }
      if (countEl) countEl.innerHTML = `<i aria-hidden="true"></i>${live} live`;
    };
    for (const sw of switches) {
      sw.addEventListener("click", () => {
        sw.setAttribute("aria-checked", String(sw.getAttribute("aria-checked") !== "true"));
        syncConn();
      });
    }
  }

  /* 8. Bento Card 5: Live data refresh + archived snapshots */
  const bLive = $("[data-bento-live]");
  if (bLive) {
    const btn = $("[data-bl-refresh]", bLive);
    const numEl = $("[data-bl-num]", bLive);
    const deltaEl = $("[data-bl-delta]", bLive);
    const timeEl = $("[data-bl-time]", bLive);
    const badgeEl = $("[data-bl-badge]", bLive);
    const lineEl = $("[data-bl-line]", bLive);
    const areaEl = $("[data-bl-area]", bLive);
    const dotEl = $("[data-bl-dot]", bLive);
    const dotGlowEl = $("[data-bl-dot-glow]", bLive);
    const snapBtns = $$("[data-bl-snap]", bLive);

    const liveSnaps = [
      { n: "1,428", d: "+18%", y: 10, path: "M6 52 C32 52 44 36 72 38 C100 40 116 46 144 30 C172 14 190 28 218 20 C242 13 256 14 272 10" },
      { n: "1,472", d: "+21%", y: 7, path: "M6 52 C32 50 44 34 72 36 C100 38 116 42 144 26 C172 12 190 24 218 16 C242 10 256 10 272 7" },
      { n: "1,519", d: "+24%", y: 5, path: "M6 50 C32 48 44 32 72 33 C100 34 116 39 144 23 C172 10 190 21 218 13 C242 8 256 7 272 5" },
    ];
    const archiveSnaps = {
      yesterday: { n: "1,310", d: "+12%", t: "Archived · Tue 09:00", y: 22, path: "M6 54 C32 54 44 42 72 44 C100 46 116 50 144 38 C172 26 190 36 218 30 C242 24 256 25 272 22" },
      mon: { n: "1,194", d: "+9%", t: "Archived · Mon 09:00", y: 31, path: "M6 56 C32 56 44 47 72 48 C100 50 116 53 144 44 C172 36 190 42 218 38 C242 33 256 34 272 31" },
    };
    let liveIdx = 0;

    const drawSpark = (path, y) => {
      if (lineEl) lineEl.setAttribute("d", path);
      if (areaEl) areaEl.setAttribute("d", `${path} L272 64 L6 64 Z`);
      if (dotEl) dotEl.setAttribute("cy", String(y));
      if (dotGlowEl) dotGlowEl.setAttribute("cy", String(y));
    };

    const setSnapUI = (key, timeText) => {
      for (const b of snapBtns) b.setAttribute("aria-pressed", String(b.dataset.blSnap === key));
      if (key === "now") {
        const s = liveSnaps[liveIdx];
        numEl.textContent = s.n;
        deltaEl.textContent = s.d;
        timeEl.textContent = timeText || "Updated 2m ago";
        if (badgeEl) {
          badgeEl.classList.remove("is-archived");
          badgeEl.innerHTML = '<i aria-hidden="true"></i>Live · every 1h';
        }
        drawSpark(s.path, s.y);
      } else {
        const s = archiveSnaps[key];
        if (!s) return;
        numEl.textContent = s.n;
        deltaEl.textContent = s.d;
        timeEl.textContent = s.t;
        if (badgeEl) {
          badgeEl.classList.add("is-archived");
          badgeEl.innerHTML = '<i aria-hidden="true"></i>Snapshot';
        }
        drawSpark(s.path, s.y);
      }
    };

    if (btn) {
      btn.addEventListener("click", () => {
        liveIdx = (liveIdx + 1) % liveSnaps.length;
        setSnapUI("now", "Updated just now");
      });
    }
    for (const b of snapBtns) {
      b.addEventListener("click", () => setSnapUI(b.dataset.blSnap));
    }
  }

  /* 9. Bento Card 6: Spotlight full-text search */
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
      searchCount.textContent = matches === 1 ? "1 result" : `${matches} results`;
    }
  }

  if (searchInput) {
    searchInput.addEventListener("input", runSearch);
    runSearch();
  }

  /* 10. Bento Card 7: Interactive Template Picker */
  const tplBox = $("[data-tpl-demo]");
  if (tplBox) {
    const tiles = $$("[data-tpl-item]", tplBox);
    const cta = $("[data-tpl-cta]", tplBox);
    for (const tile of tiles) {
      tile.addEventListener("click", () => {
        for (const t of tiles) t.setAttribute("aria-pressed", String(t === tile));
        if (cta) cta.textContent = `Copy · ${tile.dataset.tplItem}`;
      });
    }
  }
})();
