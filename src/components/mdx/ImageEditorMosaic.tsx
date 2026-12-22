import { createSignal, Show } from "solid-js";

import { rotatedFrameSize } from "@/toolkit/imageEditor/geometry";
import {
  BRUSH_MAX,
  BRUSH_MIN,
  MOSAIC_BLOCK_MAX,
  MOSAIC_BLOCK_MIN,
  brushRadius,
  frameToNatural,
} from "@/toolkit/imageEditor/mosaic";
import type { EditSpec, MosaicStroke } from "@/toolkit/imageEditor/types";

interface Size {
  width: number;
  height: number;
}

let nextStrokeId = 1;

/** 指标在画布上的位置，0-1 的比例。拖到外面也照算，边缘才涂得满。 */
function toFraction(event: PointerEvent, element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0,
    y: rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0,
  };
}

/**
 * 盖在预览上的画笔层。只负责把指标轨迹变成原图座标的笔画，马赛克本身由预览 canvas 画。
 */
export function MosaicPainter(props: {
  natural: Size;
  edit: EditSpec;
  /** 笔刷直径，原图最长边的百分比。 */
  brush: number;
  /** 正在画、还没放开的那一笔；null 代表没有在画。 */
  onDraft: (stroke: MosaicStroke | null) => void;
  onCommit: (stroke: MosaicStroke) => void;
  onUndo: () => void;
}) {
  const [cursor, setCursor] = createSignal<{ x: number; y: number } | null>(null);
  let points: number[] = [];
  let drawing: { id: number; pointerId: number; radius: number } | null = null;

  const frame = () => rotatedFrameSize(props.natural, props.edit);
  const radius = () => brushRadius(props.natural, props.brush);

  function addPoint(fraction: { x: number; y: number }, force: boolean): void {
    const size = frame();
    const point = frameToNatural(
      { x: fraction.x * size.width, y: fraction.y * size.height },
      props.natural,
      props.edit,
    );
    const previousX = points.at(-2);
    const previousY = points.at(-1);
    // 太近的点不影响涂到的范围，只会让笔画资料一直变大
    if (
      !force &&
      previousX !== undefined &&
      previousY !== undefined &&
      Math.hypot(point.x - previousX, point.y - previousY) < radius() / 6
    ) {
      return;
    }
    points.push(point.x, point.y);
  }

  function onPointerDown(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (event.button !== 0 || drawing) return;
    const element = event.currentTarget;
    // 拿焦点才能接着按 Ctrl+Z；preventScroll 的理由跟裁切层一样，页面不能在按下时位移
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    points = [];
    drawing = { id: nextStrokeId++, pointerId: event.pointerId, radius: radius() };
    const fraction = toFraction(event, element);
    setCursor(fraction);
    addPoint(fraction, true);
    props.onDraft({ id: drawing.id, radius: drawing.radius, points });
  }

  function onPointerMove(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (drawing && event.pointerId !== drawing.pointerId) return;
    const fraction = toFraction(event, event.currentTarget);
    setCursor(fraction);
    if (!drawing) return;
    addPoint(fraction, false);
    props.onDraft({ id: drawing.id, radius: drawing.radius, points });
  }

  function onPointerEnd(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (!drawing || event.pointerId !== drawing.pointerId) return;
    // 被系统中断（pointercancel）的座标不可靠，只收已经画到的部分
    if (event.type === "pointerup") addPoint(toFraction(event, event.currentTarget), true);
    const stroke: MosaicStroke = {
      id: drawing.id,
      radius: drawing.radius,
      // 型别阵列不会被 Solid store 包成 proxy，上千个座标逐一追踪会很慢
      points: Float32Array.from(points),
    };
    drawing = null;
    points = [];
    props.onCommit(stroke);
    props.onDraft(null);
    if (event.pointerType !== "mouse") setCursor(null);
  }

  return (
    <div
      class="iet-cropper iet-painter"
      role="group"
      aria-label="馬賽克塗抹範圍"
      tabindex="0"
      data-testid="iet-painter"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={() => {
        if (!drawing) setCursor(null);
      }}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        if (!drawing) props.onUndo();
      }}
      onDragStart={(event) => event.preventDefault()}
    >
      <Show when={cursor()}>
        {(position) => (
          <span
            class="iet-brush"
            style={{
              left: `${position().x * 100}%`,
              top: `${position().y * 100}%`,
              width: `${((radius() * 2) / frame().width) * 100}%`,
            }}
          />
        )}
      </Show>
    </div>
  );
}

/**
 * 预览正下方的工具列。手机版的设定面板离预览有一整个萤幕远，涂到一半要复原或换笔刷
 * 不该来回卷动。
 */
export function MosaicToolbar(props: {
  brush: number;
  strokeCount: number;
  onBrush: (value: number) => void;
  onUndo: () => void;
  onDone: () => void;
}) {
  return (
    <div class="iet-paint-bar" data-testid="iet-paint-bar">
      <label class="iet-note">
        筆刷
        <input
          class="iet-slider"
          type="range"
          min={BRUSH_MIN}
          max={BRUSH_MAX}
          step="1"
          aria-label="筆刷大小"
          value={props.brush}
          onInput={(event) => props.onBrush(Number(event.currentTarget.value))}
        />
      </label>
      <button
        class="iet-btn"
        type="button"
        disabled={props.strokeCount === 0}
        onClick={() => props.onUndo()}
      >
        復原一筆
      </button>
      <button class="iet-btn" type="button" onClick={() => props.onDone()}>
        完成
      </button>
    </div>
  );
}

export function MosaicPanel(props: {
  painting: boolean;
  available: boolean;
  collage: boolean;
  brush: number;
  block: number;
  strokeCount: number;
  onToggle: () => void;
  onBrush: (value: number) => void;
  onBlock: (value: number) => void;
  onUndo: () => void;
  onClear: () => void;
}) {
  return (
    <div class="iet-group iet-fold-body">
      <div class="iet-icon-row">
        <button
          class="iet-btn"
          type="button"
          aria-pressed={props.painting}
          disabled={!props.available || props.collage}
          data-testid="iet-mosaic-toggle"
          onClick={() => props.onToggle()}
        >
          {props.painting ? "結束塗抹" : "開始塗抹"}
        </button>
        <button
          class="iet-btn"
          type="button"
          disabled={props.strokeCount === 0}
          data-testid="iet-mosaic-undo"
          onClick={() => props.onUndo()}
        >
          復原一筆
        </button>
        <button
          class="iet-btn"
          type="button"
          disabled={props.strokeCount === 0}
          onClick={() => props.onClear()}
        >
          全部清除
        </button>
      </div>
      <label class="iet-note" for="iet-mosaic-brush">
        筆刷大小 {props.brush}%
      </label>
      <input
        id="iet-mosaic-brush"
        class="iet-slider"
        type="range"
        min={BRUSH_MIN}
        max={BRUSH_MAX}
        step="1"
        value={props.brush}
        onInput={(event) => props.onBrush(Number(event.currentTarget.value))}
      />
      <label class="iet-note" for="iet-mosaic-block">
        格子大小 {props.block}%
      </label>
      <input
        id="iet-mosaic-block"
        class="iet-slider"
        type="range"
        min={MOSAIC_BLOCK_MIN}
        max={MOSAIC_BLOCK_MAX}
        step="0.5"
        value={props.block}
        onInput={(event) => props.onBlock(Number(event.currentTarget.value))}
      />
      <p class="iet-note">
        {props.collage
          ? "拼貼模式不能塗抹，請先切回批次處理；已經塗好的馬賽克會保留在拼貼裡。"
          : "在預覽上塗掉要遮住的地方，Ctrl/⌘ + Z 復原。旋轉、翻轉或裁切後仍會蓋在同一個位置。遮密碼、證件號碼時，格子要比字大，太小的格子有機會被還原。"}
      </p>
    </div>
  );
}
