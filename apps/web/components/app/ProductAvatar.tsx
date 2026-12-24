const TONES = ["bg-[#fff1eb] text-[#c23a19]", "bg-[#eef4ff] text-[#3538cd]", "bg-[#ecfdf3] text-[#067647]", "bg-[#fdf2fa] text-[#c11574]", "bg-[#fffaeb] text-[#b54708]", "bg-[#f0f9ff] text-[#026aa2]"];

/** Products have no image field yet, so show initials (clearly not a photo). */
export function ProductAvatar({ name, size = 36 }: { name: string; size?: number }) {
  const words = name.trim().split(/\s+/);
  const initials = ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "?";
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-[10px] text-[12px] font-[650] ${TONES[h % TONES.length]}`}
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}
