/**
 * 视频渲染器（X06）。
 *
 * 只负责"这一帧长什么样"：不接 currentTime、不订阅 timeupdate——播放进度属于
 * 宿主（播放器 / 导出），renderer 保持无状态才能同时服务编辑、播放、导出三端。
 * muted / loop / poster / preload / playsInline 按任务约定写死为静态属性。
 */
import type { CSSProperties, ReactNode, VideoHTMLAttributes } from "react";
import type { ElementSlotArgs } from "../SceneRenderer";
import { registerElementRenderer } from "./registry";

function renderVideo(args: ElementSlotArgs): ReactNode {
  const { element, resolveAsset } = args;
  if (element.type !== "video") return null;

  const style: CSSProperties = {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: element.fit,
  };

  // exactOptionalPropertyTypes 打开，可选属性只能建好对象后按需赋值
  const attributes: VideoHTMLAttributes<HTMLVideoElement> = {
    src: resolveAsset(element.src),
    muted: element.muted,
    loop: element.loop,
    preload: "metadata",
    playsInline: true,
  };
  if (element.poster !== undefined) {
    attributes.poster = resolveAsset(element.poster);
  }

  return <video data-role="element-video" style={style} {...attributes} />;
}

export const videoRenderer = registerElementRenderer("video", renderVideo);
