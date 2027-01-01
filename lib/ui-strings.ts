// Every word the site's own code writes for a visitor, by key. Pages pass uiStringsFor(language) to client tools.
// Every value is a plain string ({placeholder} templates included) so the object crosses the server→client props boundary;
// the client tool fills the placeholders and formats numbers itself.
export type UiStrings = typeof en;

const en = {
  toolLabel: "YouTube transcript tool",
  urlLabel: "YouTube link or video ID",
  urlPlaceholder: "Paste a YouTube link",
  useFreeTitle: "Use the free transcript tool",
  useFreeLine: "Paste a YouTube link and read the transcript with timestamps, no sign-in.",
  downloadClosingLine: "Shorts links and bare video IDs work here too — the tool takes every link form YouTube produces.",
  salesPausedNote: "Buying is paused right now. The free tool needs no plan; check back here when plans open.",
  contactMessage: "Your message",
  contactEmail: "Email for the reply",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSent: "Your message was stored. We reply to the email you gave.",
  contactError: "Your message was not stored. Check the fields and try again.",
  lastUpdated: "Last updated",
  backToTool: "Read a transcript now",
  go: "Get transcript",
  needLink: "Paste a link first",
  invalidUrl: "That is not a YouTube link.",
  invalidUrlHint: "Paste a YouTube link or video ID, like the one in your address bar.",
  working: "Finding the caption track",
  workingTrack: "Opening {name}",
  searchLabel: "Search transcript",
  searchPlaceholder: "Search transcript",
  matchOne: "1 match",
  matchCount: "{n} matches",
  noMatch: "No match",
  timestamps: "Timestamps",
  copy: "Copy",
  copied: "Copied",
  download: "Download {format}",
  moreOptions: "More options",
  trackLabel: "Caption track",
  autoSuffix: " (auto-generated)",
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
  noCaptionsExplain: "This video has no caption track on YouTube, so reading the same link again will not create captions.",
  tryDifferentLink: "Try a different link",
  tryExample: "Load the example video",
  noCaptionsHelp: "Guide to videos without captions",
  cueOne: "1 line",
  cueCount: "{n} lines",
  showingFirst: "Showing the first {n} of {total} lines",
  skip: "Skip to content",
  menu: "Menu",
  close: "Close menu",
  footerTitle: "Yt Transcript",
};

export const strings: Record<string, UiStrings> = { en };
export function uiStringsFor(language: string | undefined): UiStrings {
  return strings[language || "en"] ?? en;
}
