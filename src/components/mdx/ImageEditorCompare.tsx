import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
} from "solid-js";

import { EncodeCancelledError, encodeImage } from "@/toolkit/imageEditor/codecClient";
import type { EncodeTask } from "@/toolkit/imageEditor/codecClient";
import {
  COMPARE_ZOOMS,
  clampCenter,
  compareScale,
  imageOrigin,
} from "@/toolkit/imageEditor/compareView";
import type { CompareZoom } from "@/toolkit/imageEditor/compareView";
import { formatBytes, formatSaving, savingRatio } from "@/toolkit/imageEditor/naming";
import { MIME_TYPES } from "@/toolkit/imageEditor/presets";

/** 一次试压需要的资讯。`key` 相同就代表输出一定相同，不必重跑。 */
export interface CompareRequest extends Pick<EncodeTask, "format" | "options" | "job"> {
  key: string;
  /** 清单里的哪一张。换张时旧画面要立刻清掉，不能拿别张图来对比。 */
  itemId: number;
  originalSize: number;
  /** 输出一定跟来源逐像素相同（PNG、WebP 无损）。 */
  lossless: boolean;
  /** 例如「WebP／畫質 80」。 */
  label: string;
}

interface Trial {
  request: CompareRequest;
  before: ImageBitmap;
  after: ImageBitmap;
  size: number;
}

/** 停手多久才开始试压。太短的话拖滑桿途中会一直启动又取消。 */
const TRIAL_DELAY_MS = 350;
/** 方向键每按一次分隔线移动的比例。 */
const DIVIDER_STEP = 0.02;
/** 放大时离分隔线多近算是要拖分隔线，而不是移动画面（CSS 像素）。 */
const DIVIDER_HIT_PX = 22;

const ZOOM_LABELS: Record<string, string> = { fit: "適合", "1": "100%", "2": "200%" };

function closeTrial(trial: Trial | null): void {
  trial?.before.close();
  trial?.after.close();
}

export default function ImageEditorCompare(props: {
  request: CompareRequest | null;
  /** 整批处理进行中先不要试压，免得跟正式工作抢资源。 */
  paused: boolean;
}) {
  const [trial, setTrial] = createSignal<Trial | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [zoom, setZoom] = createSignal<CompareZoom>("fit");
  /** 分隔线位置，占检视区宽度的比例。 */
  const [divider, setDivider] = createSignal(0.5);
  /** 检视中心（图片座标）；null 代表正中央。 */
  const [center, setCenter] = createSignal<{ x: number; y: number } | null>(null);
  const [viewport, setViewport] = createSignal({ width: 0, height: 0 });

  let viewEl: HTMLDivElement | undefined;
  let canvasEl: HTMLCanvasElement | undefined;

  function replaceTrial(next: Trial | null): void {
    const previous = trial();
    setTrial(next);
    closeTrial(previous);
  }

  // ── 试压 ────────────────────────────────────────────────────

  async function runTrial(request: CompareRequest, signal: AbortSignal): Promise<void> {
    try {
      const encoded = await encodeImage({
        format: request.format,
        options: request.options,
        job: request.job,
        keepSource: true,
        signal,
      });
      const before = encoded.source;
      if (!before) throw new Error("沒有取得壓縮前的畫面");
      const blob = new Blob([encoded.buffer], { type: MIME_TYPES[request.format] });
      const after = await createImageBitmap(blob).catch((cause: unknown) => {
        before.close();
        throw cause;
      });
      const next: Trial = { request, before, after, size: blob.size };
      // 解码期间设定又改了，这份已经没用
      if (signal.aborted) closeTrial(next);
      else replaceTrial(next);
    } catch (cause) {
      if (signal.aborted || cause instanceof EncodeCancelledError) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  createEffect(
    on([() => props.request, () => props.paused], ([request, paused]) => {
      setError(null);
      const current = trial();
      if (current && current.request.itemId !== request?.itemId) {
        replaceTrial(null);
        setCenter(null);
      }
      if (!request || paused || trial()?.request.key === request.key) return;

      const controller = new AbortController();
      const timer = setTimeout(
        () => void runTrial(request, controller.signal),
        trial() ? TRIAL_DELAY_MS : 0,
      );
      onCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    }),
  );

  /** 画面上的结果不是目前设定做出来的。 */
  const outdated = createMemo(() => trial()?.request.key !== props.request?.key);

  // ── 绘制 ────────────────────────────────────────────────────

  const view = createMemo(() => {
    const current = trial();
    const size = viewport();
    if (!current || size.width === 0) return null;
    const image = { width: current.before.width, height: current.before.height };
    const scale = compareScale(zoom(), image, size, window.devicePixelRatio);
    const wanted = center() ?? { x: image.width / 2, y: image.height / 2 };
    return { image, scale, center: clampCenter(wanted, image, size, scale) };
  });

  let frame = 0;
  createEffect(() => {
    cancelAnimationFrame(frame);
    const canvas = canvasEl;
    const size = viewport();
    const current = trial();
    const state = view();
    const split = Math.round(divider() * size.width);
    if (!canvas) return;

    frame = requestAnimationFrame(() => {
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, size.width, size.height);
      if (!current || !state) return;

      const origin = imageOrigin(state.center, size, state.scale);
      // 放大检视是为了看压缩痕迹，内插会把它们抹平
      ctx.imageSmoothingEnabled = state.scale < 1;
      ctx.imageSmoothingQuality = "high";
      const sides = [
        { bitmap: current.before, from: 0, to: split },
        { bitmap: current.after, from: split, to: size.width },
      ];
      for (const side of sides) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(side.from, 0, side.to - side.from, size.height);
        ctx.clip();
        ctx.drawImage(
          side.bitmap,
          origin.x,
          origin.y,
          state.image.width * state.scale,
          state.image.height * state.scale,
        );
        ctx.restore();
      }
    });
  });

  onMount(() => {
    if (!viewEl) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      const ratio = window.devicePixelRatio;
      setViewport({ width: Math.round(width * ratio), height: Math.round(height * ratio) });
    });
    observer.observe(viewEl);
    onCleanup(() => observer.disconnect());
  });

  onCleanup(() => {
    cancelAnimationFrame(frame);
    closeTrial(trial());
  });

  // ── 操作 ────────────────────────────────────────────────────

  type Drag =
    | { mode: "divider" }
    | { mode: "pan"; x: number; y: number; center: { x: number; y: number } };
  let drag: Drag | null = null;

  function moveDivider(clientX: number, element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0) setDivider(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)));
  }

  /** 这个方向上图片比检视区大，才有东西可以移动。 */
  const pannable = createMemo(() => {
    const state = view();
    const size = viewport();
    if (!state) return false;
    return (
      state.image.width * state.scale > size.width + 1 ||
      state.image.height * state.scale > size.height + 1
    );
  });

  function onPointerDown(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (event.button !== 0) return;
    const element = event.currentTarget;
    const rect = element.getBoundingClientRect();
    const state = view();
    const nearDivider =
      Math.abs(event.clientX - rect.left - divider() * rect.width) <= DIVIDER_HIT_PX;
    element.setPointerCapture(event.pointerId);
    if (state && pannable() && !nearDivider) {
      drag = { mode: "pan", x: event.clientX, y: event.clientY, center: state.center };
      return;
    }
    drag = { mode: "divider" };
    moveDivider(event.clientX, element);
  }

  function onPointerMove(event: PointerEvent & { currentTarget: HTMLElement }): void {
    if (!drag) return;
    if (drag.mode === "divider") {
      moveDivider(event.clientX, event.currentTarget);
      return;
    }
    const state = view();
    if (!state) return;
    const ratio = window.devicePixelRatio / state.scale;
    setCenter(
      clampCenter(
        {
          x: drag.center.x - (event.clientX - drag.x) * ratio,
          y: drag.center.y - (event.clientY - drag.y) * ratio,
        },
        state.image,
        viewport(),
        state.scale,
      ),
    );
  }

  function onPointerEnd(): void {
    drag = null;
  }

  /** 左右键移动分隔线；放大时按住 Shift 改成移动画面。 */
  function onKeyDown(event: KeyboardEvent): void {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!direction) return;
    const [dx, dy] = direction;
    const state = view();
    if (event.shiftKey && state) {
      event.preventDefault();
      const step = Math.min(viewport().width, viewport().height) / 8 / state.scale;
      setCenter(
        clampCenter(
          { x: state.center.x + dx * step, y: state.center.y + dy * step },
          state.image,
          viewport(),
          state.scale,
        ),
      );
      return;
    }
    if (dx === 0) return;
    event.preventDefault();
    setDivider((value) => Math.min(1, Math.max(0, value + dx * DIVIDER_STEP)));
  }

  const aspect = createMemo(() => {
    const current = trial();
    return current ? `${current.before.width} / ${current.before.height}` : undefined;
  });

  return (
    <div class="iet-compare" data-testid="iet-compare">
      <div
        ref={(el) => (viewEl = el)}
        class="iet-compare-view"
        classList={{ "is-pannable": pannable(), "is-outdated": outdated() }}
        style={{ "aspect-ratio": aspect() }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDragStart={(event) => event.preventDefault()}
      >
        <canvas ref={(el) => (canvasEl = el)} aria-hidden="true" />
        <Show
          when={trial()}
          fallback={
            <p class="iet-stage-empty">
              {error() ?? (props.paused ? "整批處理完就會開始試壓" : "正在試壓…")}
            </p>
          }
        >
          <span class="iet-compare-tag is-before">壓縮前</span>
          <span class="iet-compare-tag is-after">壓縮後</span>
          <div
            class="iet-compare-handle"
            role="slider"
            tabindex="0"
            aria-label="壓縮前後分隔線"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={Math.round(divider() * 100)}
            data-testid="iet-compare-handle"
            style={{ left: `${divider() * 100}%` }}
            onKeyDown={onKeyDown}
          />
        </Show>
      </div>

      <div class="iet-compare-bar">
        <div class="iet-segmented">
          <For each={COMPARE_ZOOMS}>
            {(value) => (
              <button
                type="button"
                aria-pressed={zoom() === value}
                data-testid={`iet-compare-zoom-${value}`}
                onClick={() => setZoom(value)}
              >
                {ZOOM_LABELS[value]}
              </button>
            )}
          </For>
        </div>
        <p class="iet-compare-size" aria-live="polite" data-testid="iet-compare-size">
          <Show
            when={!error() && trial()}
            fallback={error() ? <span class="iet-error">試壓失敗：{error()}</span> : null}
          >
            {(current) => (
              <Show when={!outdated()} fallback={<span>正在重新試壓…</span>}>
                <span>{current().request.label}</span>
                <strong>
                  {formatBytes(current().request.originalSize)} → {formatBytes(current().size)}
                </strong>
                <span
                  class="iet-badge"
                  classList={{
                    "is-good": savingRatio(current().request.originalSize, current().size) > 0,
                    "is-bad": savingRatio(current().request.originalSize, current().size) < 0,
                  }}
                >
                  {formatSaving(current().request.originalSize, current().size)}
                </span>
              </Show>
            )}
          </Show>
        </p>
      </div>
      <p class="iet-note">
        {props.request?.lossless
          ? "這是無損格式，兩邊畫面會完全相同，差別只在檔案大小。"
          : pannable()
            ? "拖中間的線比較前後，拖其他地方移動畫面。鍵盤：左右鍵移動分隔線，Shift 加方向鍵移動畫面。"
            : "拖曳中間的線比較前後。壓縮痕跡在 100% 以上才看得清楚。"}
      </p>
    </div>
  );
}
