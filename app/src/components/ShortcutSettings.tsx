// v2.0 ｜ 2026-12-18 ｜ 跟随设置页新骨架：分区标题 + 内嵌键位面板，去掉旧卡片外壳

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

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];
const MODIFIER_EVENT_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)$/;

// 绑定变化同步给 Rust：窗口隐藏时 WebView 收不到按键，收放键走系统热键。
function syncGlobalRestoreHotkey(bindings: ShortcutBindings) {
  void invoke("set_restore_hotkey", {
    hotkey: bindingToGlobalHotkey(bindings["toggle-window"]),
  }).catch(() => {});
}

// 语义段：成对/同族的键不许拆到两栏；窗口收放跟谁都不粘连，是自由块。
const SHORTCUT_SEGMENT_IDS: string[][] = [
  ["play-pause"],
  ["seek-back", "seek-forward", "seek-back-large", "seek-forward-large"],
  ["volume-up", "volume-down"],
  ["toggle-mute", "like"],
  ["previous", "next"],
  ["cycle-play-mode", "toggle-queue", "toggle-now-playing"],
  ["toggle-window"],
];

const SHORTCUT_SEGMENTS: { actions: ConfigurableShortcut[]; floating?: boolean }[] =
  SHORTCUT_SEGMENT_IDS.map((ids) => ({
    actions: ids
      .map((id) =>
        CONFIGURABLE_SHORTCUTS.find((action) => action.id === id),
      )
      .filter((action): action is ConfigurableShortcut => Boolean(action)),
    floating: ids.includes("toggle-window"),
  }));

// 固定段按顺序装栏（不拆段）：装不下就换栏，但保证后面每个段都留得下
// 位置；装完把自由块（窗口收放）插进最空栏的同组位置。三栏结果：
// 播放与进度 5 ｜ 音量 2 + 窗口 1 + 静音喜欢 2 ｜ 上一首下一首 + 模式队列沉浸页 5。
function splitShortcutColumns(columnCount: number): ShortcutGroup[][] {
  const columns: ConfigurableShortcut[][] = Array.from(
    { length: columnCount },
    () => [],
  );
  const fixed = SHORTCUT_SEGMENTS.filter((segment) => !segment.floating);
  const floating = SHORTCUT_SEGMENTS.filter((segment) => segment.floating);
  const total = CONFIGURABLE_SHORTCUTS.length;
  const target = Math.ceil(total / columnCount);
  let columnIndex = 0;
  for (let segmentIndex = 0; segmentIndex < fixed.length; segmentIndex += 1) {
    const segment = fixed[segmentIndex];
    const remainingAfter = fixed
      .slice(segmentIndex + 1)
      .reduce((sum, item) => sum + item.actions.length, 0);
    const slotsLeft = columnCount - 1 - columnIndex;
    if (
      columnIndex < columnCount - 1 &&
      columns[columnIndex].length > 0 &&
      columns[columnIndex].length + segment.actions.length > target &&
      remainingAfter >= slotsLeft
    ) {
      columnIndex += 1;
    }
    columns[columnIndex].push(...segment.actions);
  }
  for (const segment of floating) {
    let shortest = 0;
    for (let index = 1; index < columnCount; index += 1) {
      if (columns[index].length < columns[shortest].length) shortest = index;
    }
    // 自由块插到该栏第一个异组行之前，保持原有组内连续。
    const column = columns[shortest];
    let insertAt = column.length;
    for (let index = 0; index < column.length; index += 1) {
      if (index > 0 && column[index].group !== column[0].group) {
        insertAt = index;
        break;
      }
    }
    column.splice(insertAt, 0, ...segment.actions);
  }
  return columns.map((actions) => {
    const blocks: ShortcutGroup[] = [];
    for (const action of actions) {
      const last = blocks[blocks.length - 1];
      if (last && last.name === action.group) last.actions.push(action);
      else blocks.push({ name: action.group, actions: [action] });
    }
    return blocks;
  });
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
      setColumnCount(width >= 930 ? 3 : width >= 540 ? 2 : 1);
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
    <section
      className="settings-section settings-shortcut-section"
      id="settings-shortcuts"
      data-settings-section="shortcuts"
      aria-labelledby="settings-shortcuts-title"
    >
      <div className="settings-section-head">
        <h2 id="settings-shortcuts-title">快捷键</h2>
        <button
          className="settings-button"
          type="button"
          disabled={!customized}
          onClick={resetAll}
        >
          全部恢复默认
        </button>
      </div>

      <div className="settings-shortcut-panel">
        <div
          className="settings-shortcut-columns"
          ref={columnsRef}
          style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
        >
          {columns.map((blocks, columnIndex) => {
            return (
              <div className="settings-shortcut-column" key={columnIndex}>
                {blocks.map((group, groupIndex) => (
                  <div className="settings-shortcut-group-block" key={group.name}>
                    {groupIndex === 0 ? (
                      <h3 className="settings-shortcut-group">{group.name}</h3>
                    ) : null}
                    <div className="settings-shortcut-list">
                      {group.actions.map((action) => {
                        const binding = bindings[action.id];
                        const isRecording = recording === action.id;
                        const isCustomized = binding !== action.defaultBinding;
                        const bindingLabel = formatShortcutBinding(binding);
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
                                action.id === "toggle-window"
                                  ? "一键收放；窗口隐藏时此键仍可用（系统级热键）"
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
      </div>

      <p className="settings-section-note">
        点击键帽后按下新按键，支持单键、组合键或单独的左 / 右修饰键；Esc
        取消，点到别处退出。重复绑定会被拒绝，「/」保留给搜索。最小化 /
        恢复在窗口隐藏时仍可用，修改立即生效并保存在本机。
      </p>
    </section>
  );
}
