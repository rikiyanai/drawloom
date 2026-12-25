import { detectPose } from "../pose/detect";
import type { PoseResult } from "../pose/detect";
import { segmentPerson } from "../pose/segmenter";
import { aboveBrows, headInPicture, keepPersonAt, pointsOffPerson, smoothMask, trimHairSpikes } from "./video-turn";
import type { TurnSample } from "./video-turn";

// Reads a local video frame by frame in this browser. Nothing is uploaded.
export const MAX_VIDEO_SECONDS = 180;
const MAX_SIDE = 1920;
export class Cancelled extends Error { constructor() { super("Cancelled. Nothing was saved."); } }
const stopIf = (signal: AbortSignal) => { if (signal.aborted) throw new Cancelled(); };

export async function openVideo(file: File): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto";
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error("This browser cannot open that video. Export it as an H.264 MP4 and choose it again."));
      const timer = setTimeout(fail, 20000);
      video.onloadeddata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); fail(); };
      video.src = url;
    });
    if (!video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error("That file has no readable picture track.");
    if (video.duration > MAX_VIDEO_SECONDS) throw new Error("Choose a video of three minutes or less.");
    return video;
  } catch (error) { closeVideo(video); throw error; }
}
export function closeVideo(video: HTMLVideoElement) {
  const url = video.src; video.onerror = null; video.removeAttribute("src"); video.load(); if (url) URL.revokeObjectURL(url);
}
async function seek(video: HTMLVideoElement, time: number) {
  const target = Math.min(Math.max(0, time), Math.max(0, video.duration - 0.02));
  if (Math.abs(video.currentTime - target) < 1e-4 && video.readyState >= 2) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { video.onseeked = null; reject(new Error(`The video could not be read at ${time.toFixed(1)} s.`)); }, 10000);
    video.onseeked = () => { clearTimeout(timer); video.onseeked = null; resolve(); };
    video.currentTime = target;
  });
}
function frameCanvas(video: HTMLVideoElement, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight)), canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d", { willReadFrequently: true })!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}
// Sharpness of the face alone: a crisp wall behind a blurred face must not pass.
function faceSharpness(canvas: HTMLCanvasElement, pose: NonNullable<PoseResult>) {
  const size = 128, side = pose.bbox.size * 0.7, probe = document.createElement("canvas"); probe.width = probe.height = size;
  const ctx = probe.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(canvas, pose.bbox.cx - side / 2, pose.bbox.cy - side / 2, side, side, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size), luma = Float32Array.from({ length: size * size }, (_, i) => data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722);
  let sum = 0;
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) { const i = y * size + x; sum += Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - size] - luma[i + size]); }
  return sum / ((size - 2) * (size - 2));
}
export async function sampleVideo(video: HTMLVideoElement, start: number, end: number, step: number, signal: AbortSignal, progress: (done: number, total: number) => void): Promise<TurnSample[]> {
  const total = Math.max(1, Math.floor((end - start) / step + 1e-6) + 1), samples: TurnSample[] = [];
  for (let i = 0; i < total; i++) {
    stopIf(signal);
    const time = start + i * step; await seek(video, time);
    const canvas = frameCanvas(video, 640), pose = await detectPose(canvas);
    samples.push({ time, angles: pose?.angles ?? null, faceSize: pose ? pose.bbox.size / Math.min(canvas.width, canvas.height) : 0,
      blink: pose ? Math.max(pose.blendShapes.eyeBlinkLeft ?? 0, pose.blendShapes.eyeBlinkRight ?? 0) : 1, sharpness: pose ? faceSharpness(canvas, pose) : 0, whole: !!pose && headInPicture(pose.bbox, pose.angles.yaw, canvas.width, canvas.height), points: pose?.landmarks, size: pose?.bbox.size });
    progress(i + 1, total);
  }
  return samples;
}
type Found = NonNullable<PoseResult>;
// The face finder reads a face better when it fills the picture. Coordinates come back in the full frame.
async function detectClose(canvas: HTMLCanvasElement, face: Found["bbox"]): Promise<Found | null> {
  const side = Math.round(face.size * 1.5), x = Math.round(face.cx - side / 2), y = Math.round(face.cy - side / 2), crop = document.createElement("canvas"); crop.width = crop.height = side;
  const ctx = crop.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, side, side); ctx.drawImage(canvas, -x, -y);
  const pose = await detectPose(crop);
  return pose && { ...pose, landmarks: pose.landmarks.map(p => ({ x: p.x + x, y: p.y + y, z: p.z })), bbox: { ...pose.bbox, cx: pose.bbox.cx + x, cy: pose.bbox.cy + y }, imageWidth: canvas.width, imageHeight: canvas.height };
}
// The person finder works on a small copy of what it is given. Looking at the whole picture and up
// close, each also mirrored, gives the head a finer outline than one look does.
function personMask(canvas: HTMLCanvasElement, face: Found["bbox"]) {
  const whole = { x: 0, y: 0, width: canvas.width, height: canvas.height }, close = (times: number) => { const side = Math.round(face.size * times); return { x: Math.round(face.cx - side / 2), y: Math.round(face.cy - side * 0.52), width: side, height: side }; };
  return segmentPerson(canvas, [whole, { ...whole, mirrored: true }, close(1.9), { ...close(1.9), mirrored: true }, close(2.5)]);
}
export type CutOut = { canvas: HTMLCanvasElement; pose: Found; offFace: number };
/** One frame with the room and any other person painted white. Null when no face is found. */
export async function cutOutFrame(video: HTMLVideoElement, time: number, signal: AbortSignal, maxSide = MAX_SIDE): Promise<CutOut | null> {
  stopIf(signal); await seek(video, time); stopIf(signal);
  const canvas = frameCanvas(video, maxSide), found = await detectPose(canvas); if (!found) return null;
  const readings: (Found | null)[] = [found, await detectClose(canvas, found.bbox)];
  const mask = await personMask(canvas, found.bbox), scale = mask.width / canvas.width, face = { cx: found.bbox.cx * scale, cy: found.bbox.cy * scale, size: found.bbox.size * scale };
  const smooth = smoothMask(mask.labels, mask.width, mask.height, face.size * 0.008), hair = aboveBrows((readings[1] ?? found).landmarks.map(p => ({ x: p.x * scale, y: p.y * scale })));
  // Another person goes first: the trim closes narrow gaps, and would join a head close beside this one.
  const alone = keepPersonAt(smooth, mask.width, mask.height, face, face.size * face.size * 0.15);
  const labels = keepPersonAt(trimHairSpikes(alone, mask.width, mask.height, face.size * 0.06, hair), mask.width, mask.height, face);
  if (!labels.some(Boolean)) return null;
  const ctx = canvas.getContext("2d")!, pixels = ctx.getImageData(0, 0, canvas.width, canvas.height), d = pixels.data;
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    if (labels[Math.min(mask.height - 1, Math.floor(y * mask.height / canvas.height)) * mask.width + Math.min(mask.width - 1, Math.floor(x * scale))]) continue;
    const p = (y * canvas.width + x) * 4; d[p] = d[p + 1] = d[p + 2] = d[p + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  // Near a side view the finder may slide off the profile. Read the head with and without its
  // surroundings, near and far, and keep the reading whose points lie on the person.
  readings.push(await detectPose(canvas), await detectClose(canvas, found.bbox));
  let best: CutOut | null = null;
  for (const pose of readings) {
    if (!pose) continue;
    const offFace = pointsOffPerson(pose.landmarks.map(p => ({ x: p.x * scale, y: p.y * scale })), labels, mask.width, mask.height, pose.bbox.size * scale * 0.015);
    if (!best || offFace < best.offFace - 0.004) best = { canvas, pose, offFace };
  }
  return best;
}
/** The frame at `time`, or one next to it when the face reading there is clearly poor. */
export async function bestCutOut(video: HTMLVideoElement, time: number, step: number, from: number, to: number, signal: AbortSignal): Promise<CutOut | null> {
  let best: CutOut | null = null;
  for (const n of [0, 1, -1]) {
    const at = time + n * step; if (at <= from || at >= to) continue;
    const next = await cutOutFrame(video, at, signal);
    if (next && (!best || next.offFace < best.offFace - 0.01)) best = next;
    if (best && best.offFace <= GOOD_READING) break;
  }
  return best;
}
export const GOOD_READING = 0.03;
