// v1.4 ｜ 2026-12-15 ｜ 滚动条：仅用户自己滚（滚轮/触摸/键盘/拖轨）时浮出，停手 0.5s 淡出；
// 程序化滚动（歌词自动跟随等）不浮出。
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
// 用户意图窗口：wheel/触摸/键盘滚动键留下短期凭证，拖轨期间长期凭证。
let userUntil = 0;
let dragging = false;

function markUser(ms = 900) {
  userUntil = performance.now() + ms;
}

function onWheel() {
  markUser();
}

function onTouch() {
  markUser();
}

const SCROLL_KEYS = new Set([
  "PageDown",
  "PageUp",
  "Home",
  "End",
  "ArrowDown",
  "ArrowUp",
  " ",
]);

function onKeydown(event: KeyboardEvent) {
  if (SCROLL_KEYS.has(event.key)) markUser();
}

// 原生滑块透明但命中区还在：按在滚动轨上视为用户拖拽。
function onPointerDown(event: PointerEvent) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const rect = target.getBoundingClientRect();
  const inGutter =
    event.clientX - rect.left > target.clientWidth ||
    event.clientY - rect.top > target.clientHeight;
  if (inGutter && scrollable(target)) {
    dragging = true;
    markUser(60_000);
  }
}

function onPointerUp() {
  if (dragging) {
    dragging = false;
    markUser();
  }
}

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
  // 沉浸式播放页整页不画滑块：深色氛围里一根亮条很突兀，歌词区原生槽也已去掉。
  if (target.closest(".now-playing")) {
    if (activeHost && activeHost.closest(".now-playing")) dim();
    return;
  }
  // 程序化滚动（歌词跟随 scrollTo）没有用户凭证：不浮出滑块。
  if (!dragging && performance.now() > userUntil) return;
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
  window.addEventListener("wheel", onWheel, { capture: true, passive: true });
  window.addEventListener("touchstart", onTouch, { capture: true, passive: true });
  window.addEventListener("touchmove", onTouch, { capture: true, passive: true });
  window.addEventListener("keydown", onKeydown, { capture: true });
  window.addEventListener("pointerdown", onPointerDown, { capture: true });
  window.addEventListener("pointerup", onPointerUp, { capture: true });
}
