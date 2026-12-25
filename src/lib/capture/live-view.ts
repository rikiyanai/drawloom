import type { PoseResult } from "../pose/detect";
import type { BodyPoseResult } from "../pose/body";

// The camera view is a mirror. A saved recording is not: flipping it would swap the sides of the face.
export type LiveView = { videoWidth: number; videoHeight: number; width: number; height: number; mirror: boolean };

const place = (v: LiveView) => {
  const sx = v.width / v.videoWidth, sy = v.height / v.videoHeight;
  return { sx, sy, x: (x: number) => (v.mirror ? v.videoWidth - x : x) * sx };
};

export function poseOnView(pose: NonNullable<PoseResult>, view: LiveView): NonNullable<PoseResult> {
  const { sx, sy, x } = place(view), side = view.mirror ? -1 : 1;
  return {
    ...pose,
    landmarks: pose.landmarks.map((p) => ({ x: x(p.x), y: p.y * sy, z: p.z * sx })),
    bbox: { cx: x(pose.bbox.cx), cy: pose.bbox.cy * sy, size: pose.bbox.size * sx },
    angles: { ...pose.angles, yaw: side * pose.angles.yaw, roll: side * pose.angles.roll },
    imageWidth: view.width,
    imageHeight: view.height,
  };
}

export function bodyOnView(body: NonNullable<BodyPoseResult>, view: LiveView): NonNullable<BodyPoseResult> {
  const { sx, sy, x } = place(view);
  return {
    ...body,
    landmarks: body.landmarks.map((p) => ({ x: x(p.x), y: p.y * sy, z: p.z * sx, visibility: p.visibility })),
    imageWidth: view.width,
    imageHeight: view.height,
  };
}

export function flipIfMirror(ctx: CanvasRenderingContext2D, width: number, mirror: boolean) {
  if (!mirror) return;
  ctx.translate(width, 0);
  ctx.scale(-1, 1);
}
