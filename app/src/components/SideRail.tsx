import { railItems } from "../data";
import { isFinishedDownload, useDownloadStore } from "../downloadStore";
import type { RailKey } from "../types";
import { Icon } from "./Icon";

interface SideRailProps {
  activeRail: RailKey;
  onRailChange: (rail: RailKey) => void;
}

export function SideRail({ activeRail, onRailChange }: SideRailProps) {
  const activeDownloads = useDownloadStore(
    (state) => state.tasks.filter((task) => !isFinishedDownload(task.stage)).length,
  );
  const completedDownloads = useDownloadStore((state) => state.completionBadge);

  return (
    <aside className="side-rail" aria-label="播放器导航">
      {railItems.map((item) => {
        const isDownloadItem = item.key === "downloads";
        const badge =
          isDownloadItem && activeDownloads > 0
            ? String(activeDownloads)
            : isDownloadItem && completedDownloads
              ? "✓"
              : item.badge;
        const isCompleteBadge = isDownloadItem && activeDownloads === 0 && completedDownloads;
        return (
          <button
            className={`rail-item${activeRail === item.key ? " is-active" : ""}`}
            type="button"
            key={item.key}
            data-rail={item.label}
            title={item.label}
            aria-label={item.label}
            aria-pressed={activeRail === item.key}
            onClick={() => onRailChange(item.key)}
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
