type PdfJs = typeof import("pdfjs-dist");
type PdfPage = import("pdfjs-dist").PDFPageProxy;

/** Runs inside the page, so it may use nothing from this file. `load` brings PDF.js, `loadWorker` the code of its worker. */
function showDocument(vendor: string, load: () => Promise<PdfJs>, loadWorker: () => Promise<string>) {
  const part = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const { file } = JSON.parse(part("doc-config").textContent!) as { file: string }, commentFile = decodeURIComponent(file);
  const stage = part("stage"), notice = part("err");
  let painted = false, failed = false, slow = false, received = "";

  /** Any site may embed this page and hear these, so they carry progress and never content. */
  function tell(event: string, detail: unknown = null) {
    if (parent !== window) parent.postMessage({ artifactDocViewer: { event, detail } }, "*");
  }

  function explain(title: string, text: string) {
    part("errtitle").textContent = title;
    part("errmsg").textContent = text;
    part("wait").hidden = true;
    notice.style.display = "block";
  }

  function fail(error: unknown) {
    const reason = String((error as Error | null)?.message || error);
    console.error("[document-viewer]", error);
    failed = true;
    tell("error", reason);
    stage.style.display = "none";
    explain("Preview failed to load", reason);
  }

  // Loading PDF.js or the file can hang without an error, so this is set before either starts. It stops nothing.
  const explainWait = () => explain("Still loading", `Large file${received ? `: ${received} downloaded so far` : ", still loading"}.${notice.querySelector("a") ? " You can download the original instead of waiting." : ""}`);
  setTimeout(() => {
    slow = !painted && !failed;
    if (slow) explainWait();
  }, 20_000);

  // PDF.js draws in animation frames, which stop while the page is hidden. Messages do not.
  const nextFrame = window.requestAnimationFrame.bind(window), hiddenFrames: FrameRequestCallback[] = [], channel = new MessageChannel();
  channel.port1.onmessage = () => hiddenFrames.shift()?.(performance.now());
  window.requestAnimationFrame = callback => {
    if (!document.hidden) return nextFrame(callback);
    hiddenFrames.push(callback);
    channel.port2.postMessage(0);
    return 0;
  };

  const workerUrl = (code: string) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));

  /** A page without an origin may only start a worker from a blob, and some browsers then never run a module and report nothing. */
  function moduleWorkersRun(): Promise<boolean> {
    return new Promise(resolve => {
      const url = workerUrl("self.postMessage(1)");
      let worker: Worker | undefined;
      const finish = (runs: boolean) => { worker?.terminate(); URL.revokeObjectURL(url); resolve(runs); };
      setTimeout(finish, 1500, false);
      try {
        worker = new Worker(url, { type: "module" });
        worker.onmessage = () => finish(true);
        worker.onerror = () => finish(false);
      } catch { finish(false); }
    });
  }

  /** Without a worker PDF.js draws in the page itself. Returns the cleanup for when the document is open. */
  async function startWorker({ GlobalWorkerOptions }: PdfJs): Promise<() => void> {
    if (!await moduleWorkersRun()) {
      GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`;
      tell("worker", "fake");
      return () => {};
    }
    const url = workerUrl(await loadWorker());
    GlobalWorkerOptions.workerPort = new Worker(url, { type: "module" });
    tell("worker", "dedicated");
    return () => URL.revokeObjectURL(url);
  }

  const density = () => Math.min(window.devicePixelRatio || 1, 2);
  /** Safari shows an empty canvas above about 16.7 million pixels. */
  const largestScale = ({ width, height }: { width: number; height: number }) => Math.sqrt(15_000_000 / (width * height)) / density();

  function draw(canvas: HTMLCanvasElement, page: PdfPage, scale: number) {
    const viewport = page.getViewport({ scale }), ratio = density();
    canvas.dataset.commentPage = String(page.pageNumber);
    canvas.dataset.commentFile = commentFile;
    canvas.dataset.commentRotation = String(viewport.rotation);
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    return { viewport, task: page.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] }) };
  }

  async function open() {
    const pdf = await load(), releaseWorker = await startWorker(pdf);
    // PDF.js would resolve a relative address against the page's own, which lacks the last slash.
    const task = pdf.getDocument({
      url: new URL(file, document.baseURI).href, cMapUrl: `${vendor}cmaps/`, cMapPacked: true,
      standardFontDataUrl: `${vendor}standard_fonts/`, wasmUrl: `${vendor}wasm/`, iccUrl: `${vendor}iccs/`, // without these two a converted file never finishes
    });
    const size = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
    task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
      if (!total) return;
      received = `${size(loaded)} / ${size(total)}`;
      if (slow && !painted) explainWait();
    };
    const source = await task.promise, count = source.numPages;
    releaseWorker();

    // Every page has a canvas, but a drawn one holds megabytes, so only those near the screen are drawn.
    let zoom = 1;
    const sheets = Array.from({ length: count }, (_, index) => {
      const frame = document.createElement("div"), canvas = document.createElement("canvas"), number = index + 1;
      frame.className = "pdf-page";
      canvas.className = "pg";
      canvas.dataset.page = canvas.dataset.commentPage = String(number); // a comment can point at a page before it is drawn
      canvas.dataset.commentFile = commentFile;
      frame.append(canvas);
      return { number, frame, canvas, drawn: "", natural: undefined as { width: number; height: number } | undefined, failedAt: 0 };
    });
    type Sheet = typeof sheets[number];
    stage.append(...sheets.map(sheet => sheet.frame));
    part("pages").textContent = `${count} page${count === 1 ? "" : "s"}`;
    tell("loaded", count);
    const first = (await source.getPage(1)).getViewport({ scale: 1 });

    /** Zero while the page has no width yet; the resize that gives it one draws again. */
    function scaleFor(natural: { width: number; height: number }): number {
      const width = document.documentElement.clientWidth;
      return width < 40 ? 0 : Math.min(Math.max(0.1, Math.min((width - 24) / natural.width, 1.5)) * zoom, largestScale(natural));
    }

    /** Pages that were never drawn take the size of the first one, so the scroll bar is about right. Drawn ones change too: one that kept the width of
        a wider screen would make the whole page that wide, and a phone zooms out to show it. */
    function layOut() {
      for (const { frame, canvas, drawn, natural = first } of sheets) {
        const scale = scaleFor(natural);
        if (drawn && !scale) continue;
        canvas.style.width = `${Math.floor(natural.width * (scale || 1))}px`;
        canvas.style.height = `${Math.floor(natural.height * (scale || 1))}px`;
        frame.style.setProperty("--total-scale-factor", String(scale || 1)); // the size of the text over it
      }
    }

    const clearText = ({ frame }: Sheet) => frame.querySelector(".textLayer")?.remove();

    type Place = { number: number; kind?: { name: string }; at: (number | null)[] };

    /** The place that a link in the document names: a page, and often a height on it. Nothing when the document has no such page. */
    async function placeOf(named: unknown): Promise<Place | undefined> {
      const place = typeof named === "string" ? await source.getDestination(named) : named;
      if (!Array.isArray(place)) return;
      const [ref, kind, ...at] = place, number = 1 + (typeof ref === "number" ? ref : await source.getPageIndex(ref));
      return sheets[number - 1] && { number, kind, at };
    }

    async function goTo({ number, kind, at }: Place) {
      const page = await source.getPage(number), viewport = page.getViewport({ scale: scaleFor(page.getViewport({ scale: 1 })) || 1 });
      const [left, top] = kind?.name === "XYZ" ? at : /^FitB?H$/.test(kind?.name ?? "") ? [0, at[0]] : [];
      const down = typeof top === "number" ? viewport.convertToViewportPoint(left ?? 0, top)[1] : 0;
      window.scrollBy(0, sheets[number - 1].canvas.getBoundingClientRect().top + down - document.querySelector<HTMLElement>(".bar")!.offsetHeight - 12);
    }

    /** In the text layer, which turns with the page and where a comment finds its page. The reader asks before it opens another site. */
    async function addLinks(page: PdfPage, layer: HTMLElement) {
      const [x, y, right, top] = page.view, share = (part: number, whole: number) => `${100 * part / whole}%`;
      for (const { subtype, rect, url, dest, overlaidText } of await page.getAnnotations()) {
        const outside = /^https?:/i.test(url ?? "");
        if (subtype !== "Link" || !(outside || dest)) continue;
        const place = outside ? undefined : await placeOf(dest).catch(() => undefined);
        if (!outside && !place) continue;
        const link = document.createElement(outside ? "a" : "button");
        link.className = "link";
        link.ariaLabel = overlaidText?.trim() || (outside ? url : "Go to another place in this document");
        if (link instanceof HTMLAnchorElement) Object.assign(link, { href: url, target: "_blank", rel: "noopener noreferrer", title: url });
        else link.addEventListener("click", () => { goTo(place!).catch(error => console.error("[document-viewer] link:", error)); });
        link.style.left = share(rect[0] - x, right - x);
        link.style.top = share(top - rect[3], top - y);
        link.style.width = share(rect[2] - rect[0], right - x);
        link.style.height = share(rect[3] - rect[1], top - y);
        layer.append(link);
      }
    }

    async function drawSheet(sheet: Sheet) {
      if (sheet.failedAt === zoom) return;
      const page = await source.getPage(sheet.number), scale = scaleFor(sheet.natural = page.getViewport({ scale: 1 }));
      tell("page-got", sheet.number);
      const wanted = `${scale}@${density()}`;
      if (!scale || sheet.drawn === wanted) return;
      const { viewport, task } = draw(sheet.canvas, page, scale);
      sheet.frame.style.setProperty("--total-scale-factor", String(viewport.scale));
      await task.promise;
      clearText(sheet);
      const container = document.createElement("div");
      container.className = "textLayer";
      container.dataset.commentTextPage = String(sheet.number);
      sheet.frame.append(container);
      try { await new pdf.TextLayer({ textContentSource: await page.getTextContent(), container, viewport }).render(); }
      catch { container.replaceChildren(); } // the drawing is still good, and comments can mark an area of it
      await addLinks(page, container).catch(error => console.error(`[document-viewer] links of page ${sheet.number}:`, error));
      sheet.drawn = wanted;
      painted = part("wait").hidden = true;
      notice.style.display = "none";
      tell("page-rendered", sheet.number);
    }

    function release(sheet: Sheet) {
      if (!sheet.drawn) return;
      clearText(sheet);
      sheet.canvas.width = sheet.canvas.height = 0;
      sheet.drawn = "";
    }

    let updating = false, outdated = false;
    async function update() {
      outdated = true;
      if (updating) return;
      updating = true;
      while (outdated && !failed) {
        outdated = false;
        for (const sheet of sheets) {
          const screen = window.innerHeight || 600, { top, bottom } = sheet.canvas.getBoundingClientRect();
          if (bottom < -3 * screen || top > 4 * screen) release(sheet);
          else if (bottom > -1.5 * screen && top < 2.5 * screen) {
            try {
              await drawSheet(sheet);
            } catch (error) {
              // One damaged page must not take the others with it. When none has worked, the document does not open here.
              if (!painted) return fail(error);
              console.error(`[document-viewer] page ${sheet.number} skipped:`, error);
              sheet.failedAt = zoom;
            }
          }
        }
      }
      updating = false;
    }

    function zoomBy(step: number) {
      zoom = Math.min(3, Math.max(0.5, zoom + step));
      place = undefined;
      layOut();
      void update();
    }
    part("zi").addEventListener("click", () => zoomBy(0.2));
    part("zo").addEventListener("click", () => zoomBy(-0.2));
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", () => { layOut(); void update(); });
    document.addEventListener("visibilitychange", update);

    // Presentation: one page fills the window. Full screen is asked for, and a refusal changes nothing.
    const show = part("show"), slide = part<HTMLCanvasElement>("slide"), exit = part("shx");
    let playing = false, current = 1, turn = 0, drawing: { cancel(): void } | undefined, turnedAt = 0;

    async function turnTo(number: number) {
      current = Math.min(count, Math.max(1, number));
      const mine = ++turn;
      drawing?.cancel(); // the slides share one canvas
      try {
        const page = await source.getPage(current), natural = page.getViewport({ scale: 1 });
        if (mine !== turn) return;
        const fit = Math.min((window.innerWidth - 16) / natural.width, (window.innerHeight - 16) / natural.height);
        const { task } = draw(slide, page, Math.max(0.05, Math.min(fit, largestScale(natural))));
        drawing = task;
        await task.promise;
        if (mine === turn) part("shpg").textContent = `${page.pageNumber} / ${count}`;
      } catch (error) {
        if (mine === turn) console.error("[document-viewer] slide:", error);
      }
    }

    /** What was a quarter down the screen when Play began, as `keepsPlace` measures it, and the slide it began with. Nobody scrolls the pages below a
        slide, but the window can turn and change its height there. So this place counts until somebody scrolls or zooms, also for the next Play. */
    let place: { sheet: Sheet; down: number; first: number; at: number; top: boolean } | undefined;
    const sheetAt = (line: number) => sheets.find(({ canvas }) => canvas.getBoundingClientRect().bottom > line) ?? sheets[0];
    // A higher window cannot scroll as far down.
    const unmoved = () => place && Math.abs(window.scrollY - Math.min(place.at, document.documentElement.scrollHeight - window.innerHeight)) <= 1;
    function putBack() {
      if (!place) return;
      const { top, height } = place.sheet.canvas.getBoundingClientRect();
      window.scrollBy({ top: place.top ? -window.scrollY : top + place.down * height - window.innerHeight / 4, behavior: "instant" });
      place.at = window.scrollY;
    }

    function start() {
      if (!unmoved()) {
        const line = window.innerHeight / 4, sheet = sheetAt(line), { top, height } = sheet.canvas.getBoundingClientRect();
        place = { sheet, down: (line - top) / height, first: sheetAt(window.innerHeight * 0.3).number, at: window.scrollY, top: !window.scrollY };
      }
      playing = true;
      show.hidden = false;
      document.body.style.overflow = "hidden";
      void turnTo(place!.first);
      document.documentElement.requestFullscreen?.().catch(() => {});
      tell("slideshow", "enter");
    }

    function stop() {
      if (!playing) return;
      playing = false;
      turn++;
      drawing?.cancel();
      show.hidden = true;
      document.body.style.overflow = "";
      putBack();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      tell("slideshow", "exit");
      void update();
    }

    part("play").addEventListener("click", start);
    exit.addEventListener("click", stop);
    show.addEventListener("click", event => {
      if (!(event.target as Element).closest("#shbar")) void turnTo(current + (event.clientX < window.innerWidth / 3 ? -1 : 1));
    });
    show.addEventListener("wheel", event => {
      event.preventDefault();
      if (Date.now() - turnedAt < 250) return; // one page per gesture
      turnedAt = Date.now();
      void turnTo(current + (event.deltaY > 0 ? 1 : -1));
    }, { passive: false });
    window.addEventListener("keydown", event => {
      const { key } = event;
      if (!playing || (event.target === exit && (key === "Enter" || key === " "))) return;
      if (key === "Escape") return stop();
      const to = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(key) ? current + 1
        : ["ArrowLeft", "ArrowUp", "PageUp"].includes(key) ? current - 1 : key === "Home" ? 1 : key === "End" ? count : null;
      if (to === null) return;
      event.preventDefault();
      void turnTo(to);
    });
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) stop(); }); // the browser handles Escape itself in full screen
    window.addEventListener("resize", () => {
      if (playing) void turnTo(current);
      else if (!unmoved()) place = undefined;
      else putBack(); // the reader gives the frame its height back only after Exit
    });

    layOut();
    await update();
  }

  open().catch(fail);
}

export function viewerScript(mount: string): string {
  const vendor = `${mount}/vendor/pdfjs/`, quoted = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return `<script type="module">(${showDocument})(${quoted(vendor)}, () => import(${quoted(`${vendor}pdf.min.mjs`)}), async () => {
  const response = await fetch(${quoted(`${vendor}pdf.worker.min.mjs`)});
  if (!response.ok) throw new Error("worker fetch " + response.status);
  return response.text();
});</script>`;
}
