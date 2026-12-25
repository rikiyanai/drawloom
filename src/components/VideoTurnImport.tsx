"use client";
import { NumberField } from "@/components/NumberField";
import { useEffect, useRef, useState } from "react";
import { chooseAngles, findTurn, freshName, MAX_ANGLES, MIN_ANGLES } from "@/lib/capture/video-turn";
import type { TurnSample } from "@/lib/capture/video-turn";
import { bestCutOut, Cancelled, closeVideo, cutOutFrame, GOOD_READING, openVideo, sampleVideo } from "@/lib/capture/video-reader";
import { useStudies } from "@/lib/capture/study-store";
import type { StudySession, StudyShot } from "@/lib/capture/study-store";
import { headContext, initializePlanes, PLANES_ENABLED, readTurnYaws } from "@/lib/planes/solve";

const button = "rounded border border-zinc-700 px-3 py-1.5 text-xs hover:border-cyan-400 disabled:opacity-40";
type Stage = "idle" | "reading" | "choose" | "building";

export function VideoTurnImport({ disabled, onDone }: { disabled: boolean; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null), preview = useRef<HTMLCanvasElement>(null), video = useRef<HTMLVideoElement | null>(null), abort = useRef<AbortController | null>(null), looks = useRef<Promise<void>>(Promise.resolve());
  const [stage, setStage] = useState<Stage>("idle"), [line, setLine] = useState(""), [error, setError] = useState<string | null>(null);
  const [samples, setSamples] = useState<TurnSample[]>([]), [range, setRange] = useState<[number, number]>([0, 0]), [count, setCount] = useState(MAX_ANGLES), [shown, setShown] = useState(0), [looking, setLooking] = useState(false), [empty, setEmpty] = useState(false);
  const release = () => { abort.current?.abort(); abort.current = null; if (video.current) closeVideo(video.current); video.current = null; };
  useEffect(() => release, []);

  function finish(message: string | null) { release(); setStage("idle"); setSamples([]); setLine(""); setError(message); }
  async function open(file: File) {
    release(); setError(null); setStage("reading"); setLine("Opening the video…");
    const control = abort.current = new AbortController();
    try {
      const opened = await openVideo(file);
      if (control.signal.aborted) { closeVideo(opened); return; }
      video.current = opened;
      const step = Math.max(0.2, opened.duration / 240);
      const read = await sampleVideo(opened, 0, opened.duration - 0.05, step, control.signal, (done, total) => setLine(`Finding the head: ${done} of ${total} moments`));
      if (!read.some(s => s.angles)) throw new Error("No face was found in this video. Choose one that shows a single face, close and well lit.");
      const turn = findTurn(read);
      if (!turn) throw new Error("No head turn of 20° or more was found. Film one slow turn from front to side and choose that video.");
      setSamples(read); setRange([turn.start, turn.end]); setShown(turn.start); setStage("choose"); setLine("");
    } catch (e) { if (abort.current === control) finish(e instanceof Error ? e.message : "The video could not be read."); }
  }
  // The preview never shows the room: only the cut-out person is drawn.
  useEffect(() => {
    if (stage !== "choose" || !video.current || !abort.current) return;
    let current = true; const signal = abort.current.signal, source = video.current;
    const timer = setTimeout(() => {
      setLooking(true);
      // One reader at a time: two seeks on one video would answer each other.
      looks.current = looks.current.then(() => current ? cutOutFrame(source, shown, signal, 720) : null).then(result => {
        const canvas = preview.current; if (!current || !canvas) return;
        canvas.width = result?.canvas.width ?? 360; canvas.height = result?.canvas.height ?? 640;
        const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (result) ctx.drawImage(result.canvas, 0, 0); setEmpty(!result);
      }).catch(() => {}).finally(() => { if (current) setLooking(false); });
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [stage, shown]);

  async function build() {
    const source = video.current, control = abort.current; if (!source || !control) return;
    setStage("building"); setError(null);
    try {
      setLine("Choosing the clearest frames…"); await looks.current;
      const step = Math.max(1 / 30, (range[1] - range[0]) / 150);
      let close = await sampleVideo(source, range[0], range[1], step, control.signal, (done, total) => setLine(`Choosing the clearest frames: ${done} of ${total}`));
      // Past a certain side view the face can no longer be read. Shorten the turn to where it can.
      const cut = Math.max(1, Math.round(0.2 / step)); let shortened = false;
      for (const last of [true, false]) for (let tries = 0; tries < 6 && close.length > count + cut; tries++) {
        setLine(`Checking the ${last ? "last" : "first"} angle…`);
        const end = await cutOutFrame(source, close[last ? close.length - 1 : 0].time, control.signal); if (end && end.offFace <= GOOD_READING) break;
        close = last ? close.slice(0, -cut) : close.slice(cut); shortened = true;
      }
      const seen = close.filter(s => s.angles && s.points && s.size), yaws = readTurnYaws(seen.map(s => ({ points: s.points!, size: s.size!, yaw: s.angles!.yaw })));
      seen.forEach((s, i) => { s.angles = { ...s.angles!, yaw: yaws[i] }; });
      const { chosen, skipped } = chooseAngles(close, count), shots: Record<string, StudyShot> = {}, order: string[] = [], lost: number[] = [...skipped], unsure: number[] = [];
      for (const [i, choice] of chosen.entries()) {
        setLine(`Removing the room: angle ${i + 1} of ${chosen.length}`);
        const result = await bestCutOut(source, choice.time, step, chosen[i - 1]?.time ?? -1, chosen[i + 1]?.time ?? Infinity, control.signal); if (!result) { lost.push(Math.round(choice.yaw)); continue; }
        const id = `frame-${order.length + 1}`; order.push(id); if (result.offFace > GOOD_READING) unsure.push(Math.round(result.pose.angles.yaw));
        shots[id] = { dataUrl: result.canvas.toDataURL("image/jpeg", 0.92), ...result.pose.angles, capturedAt: Date.now(), pose: result.pose };
      }
      if (order.length < MIN_ANGLES) throw new Error("Too few frames could be separated from the room. Choose another stretch.");
      // Each saved angle carries the direction read against the shared head, like the choice above.
      readTurnYaws(order.map(id => ({ points: shots[id].pose!.landmarks, size: shots[id].pose!.bbox.size, yaw: shots[id].pose!.angles.yaw }))).forEach((yaw, i) => { shots[order[i]].yaw = yaw; });
      const session: StudySession = { id: crypto.randomUUID(), name: freshName("Head turn", useStudies.getState().sessions.map(s => s.name)), shots, order, layout: "strip", depth: "turn" };
      if (PLANES_ENABLED) session.planes = initializePlanes(headContext(session));
      if (control.signal.aborted) throw new Cancelled();
      useStudies.getState().importSession(session); onDone();
      finish(null); setLine(`Saved ${order.length} angles, ${shots[order[0]].yaw.toFixed(0)}° to ${shots[order[order.length - 1]].yaw.toFixed(0)}°, as “${session.name}”.${shortened ? " The turn was shortened to where the face can be read." : ""}${lost.length ? ` No clear frame near ${lost.map(n => `${n}°`).join(", ")}.` : ""}${unsure.length ? ` Check the lines at ${unsure.map(n => `${n}°`).join(", ")}: part of the face reading lies outside the face. Drag its points below, or choose a shorter turn.` : ""}`);
    } catch (e) {
      if (abort.current !== control) return;
      setError(e instanceof Error ? e.message : "The study could not be made."); setStage("choose"); setLine("");
    }
  }
  const length = samples.length ? samples[samples.length - 1].time : 1, at = (time: number) => samples.reduce((a, b) => Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a, samples[0]);
  const yawText = (time: number) => { const yaw = at(time)?.angles?.yaw; return yaw === undefined ? "no face" : `${yaw.toFixed(0)}°`; };
  const working = stage === "reading" || stage === "building";
  return <>
    <input ref={input} aria-label="Head-turn video file" type="file" accept="video/*,.mov,.mp4,.m4v,.webm" className="hidden" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void open(file); }} />
    <button className={button} disabled={disabled || working} onClick={() => input.current?.click()}>Open head-turn video</button>
    {(stage !== "idle" || error || line) && <div data-testid="video-turn" className="w-full rounded-xl border border-zinc-700 p-3 space-y-3 text-sm">
      {error && <p role="alert" className="text-rose-300">{error}</p>}
      {line && <p role="status" className="text-zinc-300">{line}</p>}
      {working && <button className={button} onClick={() => { if (stage === "reading") finish("Cancelled. Nothing was saved."); else { release(); finish("Cancelled. Nothing was saved."); } }}>Cancel</button>}
      {stage === "choose" && samples.length > 0 && <div className="flex flex-wrap gap-4 items-start">
        <div className="space-y-2"><canvas ref={preview} aria-label="Preview with the room removed" className={`w-48 rounded border border-zinc-700 bg-white ${looking ? "opacity-60" : ""}`} />
        {empty && !looking && <p role="note" className="w-48 text-amber-300">No face could be separated from the room at {shown.toFixed(1)} s. Move this end.</p>}</div>
        <div className="flex-1 min-w-64 space-y-3">
          <p>The video stays on this computer. The blue band is the widest turn found; move its ends to change it. {samples.some(s => s.angles && !s.whole) && <span className="text-amber-300">Amber dots: part of the head is outside the picture.</span>}</p>
          <svg viewBox="0 0 400 120" role="img" aria-label="Head direction through the video" className="w-full rounded border border-zinc-800 bg-zinc-900">
            <rect x={range[0] / length * 400} width={Math.max(1, (range[1] - range[0]) / length * 400)} y="0" height="120" fill="#0891b2" fillOpacity=".3" />
            <line x1="0" x2="400" y1="60" y2="60" stroke="#52525b" strokeDasharray="4 4" />
            {samples.map(s => s.angles && <circle key={s.time} cx={s.time / length * 400} cy={60 - Math.max(-90, Math.min(90, s.angles.yaw)) / 90 * 55} r="1.8" fill={s.whole ? "#e4e4e7" : "#f59e0b"} />)}
            <line x1={shown / length * 400} x2={shown / length * 400} y1="0" y2="120" stroke="#fbbf24" />
          </svg>
          {(["Start", "End"] as const).map((name, i) => <label key={name} className="flex gap-3 items-center"><span className="w-10">{name}</span>
            <input type="range" aria-label={`Turn ${name.toLowerCase()}`} min={0} max={length} step={0.1} value={range[i]} className="flex-1" onChange={e => { const value = Number(e.target.value), next: [number, number] = i ? [Math.min(range[0], value), value] : [value, Math.max(range[1], value)]; setRange(next); setShown(value); }} />
            <output className="w-28 text-right">{range[i].toFixed(1)} s · {yawText(range[i])}</output></label>)}
          <label className="flex gap-3 items-center">Angles <NumberField label="Number of angles" min={MIN_ANGLES} max={MAX_ANGLES} value={count} onCommit={n => setCount(Math.round(n))} className="w-16 rounded bg-zinc-900 border border-zinc-700 px-2 py-1" /></label>
          <div className="flex gap-2"><button className={`${button} bg-cyan-900`} disabled={count < MIN_ANGLES || count > MAX_ANGLES || range[1] - range[0] < 0.5} onClick={() => void build()}>Make turn study</button><button className={button} onClick={() => finish(null)}>Cancel</button></div>
        </div>
      </div>}
    </div>}
  </>;
}
