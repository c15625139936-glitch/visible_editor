import type { AudioClipSpec } from "@repo/engine";
import type { Doc } from "@repo/schema";

/**
 * doc → AudioClipSpec[]（T33-b）。换算住在 app：混音器不认识 doc（T22 §11）。
 * assetId 取 src 而非 cue.id：同一素材只解码一次；cue.id 是排程身份。
 */
export function buildAudioClips(doc: Doc): AudioClipSpec[] {
  const clips: AudioClipSpec[] = [];
  let sceneStart = 0;
  for (const scene of doc.scenes) {
    for (const cue of scene.audio) {
      clips.push({
        clipId: cue.id,
        assetId: cue.src,
        src: cue.src,
        startMs: sceneStart + cue.start,
        durationMs: cue.duration,
        fadeInMs: cue.fadeIn,
        fadeOutMs: cue.fadeOut,
        gain: cue.volume,
      });
    }
    sceneStart += scene.duration;
  }
  return clips;
}
