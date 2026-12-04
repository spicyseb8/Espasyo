import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CheckCircle2 } from "lucide-react";

const VISIBLE_MS = 3000; // time on screen before fading
const FADE_MS = 400;     // fade-out duration

function SuccessToast({
  message,
  onDone,
}: {
  message: string;
  onDone: () => void;
}) {
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setLeaving(true), VISIBLE_MS);
    const removeTimer = setTimeout(onDone, VISIBLE_MS + FADE_MS);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(removeTimer);
    };
  }, [onDone]);

  return (
    <>
      <style>{`
        @keyframes espasyo-toast-in {
          from { opacity: 0; transform: translate(-50%, -24px) scale(0.96); }
          to   { opacity: 1; transform: translate(-50%, 0) scale(1); }
        }
        @keyframes espasyo-toast-icon {
          0%   { transform: scale(0); }
          60%  { transform: scale(1.25); }
          100% { transform: scale(1); }
        }
      `}</style>
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 top-6 z-[100] flex max-w-[90vw] items-center gap-3 rounded-xl border border-emerald-600/30 bg-background px-5 py-3 shadow-lg"
        style={{
          animation: "espasyo-toast-in 350ms cubic-bezier(0.16, 1, 0.3, 1) both",
          opacity: leaving ? 0 : 1,
          transform: leaving
            ? "translate(-50%, -12px)"
            : "translate(-50%, 0)",
          transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease`,
        }}
      >
        <CheckCircle2
          size={22}
          className="shrink-0 text-emerald-600"
          style={{
            animation: "espasyo-toast-icon 500ms 150ms ease-out both",
          }}
        />
        <p className="text-sm font-medium text-foreground">{message}</p>
      </div>
    </>
  );
}

/** Shows an animated success toast at the top of the screen. */
export function showSuccessNotification(message: string) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  const cleanup = () => {
    root.unmount();
    container.remove();
  };

  root.render(<SuccessToast message={message} onDone={cleanup} />);
}