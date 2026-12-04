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

  return (
    <aside className="side-rail" aria-label="播放器导航">
      {railItems.map((item) => {
        const badge =
          item.key === "downloads" && activeDownloads > 0
            ? String(activeDownloads)
            : item.badge;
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
              <span className="badge" aria-label={`${badge} 个下载任务`}>
                {badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </aside>
  );
}
