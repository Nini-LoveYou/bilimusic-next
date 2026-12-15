// v1.0 ｜ 2026-12-15 ｜ 设置页下拉：复用播放音质浮层（quality-pop）的视觉语言，替代原生 select

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useExitPresence } from "../useExitMotion";
import { Icon } from "./Icon";

export interface SettingsSelectOption {
  value: string;
  /** 面板里的选项名。 */
  label: string;
  /** 触发件胶囊上显示的完整文字；缺省用 label。 */
  triggerLabel?: string;
  /** 左侧格式徽标文字（如 FLAC / AAC）；没有合适徽标就留空，不硬造图标。 */
  chip?: string;
  /** 徽标是否用无损实底样式。 */
  chipLossless?: boolean;
  /** 右端规格文字：码率、示例文件名等。 */
  spec?: string;
  /** 名称后的小徽标，例如「大会员」。 */
  badge?: string;
}

interface SettingsSelectProps {
  value: string;
  options: SettingsSelectOption[];
  /** 字段名，用于触发件与面板的无障碍标签。 */
  ariaLabel: string;
  panelTitle: string;
  panelHint?: string;
  foot?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}

const PANEL_WIDTH = 276;
const PANEL_GAP = 8;
const VIEWPORT_MARGIN = 10;

export function SettingsSelect({
  value,
  options,
  ariaLabel,
  panelTitle,
  panelHint,
  foot,
  disabled = false,
  onChange,
}: SettingsSelectProps) {
  const [open, setOpen] = useState(false);
  const { mounted, exiting } = useExitPresence(open, 160);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const current = options[selectedIndex];
  // 任一选项带格式徽标时整列保留（无徽标的选项留空占位），否则收掉徽标列走纯文本。
  const withChips = options.some((option) => option.chip);

  // 面板挂载后再量尺寸，才能决定向下展开还是向上收。
  useLayoutEffect(() => {
    if (!mounted) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const height = panelRef.current?.offsetHeight ?? 0;
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.right - PANEL_WIDTH),
      window.innerWidth - PANEL_WIDTH - VIEWPORT_MARGIN,
    );
    const below = rect.bottom + PANEL_GAP;
    const top =
      height > 0 && below + height > window.innerHeight - VIEWPORT_MARGIN
        ? Math.max(VIEWPORT_MARGIN, rect.top - height - PANEL_GAP)
        : below;
    setPosition({ left, top });
  }, [mounted]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // 打开时把焦点交给当前选项，方向键可以直接上下走。
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      optionRefs.current[selectedIndex]?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!mounted) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const closeNow = () => setOpen(false);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("resize", closeNow);
    window.addEventListener("blur", closeNow);
    window.addEventListener("scroll", closeNow, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("resize", closeNow);
      window.removeEventListener("blur", closeNow);
      window.removeEventListener("scroll", closeNow, true);
    };
  }, [mounted]);

  const choose = (nextValue: string) => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    if (nextValue !== value) onChange(nextValue);
  };

  const handlePanelKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = optionRefs.current.filter(
      (item): item is HTMLButtonElement => item !== null,
    );
    if (items.length === 0) return;
    const active = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = active;
    if (event.key === "ArrowDown") next = (active + 1) % items.length;
    else if (event.key === "ArrowUp") next = (active - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
      return;
    } else if (event.key === "Tab") {
      setOpen(false);
      return;
    } else {
      return;
    }
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
  };

  const handleTriggerKeys = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  const currentText = current?.triggerLabel ?? current?.label ?? "";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`settings-select-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel}：${currentText}`}
        disabled={disabled}
        onClick={() => setOpen((currentOpen) => !currentOpen)}
        onKeyDown={handleTriggerKeys}
      >
        <span>{currentText}</span>
        <Icon name="arrow" />
      </button>

      {mounted
        ? createPortal(
            <div
              ref={panelRef}
              className={`quality-pop${withChips ? "" : " is-plain"}${exiting ? " is-exiting" : ""}`}
              role="listbox"
              aria-label={`选择${ariaLabel}`}
              style={{
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                width: PANEL_WIDTH,
                visibility: position ? "visible" : "hidden",
              }}
              onKeyDown={handlePanelKeys}
            >
              <header className="quality-pop-head">
                <span className="quality-pop-eyebrow">{panelTitle}</span>
                {panelHint ? (
                  <span className="quality-pop-hint">{panelHint}</span>
                ) : null}
              </header>

              <div className="quality-pop-list">
                {options.map((option, index) => {
                  const active = option.value === value;
                  return (
                    <button
                      ref={(element) => {
                        optionRefs.current[index] = element;
                      }}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`quality-pop-option${active ? " is-active" : ""}`}
                      key={option.value}
                      onClick={() => choose(option.value)}
                    >
                      {withChips ? (
                        <span
                          className={[
                            "quality-chip",
                            option.chipLossless ? "is-lossless" : "",
                            option.chip ? "" : "is-empty",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          aria-hidden="true"
                        >
                          {option.chip ?? ""}
                        </span>
                      ) : null}
                      <span className="quality-pop-name">
                        {option.label}
                        {option.badge ? (
                          <em className="quality-pop-badge">{option.badge}</em>
                        ) : null}
                      </span>
                      <span className="quality-spec">{option.spec ?? ""}</span>
                      <span className="quality-pop-check" aria-hidden="true">
                        {active ? "✓" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>

              {foot ? <footer className="quality-pop-foot">{foot}</footer> : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
