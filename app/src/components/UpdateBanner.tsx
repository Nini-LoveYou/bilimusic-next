import type { AvailableUpdate } from "../autoUpdate";
import { formatVersion } from "../autoUpdate";

interface UpdateBannerProps {
  update: AvailableUpdate;
  onClick: () => void;
}

/** 启动时发现新版后放在主面板右上角的轻量入口，点击进入设置页并打开更新弹窗。 */
export function UpdateBanner({ update, onClick }: UpdateBannerProps) {
  const version = formatVersion(update.version);
  return (
    <div className="main-update-entry-row">
      <button
        className="main-update-entry"
        type="button"
        title={`发现新版本 ${version}，点击前往更新`}
        onClick={onClick}
      >
        <span className="dot" aria-hidden="true" />
        <span className="main-update-entry-text">有新版本，{version}</span>
      </button>
    </div>
  );
}
