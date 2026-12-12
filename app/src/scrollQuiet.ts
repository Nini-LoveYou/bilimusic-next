// v1.0 ｜ 2026-12-13 ｜ 滚动条默认隐形，滚动时短暂出现

const visibleMs = 900;
const timers = new WeakMap<Element, number>();

function flashScrollbar(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return;
  target.classList.add("is-scrolling");
  const pending = timers.get(target);
  if (pending) window.clearTimeout(pending);
  timers.set(
    target,
    window.setTimeout(() => {
      target.classList.remove("is-scrolling");
      timers.delete(target);
    }, visibleMs),
  );
}

/**
 * scroll 事件不冒泡，但捕获阶段会经过 window，
 * 所以在这里统一接住所有滚动容器，不逐个绑定。
 */
export function installScrollQuiet() {
  window.addEventListener(
    "scroll",
    (event) => flashScrollbar(event.target),
    { capture: true, passive: true },
  );
}
