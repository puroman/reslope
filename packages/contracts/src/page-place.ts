/**
 * What keeps an artifact's page at its place while the phone turns. With another width a page is longer or shorter, and the system leaves it at another
 * part. It also scrolls by itself, shortly before the new width and after it, and in one turn there can be more than one.
 *
 * So this notes what is a quarter down the screen each time a scroll has rested. With a new width it puts that back in every frame until the page has
 * rested, and the note stays until somebody scrolls: turned back, the page is where it was. A finger, a wheel or a key ends it. So does a scroll while
 * all sizes have been the same for a while, which is the page's own. The system's come sooner, about 30 ms after a new size.
 *
 * If the part is gone, as in a document whose text is made anew for each width, the nearest thing around it that still shows takes its place for good. The
 * body never does: a page with nothing else left is another one.
 *
 * It gives a place, never a distance. A page hears one frame late where the system has it, and the system adds a distance to a place that has already
 * moved. Each frame then puts the last one's error right once more, and with two new widths in a row the page swings by whole screens.
 *
 * It is one fixed text. On an iPhone the app runs it in every frame of every page, in a world of scripts that no page sees and that has no way to the app.
 * An Android app has no such world. There the server puts it into the pages for the app, beside its other scripts.
 */
export const keepsPlace = `(() => {
  addEventListener("message", event => {
    const pair = event.data?.reslopePin;
    if (event.source !== parent || !Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite)) return;
    scrollTo({ left: pair[0], top: pair[1], behavior: "instant" });
  });
  const rested = 200, own = 150, quiet = 300, most = 1500;
  const line = () => innerHeight / 4, now = () => performance.now();
  let wide = innerWidth, note, moved, timer, put, until;
  const take = () => {
    const last = note?.parts[0]?.part;
    let least;
    note = moved = undefined;
    for (const by of [0, 20, 40]) {
      // What is fixed over the page does not move with it, so what is under it counts. Under a modal dialog nothing can be found: there it is the last part.
      for (const part of [...document.elementsFromPoint(innerWidth / 2, line() + by), last]) {
        const parts = [], high = part?.getBoundingClientRect().height;
        let scroller = high && part;
        while (scroller && !scroller.scrollTop && getComputedStyle(scroller).position !== "fixed") {
          const { top, height } = scroller.getBoundingClientRect();
          if (height && (scroller === part || scroller !== document.body)) parts.push({ part: scroller, down: (line() - top) / height });
          scroller = scroller.parentElement;
        }
        if (!parts[0] || !scroller?.scrollTop) continue;
        if (!(high >= least)) [note, least] = [{ parts, scroller, at: scroller.scrollTop }, high];
        break;
      }
    }
  };
  const later = () => {
    moved ??= now();
    clearTimeout(timer);
    timer = setTimeout(take, rested);
  };
  const keep = () => {
    const { parts, scroller } = note, ended = new AbortController, how = { capture: true, passive: true, signal: ended.signal };
    let sizes, sized, stirred, at;
    const end = somebody => {
      put = undefined;
      ended.abort();
      note.at = scroller.scrollTop;
      if (!somebody) return;
      note = undefined;
      later();
    };
    const mine = put = () => {
      const time = now();
      let box;
      // What a closed section hides still has a height.
      while (parts[0] && (!(box = parts[0].part.getBoundingClientRect()).height || parts[0].part.checkVisibility?.() === false)) parts.shift();
      if (!parts[0]) return end(true);
      const all = [innerWidth, innerHeight, scroller.scrollHeight, box.height].map(Math.round).join();
      if (all !== sizes) [sizes, sized, stirred] = [all, time, time];
      else if (Math.abs(scroller.scrollTop - at) > 1) {
        if (time - sized > own) return end(true);
        stirred = time;
      }
      if (time > until || time - stirred > quiet) return end();
      scroller.scrollTo({ top: scroller.scrollTop + box.top + parts[0].down * box.height - line(), behavior: "instant" });
      at = scroller.scrollTop;
    };
    for (const kind of ["touchstart", "touchmove", "wheel", "keydown"]) addEventListener(kind, () => end(true), how);
    const each = () => {
      if (put !== mine) return;
      put();
      requestAnimationFrame(each);
    };
    each();
  };
  addEventListener("scroll", ({ target }) => {
    if (put) put();
    else if (note ? note.scroller.scrollTop !== note.at : (target.scrollingElement ?? target).scrollTop) later();
  }, { capture: true, passive: true });
  addEventListener("resize", () => {
    const turned = innerWidth !== wide;
    wide = innerWidth;
    if (turned) until = now() + most;
    if (put) return put();
    // Who has scrolled for longer than that before the turn was not the system.
    if (now() - moved > rested) note = undefined;
    if (!turned || !note) return later();
    clearTimeout(timer);
    moved = undefined;
    keep();
  });
  // More above the place moves it without a scroll.
  new ResizeObserver(() => put || later()).observe(document.documentElement);
})()`;
