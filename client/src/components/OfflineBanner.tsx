import { useState, useEffect } from "react";
import { WifiOff, Wifi } from "lucide-react";

export function OfflineBanner() {
  const [offline, setOffline] = useState(!navigator.onLine);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      setOffline(!navigator.onLine);
      setRestored(navigator.onLine);
      if (navigator.onLine) timer = setTimeout(() => setRestored(false), 4000);
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const Icon = offline ? WifiOff : Wifi;
  return (
    <div role="status">
      {(offline || restored) && (
        <div
          className={`flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium ${offline ? "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100" : "bg-muted text-foreground"}`}
        >
          <Icon className="size-4 shrink-0" aria-hidden="true" />
          <span>
            {offline
              ? "You’re offline. Reconnect to save changes or send messages."
              : "Connection restored."}
          </span>
        </div>
      )}
    </div>
  );
}

export default OfflineBanner;
