import { navigation, type DirectoryView } from "./core/navigation";
export type { DirectoryView };

export class DirectoryNavigation {
  readonly subscribe;
  readonly snapshot;
  readonly viewSnapshot;
  readonly dispose;
  readonly change;
  readonly receive;
  readonly finish;

  constructor(initial: string, navigate: (query: string) => void, display: (view: string) => string | void, fallback: DirectoryView = "list") {
    const controller = navigation(initial, navigate, display, fallback, (send, ms) => {
      const timer = setTimeout(send, ms);
      return () => clearTimeout(timer);
    });
    this.subscribe = controller.subscribe;
    this.snapshot = controller.snapshot;
    this.viewSnapshot = controller.viewSnapshot;
    this.dispose = controller.dispose;
    this.change = controller.change;
    this.receive = controller.receive;
    this.finish = controller.finish;
  }
}
