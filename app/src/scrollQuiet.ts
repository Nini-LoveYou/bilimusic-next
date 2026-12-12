// v1.1 ｜ 2026-12-13 ｜ 滚动条：滚动时浮出，停手 0.5s 淡出
//
// Chromium 的 ::-webkit-scrollbar-thumb 不支持 transition，原生滑块做不到淡出，
// 所以原生滑块整体透明，这里用一根 fixed 定位的 4px 小条跟随当前滚动的容器。

const fadeMs = 500;
let thumb: HTMLSpanElement | null = null;
let activeHost: HTMLElement | null = null;
let hideTimer = 0;
let frame = 0;

function thumbNode() {
  if (!thumb) {
    thumb = document.createElement("span");
    thumb.className = "scroll-quiet-thumb";
    thumb.setAttribute("aria-hidden", "true");
    document.body.appendChild(thumb);
  }
  return thumb;
}

function scrollable(element: HTMLElement) {
  if (element.scrollHeight - element.clientHeight < 2) return false;
  const { overflowY } = getComputedStyle(element);
  return overflowY === "auto" || overflowY === "scroll";
}

function paint() {
  frame = 0;
  const host = activeHost;
  if (!host) return;
  if (!scrollable(host)) {
    dim();
    return;
  }
  const node = thumbNode();
  const rect = host.getBoundingClientRect();
  const viewport = host.clientHeight;
  const travel = host.scrollHeight;
  // 轨道上下各留 8px，滑块再按内容比例在这段里面走，避免顶到面板圆角或边缘
  const inset = 8;
  const track = Math.max(26, rect.height - inset * 2);
  const height = Math.min(track, Math.max(26, (viewport / travel) * track));
  const offset =
    (host.scrollTop / Math.max(1, travel - viewport)) *
    Math.max(0, track - height);
  node.style.height = `${height}px`;
  node.style.transform = `translate3d(${Math.round(rect.right - 8)}px, ${Math.round(
    rect.top + inset + offset,
  )}px, 0)`;
  node.style.opacity = "1";
}

function dim() {
  activeHost = null;
  if (thumb) thumb.style.opacity = "0";
}

function onScroll(event: Event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  activeHost = target;
  if (!frame) frame = window.requestAnimationFrame(paint);
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(dim, fadeMs);
}

function onResize() {
  if (activeHost && !frame) frame = window.requestAnimationFrame(paint);
}

/**
 * scroll 事件不冒泡，但捕获阶段会经过 window，
 * 所以在这里统一接住所有滚动容器，不逐个绑定。
 */
export function installScrollQuiet() {
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onResize, { passive: true });
}
