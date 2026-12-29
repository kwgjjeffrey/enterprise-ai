"use client";

import { useEffect, useState } from "react";
import { useAuiState } from "@assistant-ui/react";
import { useShallow } from "zustand/react/shallow";

const useFileSrc = (file) => {
  const [entry, setEntry] = useState(undefined);

  useEffect(() => {
    // The object URL is a browser resource whose lifetime has to straddle
    // commit, so allocation, revocation, and clearing the entry that names a
    // revoked URL all belong to the effect.
    if (!file) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEntry(undefined);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setEntry({ file, url: objectUrl });

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  return entry !== undefined && entry.file === file ? entry.url : undefined;
};

export const useAttachmentSrc = () => {
  const { file, src } = useAuiState(
    useShallow(s => {
      if (s.attachment.type !== "image") return {};
      // A returned draft already has the encoded image. Keep its preview
      // independent of the old composer's revocable file URL.
      const src = s.attachment.content?.find(c => c.type === "image")?.image;
      if (src?.startsWith("data:image/")) return { src };
      if (s.attachment.file) return { file: s.attachment.file };
      return src ? { src } : {};
    }),
  );

  return useFileSrc(file) ?? src;
};
