"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Field, Fields, PrimaryAction, ToolFrame } from "@/components/Layout";
import { OfferCard, PaywallMoments } from "@/components/Paywall";
import { uiStringsFor, type UiStrings } from "../../lib/ui-strings";

type Cue = { start_ms: number; end_ms: number; text: string };
type Track = { language: string; kind: string; name: string };
type Transcript = { video_id: string; title: string; duration_seconds: number; tracks: Track[]; track: Track; cues: Cue[] };

type Props = { ui: UiStrings; strings?: Record<string, string> };

function stamp(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : String(m)) + ":" + String(r).padStart(2, "0");
}

function fmtMinutes(s: number) {
  const m = Math.floor(s / 60), r = s % 60;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(m % 60).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

function fill(t: string, v: Record<string, string | number>) {
  return t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
}

function toSrt(cues: Cue[]) {
  const ts = (ms: number) => `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
  return cues.map((c, i) => `${i + 1}\n${ts(c.start_ms)} --> ${ts(c.end_ms)}\n${c.text}\n`).join("\n");
}
function toVtt(cues: Cue[]) {
  const ts = (ms: number) => `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
  return `WEBVTT\n\n${cues.map((c) => `${ts(c.start_ms)} --> ${ts(c.end_ms)}\n${c.text}\n`).join("\n")}`;
}

function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The paywall moments: one intro offer (the owner's pricing contract, verbatim)
// shown once when a real transcript succeeds and, if the visitor dismissed it,
// once more at the export moment. Never on the example video, never gated free
// use, no countdowns, no invented claims — the bullets come from the pricing
// page's own comparison table.
const PRO_OFFER = { id: "pro-intro", tierId: "pro", button: "Get Pro — $1.39 first month", terms: "then $7 a month", href: "/api/pay/checkout?plan=pro" };
const PRO_OFFER_TITLE = "Working through many videos? Pro reads playlists and no-caption videos.";
const PRO_OFFER_BULLETS = ["Playlists or channels — 20 a month", "Videos with no captions — transcribed", "Up to 50 videos in one batch"];
const PRO_OFFER_WORKAROUND = "The free tool keeps working one video at a time, no sign-in.";

const OFFER_DISMISS_KEY = (moment: string) => `shipsite-paywall-dismissed:${moment}`;
function readOfferDismissed(moment: string) {
  try { return typeof window !== "undefined" && window.sessionStorage.getItem(OFFER_DISMISS_KEY(moment)) === "1"; } catch { return false; }
}

const SAMPLE_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

// The public example ("Me at the zoo", YouTube's first video) plays a canned
// transcript instead of a network call. It stays one click away inside the
// empty result ("Try an example video") so the visitor can edit the URL. The
// customer's own Get transcript run keeps the live fetch.
const SAMPLE_TRANSCRIPT: Transcript = {
  video_id: "jNQXAC9IVRw",
  title: "Me at the zoo",
  duration_seconds: 19,
  tracks: [{ language: "en", kind: "manual", name: "English" }],
  track: { language: "en", kind: "manual", name: "English" },
  cues: [
    { start_ms: 1000, end_ms: 4500, text: "all right, so here we are in front of the elephants" },
    { start_ms: 5000, end_ms: 8500, text: "the cool thing about these guys is that they have really, really long trunks" },
    { start_ms: 9000, end_ms: 19000, text: "and that's pretty much all there is to say" },
  ],
};

export default function YtTranscriptTool({ ui }: Props) {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<"idle" | "working" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Transcript | null>(null);
  const [trackIndex, setTrackIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [timestamps, setTimestamps] = useState(true);
  const [copied, setCopied] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [isSample, setIsSample] = useState(false);
  // A genuine no-captions answer (404 no_captions): remembered so repeated
  // Get transcript clicks for the same URL are ignored while this result is
  // showing — retrying the same link cannot create captions.
  const [noCaptionsUrl, setNoCaptionsUrl] = useState<string | null>(null);
  // Paywall moments (owner request): the intro offer shows once on a real
  // result and, if the visitor dismissed it, once more at the export moment —
  // never on the example, one card per moment per session.
  const [resultOfferDismissed, setResultOfferDismissed] = useState(false);
  const [exportOfferShown, setExportOfferShown] = useState(false);
  const [exportOfferDismissed, setExportOfferDismissed] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setResultOfferDismissed(readOfferDismissed("result"));
    setExportOfferDismissed(readOfferDismissed("export"));
  }, []);
  // One run at a time: every Get transcript (or track switch) takes a new run
  // id and aborts the previous request, so an older, slower run can never
  // overwrite the newer one's result or error — the stale-output bug from the
  // inspection (retries kept showing the old transcript while loading).
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const looksValid = /^(https?:\/\/)?([\w-]+\.)*(youtu\.be|youtube(-nocookie)?\.com|youtube\.com)\/\S+$/.test(url.trim()) || /^[\w-]{11}$/.test(url.trim());
  const ready = looksValid;

  const run = async (value: string, track?: number) => {
    const my = ++runIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const t = track ?? trackIndex;
    setState("working");
    setError(null);
    setElapsed(0);
    const timer = setInterval(() => { if (runIdRef.current === my) setElapsed((s) => s + 1); }, 1000);
    const timeout = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), 30000);
    const ask = () =>
      fetch(`/api/transcript?url=${encodeURIComponent(value.trim())}${track !== undefined ? `&lang=${encodeURIComponent((data?.tracks ?? [])[t]?.language ?? "")}&kind=${encodeURIComponent((data?.tracks ?? [])[t]?.kind ?? "")}` : ""}`, { signal: controller.signal });
    try {
      let res = await ask();
      let body = await res.json().catch(() => ({}));
      // YouTube's answer is intermittent from server addresses (the API's own
      // message says "Try again"), so retry once automatically before showing
      // an error, so an intermittent miss does not leave the visitor with no
      // result.
      if (res.status === 502 && body?.error === "provider_error" && runIdRef.current === my) {
        await new Promise((r) => setTimeout(r, 1500));
        if (runIdRef.current !== my) return;
        res = await ask();
        body = await res.json().catch(() => ({}));
        if (runIdRef.current !== my) return;
      }
      if (runIdRef.current !== my) return;
      if (!res.ok) {
        // A genuine no-captions answer: remember the URL so repeated Get
        // transcript clicks for the same link are ignored while this result
        // shows — the retry cannot create captions (the on-tool state below
        // explains and offers next steps instead of "Try again").
        if (body.error === "no_captions") setNoCaptionsUrl(value.trim());
        setError(body.error || "network"); setState("error"); return;
      }
      setData(body);
      setTrackIndex(body.tracks.findIndex((x: Track) => x.language === body.track.language && x.kind === body.track.kind));
      setState("success");
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    } catch (err) {
      // A superseded run (a newer Get transcript, a track switch or unmount)
      // stays silent — the newer run owns the result area. A real stall or
      // drop surfaces as an error on the run still in charge.
      if (runIdRef.current === my && !(err instanceof DOMException && err.name === "AbortError")) {
        setError(err instanceof DOMException && err.name === "TimeoutError" ? "provider_error" : "network");
        setState("error");
      }
    } finally {
      clearInterval(timer);
      clearTimeout(timeout);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  useEffect(() => () => { runIdRef.current++; abortRef.current?.abort(); }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return q ? data.cues.filter((c) => c.text.toLowerCase().includes(q)) : data.cues;
  }, [data, query]);

  const text = useMemo(() => (data ? (timestamps ? data.cues.map((c) => `[${stamp(c.start_ms)}] ${c.text}`).join("\n") : data.cues.map((c) => c.text).join("\n")) : ""), [data, timestamps]);
  const fileBase = (data?.title || "transcript").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "transcript";

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard refused */ }
  };

  const trackName = (t: Track) => `${t.name || t.language}${t.kind === "auto" ? ui.autoSuffix : ""}`;

  const realResult = state === "success" && data !== null && !isSample;
  // While the no-captions result is showing for this exact URL, repeated Get
  // transcript clicks (and Enter) are ignored: retrying the same link cannot
  // create captions, so it must not be offered as the next step.
  const noCaptionsBlocked = noCaptionsUrl !== null && state === "error" && error === "no_captions" && url.trim() === noCaptionsUrl;
  const dismissOffer = (moment: "result" | "export") => {
    try { window.sessionStorage.setItem(OFFER_DISMISS_KEY(moment), "1"); } catch { /* storage refused */ }
    if (moment === "result") setResultOfferDismissed(true); else setExportOfferDismissed(true);
  };
  // The export moment opens only after the visitor dismissed the result card,
  // and the registry keeps it to one card per moment per session.
  const noteExportMoment = () => {
    if (realResult && resultOfferDismissed && !exportOfferDismissed) setExportOfferShown(true);
  };

  // The example interaction is separate from the customer's run: it loads a
  // canned public transcript directly, with no network, so a result is always
  // visible to verify.
  const loadSample = () => {
    runIdRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    setUrl(SAMPLE_URL);
    setNoCaptionsUrl(null);
    setError(null);
    setQuery("");
    setTrackIndex(0);
    setIsSample(true);
    setData(SAMPLE_TRANSCRIPT);
    setState("success");
  };

  return (
    <PaywallMoments>
    <div data-capability="yt-transcript" data-operation="transcript" data-state={state}>
    <ToolFrame
      id="transcript-tool"
      label={ui.toolLabel}
      state={state}
      error={error ?? undefined}
      input={
        <Fields>
          <Field label={ui.urlLabel} htmlFor="url">
            <input id="url" name="url" type="text" inputMode="url" data-tool-input="url" data-tool-field="url" placeholder={ui.urlPlaceholder} value={url} autoComplete="off"
              aria-invalid={state === "error" && error === "invalid_url" ? true : undefined}
              onChange={(e) => {
      setUrl(e.target.value);
      setIsSample(false);
      if (noCaptionsUrl !== null && e.target.value.trim() !== noCaptionsUrl) setNoCaptionsUrl(null);
      if (state === "error") setState("idle");
    }}
              onKeyDown={(e) => { if (e.key === "Enter" && ready && state !== "working" && !noCaptionsBlocked) run(url); }} />
            <PrimaryAction data-jtbd-action="transcript" disabled={noCaptionsBlocked || undefined} onClick={() => { if (noCaptionsBlocked) return; if (ready) run(url); else document.getElementById("url")?.focus(); }}>
              {state === "working" ? ui.working : ui.go}
            </PrimaryAction>
          </Field>
          {state === "error" && error === "no_captions" && noCaptionsUrl !== null ? (
            <div className="tool-error tool-no-captions" role="alert">
              <p><b>{ui.errorTitle}</b> <span>{ui.errors.no_captions}</span></p>
              <p>{ui.noCaptionsExplain}</p>
              <div className="result-bar actions">
                <button type="button" className="btn-secondary" onClick={() => { const el = document.getElementById("url") as HTMLInputElement | null; if (el) { el.focus(); el.select(); } }}>{ui.tryDifferentLink}</button>
                <button type="button" className="btn-secondary" data-shipsite-sample onClick={loadSample}>{ui.tryExample}</button>
                <a className="link-button" href="/how-to-get-youtube-transcript/">{ui.noCaptionsHelp}</a>
              </div>
            </div>
          ) : state === "error" ? (
            <p className="tool-error" role="alert">
              <b>{ui.errorTitle}</b> <span>{ui.errors[error as keyof UiStrings["errors"]] ?? ui.errors.network}</span>{" "}
              {error !== "invalid_url" ? (
                <button type="button" className="link-button" onClick={() => run(url)}>{ui.tryAgain}</button>
              ) : null}
            </p>
          ) : null}
          {state === "working" ? (
            <div className="tool-working" role="status">
              <p><b>{ui.working}</b> <span>{data ? fill(ui.workingTrack, { name: trackName(data.tracks[trackIndex] ?? data.track) }) : ""}</span><span className="meta"> · {elapsed}s</span></p>
              <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50}><i /></div>
            </div>
          ) : null}
        </Fields>
      }
      result={
        data ? (
          <div className={`result${state === "working" ? " result-loading" : ""}`} aria-busy={state === "working" ? true : undefined} ref={resultRef} data-tool-output data-state={data ? "success" : state} data-demo-result={isSample ? "" : undefined}>
            <div className="result-bar">
              <h2 className="title">{data.title || "Transcript"}{isSample ? <span className="meta"> · example</span> : null}</h2>
              <span className="meta">{fmtMinutes(data.duration_seconds)} · {data.cues.length === 1 ? ui.cueOne : fill(ui.cueCount, { n: data.cues.length.toLocaleString("en-US") })} · {trackName(data.track)}</span>
              <input type="search" placeholder={ui.searchPlaceholder} value={query} aria-label={ui.searchLabel} onChange={(e) => setQuery(e.target.value)} />
              <span className="meta">{query.trim() ? (shown.length ? (shown.length === 1 ? ui.matchOne : fill(ui.matchCount, { n: shown.length.toLocaleString("en-US") })) : ui.noMatch) : ""}</span>
            </div>
            <ol className="cues" aria-label={ui.resultLabel}>
              {shown.slice(0, 600).map((c) => {
                const i = data.cues.indexOf(c);
                return (
                  <li className={query.trim() ? "cue hit" : "cue"} key={i} value={i + 1}>
                    {timestamps ? <time>{stamp(c.start_ms)}</time> : null}
                    <span>{c.text}</span>
                  </li>
                );
              })}
            </ol>
            {shown.length > 600 ? <p className="meta">{fill(ui.showingFirst, { n: "600", total: shown.length.toLocaleString("en-US") })}</p> : null}
            <div className="result-bar actions">
              <button type="button" className="btn-secondary" onClick={() => { noteExportMoment(); void copy(); }}>{copied ? ui.copied : ui.copy}</button>
              <button type="button" className="btn-secondary" data-shipsite-export="txt" data-tool-download="txt" onClick={() => { noteExportMoment(); download(`${fileBase}.txt`, "text/plain;charset=utf-8", text); }}>{fill(ui.download, { format: "TXT" })}</button>
            </div>
            {realResult && !resultOfferDismissed ? (
              <div className="paywall-offer" style={{ display: "grid", gap: "8px" }}>
                <OfferCard moment="result" offer={PRO_OFFER} title={PRO_OFFER_TITLE} bullets={PRO_OFFER_BULLETS} workaround={PRO_OFFER_WORKAROUND} />
                <button type="button" className="btn-secondary" onClick={() => dismissOffer("result")}>Hide this offer</button>
              </div>
            ) : null}
            {realResult && resultOfferDismissed && exportOfferShown && !exportOfferDismissed ? (
              <div className="paywall-offer" style={{ display: "grid", gap: "8px" }}>
                <OfferCard moment="export" offer={PRO_OFFER} title={PRO_OFFER_TITLE} bullets={PRO_OFFER_BULLETS} workaround={PRO_OFFER_WORKAROUND} />
                <button type="button" className="btn-secondary" onClick={() => dismissOffer("export")}>Hide this offer</button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className={`result${state === "working" ? " result-loading" : ""}`} aria-busy={state === "working" ? true : undefined} data-tool-output data-state="empty" data-product-demo="public-sample">
            <p className="meta">Paste a YouTube link to read its timestamped transcript here. Or load the example and edit the URL.</p>
            <div className="demo-sample">
              <button type="button" className="link-button" data-demo-sample data-shipsite-sample onClick={loadSample}>Try an example video</button>
              <ol className="cues" data-demo-result aria-label="Example transcript preview: Me at the zoo">
                {SAMPLE_TRANSCRIPT.cues.map((c) => (
                  <li className="cue" key={c.start_ms}>
                    <time>{stamp(c.start_ms)}</time>
                    <span>{c.text}</span>
                  </li>
                ))}
              </ol>
              <p className="meta">Example: “{SAMPLE_TRANSCRIPT.title}” · {fmtMinutes(SAMPLE_TRANSCRIPT.duration_seconds)} · {SAMPLE_TRANSCRIPT.cues.length} cues · {trackName(SAMPLE_TRANSCRIPT.track)}</p>
            </div>
          </div>
        )
      }
      options={
        data ? (
          <Fields>
            {data.tracks.length > 1 ? (
              <Field label={ui.trackLabel} htmlFor="track">
                <select id="track" value={trackIndex} onChange={(e) => { const i = Number(e.target.value); setTrackIndex(i); run(url, i); }}>
                  {data.tracks.map((t, i) => <option key={i} value={i}>{trackName(t)}</option>)}
                </select>
              </Field>
            ) : <p className="meta">{ui.trackLabel}: {trackName(data.track)}</p>}
            <label className="check"><input type="checkbox" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} /> {ui.timestamps}</label>
            <div className="result-bar actions">
              <button type="button" className="btn-secondary" data-shipsite-export="srt" data-tool-download="srt" onClick={() => { noteExportMoment(); download(`${fileBase}.srt`, "application/x-subrip;charset=utf-8", toSrt(data.cues)); }}>{fill(ui.download, { format: "SRT" })}</button>
              <button type="button" className="btn-secondary" data-shipsite-export="vtt" data-tool-download="vtt" onClick={() => { noteExportMoment(); download(`${fileBase}.vtt`, "text/vtt;charset=utf-8", toVtt(data.cues)); }}>{fill(ui.download, { format: "VTT" })}</button>
            </div>
          </Fields>
        ) : null
      }
      optionsLabel={ui.moreOptions}
    />
    </div>
    </PaywallMoments>
  );
}
