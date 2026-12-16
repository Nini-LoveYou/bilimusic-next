// v1.0 ｜ 2026-12-16 ｜ 设置页快捷键：点按录制、冲突拦截与恢复默认

import { useEffect, useState } from "react";
import {
  CONFIGURABLE_SHORTCUTS,
  DEFAULT_SHORTCUT_BINDINGS,
  formatShortcutKey,
  normalizeShortcutKey,
  readShortcutBindings,
  writeShortcutBindings,
  type ConfigurableShortcutAction,
  type ShortcutBindings,
} from "../shortcuts";

interface ShortcutSettingsProps {
  onNotify: (message: string) => void;
}

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];

export function ShortcutSettings({ onNotify }: ShortcutSettingsProps) {
  const [bindings, setBindings] = useState<ShortcutBindings>(readShortcutBindings);
  const [recording, setRecording] = useState<ConfigurableShortcutAction | null>(null);

  const customized = CONFIGURABLE_SHORTCUTS.some(
    (action) => bindings[action.id] !== action.defaultKey,
  );

  const saveBindings = (next: ShortcutBindings) => {
    if (!writeShortcutBindings(next)) {
      onNotify("快捷键保存失败，请稍后重试。");
      return false;
    }
    setBindings(next);
    return true;
  };

  useEffect(() => {
    if (!recording) return;
    const recordingAction = CONFIGURABLE_SHORTCUTS.find(
      (action) => action.id === recording,
    );
    if (!recordingAction) return;

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setRecording(null);
        return;
      }
      if (event.key === "Tab") {
        setRecording(null);
        return;
      }
      if (event.isComposing) return;
      if (MODIFIER_KEYS.includes(event.key)) return;

      event.preventDefault();
      event.stopPropagation();

      const key = normalizeShortcutKey(event.key);
      if (!key || event.ctrlKey || event.metaKey || event.altKey) {
        onNotify("快捷键只支持 A–Z 和 0–9，按 Esc 取消。");
        return;
      }

      const conflict = CONFIGURABLE_SHORTCUTS.find(
        (action) => action.id !== recordingAction.id && bindings[action.id] === key,
      );
      if (conflict) {
        onNotify(`按键 ${formatShortcutKey(key)} 已被「${conflict.label}」占用。`);
        return;
      }

      if (key === bindings[recordingAction.id]) {
        setRecording(null);
        return;
      }

      if (!saveBindings({ ...bindings, [recordingAction.id]: key })) return;
      setRecording(null);
      onNotify(
        `「${recordingAction.label}」快捷键已改为 ${formatShortcutKey(key)}`,
      );
    };

    // 点到卡片以外的地方就退出录制，避免页面里还挂着一个「等待按键」的状态。
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(".settings-shortcut-key, .settings-shortcut-reset")
      ) {
        return;
      }
      setRecording(null);
    };

    window.addEventListener("keydown", handleKeydown, true);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeydown, true);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [bindings, onNotify, recording]);

  const resetAll = () => {
    if (!customized) return;
    if (!saveBindings({ ...DEFAULT_SHORTCUT_BINDINGS })) return;
    setRecording(null);
    onNotify("快捷键已全部恢复默认");
  };

  const resetOne = (actionId: ConfigurableShortcutAction) => {
    const action = CONFIGURABLE_SHORTCUTS.find((item) => item.id === actionId);
    if (!action) return;
    const conflict = CONFIGURABLE_SHORTCUTS.find(
      (other) =>
        other.id !== actionId && bindings[other.id] === action.defaultKey,
    );
    if (conflict) {
      onNotify(
        `默认按键 ${formatShortcutKey(action.defaultKey)} 已被「${conflict.label}」占用，请先调整它。`,
      );
      return;
    }
    if (!saveBindings({ ...bindings, [actionId]: action.defaultKey })) return;
    setRecording(null);
    onNotify(
      `「${action.label}」已恢复默认按键 ${formatShortcutKey(action.defaultKey)}`,
    );
  };

  return (
    <section className="settings-card" aria-label="快捷键">
      <div className="settings-card-head">
        <h2>快捷键</h2>
        <button
          className="settings-link"
          type="button"
          disabled={!customized}
          onClick={resetAll}
        >
          全部恢复默认
        </button>
      </div>

      {CONFIGURABLE_SHORTCUTS.map((action) => {
        const binding = bindings[action.id];
        const isRecording = recording === action.id;
        const isCustomized = binding !== action.defaultKey;
        return (
          <div className="settings-field settings-shortcut-row" key={action.id}>
            <span>
              <strong>{action.label}</strong>
              <small>{action.description}</small>
            </span>
            <div className="settings-shortcut-controls">
              {isCustomized ? (
                <button
                  className="settings-shortcut-reset"
                  type="button"
                  aria-label={`恢复「${action.label}」默认按键`}
                  onClick={() => resetOne(action.id)}
                >
                  恢复默认
                </button>
              ) : null}
              <button
                className={`settings-shortcut-key${isRecording ? " is-recording" : ""}`}
                type="button"
                aria-label={`${action.label}快捷键，当前 ${formatShortcutKey(binding)}，点击修改`}
                aria-pressed={isRecording}
                onClick={() => setRecording(isRecording ? null : action.id)}
              >
                {isRecording ? "按下新键…" : formatShortcutKey(binding)}
              </button>
            </div>
          </div>
        );
      })}

      <p className="settings-card-note">
        点击当前按键后按 A–Z 或 0–9 重新绑定，Esc 取消；重复按键不会生效。空格、方向键与斜杠搜索保持固定，修改立即生效并保存在本机。
      </p>
    </section>
  );
}
