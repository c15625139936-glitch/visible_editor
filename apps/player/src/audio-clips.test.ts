import { describe, expect, it } from "vitest";
import { parseDoc, SCHEMA_VERSION } from "@repo/schema";
import { buildAudioClips } from "./audio-clips";

function docWith(scenes: unknown): ReturnType<typeof parseDoc> {
  return parseDoc({ version: SCHEMA_VERSION, id: "doc-clips", title: "clips", canvas: { width: 1280, height: 720 }, scenes });
}

describe("buildAudioClips", () => {
  it("cue.start 按 scene 相对累加，volume 映射到 gain", () => {
    const doc = docWith([
      { id: "s1", name: "a", duration: 5000, audio: [{ id: "c1", src: "http://localhost:5174/a.wav", start: 0, duration: 3000 }] },
      { id: "s2", name: "b", duration: 5000, audio: [{ id: "c2", src: "http://localhost:5174/a.wav", start: 1000, duration: 2000, volume: 0.5 }] },
    ]);
    const clips = buildAudioClips(doc);
    expect(clips).toHaveLength(2);
    expect(clips[0]?.startMs).toBe(0);
    expect(clips[1]?.startMs).toBe(6000);
    expect(clips[1]?.gain).toBe(0.5);
  });

  it("同 src 的不同 cue 共用一个 assetId", () => {
    const doc = docWith([
      { id: "s1", name: "a", duration: 5000, audio: [
        { id: "c1", src: "http://localhost:5174/a.wav", start: 0, duration: 2000 },
        { id: "c2", src: "http://localhost:5174/a.wav", start: 3000, duration: 1000 },
      ] },
    ]);
    const clips = buildAudioClips(doc);
    expect(new Set(clips.map((c) => c.assetId)).size).toBe(1);
    expect(new Set(clips.map((c) => c.clipId)).size).toBe(2);
  });
});
