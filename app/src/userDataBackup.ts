// v1.0 ｜ 2026-12-18 ｜ 用户数据 JSON 备份：歌单/历史/设置导出脱敏、校验、导入应用

import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { applyAccentHue, clampAccentHue, readStoredAccentHue } from "./accentTheme";
import {
  readClipboardWatchEnabled,
  writeClipboardWatchEnabled,
} from "./clipboardPreferences";
import {
  DOWNLOAD_FILE_NAME_RULE_OPTIONS,
  type DownloadFileNameRule,
} from "./downloadSettings";
import { useHistoryStore, type HistoryEntry } from "./historyStore";
import { readIslandSide, writeIslandSide, type IslandSide } from "./islandPreferences";
import { useLocalMusicStore } from "./localLibraryStore";
import {
  qualityChoices,
  readPreferredQualityId,
  writePreferredQualityId,
} from "./playbackPreferences";
import {
  usePlaylistStore,
  type MusicPlaylist,
  type PlaylistTrack,
} from "./playlistStore";
import {
  normalizeShortcutBindings,
  readShortcutBindings,
  writeShortcutBindings,
  type ShortcutBindings,
} from "./shortcuts";
import { applyTheme, readStoredTheme } from "./theme";
import {
  applyFontScale,
  fontScaleChoices,
  readStoredFontScale,
  type FontScaleId,
} from "./typography";
import type { Theme } from "./types";

export const USER_DATA_APP = "BiliMusic Next";
export const USER_DATA_KIND = "user-data";
export const USER_DATA_SCHEMA_VERSION = 1;
export const MAX_USER_DATA_BYTES = 16 * 1024 * 1024;

const BACKUP_FILTERS = [{ name: "BiliMusic 数据备份", extensions: ["json"] }];

export interface UserDataBackupSettings {
  theme?: Theme;
  fontScale?: FontScaleId;
  accentHue?: number;
  qualityId?: number;
  clipboardWatch?: boolean;
  islandSide?: IslandSide;
  shortcuts?: ShortcutBindings;
  downloadFileNameRule?: DownloadFileNameRule;
  downloadDeleteLocalFileOnRemove?: boolean;
}

export interface UserDataBackup {
  app: typeof USER_DATA_APP;
  kind: typeof USER_DATA_KIND;
  schemaVersion: number;
  exportedAt: string;
  playlists: MusicPlaylist[];
  history: HistoryEntry[];
  settings: UserDataBackupSettings;
}

export interface UserDataBackupSummary {
  playlists: number;
  tracks: number;
  historyEntries: number;
  settings: number;
  exportedAt: string;
}

export interface UserDataImportResult {
  /** 备份文件里的歌单数量（导入后应用会自行补回缺失的「我喜欢的音乐」）。 */
  playlists: number;
  tracks: number;
  historyEntries: number;
  /** 因当前本地曲库找不到对应文件而被跳过的本地曲目数（含历史里的）。 */
  skippedLocalTracks: number;
  settingsApplied: number;
  settingsFailed: number;
  autoBackupPath: string;
}

export class UserDataBackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserDataBackupError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function utf8Length(text: string) {
  return new TextEncoder().encode(text).length;
}

/** 只保留可跨设备使用的封面地址：远程 https 或歌单自定义裁剪后的 data URL。 */
function portableCoverUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.startsWith("https://") || value.startsWith("data:image/")
    ? value
    : null;
}

function isDownloadFileNameRule(value: unknown): value is DownloadFileNameRule {
  return DOWNLOAD_FILE_NAME_RULE_OPTIONS.some((option) => option.value === value);
}

function sanitizeTrack(track: PlaylistTrack): PlaylistTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album ?? null,
    coverUrl: portableCoverUrl(track.coverUrl),
    sourceCoverUrl: portableCoverUrl(track.sourceCoverUrl),
    durationSeconds:
      isFiniteNumber(track.durationSeconds) && track.durationSeconds >= 0
        ? track.durationSeconds
        : 0,
    source: track.source === "local" ? "local" : "bilibili",
    // 本机路径一律不导出；loopback 封面地址也不导出，避免换机后失效。
    localPath: null,
    bilibili: track.bilibili
      ? { bvid: track.bilibili.bvid, cid: track.bilibili.cid }
      : null,
  };
}

function sanitizePlaylist(playlist: MusicPlaylist): MusicPlaylist {
  return {
    id: playlist.id,
    title: playlist.title,
    description: playlist.description ?? "",
    coverUrl: portableCoverUrl(playlist.coverUrl),
    tracks: playlist.tracks.map(sanitizeTrack),
    playCount: isFiniteNumber(playlist.playCount) ? playlist.playCount : 0,
    createdAt: playlist.createdAt,
    updatedAt: playlist.updatedAt,
    hidden: playlist.hidden === true,
  };
}

function sanitizeHistoryEntry(entry: HistoryEntry): HistoryEntry {
  return {
    id: entry.id,
    playedAt: entry.playedAt,
    track: sanitizeTrack(entry.track),
  };
}

async function collectBackupSettings(): Promise<UserDataBackupSettings> {
  const settings: UserDataBackupSettings = {
    theme: readStoredTheme(),
    fontScale: readStoredFontScale(),
    accentHue: readStoredAccentHue(),
    qualityId: readPreferredQualityId(),
    clipboardWatch: readClipboardWatchEnabled(),
    islandSide: readIslandSide(),
    shortcuts: readShortcutBindings(),
  };
  try {
    const download = await invoke<{
      fileNameRule?: unknown;
      deleteLocalFileOnRemove?: unknown;
    }>("get_download_settings");
    if (isDownloadFileNameRule(download?.fileNameRule)) {
      settings.downloadFileNameRule = download.fileNameRule;
    }
    if (typeof download?.deleteLocalFileOnRemove === "boolean") {
      settings.downloadDeleteLocalFileOnRemove = download.deleteLocalFileOnRemove;
    }
  } catch (error) {
    // 下载设置读取失败不阻断其余数据导出。
    console.warn("[BiliMusic] 读取下载设置失败，备份将不包含下载规则", error);
  }
  return settings;
}

export async function buildUserDataBackup(): Promise<UserDataBackup> {
  return {
    app: USER_DATA_APP,
    kind: USER_DATA_KIND,
    schemaVersion: USER_DATA_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    playlists: usePlaylistStore.getState().playlists.map(sanitizePlaylist),
    history: useHistoryStore.getState().entries.map(sanitizeHistoryEntry),
    settings: await collectBackupSettings(),
  };
}

export function serializeUserDataBackup(backup: UserDataBackup) {
  return JSON.stringify(backup, null, 2);
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

export function defaultUserDataBackupFileName(now = new Date()) {
  return `bilimusic-backup-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(
    now.getDate(),
  )}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}.json`;
}

/** 选择保存位置并写出备份；用户取消返回 null。 */
export async function exportUserDataBackupToFile(): Promise<string | null> {
  const backup = await buildUserDataBackup();
  const text = serializeUserDataBackup(backup);
  if (utf8Length(text) > MAX_USER_DATA_BYTES) {
    throw new UserDataBackupError("备份内容超过 16 MB，无法导出。");
  }
  const chosen = await saveDialog({
    title: "导出数据备份",
    defaultPath: defaultUserDataBackupFileName(),
    filters: BACKUP_FILTERS,
  });
  if (!chosen) return null;
  const path = chosen.toLowerCase().endsWith(".json") ? chosen : `${chosen}.json`;
  return invoke<string>("write_user_data_file", { path, contents: text });
}

/** 选择备份文件并校验；用户取消返回 null，格式错误抛出带原因的错误。 */
export async function readUserDataBackupFromFile(): Promise<UserDataBackup | null> {
  const selected = await openDialog({
    title: "导入数据备份",
    multiple: false,
    directory: false,
    filters: BACKUP_FILTERS,
  });
  if (!selected || Array.isArray(selected)) return null;
  const text = await invoke<string>("read_user_data_file", { path: selected });
  return parseUserDataBackup(text);
}

function parseTrack(raw: unknown, location: string): PlaylistTrack {
  if (!isRecord(raw)) {
    throw new UserDataBackupError(`${location}格式不正确。`);
  }
  if (
    !isNonEmptyString(raw.id) ||
    typeof raw.title !== "string" ||
    typeof raw.artist !== "string"
  ) {
    throw new UserDataBackupError(`${location}缺少标识、标题或歌手信息。`);
  }
  const source = raw.source;
  if (source !== "local" && source !== "bilibili") {
    throw new UserDataBackupError(`${location}的来源无法识别。`);
  }
  let bilibili: { bvid: string; cid: number } | null = null;
  if (
    isRecord(raw.bilibili) &&
    isNonEmptyString(raw.bilibili.bvid) &&
    isFiniteNumber(raw.bilibili.cid)
  ) {
    bilibili = { bvid: raw.bilibili.bvid, cid: raw.bilibili.cid };
  }
  if (!bilibili && source === "bilibili") {
    // 兼容只写了 id 的旧结构：bilibili:<bvid>:<cid>。
    const match = /^bilibili:([^:]+):(\d+)$/.exec(raw.id);
    if (match) bilibili = { bvid: match[1], cid: Number(match[2]) };
  }
  if (source === "bilibili" && !bilibili) {
    throw new UserDataBackupError(`${location}缺少 B站曲目信息。`);
  }
  return {
    id: raw.id,
    title: raw.title,
    artist: raw.artist,
    album: typeof raw.album === "string" ? raw.album : null,
    coverUrl: portableCoverUrl(raw.coverUrl),
    sourceCoverUrl: portableCoverUrl(raw.sourceCoverUrl),
    durationSeconds:
      isFiniteNumber(raw.durationSeconds) && raw.durationSeconds >= 0
        ? raw.durationSeconds
        : 0,
    source,
    // 不信任备份中携带的本机路径，统一留空后从当前本地曲库回绑。
    localPath: null,
    bilibili: source === "bilibili" ? bilibili : null,
  };
}

function parsePlaylist(raw: unknown, index: number): MusicPlaylist {
  const label = `第 ${index + 1} 个歌单`;
  if (!isRecord(raw)) {
    throw new UserDataBackupError(`${label}格式不正确。`);
  }
  if (!isNonEmptyString(raw.id) || typeof raw.title !== "string") {
    throw new UserDataBackupError(`${label}缺少标识或名称。`);
  }
  if (!Array.isArray(raw.tracks)) {
    throw new UserDataBackupError(`${label}缺少曲目列表。`);
  }
  const now = Date.now();
  const tracks = raw.tracks.map((item, trackIndex) =>
    parseTrack(item, `${label}的第 ${trackIndex + 1} 首曲目`),
  );
  return {
    id: raw.id,
    title: raw.title,
    description: typeof raw.description === "string" ? raw.description : "",
    coverUrl: portableCoverUrl(raw.coverUrl),
    tracks,
    playCount:
      isFiniteNumber(raw.playCount) && raw.playCount >= 0 ? raw.playCount : 0,
    createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : now,
    updatedAt: isFiniteNumber(raw.updatedAt) ? raw.updatedAt : now,
    hidden: raw.hidden === true,
  };
}

function parseHistoryEntry(raw: unknown, index: number): HistoryEntry {
  const label = `第 ${index + 1} 条播放历史`;
  if (!isRecord(raw)) {
    throw new UserDataBackupError(`${label}格式不正确。`);
  }
  if (!isNonEmptyString(raw.id) || !isFiniteNumber(raw.playedAt)) {
    throw new UserDataBackupError(`${label}缺少标识或播放时间。`);
  }
  return {
    id: raw.id,
    playedAt: raw.playedAt,
    track: parseTrack(raw.track, `${label}的曲目`),
  };
}

function parseSettings(raw: Record<string, unknown>): UserDataBackupSettings {
  const settings: UserDataBackupSettings = {};
  const theme = raw.theme;
  if (theme === "light" || theme === "dark") settings.theme = theme;
  const fontScale = raw.fontScale;
  if (
    typeof fontScale === "string" &&
    fontScaleChoices.some((choice) => choice.id === fontScale)
  ) {
    settings.fontScale = fontScale as FontScaleId;
  }
  if (isFiniteNumber(raw.accentHue)) {
    settings.accentHue = clampAccentHue(raw.accentHue);
  }
  const qualityId = raw.qualityId;
  if (
    typeof qualityId === "number" &&
    qualityChoices.some((choice) => choice.id === qualityId)
  ) {
    settings.qualityId = qualityId;
  }
  if (typeof raw.clipboardWatch === "boolean") {
    settings.clipboardWatch = raw.clipboardWatch;
  }
  if (raw.islandSide === "left" || raw.islandSide === "right") {
    settings.islandSide = raw.islandSide;
  }
  if (isRecord(raw.shortcuts)) {
    settings.shortcuts = normalizeShortcutBindings(raw.shortcuts);
  }
  if (isDownloadFileNameRule(raw.downloadFileNameRule)) {
    settings.downloadFileNameRule = raw.downloadFileNameRule;
  }
  if (typeof raw.downloadDeleteLocalFileOnRemove === "boolean") {
    settings.downloadDeleteLocalFileOnRemove = raw.downloadDeleteLocalFileOnRemove;
  }
  return settings;
}

/** 解析并校验整包数据；任何歌单/历史条目格式错误都会整包拒绝，不做半截导入。 */
export function parseUserDataBackup(text: string): UserDataBackup {
  if (utf8Length(text) > MAX_USER_DATA_BYTES) {
    throw new UserDataBackupError("备份文件超过 16 MB，无法导入。");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new UserDataBackupError("备份文件不是有效的 JSON。");
  }
  if (
    !isRecord(raw) ||
    raw.app !== USER_DATA_APP ||
    raw.kind !== USER_DATA_KIND
  ) {
    throw new UserDataBackupError("这不是 BiliMusic Next 的数据备份文件。");
  }
  const version = raw.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new UserDataBackupError("备份文件版本无效。");
  }
  if (version > USER_DATA_SCHEMA_VERSION) {
    throw new UserDataBackupError("备份文件来自更新版本的应用，请先更新后再导入。");
  }
  if (!Array.isArray(raw.playlists)) {
    throw new UserDataBackupError("备份文件缺少歌单数据。");
  }
  if (!Array.isArray(raw.history)) {
    throw new UserDataBackupError("备份文件缺少播放历史数据。");
  }
  if (!isRecord(raw.settings)) {
    throw new UserDataBackupError("备份文件缺少设置数据。");
  }

  const playlists = raw.playlists.map((item, index) => parsePlaylist(item, index));
  const seenPlaylistIds = new Set<string>();
  for (const playlist of playlists) {
    if (seenPlaylistIds.has(playlist.id)) {
      throw new UserDataBackupError("备份文件中存在重复的歌单标识。");
    }
    seenPlaylistIds.add(playlist.id);
  }
  const history = raw.history.map((item, index) => parseHistoryEntry(item, index));
  return {
    app: USER_DATA_APP,
    kind: USER_DATA_KIND,
    schemaVersion: USER_DATA_SCHEMA_VERSION,
    exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : "",
    playlists,
    history,
    settings: parseSettings(raw.settings),
  };
}

export function countBackupSettings(settings: UserDataBackupSettings) {
  return Object.values(settings).filter((value) => value !== undefined).length;
}

export function summarizeUserDataBackup(
  backup: UserDataBackup,
): UserDataBackupSummary {
  return {
    playlists: backup.playlists.length,
    tracks: backup.playlists.reduce(
      (total, playlist) => total + playlist.tracks.length,
      0,
    ),
    historyEntries: backup.history.length,
    settings: countBackupSettings(backup.settings),
    exportedAt: backup.exportedAt,
  };
}

interface LocalLibraryIndex {
  byId: Map<string, PlaylistTrack>;
  byFingerprint: Map<string, PlaylistTrack | null>;
}

function localTrackKey(track: PlaylistTrack) {
  return [
    track.title.trim().toLowerCase(),
    track.artist.trim().toLowerCase(),
    (track.album ?? "").trim().toLowerCase(),
    String(Math.round(track.durationSeconds)),
  ].join("\u0000");
}

function buildLocalLibraryIndex(): LocalLibraryIndex {
  const byId = new Map<string, PlaylistTrack>();
  const byFingerprint = new Map<string, PlaylistTrack | null>();
  for (const folder of useLocalMusicStore.getState().folders) {
    for (const track of folder.tracks) {
      if (track.source !== "local" || !track.localPath) continue;
      if (!byId.has(track.id)) byId.set(track.id, track);
      const key = localTrackKey(track);
      const existing = byFingerprint.get(key);
      if (existing === undefined) {
        byFingerprint.set(key, track);
      } else if (existing && existing.id !== track.id) {
        // 多首不同曲目元数据完全相同，无法确定是哪一首，宁可不恢复。
        byFingerprint.set(key, null);
      }
    }
  }
  return { byId, byFingerprint };
}

function rebindLocalTrack(
  track: PlaylistTrack,
  index: LocalLibraryIndex,
): PlaylistTrack | null {
  if (track.source !== "local") return track;
  let match = index.byId.get(track.id);
  if (!match) {
    const candidate = index.byFingerprint.get(localTrackKey(track));
    if (candidate) match = candidate;
  }
  if (!match?.localPath) return null;
  return {
    ...track,
    localPath: match.localPath,
    // 封面地址是本次会话的 loopback 代理或旧缓存，留给播放时重新解析。
    coverUrl: null,
    sourceCoverUrl: null,
  };
}

async function applyBackupSettings(settings: UserDataBackupSettings) {
  let applied = 0;
  let failed = 0;
  const attempt = (apply: () => boolean | void) => {
    try {
      if (apply() === false) {
        failed += 1;
      } else {
        applied += 1;
      }
    } catch (error) {
      console.warn("[BiliMusic] 导入设置项失败", error);
      failed += 1;
    }
  };

  if (settings.theme !== undefined) {
    const theme = settings.theme;
    attempt(() => {
      applyTheme(theme);
    });
  }
  if (settings.fontScale !== undefined) {
    const fontScale = settings.fontScale;
    attempt(() => applyFontScale(fontScale));
  }
  if (settings.accentHue !== undefined) {
    const accentHue = settings.accentHue;
    attempt(() => applyAccentHue(accentHue));
  }
  if (settings.qualityId !== undefined) {
    const qualityId = settings.qualityId;
    attempt(() => writePreferredQualityId(qualityId));
  }
  if (settings.clipboardWatch !== undefined) {
    const enabled = settings.clipboardWatch;
    attempt(() => writeClipboardWatchEnabled(enabled));
  }
  if (settings.islandSide !== undefined) {
    const side = settings.islandSide;
    attempt(() => writeIslandSide(side));
  }
  if (settings.shortcuts !== undefined) {
    const shortcuts = settings.shortcuts;
    attempt(() => writeShortcutBindings(shortcuts));
  }
  if (settings.downloadFileNameRule !== undefined) {
    try {
      await invoke("set_download_file_name_rule", {
        rule: settings.downloadFileNameRule,
      });
      applied += 1;
    } catch (error) {
      console.warn("[BiliMusic] 导入下载文件名规则失败", error);
      failed += 1;
    }
  }
  if (settings.downloadDeleteLocalFileOnRemove !== undefined) {
    try {
      await invoke("set_download_delete_local_file", {
        enabled: settings.downloadDeleteLocalFileOnRemove,
      });
      applied += 1;
    } catch (error) {
      console.warn("[BiliMusic] 导入下载删除选项失败", error);
      failed += 1;
    }
  }
  return { applied, failed };
}

/**
 * 覆盖导入：先把当前数据自动备份到数据目录，再写入歌单、历史与白名单设置。
 * 本地曲目只回绑当前本地曲库里能找到的文件（先按 id，再按唯一元数据匹配）。
 */
export async function applyUserDataBackup(
  backup: UserDataBackup,
): Promise<UserDataImportResult> {
  const current = await buildUserDataBackup();
  const autoBackupPath = await invoke<string>("write_user_data_auto_backup", {
    contents: serializeUserDataBackup(current),
  });

  const localIndex = buildLocalLibraryIndex();
  let skippedLocalTracks = 0;
  const playlists = backup.playlists.map((playlist) => ({
    ...playlist,
    tracks: playlist.tracks.flatMap((track) => {
      const restored = rebindLocalTrack(track, localIndex);
      if (!restored) {
        skippedLocalTracks += 1;
        return [];
      }
      return [restored];
    }),
  }));
  const history: HistoryEntry[] = [];
  for (const entry of backup.history) {
    const restored = rebindLocalTrack(entry.track, localIndex);
    if (!restored) {
      skippedLocalTracks += 1;
      continue;
    }
    history.push({ ...entry, track: restored });
  }

  usePlaylistStore.getState().replacePlaylists(playlists);
  useHistoryStore.getState().replaceEntries(history);
  const settingsOutcome = await applyBackupSettings(backup.settings);

  return {
    playlists: playlists.length,
    tracks: playlists.reduce(
      (total, playlist) => total + playlist.tracks.length,
      0,
    ),
    historyEntries: history.length,
    skippedLocalTracks,
    settingsApplied: settingsOutcome.applied,
    settingsFailed: settingsOutcome.failed,
    autoBackupPath,
  };
}
