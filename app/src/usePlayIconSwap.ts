import { useEffect, useRef, useState } from "react";

/**
 * 播放 / 暂停图标交换动画的门闩：组件首次挂载或重新可见时返回 false，避免打开沉浸页、
 * 切回首页时图标也重播进场动画。只有可见期间 isPlaying 真正变化过一次才开始返回 true，
 * 之后每次显示切换仍由 display:none ↔ block 重播同一段 CSS 动画。
 *
 * `active=false` 时清掉 armed —— 沉浸页的组件常驻 App（关闭时只是内部 return null），
 * 不重置的话，点过一次播放后 armed 会跨开关一直保留，下次打开又重播动画。
 */
export function usePlayIconSwap(isPlaying: boolean, active = true): boolean {
  const [armed, setArmed] = useState(false);
  const previousPlaying = useRef(isPlaying);

  useEffect(() => {
    if (!active) {
      setArmed(false);
      previousPlaying.current = isPlaying;
      return;
    }
    if (previousPlaying.current === isPlaying) return;
    previousPlaying.current = isPlaying;
    setArmed(true);
  }, [active, isPlaying]);

  return active && armed;
}
