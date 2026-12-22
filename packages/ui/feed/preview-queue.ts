export class PreviewQueue {
  private waiting: { start: (done: () => void) => void; active: boolean }[] = [];
  private running = 0;
  constructor(private readonly slots = 1) {}
  enqueue(start: (done: () => void) => void) {
    const job = { start, active: true };
    this.waiting.push(job);
    this.pump();
    return () => { job.active = false; };
  }
  private pump() {
    while (this.running < this.slots) {
      const job = this.waiting.shift();
      if (!job) return;
      if (!job.active) continue;
      this.running += 1;
      let finished = false;
      job.start(() => {
        if (finished) return;
        finished = true;
        this.running -= 1;
        setTimeout(() => this.pump(), 150);
      });
    }
  }
}
export const previewQueue = new PreviewQueue(3);
