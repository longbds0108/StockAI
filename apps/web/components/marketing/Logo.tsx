type LogoProps = { size?: "sm" | "md"; className?: string };

export function LogoMark({ size = "md" }: { size?: "sm" | "md" }) {
  const box = size === "sm" ? "h-6 w-6 rounded-[7px]" : "h-8 w-8 rounded-[9px]";
  const icon = size === "sm" ? 15 : 19;
  return (
    <span
      className={`${box} relative inline-flex shrink-0 items-center justify-center bg-primary text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_4px_10px_-4px_rgb(244_81_44/0.7)]`}
      aria-hidden
    >
      <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none">
        <path
          d="M12 3.2 19.5 7.4v9.2L12 20.8 4.5 16.6V7.4L12 3.2Z"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path d="M8.6 14.6v-2.2M12 14.6v-4.2M15.4 14.6V9.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function Logo({ size = "md", className = "" }: LogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <LogoMark size={size} />
      <span
        className={`${size === "sm" ? "text-[15px]" : "text-[21px]"} font-[650] tracking-[-0.03em] text-ink`}
      >
        StockAI
      </span>
    </span>
  );
}
