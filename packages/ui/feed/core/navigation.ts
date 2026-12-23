export type DirectoryView = "feed" | "list" | "grid";
type Notify = () => void;
type Delay = (send: Notify, ms: number) => Notify;

export function navigation(initial: string, navigate: (search: string) => void, display: (view: string) => string | void,
  fallback: DirectoryView, schedule: Delay) {
  let params = new URLSearchParams(initial);
  const sent = new Set<string>(), observers = new Set<Notify>();
  let waiting: string | undefined, cancel: Notify | undefined;
  const emit = () => observers.forEach(listener => listener());
  function layout(values: URLSearchParams): DirectoryView {
    const choice = values.get("view");
    return choice === "feed" || choice === "grid" || choice === "list" ? choice : fallback;
  }
  function remember(query: string) {
    sent.add(query);
    if (sent.size > 64) sent.delete(sent.values().next().value!);
  }
  function select(view: string) {
    const result = display(view);
    if (typeof result === "string") remember(result);
  }
  function submit() {
    waiting = params.toString();
    remember(waiting);
    navigate(waiting);
  }
  function sync(query: string) {
    const value = layout(params);
    if (layout(new URLSearchParams(query)) !== value) select(value);
  }
  function dispose() { cancel?.(); cancel = undefined; }
  return {
    subscribe(listener: Notify) { observers.add(listener); return () => { observers.delete(listener); }; },
    snapshot: () => params.get("q") ?? "",
    viewSnapshot: () => layout(params),
    dispose,
    change(key: string, value: string | number, delay = 0) {
      params.set(key, String(value));
      if (key === "q" || key === "view") emit();
      if (key === "view") {
        if (!waiting) select(String(value));
        return;
      }
      if (key !== "page") params.delete("page");
      dispose();
      if (delay) cancel = schedule(submit, delay);
      else submit();
    },
    finish(query: string) {
      if (waiting) { waiting = undefined; sync(query); }
    },
    receive(query: string, history = false) {
      // An earlier reply must leave edits made since submission alone.
      if (history) sent.clear();
      if (sent.has(query)) {
        if (query === waiting) waiting = undefined;
        if (!waiting) sync(query);
      } else {
        dispose();
        waiting = undefined;
        params = new URLSearchParams(query);
        emit();
      }
    },
  };
}
