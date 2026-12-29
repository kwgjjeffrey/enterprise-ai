import { useState } from "react";
import { Smile } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { screen } from "@/lib/screen";

const Picker = screen(
  "emoji",
  async () => {
    const { default: EmojiPicker, EmojiStyle } = await import("emoji-picker-react");
    return function Picker({ pick }: { pick: (value: string) => void }) {
      return (
        <EmojiPicker
          emojiStyle={EmojiStyle.NATIVE}
          onEmojiClick={(data) => pick(data.emoji)}
          width="100%"
          height="min(385px, 50dvh)"
          previewConfig={{ showPreview: false }}
          autoFocusSearch={window.matchMedia("(pointer: fine)").matches}
          keepSearchFocus
        />
      );
    };
  },
  () => <p className="im-hint">Loading emoji…</p>,
);

export function EmojiButton({ insert, disabled }: { insert: (text: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Insert emoji"
        title="Insert emoji"
        disabled={disabled}
        onPointerEnter={Picker.preload}
        render={<Button type="button" variant="ghost" size="icon-sm" />}
      >
        <Smile />
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="im-emoji" aria-label="Emoji">
        <Picker
          pick={(value) => {
            setOpen(false);
            insert(value);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
