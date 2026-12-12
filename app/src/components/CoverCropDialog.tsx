import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

const VIEWPORT_SIZE = 280;
const OUTPUT_SIZE = 384;

interface CoverCropDialogProps {
  source: string;
  open: boolean;
  onCancel: () => void;
  onConfirm: (coverUrl: string) => void;
  onNotify: (message: string) => void;
}

interface CropMetrics {
  baseScale: number;
  width: number;
  height: number;
  maxX: number;
  maxY: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function cropMetrics(image: HTMLImageElement, zoom: number): CropMetrics {
  const baseScale = Math.max(
    VIEWPORT_SIZE / image.naturalWidth,
    VIEWPORT_SIZE / image.naturalHeight,
  );
  const width = image.naturalWidth * baseScale * zoom;
  const height = image.naturalHeight * baseScale * zoom;
  return {
    baseScale,
    width,
    height,
    maxX: Math.max(0, (width - VIEWPORT_SIZE) / 2),
    maxY: Math.max(0, (height - VIEWPORT_SIZE) / 2),
  };
}

export function CoverCropDialog({
  source,
  open,
  onCancel,
  onConfirm,
  onNotify,
}: CoverCropDialogProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const metrics = image ? cropMetrics(image, zoom) : null;

  useEffect(() => {
    let cancelled = false;
    const next = new Image();
    setImage(null);
    setFailed(false);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    next.decoding = "async";
    next.onload = () => {
      if (!cancelled) setImage(next);
    };
    next.onerror = () => {
      if (!cancelled) setFailed(true);
    };
    next.src = source;
    return () => {
      cancelled = true;
      next.onload = null;
      next.onerror = null;
    };
  }, [source]);

  const changeZoom = (value: number) => {
    const nextZoom = clamp(value, 1, 3);
    setZoom(nextZoom);
    if (image) {
      const next = cropMetrics(image, nextZoom);
      setOffset((current) => ({
        x: clamp(current.x, -next.maxX, next.maxX),
        y: clamp(current.y, -next.maxY, next.maxY),
      }));
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!image) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !image) return;
    const next = cropMetrics(image, zoom);
    setOffset({
      x: clamp(drag.originX + event.clientX - drag.clientX, -next.maxX, next.maxX),
      y: clamp(drag.originY + event.clientY - drag.clientY, -next.maxY, next.maxY),
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleConfirm = () => {
    if (!image) return;
    const current = cropMetrics(image, zoom);
    const sourceScale = current.baseScale * zoom;
    const cropSize = Math.min(
      VIEWPORT_SIZE / sourceScale,
      image.naturalWidth,
      image.naturalHeight,
    );
    const centerX = image.naturalWidth / 2 - offset.x / sourceScale;
    const centerY = image.naturalHeight / 2 - offset.y / sourceScale;
    const sourceX = clamp(
      centerX - cropSize / 2,
      0,
      Math.max(0, image.naturalWidth - cropSize),
    );
    const sourceY = clamp(
      centerY - cropSize / 2,
      0,
      Math.max(0, image.naturalHeight - cropSize),
    );

    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const context = canvas.getContext("2d");
    if (!context) {
      onNotify("无法生成裁剪后的封面。");
      return;
    }
    try {
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        sourceX,
        sourceY,
        cropSize,
        cropSize,
        0,
        0,
        OUTPUT_SIZE,
        OUTPUT_SIZE,
      );
      const cropped = canvas.toDataURL("image/webp", 0.9);
      onConfirm(cropped.startsWith("data:image/webp") ? cropped : canvas.toDataURL("image/png"));
    } catch {
      onNotify("无法生成裁剪后的封面。");
    }
  };

  return (
    <ModalOverlay
      open={open}
      className="playlist-modal-backdrop cover-crop-backdrop"
      onClose={onCancel}
    >
      <section
        className="playlist-modal cover-crop-modal"
        role="dialog"
        aria-modal="true"
        aria-label="裁剪封面"
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>自定义封面</span>
            <h2 className="playlist-modal-title">裁剪封面</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            onClick={onCancel}
          >
            <Icon name="close" />
          </button>
        </header>

        <div
          className={`cover-crop-viewport${image ? " is-ready" : ""}${
            dragging ? " is-dragging" : ""
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={() => {
            dragRef.current = null;
            setDragging(false);
          }}
        >
          {image && metrics ? (
            <img
              src={source}
              alt=""
              draggable={false}
              style={{
                width: `${metrics.width}px`,
                height: `${metrics.height}px`,
                transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)`,
              }}
            />
          ) : (
            <span className="cover-crop-state">
              {failed ? "图片读取失败，请换一张试试。" : "正在读取图片..."}
            </span>
          )}
          {image ? <span className="cover-crop-grid" aria-hidden="true" /> : null}
        </div>

        <label className="cover-crop-zoom">
          <span>缩放</span>
          <input
            type="range"
            min="1"
            max="3"
            step="0.01"
            value={zoom}
            disabled={!image}
            onChange={(event) => changeZoom(Number(event.target.value))}
          />
        </label>
        <p className="cover-crop-hint">拖动图片调整位置，使用滑块放大或缩小。</p>

        <div className="playlist-create-actions">
          <button type="button" autoFocus onClick={onCancel}>
            取消
          </button>
          <button
            className="is-primary"
            type="button"
            disabled={!image}
            onClick={handleConfirm}
          >
            使用这张封面
          </button>
        </div>
      </section>
    </ModalOverlay>
  );
}
