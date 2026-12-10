/**
 * 视频渲染器（X06，T21-fix / CHG-037 受控化）。
 *
 * 只负责“这一帧长什么样”：**不写 currentTime**、不订阅时间回调——播放进度归
 * 池（renderer 不拥有时间，CHG-037 D2）。通过 `attachVideoElement` 把画面里
 * 这个真实节点接驳给宿主（CHG-037 D1），使“渲染的元素”与“被池 seek 的元素”同一个。
 * muted / poster / playsInline 按任务约定写死；preload 由宿主指定（缺省 "auto"，
 * 池要立刻 seek 到位）。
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
    // 循环是时间轴的语义（场景首尾相接），不是元素属性，故不输出循环属性（CHG-037 D3）。
    preload: args.videoPreload ?? "auto",
    playsInline: true,
  };
  if (element.poster !== undefined) {
    attributes.poster = resolveAsset(element.poster);
  }

  // ref 接驳：把画面里这个真实 <video> 交给宿主（再由宿主 createDomVideo(el) 交给池）。
  // 不传 attach 时为 undefined，React 不接驳，行为退回“无宿主控制”。
  return <video data-role="element-video" style={style} {...attributes} ref={args.attachVideoElement} />;
}

export const videoRenderer = registerElementRenderer("video", renderVideo);
