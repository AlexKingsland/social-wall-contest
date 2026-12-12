import * as React from "react";
import { createPortal } from "react-dom";
import type { SelectedMedia } from "./types";

const CloseIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/**
 * Full-screen player. The <video> element is created (and play() called) in the
 * tap handler before this renders — here we just adopt it into the DOM.
 */
const CheckIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

const ThumbIcon = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 10v11H3V10h4zM7 10l4.2-7.4c.4-.7 1.3-.9 2-.5.8.5 1.2 1.4 1 2.3L13.4 9H19c1.4 0 2.4 1.3 2 2.6l-2.3 7.6c-.3.9-1.1 1.6-2 1.6H7" />
  </svg>
);

/** Thumbs-up: one per post per visitor; tap again to take it back. */
function VoteButton({
  item,
  url,
  getToken,
  onVoted,
}: {
  item: SelectedMedia["item"];
  url: string;
  getToken?: () => Promise<string | null>;
  onVoted: (id: string, votes: number, voted: boolean) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const voted = !!item.voted;
  const votes = item.votes ?? 0;
  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setError("");
    // Optimistic: flip right away, settle with the server's count
    onVoted(item.id, Math.max(0, votes + (voted ? -1 : 1)), !voted);
    try {
      const send = (token: string | null) =>
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ postId: item.id, vote: !voted, token }),
        });
      let res = await send(null);
      // First vote from this device: the server asks for a quick bot check once
      if (res.status === 428 && getToken) res = await send(await getToken());
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Couldn't save your vote.");
      onVoted(item.id, body.votes, body.voted);
    } catch (err) {
      onVoted(item.id, votes, voted);
      setError(err instanceof Error ? err.message : "Couldn't save your vote.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className={`ugme-vote${voted ? " ugme-vote--on" : ""}`}
        onClick={toggle}
        aria-pressed={voted}
        aria-label={voted ? `Remove your vote (${votes} votes)` : `Vote for this post (${votes} votes)`}
      >
        <ThumbIcon filled={voted} />
        <span>{votes}</span>
      </button>
      {error && <span className="ugme-vote__error">{error}</span>}
    </>
  );
}

/** The poster's caption — up to 3 lines, tap to read the rest. */
function Caption({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLParagraphElement>(null);
  const [clamped, setClamped] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [text]);
  return (
    <p
      ref={ref}
      className={`ugme-overlay__caption${open ? " ugme-overlay__caption--open" : ""}${clamped && !open ? " ugme-overlay__caption--more" : ""}`}
      onClick={(e) => {
        e.stopPropagation();
        if (clamped || open) setOpen((o) => !o);
      }}
    >
      {"\u201C"}
      {text}
      {"\u201D"}
    </p>
  );
}

const REASONS: Array<[string, string]> = [
  ["my_content", "It's me, or my photo/video, without my permission"],
  ["copyright", "It uses someone else's work (music, art…)"],
  ["inappropriate", "It's offensive or inappropriate"],
  ["other", "Something else"],
];

/** "Report" on a post: emails the store so they can review it (Submission Terms, section 8). */
function ReportForm({ url, postId, onDone }: { url: string; postId: string; onDone: () => void }) {
  const [reason, setReason] = React.useState("");
  const [details, setDetails] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [state, setState] = React.useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = React.useState("");

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return setError("Choose a reason.");
    setState("sending");
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: postId, reason, details, email }),
      });
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Couldn't send your report. Please try again.");
      setState("sent");
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "Couldn't send your report. Please try again.");
    }
  };

  if (state === "sent") {
    return (
      <div className="ugme-report" role="status">
        <p className="ugme-report__title">Thanks. We'll review this post.</p>
        <button type="button" className="ugme-report__link" onClick={onDone}>
          Done
        </button>
      </div>
    );
  }
  return (
    <form className="ugme-report" onSubmit={send} onClick={(e) => e.stopPropagation()}>
      <p className="ugme-report__title">What's wrong with this post?</p>
      <div className="ugme-report__reasons" role="radiogroup">
        {REASONS.map(([value, label]) => (
          <label key={value} className="ugme-report__reason">
            <input type="radio" name="ugme-report-reason" value={value} checked={reason === value} onChange={() => setReason(value)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <textarea
        className="ugme-report__input"
        rows={2}
        maxLength={1000}
        placeholder="Anything we should know? (optional)"
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />
      <input
        className="ugme-report__input"
        type="email"
        maxLength={200}
        placeholder="Your email, if you'd like a reply (optional)"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      {error && <p className="ugme-report__error">{error}</p>}
      <div className="ugme-report__actions">
        <button type="button" className="ugme-report__link" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="ugme-report__send" disabled={state === "sending"}>
          {state === "sending" ? "Sending…" : "Send report"}
        </button>
      </div>
    </form>
  );
}

export function MediaOverlay({
  selected,
  onClose,
  reportUrl,
  voteUrl,
  getVoteToken,
  onVoted,
  font,
}: {
  selected: SelectedMedia;
  onClose: () => void;
  /** Where "Report" posts to */
  reportUrl?: string | null;
  /** Where votes go; omitted once the week has closed (count still shown) */
  voteUrl?: string;
  getVoteToken?: () => Promise<string | null>;
  onVoted: (id: string, votes: number, voted: boolean) => void;
  /** The wall's font (the overlay renders outside the wall, so it can't inherit it) */
  font?: string;
}) {
  const [reporting, setReporting] = React.useState(false);
  const mediaRef = React.useRef<HTMLDivElement>(null);
  const [buffering, setBuffering] = React.useState(selected.item.type === "video");
  const { item, video, origin } = selected;

  React.useEffect(() => {
    const host = mediaRef.current;
    if (!host || !video) return;
    host.appendChild(video);
    const onPlaying = () => setBuffering(false);
    const onWaiting = () => setBuffering(true);
    if (!video.paused && video.readyState >= 3) setBuffering(false);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      if (video.parentNode === host) host.removeChild(video);
    };
  }, [video]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      className="ugme-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={item.handle ? `Photo by @${item.handle}` : "Contest photo"}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      style={font ? ({ "--ugme-font": font } as React.CSSProperties) : undefined}
    >
      <button type="button" className="ugme-overlay__close" onClick={onClose} aria-label="Close">
        <CloseIcon />
      </button>
      <div
        className="ugme-overlay__frame"
        style={
          {
            "--ugme-dx": `${Math.round(origin.x - window.innerWidth / 2)}px`,
            "--ugme-dy": `${Math.round(origin.y - window.innerHeight / 2)}px`,
          } as React.CSSProperties
        }
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        <div
          className={`ugme-overlay__media ugme-overlay__media--with-products${item.message ? " ugme-overlay__media--with-caption" : ""}`}
          ref={mediaRef}
        >
          {item.type === "image" && <img src={item.src} alt={item.caption || ""} />}
          {item.type === "video" && buffering && (
            <div className="ugme-overlay__buffer">
              <span className="ugme-canvas__spinner" />
            </div>
          )}
        </div>
        <div className="ugme-overlay__meta">
          {item.winner && (
            <span className="ugme-overlay__verified">
              <CheckIcon />
              Winner
            </span>
          )}
          {item.author && <span className="ugme-overlay__author">{item.author}</span>}
          {item.handle && (
            <a
              className="ugme-overlay__handle"
              href={`https://instagram.com/${encodeURIComponent(item.handle)}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
            >
              @{item.handle}
            </a>
          )}
          {reportUrl && !reporting && (
            <button type="button" className="ugme-overlay__report" onClick={() => setReporting(true)}>
              Report
            </button>
          )}
        </div>
        {reporting && reportUrl ? (
          <ReportForm url={reportUrl} postId={item.id} onDone={() => setReporting(false)} />
        ) : (
          <>
            {item.message && <Caption text={item.message} />}
            <div className="ugme-overlay__votes">
              {voteUrl ? (
                <VoteButton item={item} url={voteUrl} getToken={getVoteToken} onVoted={onVoted} />
              ) : (
                <span className="ugme-vote ugme-vote--closed" aria-label={`${item.votes ?? 0} votes`}>
                  <ThumbIcon filled={false} />
                  <span>{item.votes ?? 0}</span>
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
