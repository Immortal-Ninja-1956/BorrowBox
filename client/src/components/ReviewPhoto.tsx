import { useEffect, useState } from "react";
import { sessions } from "@/lib/sessionStore";

// Only pass a bearer to our exact photo route. Do not follow redirects or
// forward it to legacy third-party URLs.
export function ReviewPhoto({src, alt, className}: {src:string;alt:string;className:string}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const session = sessions.snapshot();
    if (!session?.id || !/^\/uploads\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:webp|jpe?g|png|gif)$/i.test(src)) return;
    let active = true;
    let objectUrl: string | undefined;
    void session.fetch(src,{redirect:"error"}).then(async response => {
      if (!response.ok) return;
      const blob = await response.blob();
      if (!active || session !== sessions.snapshot()) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src]);
  return url ? <img src={url} alt={alt} className={className} /> : <span>Photo unavailable</span>;
}
