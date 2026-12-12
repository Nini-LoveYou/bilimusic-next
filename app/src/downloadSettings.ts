// v1.1 ｜ 2026-12-06 ｜ 下载设置：目录与文件名规则

import { invoke } from "@tauri-apps/api/core";

export type DownloadFileNameRule = "artist-title" | "title-artist" | "title";

export interface DownloadSettings {
  directory: string;
  defaultDirectory: string;
  isCustom: boolean;
  fileNameRule: DownloadFileNameRule;
  deleteLocalFileOnRemove: boolean;
}

export const DOWNLOAD_FILE_NAME_RULE_OPTIONS: Array<{
  value: DownloadFileNameRule;
  label: string;
  example: string;
}> = [
  { value: "artist-title", label: "歌手 - 歌曲名", example: "周杰伦-夜曲" },
  { value: "title-artist", label: "歌曲名 - 歌手", example: "夜曲-周杰伦" },
  { value: "title", label: "仅歌曲名", example: "夜曲" },
];

export function getDownloadSettings() {
  return invoke<DownloadSettings>("get_download_settings");
}

export function setDownloadDirectory(path: string) {
  return invoke<DownloadSettings>("set_download_directory", { path });
}

export function setDownloadFileNameRule(rule: DownloadFileNameRule) {
  return invoke<DownloadSettings>("set_download_file_name_rule", { rule });
}

export function setDownloadDeleteLocalFile(enabled: boolean) {
  return invoke<DownloadSettings>("set_download_delete_local_file", { enabled });
}
