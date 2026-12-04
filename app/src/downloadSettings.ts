import { invoke } from "@tauri-apps/api/core";

export interface DownloadSettings {
  directory: string;
  defaultDirectory: string;
  isCustom: boolean;
}

export function getDownloadSettings() {
  return invoke<DownloadSettings>("get_download_settings");
}

export function setDownloadDirectory(path: string) {
  return invoke<DownloadSettings>("set_download_directory", { path });
}
