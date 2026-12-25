import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { displaySize } from "./model";

function rasterType(header: Uint8Array) {
  const has = (...bytes: number[]) => bytes.every((value, index) => header[index] === value);
  if (has(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)) return "image/png";
  if (has(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (has(71, 73, 70, 56) && [55, 57].includes(header[4]) && header[5] === 97) return "image/gif";
  if (has(82, 73, 70, 70) && String.fromCharCode(...header.slice(8, 12)) === "WEBP") return "image/webp";
}

export function ImageAttachment({
  file,
  path,
}: { file: { name: string; size: number }; path: string } | { file: File; path?: never }) {
  if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name) || file.size > 10 * 1024 * 1024) return null;
  return (
    <Preview name={file.name} size={file.size} path={path} local={file instanceof File ? file : undefined} />
  );
}

function Preview({ name, size, path, local }: { name: string; size: number; path?: string; local?: File }) {
  const [source, setSource] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    let url: string | undefined;
    // Keep downloads as attachments. Only decode verified raster bytes in
    // an image element, never embed a document or trust a supplied MIME type.
    async function read() {
      let blob: Blob | undefined = local;
      if (!blob && path) {
        const res = await fetch(path, {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
        });
        if (!res.ok) return;
        blob = await res.blob();
      }
      if (!blob || blob.size !== size) return;
      const type = rasterType(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
      if (!type || abort.signal.aborted) return;
      url = URL.createObjectURL(blob.slice(0, size, type));
      setSource(url);
    }
    setSource("");
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void read().catch(() => {});
      },
      { rootMargin: "180px" },
    );
    if (local) void read().catch(() => {});
    else observer.observe(ref.current!);
    return () => {
      abort.abort();
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, size, local]);
  return (
    <span className="im-thumbnail" ref={ref}>
      {source && (
        <>
          <Button type="button" variant="ghost" aria-label={"Preview " + name} onClick={() => setOpen(true)}>
            <img src={source} alt={name} decoding="async" onError={() => setSource("")} />
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="im-image-dialog">
              <DialogHeader className="">
                <DialogTitle className="">{name}</DialogTitle>
                <DialogDescription className="">{displaySize(size)}</DialogDescription>
              </DialogHeader>
              <img src={source} alt={name} />
              {path && (
                <a href={path} download={name}>
                  Download image
                </a>
              )}
            </DialogContent>
          </Dialog>
        </>
      )}
    </span>
  );
}
