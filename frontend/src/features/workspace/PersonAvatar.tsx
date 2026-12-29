import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

const colors = [
  ["#deede3", "#296040"],
  ["#e1eaff", "#395b95"],
  ["#f9e8dd", "#96512d"],
  ["#eee6fa", "#755297"],
  ["#d8eeee", "#246c6b"],
];
export function PersonAvatar({ name, src, size = 34 }: { name: string; src?: string | null; size?: number }) {
  const parts = name.trim().split(/\s+/);
  const initials =
    parts.length > 1
      ? parts
          .slice(0, 2)
          .map((word) => Array.from(word)[0])
          .join("")
      : Array.from(name.trim()).slice(0, 2).join("");
  const [background, color] =
    colors[Array.from(name).reduce((n, letter) => n + letter.charCodeAt(0), 0) % colors.length];
  return (
    <Avatar aria-hidden="true" style={{ width: size, height: size }}>
      {src && <AvatarImage src={src} alt="" referrerPolicy="no-referrer" />}
      <AvatarFallback style={{ background, color, fontSize: Math.round(size * 0.36), fontWeight: 600 }}>
        {initials.toUpperCase() || "?"}
      </AvatarFallback>
    </Avatar>
  );
}
