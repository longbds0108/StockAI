/** A price label from the edge of a shelf, but it says how much is left. Sits on a photo, next to the goods it is about. */
export function ShelfTag({ text, value, className = "" }: { text: string; /** the part of the text to write large */ value: string; className?: string }) {
  const [before, after] = text.split(value);
  return (
    <p className={`shelf-tag ${className}`}>
      {before}
      <span className="shelf-tag__value">{value}</span>
      {after}
    </p>
  );
}
