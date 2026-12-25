import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { listingWidths, registeredPhoto } from "@shared/listingPhotos";

interface Props {
  item: { imageUrl?: string | null; category?: string | null; title: string };
  detail?: boolean;
  eager?: boolean;
  priority?: boolean;
}

export function ListingImage({ item, detail, eager, priority }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const [originalOnly, setOriginalOnly] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const photo =
    item.imageUrl && item.imageUrl !== failed ? item.imageUrl : null;
  const visible = detail || eager || near;
  // Native lazy loading can fetch the entire page on slow mobile networks.
  useEffect(() => {
    if (!photo || visible || !frameRef.current) return;
    if (!("IntersectionObserver" in window)) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "250px 0px" }
    );
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [photo, visible]);
  const responsive =
    !detail && photo && originalOnly !== photo && registeredPhoto.test(photo);
  const frame =
    detail && photo
      ? "aspect-[4/3] md:aspect-square"
      : detail
        ? "min-h-52 sm:min-h-72"
        : "aspect-square sm:aspect-[4/3]";
  return (
    <div
      ref={frameRef}
      className={`grid place-items-center overflow-hidden rounded-md bg-[#efeee9] text-[#676561] dark:bg-[#2c2b32] dark:text-[#c2c0c9] ${frame}`}
    >
      {photo ? (
        visible && (
          <img
            sizes={
              responsive
                ? "(max-width: 639px) 30vw, (max-width: 1023px) 144px, 210px"
                : undefined
            }
            srcSet={
              responsive
                ? listingWidths.map(w => `${photo}?w=${w} ${w}w`).join(", ")
                : undefined
            }
            src={photo}
            fetchPriority={priority || detail ? "high" : "auto"}
            decoding="async"
            alt={detail ? item.title : ""}
            onError={() =>
              responsive ? setOriginalOnly(photo) : setFailed(photo)
            }
            loading={eager || detail ? "eager" : "lazy"}
            className={
              detail ? "size-full object-contain" : "size-full object-cover"
            }
          />
        )
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-1.5">
          {item.category === "Books" ? (
            <svg
              aria-hidden="true"
              viewBox="0 0 140 88"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
              strokeLinecap="round"
              className={detail ? "w-36" : "w-1/2 max-w-24"}
            >
              <path d="m11 56 41-20 77 10-42 23zM87 69q-3 6 0 13l42-24M87 82 11 68Q6 61 11 56m118 2q-4-7 0-12" />
              <path
                d="m94 69 29-16m-28 20 28-16M21 59q-3 5 0 11m4-10q-3 5 0 10m49-3q-3 5 0 11"
                strokeWidth="1"
              />
              <path
                d="M17 22 87 3l35 18q6 7 0 15L51 57 17 37q4-8 0-15Z"
                className="fill-[#efeee9] dark:fill-[#2c2b32]"
              />
              <path d="M17 22 51 42 122 21M51 42q5 7 0 15M46 21l37-10 13 7-38 11z" />
              <path
                d="M22 30 47 45M22 34 47 49M60 40q5 6 0 14M64 39q5 6 0 14M110 25q4 6 0 14"
                strokeWidth="1"
              />
            </svg>
          ) : (
            <ImageOff aria-hidden className="size-6" strokeWidth={1.4} />
          )}
          <span className="text-xs">No photo</span>
        </div>
      )}
    </div>
  );
}
