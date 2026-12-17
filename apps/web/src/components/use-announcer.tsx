import { useCallback, useState } from "react";

/** A polite status region, one per page. Keyed per call, so a repeat is read again. */
export function useAnnouncer() {
  const [message, setMessage] = useState({ text: "", count: 0 });
  const announce = useCallback((text: string) => setMessage((m) => ({ text, count: m.count + 1 })), []);
  const region = (
    <div role="status" className="sr-only">
      <span key={message.count}>{message.text}</span>
    </div>
  );
  return { announce, region };
}
