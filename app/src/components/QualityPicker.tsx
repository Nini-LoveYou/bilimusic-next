// v1.0 ｜ 2026-12-15 ｜ B站页音质选择：自定义浮层面板替代原生 select

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { qualityChoices, type QualityChoice } from "../playbackPreferences";
import { useExitPresence } from "../useExitMotion";
import { Icon } from "./Icon";

interface QualityPickerProps {
  value: number;
  disabled?: boolean;
  onChange: (qualityId: number) => void;
}

interface QualityFace {
  /** 简短名称，直接显示在「音质」右侧。 */
  name: string;
  /** 面板里的第二行说明。 */
  detail: string;
  /** 可选徽标，例如「大会员」。 */
  badge?: string;
  /** 信号格数，1–4。 */
  meter: number;
  lossless?: boolean;
}

/** 音质的展示信息：原生 select 只能塞一行文字，面板要把规格拆开显示。 */
const qualityFaces: Record<number, QualityFace> = {
  0: { name: "自动", detail: "跟随账号与网络，取最高可用 AAC", meter: 3 },
  30251: {
    name: "Hi-Res 无损",
    detail: "FLAC 无损流体，需大会员",
    badge: "大会员",
    meter: 4,
    lossless: true,
  },
  30280: { name: "高品质", detail: "AAC 192 Kbps", meter: 3 },
  30232: { name: "标准", detail: "AAC 132 Kbps", meter: 2 },
  30216: { name: "流畅", detail: "AAC 64 Kbps", meter: 1 },
};

const PANEL_WIDTH = 276;
const PANEL_GAP = 8;
const VIEWPORT_MARGIN = 10;

function faceOf(choice: QualityChoice): QualityFace {
  return (
    qualityFaces[choice.id] ?? {
      name: choice.shortLabel,
      detail: choice.label,
      meter: 2,
    }
  );
}

export function QualityPicker({ value, disabled = false, onChange }: QualityPickerProps) {
  const [open, setOpen] = useState(false);
  const { mounted, exiting } = useExitPresence(open, 160);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const selectedIndex = Math.max(
    0,
    qualityChoices.findIndex((choice) => choice.id === value),
  );
  const current = qualityChoices[selectedIndex];
  const currentFace = current ? faceOf(current) : null;

  const close = () => setOpen(false);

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

  // 打开时把焦点交给当前选项，方向键可以直接上下走。
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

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

  const choose = (choiceId: number) => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    if (choiceId !== value) onChange(choiceId);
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
      close();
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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`bili-quality-picker${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={currentFace ? `播放音质：${currentFace.name}` : "播放音质"}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleTriggerKeys}
      >
        <span className="bili-quality-picker-label">音质</span>
        <span className="bili-quality-picker-value">{currentFace?.name ?? "自动"}</span>
        <Icon name="arrow" className="bili-quality-picker-chevron" />
      </button>

      {mounted
        ? createPortal(
            <div
              ref={panelRef}
              className={`quality-pop${exiting ? " is-exiting" : ""}`}
              role="listbox"
              aria-label="选择播放音质"
              style={{
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                width: PANEL_WIDTH,
                visibility: position ? "visible" : "hidden",
              }}
              onKeyDown={handlePanelKeys}
            >
              <header className="quality-pop-head">
                <span className="quality-pop-eyebrow">播放音质</span>
                <span className="quality-pop-hint">当前优先取最高可用</span>
              </header>

              <div className="quality-pop-list">
                {qualityChoices.map((choice, index) => {
                  const face = faceOf(choice);
                  const active = choice.id === value;
                  return (
                    <button
                      ref={(element) => {
                        optionRefs.current[index] = element;
                      }}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={[
                        "quality-pop-option",
                        active ? "is-active" : "",
                        face.lossless ? "is-lossless" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      key={choice.id}
                      onClick={() => choose(choice.id)}
                    >
                      <span className="quality-meter" aria-hidden="true">
                        {[1, 2, 3, 4].map((level) => (
                          <i
                            className={level <= face.meter ? "is-on" : ""}
                            key={level}
                          />
                        ))}
                      </span>
                      <span className="quality-pop-copy">
                        <span className="quality-pop-name">
                          {face.name}
                          {face.badge ? (
                            <em className="quality-pop-badge">{face.badge}</em>
                          ) : null}
                        </span>
                        <span className="quality-pop-detail">{face.detail}</span>
                      </span>
                      <span className="quality-pop-check" aria-hidden="true">
                        {active ? "✓" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>

              <footer className="quality-pop-foot">
                Hi-Res 需要大会员；不可用时自动回退到账号可用的最高 AAC。
              </footer>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
