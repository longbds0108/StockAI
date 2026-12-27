import { getImageProps } from "next/image";
import type { Photo as Source } from "@/lib/landing/photos";

const PHONE = "(max-width: 767px)";

/** One photo with its own crop for phones. Width and height are always set, so nothing moves while it loads. */
export function Photo({ photo, alt, sizes, preload = false, className = "" }: { photo: Source; alt: string; sizes: string; preload?: boolean; className?: string }) {
  const { props: wide } = getImageProps({ ...photo.wide, alt, sizes });
  const { props: phone } = getImageProps({ ...photo.phone, alt, sizes: "100vw" });
  return (
    <>
      {preload && (
        <>
          <link rel="preload" as="image" href={phone.src} imageSrcSet={phone.srcSet} imageSizes="100vw" media={PHONE} fetchPriority="high" />
          <link rel="preload" as="image" href={wide.src} imageSrcSet={wide.srcSet} imageSizes={sizes} media="(min-width: 768px)" fetchPriority="high" />
        </>
      )}
      <picture>
        <source media={PHONE} srcSet={phone.srcSet} sizes="100vw" width={photo.phone.width} height={photo.phone.height} />
        <img {...wide} alt={alt} loading={preload ? "eager" : "lazy"} className={className} />
      </picture>
    </>
  );
}
