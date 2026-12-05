import { sources } from "../data";
import type { BiliAccount, SourceKey, Theme } from "../types";
import { Icon } from "./Icon";
import { WindowControls } from "./WindowControls";

interface TopbarProps {
  activeSource: SourceKey;
  theme: Theme;
  onSourceChange: (source: SourceKey) => void;
  onSearch: (query: string) => void;
  onThemeToggle: () => void;
  account: BiliAccount | null;
  onAccountClick: () => void;
}

export function Topbar({
  activeSource,
  theme,
  onSourceChange,
  onSearch,
  onThemeToggle,
  account,
  onAccountClick,
}: TopbarProps) {
  const submitSearch = (value: string) => {
    const query = value.trim();
    if (query) onSearch(query);
  };

  return (
    <header className="topbar" data-tauri-drag-region="deep">
      <nav className="source-nav" aria-label="音乐来源">
        {sources.map((source) => (
          <button
            className={`source-tab${activeSource === source.key ? " is-active" : ""}`}
            type="button"
            key={source.key}
            data-view={source.key}
            onClick={() => onSourceChange(source.key)}
            aria-current={activeSource === source.key ? "page" : undefined}
          >
            <Icon name={source.icon} />
            {source.label}
          </button>
        ))}
      </nav>

      <div className="top-tools">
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
