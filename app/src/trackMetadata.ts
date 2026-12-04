import { invoke } from "@tauri-apps/api/core";
import { useHistoryStore } from "./historyStore";
import { useLocalMusicStore } from "./localLibraryStore";
import { usePlayerStore, type PlayerTrack, type TrackMetadataPatch } from "./playerStore";
import { usePlaylistStore } from "./playlistStore";

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export async function saveTrackMetadata(track: PlayerTrack, patch: TrackMetadataPatch) {
  if (track.source === "local") {
    if (!track.localPath) {
      throw new Error("找不到这个本地音频文件的路径。");
    }
    try {
      await invoke("update_local_track_metadata", {
        path: track.localPath,
        title: patch.title,
        artist: patch.artist,
        album: patch.album,
      });
    } catch (error) {
      throw new Error(errorMessage(error, "写入本地音频标签失败。"));
    }
  }

  usePlayerStore.getState().updateTrackMetadata(track.id, patch);
  usePlaylistStore.getState().updateTrackMetadata(track.id, patch);
  useLocalMusicStore.getState().updateTrackMetadata(track.id, patch);
  useHistoryStore.getState().updateTrackMetadata(track.id, patch);
}
