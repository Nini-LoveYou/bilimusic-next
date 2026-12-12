// v1.3 ｜ 2026-12-13 ｜ 滚动条：滚动时浮出，停手 0.5s 淡出
//
// Chromium 的 ::-webkit-scrollbar-thumb 不支持 transition，原生滑块做不到淡出，
// 所以原生滑块整体透明，这里用一根 4px 的小条跟随当前滚动的容器。
// 主内容区的滚动条挂在 .main-panel 里做绝对定位，让面板的圆角把它裁掉，
// 上下不会顶出圆角；抽屉和弹窗自身就是滚动容器，退回视口定位。

const fadeMs = 500;

let thumb: HTMLSpanElement | null = null;
let activeHost: HTMLElement | null = null;
let hideTimer = 0;
let frame = 0;

function thumbNode(parent: HTMLElement, fixed: boolean) {
  if (!thumb) {
    thumb = document.createElement("span");
    thumb.className = "scroll-quiet-thumb";
    thumb.setAttribute("aria-hidden", "true");
  }
  thumb.classList.toggle("is-viewport", fixed);
  if (thumb.parentElement !== parent) parent.appendChild(thumb);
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

  const panel = host.closest<HTMLElement>(".main-panel");
  const node = panel ? thumbNode(panel, false) : thumbNode(document.body, true);
  const rect = host.getBoundingClientRect();
  const base = panel ? panel.getBoundingClientRect() : { left: 0, top: 0 };

  const viewport = host.clientHeight;
  const travel = host.scrollHeight;
  // 轨道内缩到圆角以下（面板圆角 26px），滑块滚到两端时不会碰到圆弧
  const inset = 28;
  const track = Math.max(26, rect.height - inset * 2);
  const height = Math.min(track, Math.max(26, (viewport / travel) * track));
  const offset =
    (host.scrollTop / Math.max(1, travel - viewport)) *
    Math.max(0, track - height);

  node.style.height = `${height}px`;
  node.style.transform = `translate3d(${Math.round(rect.right - base.left - 8)}px, ${Math.round(
    rect.top - base.top + inset + offset,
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
