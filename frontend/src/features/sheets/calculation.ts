import type { CompletionContext } from "@ironcalc/wasm-xlsx";
import type { Cell, CellResult, InitialTab, Tab } from "./model";

export type FormulaInfo = CompletionContext & { preview?: { display: string; error: boolean } };
export type Translation = { input: string; rows: number; cols: number };
export type Job =
  | { type: "complete"; tabId: string; address: string; input: string; caret: number; preview?: string }
  | { type: "update"; tabs: Tab[]; cells: Cell[]; full: boolean }
  | { type: "translate"; references: Translation[] }
  | { type: "import"; bytes: Uint8Array }
  | { type: "export" };
type Result = FormulaInfo | CellResult[] | InitialTab[] | string[] | Uint8Array;
type Request = { job: Job; resolve: (result: Result) => void; reject: (reason: Error) => void };
type Reply = { startup: "ready" | "failed" } | { id: number; result?: Result; error?: string };

const loadFailure = "Could not load spreadsheet calculations. Check your connection and retry.";

// Cold downloads can take longer than a calculation, especially on a metered
// connection. Bound startup independently. Only time the job at the head of
// the queue, after the worker has compiled the module and accepted work.
export class Calculation {
  private worker?: Worker;
  private counter = 0;
  private requests = new Map<number, Request>();
  private ready = false;
  private active?: number;
  private timer?: number;

  constructor(private readonly onReady?: () => void) {}

  get loading() {
    return !!this.worker && !this.ready;
  }

  private start() {
    if (this.worker) return;
    const worker = new Worker(new URL("./calculation.worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;
    this.timer = window.setTimeout(() => {
      if (this.worker === worker && !this.ready) this.stop(loadFailure);
    }, 180_000);
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (this.worker !== worker) return;
      if ("startup" in data) {
        if (this.ready) return;
        if (data.startup === "failed") return this.stop(loadFailure);
        clearTimeout(this.timer);
        this.ready = true;
        this.next();
        this.onReady?.();
        return;
      }
      const request = this.requests.get(data.id);
      if (!request || this.active !== data.id) return;
      clearTimeout(this.timer);
      this.requests.delete(data.id);
      this.active = undefined;
      if (data.error || !data.result) request.reject(new Error(data.error || "Calculation failed."));
      else request.resolve(data.result);
      this.next();
    };
    worker.onerror = worker.onmessageerror = () => {
      if (this.worker === worker)
        this.stop(this.ready ? "Spreadsheet calculations stopped. Retry to resume." : loadFailure);
    };
  }

  private next() {
    if (!this.worker || !this.ready || this.active !== undefined) return;
    const first = this.requests.entries().next();
    if (first.done) return;
    const [id, { job }] = first.value;
    this.active = id;
    this.timer = window.setTimeout(
      () => {
        if (this.active === id) this.stop("The calculation took too long. Check your formulas and retry.");
      },
      job.type === "import" ? 45_000 : 15_000,
    );
    try {
      this.worker.postMessage({ id, job }, job.type === "import" ? [job.bytes.buffer] : []);
    } catch {
      this.stop("Could not start spreadsheet calculations. Retry to resume.");
    }
  }

  warm() {
    try {
      this.start();
    } catch {
      // The first update will make a fresh attempt and surface any error.
    }
  }

  run<T extends Result>(job: Job) {
    return new Promise<T>((resolve, reject) => {
      this.start();
      this.requests.set(++this.counter, { job, resolve: resolve as Request["resolve"], reject });
      this.next();
    });
  }

  stop(reason = "Calculation cancelled.") {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.active = undefined;
    for (const record of this.requests.values()) record.reject(new Error(reason));
    this.requests.clear();
  }
}
