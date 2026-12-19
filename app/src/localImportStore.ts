import { create } from "zustand";
import type { PlayerTrack } from "./playerStore";

export interface PendingLocalImport {
  kind: "files" | "folder" | "drop";
  defaultTitle: string;
  tracks: PlayerTrack[];
}

interface LocalImportStore {
  pending: PendingLocalImport | null;
  queueImport: (pending: PendingLocalImport) => void;
  clearImport: () => void;
}

export const useLocalImportStore = create<LocalImportStore>((set) => ({
  pending: null,
  queueImport: (pending) => set({ pending }),
  clearImport: () => set({ pending: null }),
}));
