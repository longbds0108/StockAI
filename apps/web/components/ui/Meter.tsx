/** A share of a whole as a bar that fills smoothly. The figure itself is always written next to it. */
export function Meter({ part, tone, order = 0 }: { /** 0 to 1 */ part: number; tone?: "danger" | "warning"; /** place in a list: later rows start a little later */ order?: number }) {
  return (
    <span className="meter" data-tone={tone} aria-hidden>
      <span style={{ width: `${Math.min(1, Math.max(0, part)) * 100}%`, "--wait": `${200 + order * 60}ms` } as React.CSSProperties} />
    </span>
  );
}
