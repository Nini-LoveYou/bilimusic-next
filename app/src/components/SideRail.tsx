import { railItems } from "../data";
import type { RailKey } from "../types";
import { Icon } from "./Icon";

interface SideRailProps {
  activeRail: RailKey;
  onRailChange: (rail: RailKey) => void;
}

export function SideRail({ activeRail, onRailChange }: SideRailProps) {
  return (
    <aside className="side-rail" aria-label="播放器导航">
      {railItems.map((item) => (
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
          {item.badge ? (
            <span className="badge" aria-label={`${item.badge} 个下载任务`}>
              {item.badge}
            </span>
          ) : null}
        </button>
      ))}
    </aside>
  );
}
