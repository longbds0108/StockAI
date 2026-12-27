import { getImageProps } from "next/image";
import type { Photo as Source } from "@/lib/landing/photos";

/** One photo with its own crop for phones. Width and height are always set, so nothing moves while it loads. */
export function Photo({ photo, alt, sizes, className = "" }: { photo: Source; alt: string; sizes: string; className?: string }) {
  const { props: wide } = getImageProps({ ...photo.wide, alt, sizes });
  const { props: phone } = getImageProps({ ...photo.phone, alt, sizes: "100vw" });
  return (
    <picture>
      <source media="(max-width: 767px)" srcSet={phone.srcSet} sizes="100vw" width={photo.phone.width} height={photo.phone.height} />
      <img {...wide} alt={alt} className={className} />
    </picture>
  );
}
