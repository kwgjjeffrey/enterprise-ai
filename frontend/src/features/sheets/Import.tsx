import { useRef, useState } from "react";
import { LoaderCircle, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Calculation } from "./calculation";
import { matrix, parseDelimited } from "./delimited";
import { MAX_CELLS, message, type InitialTab } from "./model";
import { createBook } from "./store";
import "./sheets.css";

async function importFile(file: File) {
  if (file.size > 8 * 1024 * 1024) throw new Error("Select a file up to 8 MiB.");
  const title =
    file.name
      .replace(/\.(xlsx|csv|tsv)$/i, "")
      .trim()
      .slice(0, 180) || "Imported workbook";
  if (/\.xlsx$/i.test(file.name)) {
    const worker = new Calculation();
    try {
      const tabs = await worker.run<InitialTab[]>({
        type: "import",
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      return { title, tabs };
    } finally {
      worker.stop();
    }
  }
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error("Select an XLSX, CSV or TSV file.");
  const rows = parseDelimited(await file.text(), /\.csv$/i.test(file.name) ? "," : "\t", MAX_CELLS);
  return {
    title,
    tabs: [{ name: "Sheet1", cells: matrix(rows, { row: 1, col: 1 }, true).filter((c) => c.input) }],
  };
}

export function ImportSpreadsheet({
  disabled,
  folderId,
  onCreated,
}: {
  disabled: boolean;
  folderId?:string;
  onCreated: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const operation = useRef<{ name: string; id: ReturnType<typeof crypto.randomUUID> } | null>(null);
  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    setImportError("");
    try {
      const { title, tabs } = await importFile(file);
      const name = "import:" + folderId + ":" + file.name + ":" + file.size + ":" + file.lastModified;
      if (operation.current?.name !== name) operation.current = { name, id: crypto.randomUUID() };
      const saved = await createBook(title, tabs, operation.current.id,folderId);
      operation.current = null;
      setOpen(false);
      onCreated(saved.id);
    } catch (error) {
      setImportError(message(error));
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy) return;
    setOpen(false);
    setFile(undefined);
    setImportError("");
  }
  return (
    <>
      <Button
        ref={trigger}
        disabled={disabled}
        variant="outline"
        aria-label="Import spreadsheet"
        title="Import spreadsheet"
        onClick={() => setOpen(true)}
      >
        <Upload />
        <span>Import</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next: boolean) => {
          if (!next) close();
        }}
      >
        <DialogContent className="sheet-dialog" finalFocus={trigger}>
          <DialogHeader className="pr-6">
            <DialogTitle className="font-semibold">Import spreadsheet</DialogTitle>
            <DialogDescription className="sheet-description">
              Choose an XLSX, CSV or TSV up to 8 MiB. Values, formulas and basic formatting import into a new
              workbook. Charts and merged layouts are not imported.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="file"
            aria-label="Choose spreadsheet"
            accept=".xlsx,.csv,.tsv"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0]);
              operation.current = null;
              setImportError("");
            }}
          />
          {importError && (
            <p role="alert" className="sheet-error">
              {importError}
            </p>
          )}
          <DialogFooter className="sheet-dialog-footer">
            <Button variant="outline" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button disabled={busy || !file} onClick={() => void upload()}>
              {busy && <LoaderCircle className="animate-spin" />}Import
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
