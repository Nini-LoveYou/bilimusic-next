import { useLayoutEffect, useRef, useState } from "react";

/**
 * 爱心弹跳的脉冲计数：只有同一首曲目（identity）在可见期间 liked 真正变化时才加一，
 * 让 LikeHeart 重挂 svg 重播模板动效。首次挂载、切歌、关闭 / 重新打开浮层都归零，不误播。
 *
 * 用 useLayoutEffect 而不是在渲染期 setState：组件同时订阅 Zustand（useSyncExternalStore），
 * 渲染期更新会让 React 19 的外部 store 一致性检查拿到空的 store 项并抛 getSnapshot 错误。
 * 布局 effect 在浏览器绘制前同步补发脉冲，下一次提交里换色和起跳同时落地，不会先闪一帧实心红。
 * 列表行等曲目可能异步解析的地方（解析和状态切换不在同一次渲染里）由调用方直接维护计数。
 */
export function useLikePulse(
  liked: boolean,
  identity: string | null,
  active = true,
): number {
  const [pulse, setPulse] = useState(0);
  const previous = useRef({ liked, identity, active });

  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { liked, identity, active };
    if (!active || !prev.active || prev.identity !== identity) {
      setPulse(0);
      return;
    }
    if (prev.liked !== liked) setPulse((value) => value + 1);
  }, [active, identity, liked]);

  return active && pulse > 0 ? pulse : 0;
}
