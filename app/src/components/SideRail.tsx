import { railItems } from "../data";
import { isPendingDownload, useDownloadStore } from "../downloadStore";
import type { RailKey, ViewKey } from "../types";
import { Icon } from "./Icon";

interface SideRailProps {
  activeView: ViewKey;
  onSelect: (rail: RailKey) => void;
}

export function SideRail({ activeView, onSelect }: SideRailProps) {
  const pendingDownloads = useDownloadStore(
    (state) => state.tasks.filter((task) => isPendingDownload(task.stage)).length,
  );
  const completedDownloads = useDownloadStore((state) => state.completionBadge);

  return (
    <aside className="side-rail" aria-label="播放器导航">
      {railItems.map((item) => {
        const isDownloadItem = item.key === "downloads";
        const badge =
          isDownloadItem && pendingDownloads > 0
            ? String(pendingDownloads)
            : isDownloadItem && completedDownloads
              ? "✓"
              : item.badge;
        const isCompleteBadge = isDownloadItem && pendingDownloads === 0 && completedDownloads;
        return (
          <button
            className={`rail-item${activeView === item.key ? " is-active" : ""}`}
            type="button"
            key={item.key}
            data-rail={item.label}
            title={item.label}
            aria-label={item.label}
            aria-pressed={activeView === item.key}
            onClick={() => onSelect(item.key)}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
            {badge ? (
              <span
                className={`badge${isCompleteBadge ? " is-complete" : ""}`}
                aria-label={
                  isCompleteBadge ? "全部下载已完成" : `${badge} 个下载任务`
                }
              >
                {badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </aside>
  );
}
