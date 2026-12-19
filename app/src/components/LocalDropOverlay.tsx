import { Icon } from "./Icon";

interface LocalDropOverlayProps {
  state: "idle" | "dragging" | "reading";
}

export function LocalDropOverlay({ state }: LocalDropOverlayProps) {
  if (state === "idle") return null;
  const reading = state === "reading";

  return (
    <div
      className={`local-drop-overlay${reading ? " is-reading" : ""}`}
      role="status"
      aria-live="polite"
    >
      <div className="local-drop-card">
        <span className="local-drop-icon">
          <Icon name={reading ? "disc" : "import"} />
        </span>
        <h2>{reading ? "正在读取本地音乐" : "松手即可导入"}</h2>
        <p>
          {reading
            ? "正在读取音频信息，请稍候。"
            : "支持音频文件或整个文件夹，稍后可自定义名称"}
        </p>
      </div>
    </div>
  );
}
