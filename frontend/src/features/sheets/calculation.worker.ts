import init from "@ironcalc/wasm-xlsx";
import wasmUrl from "@ironcalc/wasm-xlsx/wasm_bg.wasm?url";
import { Calculator, readXlsx, shifted } from "./engine";
import type { Job } from "./calculation";
import { message } from "./model";

// Keep native streaming compilation and the browser's compiled module cache.
// The owner sends the first job only after this acknowledgement.
void init({ module_or_path: wasmUrl }).then(
  () => self.postMessage({ startup: "ready" }),
  () => self.postMessage({ startup: "failed" }),
);
const calculator = new Calculator();

self.onmessage = ({ data: { id, job } }: MessageEvent<{ id: number; job: Job }>) => {
  try {
    const result =
      job.type === "update"
        ? calculator.update(job.tabs, job.cells, job.full)
        : job.type === "complete"
          ? calculator.complete(job.tabId, job.address, job.input, job.caret, job.preview)
          : job.type === "translate"
            ? job.references.map((ref) => shifted(ref.input, ref.rows, ref.cols))
            : job.type === "import"
              ? readXlsx(job.bytes)
              : calculator.export();
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: message(error) });
  }
};
