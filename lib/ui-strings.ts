// Every word the site's own code writes for a visitor, by key. Pages pass uiStringsFor(language) to client tools.
export type UiStrings = typeof en;

const en = {
  toolLabel: "YouTube transcript tool",
  urlLabel: "YouTube link or video ID",
  urlPlaceholder: "Paste a YouTube link or video ID",
  useFreeTitle: "Use the free transcript tool",
  useFreeLine: "Paste a YouTube link and read the transcript with timestamps, no sign-in.",
  salesPausedNote: "Buying is paused right now. The free tool needs no plan; check back here when plans open.",
  contactMessage: "Your message",
  contactEmail: "Email for the reply",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Your message was stored. We reply to the email you gave.",
  contactError: "Your message was not stored. Check the fields and try again.",
  backToTool: "Read a transcript now",
  go: "Get transcript",
  needLink: "Paste a link first",
  invalidUrl: "That is not a YouTube link.",
  invalidUrlHint: "Paste a YouTube link or video ID, like the one in your address bar.",
  working: "Finding the caption track",
  workingTrack: (name: string) => `Opening ${name}`,
  searchLabel: "Search transcript",
  searchPlaceholder: "Search transcript",
  matchCount: (n: number) => (n === 1 ? "1 match" : `${n} matches`),
  noMatch: "No match",
  timestamps: "Timestamps",
  copy: "Copy",
  copied: "Copied",
  download: (format: string) => `Download ${format}`,
  moreOptions: "More options",
  trackLabel: "Caption track",
  trackName: (t: { name: string; language: string; kind: string }) =>
    `${t.name || t.language}${t.kind === "auto" ? " (auto-generated)" : ""}`,
  resultLabel: "Transcript",
  notReady: "Not connected",
  errorTitle: "Could not read that video",
  errors: {
    invalid_url: "Paste a YouTube link or video ID, like the one in your address bar.",
    no_captions: "This video has no captions.",
    video_unavailable: "This video is private, age-restricted or gone.",
    provider_error: "YouTube did not answer. Try again.",
    empty_track: "The caption track came back empty. Try another track.",
    rate_limited: "Too many requests. Wait a minute and try again.",
    network: "The connection dropped. Try again.",
  },
  tryAgain: "Try again",
  cueCount: (n: number) => (n === 1 ? "1 line" : `${n.toLocaleString("en-US")} lines`),
  minutes: (s: number) => {
    const m = Math.floor(s / 60), r = s % 60;
    return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m % 60).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
  },
  skip: "Skip to content",
  menu: "Menu",
  close: "Close menu",
  footerTitle: "Yt Transcript",
};

export const strings: Record<string, UiStrings> = { en };
export function uiStringsFor(language: string | undefined): UiStrings {
  return strings[language || "en"] ?? en;
}
