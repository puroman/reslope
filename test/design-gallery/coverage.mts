// Installed before react-dom loads, only in the screenshot browser. Inspect
// committed trees so imports and children of unopened portals do not count.
type Fiber = { elementType: unknown; child: Fiber | null; sibling: Fiber | null };
declare global {
  interface Window { design: Record<string, unknown>; recordGallery(): string[] }
}

export function trackGallery() {
  let tree: Fiber | undefined;
  const pictured = new Set<unknown>();
  function record(node: Fiber | null) {
    for (; node; node = node.sibling) {
      pictured.add(node.elementType);
      record(node.child);
    }
  }
  Object.assign(window, { __REACT_DEVTOOLS_GLOBAL_HOOK__: {
    supportsFiber: true,
    inject: () => 1,
    onCommitFiberRoot(_id: number, root: { current: Fiber }) { tree = root.current; },
    onCommitFiberUnmount() {},
  } });
  window.recordGallery = () => {
    if (!tree) throw new Error("React did not commit a gallery tree");
    record(tree);
    return Object.entries(window.design).filter(([name, value]) =>
      /^[A-Z]/.test(name) && (typeof value === "function" || (typeof value === "object" && value && "$$typeof" in value))
      && !pictured.has(value)).map(([name]) => name);
  };
}
