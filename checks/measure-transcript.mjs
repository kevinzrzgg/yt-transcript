// Recomputes the transcript API's answer independently for the acceptance video.
const base = process.env.SHIPSITE_URL;
const out = [];
let ok = true;
const m = (name, good, value, unit, detail) => { out.push({ name, ok: good, value, unit, detail }); if (!good) ok = false; };

for (const [url, want] of [["https://www.youtube.com/watch?v=jNQXAC9IVRw", /Me at the zoo/i], ["https://youtu.be/jNQXAC9IVRw", null]]) {
  const r = await fetch(`${base}/api/transcript?url=${encodeURIComponent(url)}`);
  m(`status ${url.slice(0, 30)}`, r.status === 200, r.status, "", "200 expected");
  const j = await r.json();
  const text = (j.cues || []).map((c) => c.text).join(" ");
  m(`cues ${url.slice(8, 20)}`, (j.cues || []).length > 10, (j.cues || []).length, "cues", ">10 expected");
  m(`first cue starts 0:01`, j.cues?.[0]?.start_seconds <= 1.5, j.cues?.[0]?.start_seconds, "s", "<=1.5");
  if (want) m("title", want.test(j.title || ""), j.title, "", "Me at the zoo");
  m("elephants spoken", /elephant/i.test(text), /elephant/i.test(text), "", "expected");
}
const bad = await fetch(`${base}/api/transcript?url=hello`);
m("invalid url rejected", bad.status >= 400, bad.status, "", "4xx expected");
for (const l of out) console.log(`MEASURE ${JSON.stringify(l)}`);
process.exit(ok ? 0 : 1);
