import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import "./App.css";
import { AccountPanel } from "./components/AccountPanel";
import { BilibiliView } from "./components/BilibiliView";
import { ClipboardVideoDialog } from "./components/ClipboardVideoDialog";
import { DownloadsView } from "./components/DownloadsView";
import { DownloadCompleteToast } from "./components/DownloadCompleteToast";
import { FavoritesView } from "./components/FavoritesView";
import { HomeView } from "./components/HomeView";
import { HistoryView } from "./components/HistoryView";
import { IconSprite } from "./components/Icon";
import { LocalImportView } from "./components/LocalImportView";
import { LocalDropOverlay } from "./components/LocalDropOverlay";
import { LyricsDrawer } from "./components/LyricsDrawer";
import { NowPlayingView } from "./components/NowPlayingView";
import { PLAY_MODE_LABELS, Player } from "./components/Player";
import { PlaylistPickerDialog } from "./components/PlaylistPickerDialog";
import { PlaylistsView } from "./components/PlaylistsView";
import { QueueDrawer } from "./components/QueueDrawer";
import { SettingsView } from "./components/SettingsView";
import { SideRail } from "./components/SideRail";
import { SongContextMenuProvider } from "./components/SongContextMenu";
import { Topbar } from "./components/Topbar";
import { UpdateBanner } from "./components/UpdateBanner";
import { WindowResizeHandles } from "./components/WindowResizeHandles";
import { checkForUpdate, type AvailableUpdate } from "./autoUpdate";
import { reportErrorOnce } from "./errorReporting";
import { useDownloadStore } from "./downloadStore";
import { ensureDownloadProgressSync } from "./downloadProgressSync";
import { ensureDesktopLyricsBridge } from "./desktopLyricsBridge";
import { useGreeting } from "./greeting";
import { ensureIslandBridge } from "./islandBridge";
import { IslandLyricsFeed } from "./islandLyrics";
import { importDroppedLocalPaths } from "./localLibrary";
import { useLocalImportStore } from "./localImportStore";
import { usePlayerStore, type PlayerTrack } from "./playerStore";
import { LIKED_PLAYLIST_ID, usePlaylistStore } from "./playlistStore";
import {
  bindingToGlobalHotkey,
  readShortcutBindings,
  resolvePlaybackShortcut,
  SEEK_LARGE_STEP_SECONDS,
  SEEK_STEP_SECONDS,
  SHORTCUT_MAP,
  soloModifierBindingFromEvent,
  subscribeShortcutBindingsChange,
  VOLUME_STEP,
  type ShortcutBindings,
} from "./shortcuts";
import { applyTheme, readStoredTheme, subscribeThemeChange } from "./theme";
import type { BiliAccount, GlobalSearchRequest, Theme, ViewKey } from "./types";
import { useClipboardVideoPrompt } from "./useClipboardVideoPrompt";
import { useHeldValue, useHoldForExit } from "./useExitMotion";

const MODAL_OVERLAYS =
  ".account-modal-backdrop, .playlist-modal-backdrop, .clipboard-video-backdrop, .song-context-backdrop, .lyrics-chooser-backdrop";

function isTextEntryTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === "TEXTAREA") return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return [
    "text",
    "search",
    "url",
    "email",
    "password",
    "tel",
    "number",
  ].includes(target.type);
}

function App() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [shortcutBindings, setShortcutBindings] =
    useState<ShortcutBindings>(readShortcutBindings);
  const [activeView, setActiveView] = useState<ViewKey>("home");
  const [homeGreetingRefreshKey, setHomeGreetingRefreshKey] = useState(0);
  const { greeting, subtitle } = useGreeting(homeGreetingRefreshKey);
  // B站页自带搜索框，顶栏那个要收起来，别一屏两个。
  const bilibiliPageActive = activeView === "bilibili";
  const [bilibiliSearch, setBilibiliSearch] = useState<GlobalSearchRequest>({
    query: "",
    requestId: 0,
  });
  const [toast, setToast] = useState("");
  const [dropOverlay, setDropOverlay] = useState<"idle" | "dragging" | "reading">("idle");
  const [account, setAccount] = useState<BiliAccount | null>(null);
  const [accountPanelOpen, setAccountPanelOpen] = useState(false);
  const [playlistPickerTracks, setPlaylistPickerTracks] = useState<PlayerTrack[] | null>(null);
  const [playlistPickerBilibiliVideo, setPlaylistPickerBilibiliVideo] = useState<{
    bvid: string;
    title: string;
  } | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [playlistRailRequest, setPlaylistRailRequest] = useState(0);
  const [playlistFocusId, setPlaylistFocusId] = useState<string | null>(null);
  const [playlistFocusFromHome, setPlaylistFocusFromHome] = useState(false);
  const [favoritesRailRequest, setFavoritesRailRequest] = useState(0);
  const [favoriteImportPlaylistId, setFavoriteImportPlaylistId] = useState<string | null>(null);
  const [startupUpdate, setStartupUpdate] = useState<AvailableUpdate | null>(null);
  const [pendingUpdateLaunch, setPendingUpdateLaunch] =
    useState<AvailableUpdate | null>(null);
  const toastTimer = useRef<number | null>(null);
  const localDropBusy = useRef(false);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const playerError = usePlayerStore((state) => state.error);
  const clearPlayerError = usePlayerStore((state) => state.clearError);
  const refreshSessionCovers = usePlayerStore((state) => state.refreshSessionCovers);
  const playlists = usePlaylistStore((state) => state.playlists);
  const toggleTrackLike = usePlaylistStore((state) => state.toggleTrackLike);
  const likedPlaylist = playlists.find((playlist) => playlist.id === LIKED_PLAYLIST_ID);
  const liked = Boolean(
    currentTrack &&
      likedPlaylist?.tracks.some((track) => track.id === currentTrack.id),
  );
  const clipboardVideo = useClipboardVideoPrompt();
  // 选择器关闭时曲目会被清空，退场期间要靠这里留住内容。
  const shownPickerTracks = useHeldValue(playlistPickerTracks);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    ensureDownloadProgressSync();
    ensureIslandBridge();
    ensureDesktopLyricsBridge();
  }, []);

  useEffect(() => subscribeThemeChange(setTheme), []);
  useEffect(() => subscribeShortcutBindingsChange(setShortcutBindings), []);

  // 启动时静默检查一次新版本；有新版就在主面板顶部挂出跳转入口。
  const startupUpdateCheckedRef = useRef(false);
  useEffect(() => {
    if (startupUpdateCheckedRef.current) return;
    startupUpdateCheckedRef.current = true;
    void checkForUpdate()
      .then((update) => {
        if (update) setStartupUpdate(update);
      })
      .catch((error) => {
        reportErrorOnce("settings-auto-update-check", "settings-check-update", error);
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void invoke<BiliAccount>("get_bilibili_account")
      .then((nextAccount) => {
        if (!cancelled) setAccount(nextAccount);
      })
      .catch(() => {
        // The account area remains available for retrying from the login panel.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle("is-paused", !isPlaying);
    return () => document.body.classList.remove("is-paused");
  }, [isPlaying]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (active && (active.isContentEditable || ["INPUT", "TEXTAREA"].includes(active.tagName))) {
        return;
      }
      // B站页收起了顶栏搜索，这里要跟着当前页面找对那个输入框。
      const searchInput = document.querySelector<HTMLInputElement>(
        bilibiliPageActive ? "#bili-search" : "#global-search",
      );
      if (!searchInput) return;
      event.preventDefault();
      searchInput.focus();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [bilibiliPageActive]);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = window.setTimeout(() => setToast(""), 1800);
  }, []);

  useEffect(() => {
    let disposed = false;
    let stopListening: (() => void) | undefined;

    const importDrop = async (paths: string[]) => {
      if (localDropBusy.current) return;
      localDropBusy.current = true;
      setDropOverlay("reading");
      try {
        const imported = await importDroppedLocalPaths(paths);
        if (disposed) return;
        useLocalImportStore.getState().queueImport({ kind: "drop", ...imported });
        setActiveView("local");
      } catch (error) {
        if (disposed) return;
        showToast(
          error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "导入拖入的本地音乐失败。",
        );
      } finally {
        localDropBusy.current = false;
        if (!disposed) setDropOverlay("idle");
      }
    };

    void Promise.resolve()
      .then(() =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type === "enter" || event.payload.type === "over") {
            if (!localDropBusy.current) setDropOverlay("dragging");
          } else if (event.payload.type === "leave") {
            if (!localDropBusy.current) setDropOverlay("idle");
          } else if (event.payload.type === "drop") {
            void importDrop(event.payload.paths);
          }
        }),
      )
      .then((stop) => {
        if (disposed) stop();
        else stopListening = stop;
      })
      .catch(() => {
        // 非 Tauri 环境没有原生拖放事件，不影响普通页面行为。
      });

    return () => {
      disposed = true;
      localDropBusy.current = false;
      stopListening?.();
    };
  }, [showToast]);

  const closeAccountPanel = useCallback(() => setAccountPanelOpen(false), []);
  const closeQueueDrawer = useCallback(() => setQueueOpen(false), []);
  const openQueueDrawer = useCallback(() => {
    setLyricsOpen(false);
    setQueueOpen(true);
  }, []);
  const openLyrics = useCallback(() => {
    setQueueOpen(false);
    setLyricsOpen(true);
  }, []);
  const openNowPlaying = useCallback(() => {
    setQueueOpen(false);
    setLyricsOpen(false);
    setNowPlayingOpen(true);
  }, []);
  const closeNowPlaying = useCallback(() => setNowPlayingOpen(false), []);

  const toggleTheme = () => {
    const next = theme === "light" ? "dark" : "light";
    applyTheme(next);
    showToast(next === "dark" ? "已切换到黑色主题" : "已切换到白色主题");
  };

  // 侧栏页和顶栏导入来源共用一个导航键，任何时刻只有一处是当前页。
  const navigate = (view: ViewKey) => {
    // 只有从其他页切回首页时才换一句；已经在首页再点不刷新。
    if (view === "home" && activeView !== "home") {
      setHomeGreetingRefreshKey((current) => current + 1);
    }
    if (view === "playlists") {
      setPlaylistRailRequest((current) => current + 1);
      // 侧栏点进歌单默认回到列表；首页卡片会在 navigate 之后再把定位补上。
      setPlaylistFocusId(null);
      setPlaylistFocusFromHome(false);
    }
    // 已经在收藏夹里点时也让视图重挂载，从收藏夹详情退回列表。
    if (view === "favorites") {
      setFavoritesRailRequest((current) => current + 1);
      // 正常进入收藏夹不继承上一次的导入目标；空歌单跳转会随后补上。
      setFavoriteImportPlaylistId(null);
    }
    if (view === "downloads") {
      useDownloadStore.getState().clearCompletionBadge();
    }
    setActiveView(view);
  };

  const clearPendingUpdateLaunch = useCallback(
    () => setPendingUpdateLaunch(null),
    [],
  );

  // 顶部新版入口：跳到设置页，并让设置页里的更新弹窗直接打开这次发现的新版。
  const openUpdateFromBanner = () => {
    if (!startupUpdate) return;
    setPendingUpdateLaunch(startupUpdate);
    navigate("settings");
  };

  // 首页歌单卡：先走 navigate（它会把上一次的定位清空），再把要展开的歌单补上。
  const openPlaylistFromHome = (playlistId: string) => {
    navigate("playlists");
    setPlaylistFocusId(playlistId);
    setPlaylistFocusFromHome(true);
  };

  // 从首页进来的歌单详情，返回时回首页：清掉定位，下次从侧栏进歌单仍然是列表。
  const leavePlaylistToHome = () => {
    setPlaylistFocusFromHome(false);
    setPlaylistFocusId(null);
    navigate("home");
  };

  // 空歌单点「从 B站收藏夹导入」：先切页并清掉旧定位，再带上这次的目标歌单。
  const importPlaylistFromFavorites = (playlistId: string) => {
    navigate("favorites");
    setFavoriteImportPlaylistId(playlistId);
  };

  // 收藏夹导入完成后直接打开目标歌单详情；返回键回到「我的歌单」列表。
  const openImportedPlaylist = (playlistId: string) => {
    setFavoriteImportPlaylistId(null);
    navigate("playlists");
    setPlaylistFocusId(playlistId);
  };

  const toggleLike = useCallback(() => {
    if (!currentTrack) {
      showToast("请先播放一首音乐");
      return;
    }
    const nowLiked = toggleTrackLike(currentTrack);
    if (nowLiked) {
      showToast(
        likedPlaylist?.hidden
          ? "已加入我喜欢的音乐（当前已隐藏）"
          : "已加入我喜欢的音乐",
      );
      return;
    }
    showToast("已从我喜欢的音乐移除");
  }, [currentTrack, likedPlaylist, showToast, toggleTrackLike]);

  // 全局播放快捷键：输入框、下拉、滑杆和模态弹窗各自先用键，其余情况才接管。
  useEffect(() => {
    // 单独修饰键（如右 Alt）候选：期间按了任何其他键就作废，抬起不触发。
    let soloCandidate: string | null = null;
    // 一键收放：窗口在前台就收进灵动岛，隐藏/失焦就拉回来。
    const toggleWindow = () => {
      const command =
        document.hasFocus() && document.visibilityState === "visible"
          ? "island_enter"
          : "island_leave";
      void invoke(command).catch(() => {});
    };
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const soloBinding = soloModifierBindingFromEvent(event);
      if (soloBinding) {
        const action = resolvePlaybackShortcut(event, shortcutBindings);
        soloCandidate =
          action && SHORTCUT_MAP[action].windowAction ? action : null;
        if (soloCandidate) event.preventDefault();
        return;
      }
      soloCandidate = null;
      const action = resolvePlaybackShortcut(event, shortcutBindings);
      if (!action) {
        return;
      }
      const shortcut = SHORTCUT_MAP[action];
      if (shortcut.windowAction) {
        // 窗口动作不受输入框/弹窗拦截；单独修饰键等抬起再执行。
        if (event.repeat) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        toggleWindow();
        return;
      }
      if (isTextEntryTarget(event.target)) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        if (target.closest("select")) return;
        if (
          shortcut.sliderGuard &&
          target.closest("input[type='range'], [role='slider']")
        ) {
          return;
        }
      }
      if (document.querySelector(MODAL_OVERLAYS)) return;
      // 进度和音量允许按住连发，其余动作只在首次按下生效。
      if (event.repeat && !shortcut.continuous) {
        event.preventDefault();
        return;
      }

      const player = usePlayerStore.getState();
      switch (action) {
        case "play-pause": {
          if (player.queue.length === 0) return;
          event.preventDefault();
          void player.toggle();
          break;
        }
        case "seek-back":
        case "seek-forward":
        case "seek-back-large":
        case "seek-forward-large": {
          if (player.duration <= 0) return;
          event.preventDefault();
          const delta =
            action === "seek-back"
              ? -SEEK_STEP_SECONDS
              : action === "seek-forward"
                ? SEEK_STEP_SECONDS
                : action === "seek-back-large"
                  ? -SEEK_LARGE_STEP_SECONDS
                  : SEEK_LARGE_STEP_SECONDS;
          player.seek(player.currentTime + delta);
          break;
        }
        case "volume-up":
        case "volume-down": {
          event.preventDefault();
          const delta = action === "volume-up" ? VOLUME_STEP : -VOLUME_STEP;
          const nextVolume =
            Math.round(Math.min(1, Math.max(0, player.volume + delta)) * 100) / 100;
          if (nextVolume === player.volume && !player.muted) return;
          player.setVolume(nextVolume);
          showToast(nextVolume <= 0 ? "已静音" : `音量 ${Math.round(nextVolume * 100)}%`);
          break;
        }
        case "toggle-mute": {
          event.preventDefault();
          player.toggleMute();
          const after = usePlayerStore.getState();
          showToast(
            after.muted ? "已静音" : `已取消静音 · 音量 ${Math.round(after.volume * 100)}%`,
          );
          break;
        }
        case "like": {
          event.preventDefault();
          toggleLike();
          break;
        }
        case "next":
        case "previous": {
          event.preventDefault();
          if (player.queue.length === 0) {
            showToast("请先播放一首音乐");
            return;
          }
          if (action === "next") void player.next();
          else void player.previous();
          break;
        }
        case "cycle-play-mode": {
          event.preventDefault();
          const nextMode = player.cyclePlayMode();
          showToast(`已切换到${PLAY_MODE_LABELS[nextMode]}`);
          break;
        }
        case "toggle-queue": {
          event.preventDefault();
          if (queueOpen) closeQueueDrawer();
          else openQueueDrawer();
          break;
        }
        case "toggle-now-playing": {
          event.preventDefault();
          if (nowPlayingOpen) {
            closeNowPlaying();
            return;
          }
          if (player.queue.length === 0) {
            showToast("请先播放一首音乐");
            return;
          }
          openNowPlaying();
          break;
        }
      }
    };
    const handleKeyup = (event: KeyboardEvent) => {
      if (!soloModifierBindingFromEvent(event)) return;
      const action = resolvePlaybackShortcut(event, shortcutBindings);
      if (!action || action !== soloCandidate) return;
      soloCandidate = null;
      if (!SHORTCUT_MAP[action].windowAction) return;
      event.preventDefault();
      toggleWindow();
    };
    window.addEventListener("keydown", handleKeydown);
    window.addEventListener("keyup", handleKeyup);
    return () => {
      window.removeEventListener("keydown", handleKeydown);
      window.removeEventListener("keyup", handleKeyup);
    };
  }, [
    closeNowPlaying,
    closeQueueDrawer,
    nowPlayingOpen,
    openNowPlaying,
    openQueueDrawer,
    queueOpen,
    showToast,
    shortcutBindings,
    toggleLike,
  ]);

  // 窗口收放热键同步给 Rust：窗口隐藏后 WebView 收不到按键，靠系统热键兜底。
  useEffect(() => {
    void invoke("set_restore_hotkey", {
      hotkey: bindingToGlobalHotkey(shortcutBindings["toggle-window"]),
    }).catch(() => {});
  }, [shortcutBindings]);

  const searchBilibili = (query: string) => {
    const nextQuery = query.trim();
    if (!nextQuery) return;
    setBilibiliSearch((current) => ({
      query: nextQuery,
      requestId: current.requestId + 1,
    }));
    setActiveView("bilibili");
  };

  useEffect(() => {
    if (!playerError) return;
    showToast(playerError);
    clearPlayerError();
  }, [playerError, clearPlayerError]);

  useEffect(() => {
    void refreshSessionCovers();
  }, [refreshSessionCovers]);

  // 切页时旧视图多留一帧淡出，再让新视图走自己的进场动画。
  const { held: shownViewKey, exiting: viewExiting } = useHoldForExit(activeView);

  const renderView = (key: ViewKey) => {
    switch (key) {
      case "playlists":
        return (
          <PlaylistsView
            key={playlistRailRequest}
            initialPlaylistId={playlistFocusId}
            onBackToHome={playlistFocusFromHome ? leavePlaylistToHome : undefined}
            onNotify={showToast}
            onImportFromFavorites={importPlaylistFromFavorites}
          />
        );
      case "favorites":
        return (
          <FavoritesView
            key={favoritesRailRequest}
            account={account}
            onOpenAccount={() => setAccountPanelOpen(true)}
            onNotify={showToast}
            importPlaylistId={favoriteImportPlaylistId}
            onClearImportTarget={() => setFavoriteImportPlaylistId(null)}
            onImportedToPlaylist={openImportedPlaylist}
          />
        );
      case "history":
        return <HistoryView onNotify={showToast} />;
      case "downloads":
        return <DownloadsView onNotify={showToast} />;
      case "settings":
        return (
          <SettingsView
            onNotify={showToast}
            launchUpdate={pendingUpdateLaunch}
            onLaunchUpdateConsumed={clearPendingUpdateLaunch}
          />
        );
      case "bilibili":
        return (
          <BilibiliView
            searchRequest={bilibiliSearch}
            account={account}
            onNotify={showToast}
            onOpenAccount={() => setAccountPanelOpen(true)}
          />
        );
      case "local":
        return <LocalImportView onNotify={showToast} />;
      default:
        return (
          <HomeView
            account={account}
            liked={liked}
            greeting={greeting}
            subtitle={subtitle}
            onNotify={showToast}
            onLikeToggle={toggleLike}
            onAddToPlaylist={() => {
              if (!currentTrack) return;
              setPlaylistPickerBilibiliVideo(null);
              setPlaylistPickerTracks([currentTrack]);
            }}
            onOpenLocal={() => navigate("local")}
            onOpenQueue={openQueueDrawer}
            onOpenPlaylists={() => navigate("playlists")}
            onOpenPlaylist={openPlaylistFromHome}
          />
        );
    }
  };

  return (
    <SongContextMenuProvider
      onNotify={showToast}
      account={account}
      onOpenAccount={() => setAccountPanelOpen(true)}
    >
      <IconSprite />
      <IslandLyricsFeed />
      <div className="app-window">
        <Topbar
          activeView={activeView}
          theme={theme}
          onViewChange={navigate}
          onSearch={searchBilibili}
          searchCollapsed={bilibiliPageActive}
          onThemeToggle={toggleTheme}
          account={account}
          onAccountClick={() => setAccountPanelOpen(true)}
        />

        <main className="workspace">
          <SideRail activeView={activeView} onSelect={navigate} />
          <section
            className={`main-panel${viewExiting ? " is-view-exiting" : ""}`}
            data-active-panel={shownViewKey}
            aria-live="polite"
          >
            {startupUpdate && activeView !== "settings" ? (
              <UpdateBanner
                update={startupUpdate}
                onClick={openUpdateFromBanner}
              />
            ) : null}
            <div className="main-panel-viewport">
              {renderView(shownViewKey)}
            </div>
          </section>
        </main>

        <Player
          liked={liked}
          onLikeToggle={toggleLike}
          onNotify={showToast}
          onAddToPlaylist={() => {
            if (!currentTrack) return;
            setPlaylistPickerBilibiliVideo(null);
            setPlaylistPickerTracks([currentTrack]);
          }}
          onOpenQueue={openQueueDrawer}
          onOpenLyrics={openLyrics}
          onOpenNowPlaying={openNowPlaying}
        />
        <DownloadCompleteToast
          onOpenDownloads={() => navigate("downloads")}
          onNotify={showToast}
        />
        <LocalDropOverlay state={dropOverlay} />
        <WindowResizeHandles />
      </div>

      <AccountPanel
        open={accountPanelOpen}
        account={account}
        onClose={closeAccountPanel}
        onAccountChange={setAccount}
        onNotify={showToast}
      />

      <PlaylistPickerDialog
        open={Boolean(playlistPickerTracks)}
        tracks={shownPickerTracks ?? []}
        bilibiliVideo={playlistPickerBilibiliVideo}
        account={account}
        onOpenAccount={() => setAccountPanelOpen(true)}
        onClose={() => setPlaylistPickerTracks(null)}
        onNotify={showToast}
      />

      <QueueDrawer open={queueOpen} onClose={closeQueueDrawer} />

      <LyricsDrawer open={lyricsOpen} onClose={() => setLyricsOpen(false)} />

      <NowPlayingView
        open={nowPlayingOpen}
        liked={liked}
        onClose={closeNowPlaying}
        onLikeToggle={toggleLike}
        onNotify={showToast}
        onOpenQueue={openQueueDrawer}
      />

      <ClipboardVideoDialog
        open={clipboardVideo.open}
        loading={clipboardVideo.loading}
        error={clipboardVideo.error}
        video={clipboardVideo.video}
        defaultPage={clipboardVideo.page}
        onClose={clipboardVideo.close}
        onRetry={clipboardVideo.retry}
        onAddToPlaylist={(track, videoSource) => {
          clipboardVideo.close();
          setPlaylistPickerBilibiliVideo(videoSource);
          setPlaylistPickerTracks([track]);
        }}
        onNotify={showToast}
      />

      <div className={`toast${toast ? " is-visible" : ""}`} role="status" aria-live="polite">
        {toast}
      </div>
    </SongContextMenuProvider>
  );
}

export default App;
