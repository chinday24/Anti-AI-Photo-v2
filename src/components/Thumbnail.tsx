import { memo, useEffect, useRef, useState } from 'react';

// Small cached previews, so lists with hundreds of photos never decode the originals.
const THUMB_WIDTH = 320;
const MAX_PARALLEL = 2;
const cache = new Map<string, string>();
const queue: Array<() => Promise<void>> = [];
let running = 0;

function pump(): void {
  while (running < MAX_PARALLEL && queue.length > 0) {
    running++;
    void queue.shift()!().finally(() => {
      running--;
      pump();
    });
  }
}

async function makeThumb(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  const bitmap = await createImageBitmap(blob, {
    resizeWidth: THUMB_WIDTH,
    resizeQuality: 'medium',
  });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  const small = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/webp', 0.8)
  );
  canvas.width = 0;
  canvas.height = 0;
  if (!small) throw new Error('thumbnail failed');
  return URL.createObjectURL(small);
}

/** Free the cached preview of a photo that was removed. */
export function releaseThumbnail(src: string): void {
  const url = cache.get(src);
  if (!url) return;
  cache.delete(src);
  if (url !== src && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

export const Thumbnail = memo(function Thumbnail({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const ref = useRef<HTMLImageElement | null>(null);
  const [url, setUrl] = useState<string | undefined>(() => cache.get(src));

  useEffect(() => {
    const cached = cache.get(src);
    setUrl(cached);
    if (cached || !ref.current) return;
    let alive = true;
    let queued = false;
    // Only build previews for photos that are near the visible area
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || queued) return;
        queued = true;
        observer.disconnect();
        queue.push(async () => {
          if (!alive) return;
          try {
            const made = cache.get(src) ?? (await makeThumb(src));
            cache.set(src, made);
            if (alive) setUrl(made);
          } catch {
            if (alive) setUrl(src);
          }
        });
        pump();
      },
      { rootMargin: '200px' }
    );
    observer.observe(ref.current);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [src]);

  return (
    <img
      ref={ref}
      src={url}
      alt={alt}
      decoding="async"
      draggable={false}
      className={className}
    />
  );
});
