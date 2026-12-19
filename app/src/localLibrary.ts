import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { PlayerTrack } from "./playerStore";

export interface LocalTrackResponse {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  durationSeconds: number;
  streamUrl: string;
  path: string;
  source: "local";
}

const audioExtensions = [
  "mp3",
  "flac",
  "m4a",
  "aac",
  "ogg",
  "opus",
  "wav",
  "aif",
  "aiff",
  "ape",
  "mpc",
  "wv",
];

function localTrackToPlayerTrack(track: LocalTrackResponse): PlayerTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album ?? null,
    coverUrl: track.coverUrl ?? null,
    streamUrl: track.streamUrl,
    durationSeconds: track.durationSeconds,
    localPath: track.path,
    source: track.source,
  };
}

export function parentFolderNameFromPath(path: string | null | undefined) {
  const parts = path
    ?.replace(/\\/g, "/")
    .split("/")
    .filter((part) => part.trim().length > 0);
  const parent = parts && parts.length > 1 ? parts[parts.length - 2] : "";
  return parent && !/^[a-z]:$/i.test(parent) ? parent : "本地音乐";
}

export async function pickLocalTracks(): Promise<PlayerTrack[]> {
  let selected: string | string[] | null;

  try {
    selected = await open({
      title: "选择音乐文件",
      multiple: true,
      directory: false,
      filters: [{ name: "音频文件", extensions: audioExtensions }],
    });
  } catch {
    throw new Error("文件选择器只在桌面客户端中可用。");
  }

  if (!selected) return [];
  const paths = Array.isArray(selected) ? selected : [selected];

  let tracks: LocalTrackResponse[];
  try {
    tracks = await invoke<LocalTrackResponse[]>("register_local_tracks", { paths });
  } catch (error) {
    throw new Error(typeof error === "string" ? error : "读取本地音频失败。");
  }

  if (tracks.length === 0) {
    throw new Error("没有找到可读取的音频文件。");
  }

  return tracks.map(localTrackToPlayerTrack);
}

export async function pickLocalFolder(): Promise<{
  name: string;
  tracks: PlayerTrack[];
}> {
  let selected: string | string[] | null;

  try {
    selected = await open({
      title: "选择音乐文件夹",
      multiple: false,
      directory: true,
    });
  } catch {
    throw new Error("文件夹选择器只在桌面客户端中可用。");
  }

  if (!selected) return { name: "", tracks: [] };
  const folderPath = Array.isArray(selected) ? selected[0] : selected;
  if (!folderPath) return { name: "", tracks: [] };

  let tracks: LocalTrackResponse[];
  try {
    tracks = await invoke<LocalTrackResponse[]>("register_local_folder", { folderPath });
  } catch (error) {
    throw new Error(typeof error === "string" ? error : "读取音乐文件夹失败。");
  }

  if (tracks.length === 0) {
    throw new Error("这个文件夹里没有可导入的音频文件。");
  }

  return {
    name: parentFolderNameFromPath(folderPath),
    tracks: tracks.map(localTrackToPlayerTrack),
  };
}

export async function importDroppedLocalPaths(paths: string[]) {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  if (uniquePaths.length === 0) {
    throw new Error("没有找到可导入的音频文件。");
  }

  let tracks: LocalTrackResponse[];
  try {
    tracks = await invoke<LocalTrackResponse[]>("register_dropped_local_paths", {
      paths: uniquePaths,
    });
  } catch (error) {
    throw new Error(typeof error === "string" ? error : "读取拖入的本地音乐失败。");
  }

  if (tracks.length === 0) {
    throw new Error("没有找到可导入的音频文件。");
  }

  const firstPath = uniquePaths[0].replace(/\\/g, "/").replace(/\/+$/, "");
  const firstName = firstPath.split("/").pop() ?? "";
  const firstExtension = firstName.includes(".")
    ? firstName.slice(firstName.lastIndexOf(".") + 1).toLowerCase()
    : "";
  const defaultTitle = audioExtensions.includes(firstExtension)
    ? parentFolderNameFromPath(firstPath)
    : firstName || "本地音乐";

  return {
    defaultTitle,
    tracks: tracks.map(localTrackToPlayerTrack),
  };
}

export async function resolveLocalTrackCovers(paths: string[]) {
  const uniquePaths = Array.from(new Set(paths.filter(Boolean)));
  const coversByPath: Record<string, string | null> = Object.fromEntries(
    uniquePaths.map((path) => [path, null]),
  );

  for (let index = 0; index < uniquePaths.length; index += 200) {
    const chunk = uniquePaths.slice(index, index + 200);
    const tracks = await invoke<LocalTrackResponse[]>("register_local_tracks", {
      paths: chunk,
    });
    for (const track of tracks) {
      coversByPath[track.path] = track.coverUrl ?? null;
    }
  }

  return coversByPath;
}

let sessionCoverRefresh: Promise<Record<string, string | null>> | null = null;

export function refreshSessionTrackCovers(paths: string[]) {
  sessionCoverRefresh ??= resolveLocalTrackCovers(paths);
  return sessionCoverRefresh;
}
