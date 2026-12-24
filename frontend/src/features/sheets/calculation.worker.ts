import init from "@ironcalc/wasm-xlsx";
import wasmUrl from "@ironcalc/wasm-xlsx/wasm_bg.wasm?url";
import { Calculator, readXlsx, shifted } from "./engine";
import type { Job } from "./calculation";
import { message } from "./model";

const ready = init({ module_or_path: wasmUrl });
// Warm-up can fail before a workbook arrives. Preserve the rejection for the
// first request without raising an unhandled error while the snapshot loads.
void ready.catch(() => {});
const calculator = new Calculator();

self.onmessage = async ({ data: { id, job } }: MessageEvent<{ id: number; job: Job }>) => {
  try {
    await ready;
    const result =
      job.type === "update"
        ? calculator.update(job.tabs, job.cells, job.full)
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
