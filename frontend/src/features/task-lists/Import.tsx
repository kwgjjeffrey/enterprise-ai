import { useState } from "react";
import { ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import type { FormController } from "@/lib/pages/use-form";
import { parseList } from "./model";

export function ImportTasks({
  form,
  folderId,
  action,
}: {
  form: FormController;
  folderId: string;
  action: string;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  async function upload() {
    if (!file || form.pending) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Choose a file up to 5 MiB.");
      const list = parseList(await file.text());
      await form.run(action, { folderId, title: "", taskLists: [list] });
      setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v: boolean) => {
        if (!form.pending) {
          setOpen(v);
          setFile(undefined);
          setError("");
        }
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            title="Import task list"
            aria-label="Import task list"
            disabled={form.pending}
          />
        }
      >
        <ListPlus />
      </DialogTrigger>
      <DialogContent className="docs-dialog">
        <DialogHeader>
          <DialogTitle>Import task list</DialogTitle>
          <DialogDescription>
            Choose a JSON file or a Markdown file with one Colab task list. This creates a private copy.
          </DialogDescription>
        </DialogHeader>
        <Input
          type="file"
          accept=".json,.md,.txt"
          aria-label="Task list file"
          disabled={form.pending}
          onChange={(e) => {
            setFile(e.target.files?.[0]);
            setError("");
          }}
        />
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={form.pending} />}>
            Cancel
          </DialogClose>
          <Button disabled={!file || form.pending} onClick={upload}>
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
