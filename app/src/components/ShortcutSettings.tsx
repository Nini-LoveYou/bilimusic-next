// v1.6 ｜ 2026-12-16 ｜ 录制支持单独修饰键（按下抬起确认）；未绑定显示「未设置」

import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CONFIGURABLE_SHORTCUTS,
  DEFAULT_SHORTCUT_BINDINGS,
  formatShortcutBinding,
  readShortcutBindings,
  shortcutBindingFromEvent,
  writeShortcutBindings,
  type ConfigurableShortcut,
  type ShortcutActionId,
  type ShortcutBindings,
  bindingToGlobalHotkey,
} from "../shortcuts";

interface ShortcutSettingsProps {
  onNotify: (message: string) => void;
}

interface ShortcutGroup {
  name: string;
  actions: ConfigurableShortcut[];
}

const SHORTCUT_GROUPS = CONFIGURABLE_SHORTCUTS.reduce<ShortcutGroup[]>(
  (groups, action) => {
    const last = groups[groups.length - 1];
    if (last && last.name === action.group) last.actions.push(action);
    else groups.push({ name: action.group, actions: [action] });
    return groups;
  },
  [],
);

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];
const MODIFIER_EVENT_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)$/;

// 绑定变化同步给 Rust：窗口隐藏时 WebView 收不到按键，恢复键走系统热键。
function syncGlobalRestoreHotkey(bindings: ShortcutBindings) {
  void invoke("set_restore_hotkey", {
    hotkey: bindingToGlobalHotkey(bindings["restore-window"]),
  }).catch(() => {});
}

type ShortcutLine =
  | { kind: "header"; group: string }
  | { kind: "item"; group: string; action: ConfigurableShortcut };

const SHORTCUT_LINES: ShortcutLine[] = SHORTCUT_GROUPS.flatMap((group) => [
  { kind: "header" as const, group: group.name },
  ...group.actions.map((action) => ({
    kind: "item" as const,
    group: group.name,
    action,
  })),
]);

// 按「行」均分而不是按组均分：5/2/7 的组直接一栏一组会让音量栏空一大块。
// 组可以跨栏，续栏开头补一行组名；孤行组名挪到下一栏，避免栏尾挂标题。
function splitShortcutColumns(columnCount: number): ShortcutLine[][] {
  const perColumn = Math.ceil(SHORTCUT_LINES.length / columnCount);
  const columns: ShortcutLine[][] = [];
  for (let start = 0; start < SHORTCUT_LINES.length; start += perColumn) {
    let chunk = SHORTCUT_LINES.slice(start, start + perColumn);
    const last = chunk[chunk.length - 1];
    if (last?.kind === "header" && start + perColumn < SHORTCUT_LINES.length) {
      chunk = chunk.slice(0, -1);
    }
    const first = chunk[0];
    if (columns.length > 0 && first?.kind === "item") {
      chunk = [{ kind: "header", group: first.group }, ...chunk];
    }
    if (chunk.length > 0) columns.push(chunk);
  }
  return columns;
}

export function ShortcutSettings({ onNotify }: ShortcutSettingsProps) {
  const [bindings, setBindings] = useState<ShortcutBindings>(readShortcutBindings);
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const [columnCount, setColumnCount] = useState(3);
  const soloPendingRef = useRef<string | null>(null);

  useEffect(() => {
    syncGlobalRestoreHotkey(bindings);
  }, [bindings]);

  useEffect(() => {
    const element = columnsRef.current;
    if (!element) return;
    const update = () => {
      const width = element.clientWidth;
      setColumnCount(width >= 800 ? 3 : width >= 520 ? 2 : 1);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = useMemo(() => splitShortcutColumns(columnCount), [columnCount]);

  const customized = CONFIGURABLE_SHORTCUTS.some(
    (action) => bindings[action.id] !== action.defaultBinding,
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

    const commitBinding = (binding: string) => {
      if (binding === "Slash") {
        onNotify("「/」固定用于聚焦搜索；加上 Ctrl / Alt / Shift 后可以使用。");
        return;
      }
      const conflict = CONFIGURABLE_SHORTCUTS.find(
        (action) =>
          action.id !== recordingAction.id &&
          bindings[action.id] &&
          bindings[action.id] === binding,
      );
      if (conflict) {
        onNotify(
          `按键 ${formatShortcutBinding(binding)} 已被「${conflict.label}」占用。`,
        );
        return;
      }
      if (binding === bindings[recordingAction.id]) {
        setRecording(null);
        return;
      }
      if (!saveBindings({ ...bindings, [recordingAction.id]: binding })) return;
      setRecording(null);
      onNotify(
        `「${recordingAction.label}」快捷键已改为 ${formatShortcutBinding(binding)}`,
      );
    };

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.code === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        soloPendingRef.current = null;
        setRecording(null);
        return;
      }
      if (event.isComposing) return;
      if (event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (MODIFIER_KEYS.includes(event.key) || MODIFIER_EVENT_CODES.test(event.code)) {
        // 单独修饰键：先记为候选，抬起前按了别的键就作废（那是组合键）。
        event.preventDefault();
        event.stopPropagation();
        soloPendingRef.current = shortcutBindingFromEvent(event);
        return;
      }
      soloPendingRef.current = null;

      event.preventDefault();
      event.stopPropagation();

      const binding = shortcutBindingFromEvent(event);
      if (!binding) {
        onNotify("没识别到这个按键，换个键试试；Esc 取消。");
        return;
      }
      commitBinding(binding);
    };

    const handleKeyup = (event: KeyboardEvent) => {
      const pending = soloPendingRef.current;
      soloPendingRef.current = null;
      if (!pending) return;
      event.preventDefault();
      event.stopPropagation();
      if (shortcutBindingFromEvent(event) !== pending) return;
      commitBinding(pending);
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
      soloPendingRef.current = null;
      setRecording(null);
    };

    window.addEventListener("keydown", handleKeydown, true);
    window.addEventListener("keyup", handleKeyup, true);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeydown, true);
      window.removeEventListener("keyup", handleKeyup, true);
      document.removeEventListener("pointerdown", handlePointerDown);
      soloPendingRef.current = null;
    };
  }, [bindings, onNotify, recording]);

  const resetAll = () => {
    if (!customized) return;
    if (!saveBindings({ ...DEFAULT_SHORTCUT_BINDINGS })) return;
    setRecording(null);
    onNotify("快捷键已全部恢复默认");
  };

  const resetOne = (actionId: ShortcutActionId) => {
    const action = CONFIGURABLE_SHORTCUTS.find((item) => item.id === actionId);
    if (!action) return;
    if (!action.defaultBinding) {
      if (!saveBindings({ ...bindings, [actionId]: "" })) return;
      setRecording(null);
      onNotify(`「${action.label}」已清除按键`);
      return;
    }
    const conflict = CONFIGURABLE_SHORTCUTS.find(
      (other) =>
        other.id !== actionId &&
        bindings[other.id] === action.defaultBinding,
    );
    if (conflict) {
      onNotify(
        `默认按键 ${formatShortcutBinding(action.defaultBinding)} 已被「${conflict.label}」占用，请先调整它。`,
      );
      return;
    }
    if (!saveBindings({ ...bindings, [actionId]: action.defaultBinding })) return;
    setRecording(null);
    onNotify(
      `「${action.label}」已恢复默认按键 ${formatShortcutBinding(action.defaultBinding)}`,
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

      <div
        className="settings-shortcut-columns"
        ref={columnsRef}
        style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
      >
        {columns.map((lines, columnIndex) => {
          const blocks: ShortcutGroup[] = [];
          for (const line of lines) {
            if (line.kind === "header") {
              blocks.push({ name: line.group, actions: [] });
            } else {
              blocks[blocks.length - 1].actions.push(line.action);
            }
          }
          return (
            <div className="settings-shortcut-column" key={columnIndex}>
              {blocks.map((group) => (
                <div className="settings-shortcut-group-block" key={group.name}>
                  <h3 className="settings-shortcut-group">{group.name}</h3>
                  <div className="settings-shortcut-list">
                    {group.actions.map((action) => {
                      const binding = bindings[action.id];
                      const isRecording = recording === action.id;
                      const isCustomized = binding !== action.defaultBinding;
                      const bindingLabel = binding
                        ? formatShortcutBinding(binding)
                        : "未设置";
                      return (
                        <div
                          className={`settings-shortcut-item${isCustomized ? " is-customized" : ""}`}
                          key={action.id}
                        >
                          <span className="settings-shortcut-label">
                            {action.label}
                          </span>
                          {isCustomized ? (
                            <button
                              className="settings-shortcut-reset"
                              type="button"
                              aria-label={`恢复「${action.label}」默认按键`}
                              onClick={() => resetOne(action.id)}
                            >
                              恢复
                            </button>
                          ) : null}
                          <button
                            className={`settings-shortcut-key${isRecording ? " is-recording" : ""}`}
                            type="button"
                            aria-label={`${action.label}快捷键，当前 ${bindingLabel}，点击修改`}
                            title={
                              action.id === "restore-window"
                                ? "窗口隐藏时此键仍可用（系统级热键）"
                                : undefined
                            }
                            aria-pressed={isRecording}
                            onClick={() =>
                              setRecording(isRecording ? null : action.id)
                            }
                          >
                            {isRecording ? "按下新键…" : bindingLabel}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      <p className="settings-card-note">
        点击右侧键帽后按下新按键，支持单键或组合键（如 Delete、F5、Ctrl + Shift +
        M），也支持单独的左 / 右修饰键（如右 Alt，按下再松开即确认）；Esc
        取消，点到卡片外退出，重复绑定会被拒绝。「/」保留给搜索，加上 Ctrl / Alt
        / Shift 后可以使用。恢复窗口的按键在窗口隐藏时仍可用；修改立即生效并保存在本机。
      </p>
    </section>
  );
}
