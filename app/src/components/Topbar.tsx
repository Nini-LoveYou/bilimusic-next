import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { MouseEvent } from "react";
import { sources } from "../data";
import type { BiliAccount, Theme, ViewKey } from "../types";
import { AppLogo } from "./AppLogo";
import { Icon } from "./Icon";
import { WindowControls } from "./WindowControls";

interface TopbarProps {
  activeView: ViewKey;
  theme: Theme;
  onViewChange: (view: ViewKey) => void;
  onSearch: (query: string) => void;
  // B站页自己带搜索框，顶栏这个收成一个图标，避免一屏两个搜索。
  searchCollapsed?: boolean;
  onThemeToggle: () => void;
  account: BiliAccount | null;
  onAccountClick: () => void;
}

// 标题栏里这些元素保留自己的点击行为，不触发窗口拖动。
const INTERACTIVE_TAGS = new Set([
  "A",
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "LABEL",
  "SUMMARY",
]);
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "menuitem",
  "tab",
  "checkbox",
  "radio",
  "switch",
  "option",
]);

// 图标是 <svg>，不是 HTMLElement，所以这里一律按 Element 判断，
// 否则点到按钮里的图标会被当成拖动区域，把点击吞掉。
function isInteractive(element: Element): boolean {
  if (INTERACTIVE_TAGS.has(element.tagName)) return true;
  const contentEditable = element.getAttribute("contenteditable");
  if (contentEditable !== null && contentEditable !== "false") return true;
  const tabIndex = element.getAttribute("tabindex");
  if (tabIndex !== null && tabIndex !== "-1") return true;
  return INTERACTIVE_ROLES.has(element.getAttribute("role") ?? "");
}

// 从事件目标往上找到标题栏为止，中途碰到可交互元素就不算拖动区域。
export function isTopbarDragRegion(target: EventTarget | null, boundary: Element) {
  // 拿不到元素时按不可拖动处理，宁可这次拖不动也不要吞掉点击。
  if (!(target instanceof Element)) return false;

  let element: Element | null = target;
  while (element && element !== boundary) {
    if (isInteractive(element)) return false;
    element = element.parentElement;
  }
  return true;
}

export function Topbar({
  activeView,
  theme,
  onViewChange,
  onSearch,
  searchCollapsed = false,
  onThemeToggle,
  account,
  onAccountClick,
}: TopbarProps) {
  const submitSearch = (value: string) => {
    const query = value.trim();
    if (query) onSearch(query);
  };

  // 收起后那个图标回到页面里的搜索框：滚到它跟前并聚焦，
  // 这样它就不是「第二个搜索入口」，而是「回到搜索框」。
  const focusPageSearch = () => {
    const input = document.querySelector<HTMLInputElement>("#bili-search");
    if (!input) return;
    input.scrollIntoView({ block: "center", behavior: "smooth" });
    input.focus({ preventScroll: true });
  };

  // 自己接管标题栏拖动：Tauri 内置的 data-tauri-drag-region 走 tao 的单向拖拽门闩，
  // 最大化/还原几次后可能永久失效，改用 window_shell::start_window_drag。
  const handleTitlebarMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if (event.detail > 2) return;
    if (!isTopbarDragRegion(event.target, event.currentTarget)) return;

    event.preventDefault();
    const appWindow = getCurrentWindow();
    if (event.detail === 2) {
      void appWindow.toggleMaximize().catch(() => {});
      return;
    }
    void invoke("start_window_drag").catch(() => {
      // 浏览器里预览时没有 Tauri 后端，拖动退化为无效操作。
      void appWindow.startDragging().catch(() => {});
    });
  };

  return (
    <header className="topbar" onMouseDown={handleTitlebarMouseDown}>
      <div className="topbar-lead">
        <button
          className="brand"
          type="button"
          title="返回首页"
          onClick={() => onViewChange("home")}
        >
          <AppLogo />
          <span className="brand-name">BiliMusic Next</span>
        </button>
        <nav className="source-nav" aria-label="导入来源">
          {sources.map((source) => (
            <button
              className={`source-tab${activeView === source.key ? " is-active" : ""}`}
              type="button"
              key={source.key}
              data-view={source.key}
              onClick={() => onViewChange(source.key)}
              aria-current={activeView === source.key ? "page" : undefined}
            >
              <Icon name={source.icon} />
              {source.label}
            </button>
          ))}
        </nav>
      </div>

      <div className="top-tools">
        {searchCollapsed ? (
          <button
            className="search-collapsed"
            type="button"
            aria-label="回到搜索框"
            title="回到搜索框"
            onClick={focusPageSearch}
          >
            <Icon name="search" />
          </button>
        ) : (
          <label className="search-box" aria-label="全站搜索">
            <Icon name="search" />
            <input
              id="global-search"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="搜索歌曲、UP 主或专辑"
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSearch(event.currentTarget.value);
              }}
            />
            <span className="search-key">/</span>
          </label>
        )}
        <button
          className="theme-switch"
          id="theme-switch"
          type="button"
          role="switch"
          aria-checked={theme === "dark"}
          aria-label={theme === "dark" ? "切换到白色主题" : "切换到黑色主题"}
          onClick={onThemeToggle}
        >
          <Icon name="sun" className="sun" />
          <Icon name="moon" className="moon" />
        </button>
        <button
          className={`account${account?.isLoggedIn ? " is-signed-in" : ""}`}
          type="button"
          aria-label={account?.isLoggedIn ? `B站账号：${account.name}` : "登录 B站账号"}
          title={account?.isLoggedIn ? account.name : "登录 B站账号"}
          onClick={onAccountClick}
        >
          <span className={`avatar${account?.avatarUrl ? " has-image" : ""}`}>
            {account?.avatarUrl ? (
              <img src={account.avatarUrl} alt="" />
            ) : account?.isLoggedIn ? (
              account.name.slice(0, 1)
            ) : (
              "BM"
            )}
          </span>
          {account?.isLoggedIn ? <span className="online-dot" aria-hidden="true" /> : null}
        </button>
        <WindowControls />
      </div>
    </header>
  );
}
