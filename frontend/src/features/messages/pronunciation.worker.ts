import { pinyin } from "pinyin-pro";
import { fold, type Pronunciation } from "./search";

// Only names from the authorized directory enter this worker, never
// message bodies. Build the index once, off the input and rendering thread.
self.onmessage = ({ data }: MessageEvent<string[]>) => {
  const result: [string, Pronunciation][] = data.map((name) => {
    const parts = pinyin(name, { type: "array", toneType: "none", surname: "head", nonZh: "consecutive" })
      .map(fold)
      .filter(Boolean);
    return [
      name,
      {
        full: parts.join("").replace(/[\s.'’_·-]+/g, ""),
        initials: parts.map((syllable) => syllable[0]).join(""),
      },
    ];
  });
  self.postMessage(result);
};
