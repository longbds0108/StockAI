export function SectionHeader({
  title,
  subtitle,
  align = "center",
}: {
  title: string;
  subtitle?: string;
  align?: "center" | "left";
}) {
  const centered = align === "center";
  return (
    <div className={centered ? "mx-auto max-w-3xl text-center" : "max-w-xl"}>
      <h2 className="heading text-[clamp(1.875rem,1.2rem+2.2vw,2.875rem)] text-ink">{title}</h2>
      {subtitle && (
        <p className={`mt-4 text-[1.0625rem] leading-[1.6] text-muted ${centered ? "mx-auto max-w-xl" : ""}`}>
          {subtitle}
        </p>
      )}
    </div>
  );
}
