import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { createStore } from "solid-js/store";

import {
  EncodeCancelledError,
  cancelEncoding,
  disposeCodecWorkers,
  encodeImage,
  setEncodeConcurrency,
  trimCodecWorkers,
} from "@/toolkit/imageEditor/codecClient";
import { recommendedConcurrency } from "@/toolkit/imageEditor/concurrency";
import {
  CROP_HANDLES,
  DEFAULT_MOSAIC_BLOCK,
  clampRectToFrame,
  createDefaultEdit,
  fitAspect,
  handleAt,
  isInsideRect,
  isPristine,
  normalizeRect,
  outputSize,
  resizeCropRect,
  rotatedFrameSize,
} from "@/toolkit/imageEditor/geometry";
import type { FramePoint } from "@/toolkit/imageEditor/geometry";
import {
  formatBytes,
  formatSaving,
  outputFileName,
  savingRatio,
} from "@/toolkit/imageEditor/naming";
import {
  DEFAULT_PNG_LEVEL,
  EXTENSIONS,
  MIME_TYPES,
  OUTPUT_FORMATS,
  PNG_LEVEL_MAX,
  PNG_LEVEL_MIN,
  clampPngLevel,
  clampQuality,
  defaultQuality,
  isLossy,
  optionsForQuality,
} from "@/toolkit/imageEditor/presets";
import {
  clampPixelRatio,
  collageSourceSize,
  decodeImageFile,
  decodePreview,
  renderCollagePreview,
  renderPreview,
} from "@/toolkit/imageEditor/render";
import type { CollageSource } from "@/toolkit/imageEditor/render";
import { DEFAULT_BRUSH } from "@/toolkit/imageEditor/mosaic";
import { batchResultKey, collageResultKey } from "@/toolkit/imageEditor/resultKey";
import type { OutputSettings } from "@/toolkit/imageEditor/resultKey";
import {
  WATERMARK_ANCHORS,
  WATERMARK_ANCHOR_LABELS,
  createDefaultWatermark,
} from "@/toolkit/imageEditor/watermarkLayout";
import {
  COLLAGE_LAYOUTS,
  computeCollageLayout,
  createDefaultCollage,
} from "@/toolkit/imageEditor/collageLayout";
import type {
  CollageLayout,
  CollageSpec,
  CropHandle,
  CropRect,
  EditSpec,
  EncodedImage,
  JobSource,
  MosaicStroke,
  RenderJob,
  OutputFormat,
  ResizeSpec,
  RotateAngle,
  WatermarkMode,
  WatermarkSpec,
} from "@/toolkit/imageEditor/types";

import { prefersReducedMotion } from "@/toolkit/ui/motion";
import ImageEditorCompare from "./ImageEditorCompare";
import type { CompareRequest } from "./ImageEditorCompare";
import { MosaicPainter, MosaicPanel, MosaicToolbar } from "./ImageEditorMosaic";

/** 一次最多收几张。再多不是做不到，是记忆体与耐心都会先用完。 */
const MAX_FILES = 24;
/** 单档上限。超过这个大小，canvas 与 wasm heap 的风险高于工具本身的价值。 */
const MAX_FILE_BYTES = 40 * 1024 * 1024;
/** 预览的最长边（CSS 像素）。 */
const PREVIEW_MAX = 720;
/** 预览用点阵图的最长边。PREVIEW_MAX 的两倍，刚好够 2 倍像素密度的萤幕。 */
const PREVIEW_BITMAP_MAX = PREVIEW_MAX * 2;

interface EncodeResult {
  url: string;
  size: number;
  width: number;
  height: number;
  format: OutputFormat;
  /** 用哪些设定做出来的，跟目前设定对不上就代表过期了。 */
  key: string;
}

/** 按下「開始處理」当下的设定。整批都用这一份，处理途中再改设定不会混进来。 */
interface Snapshot extends OutputSettings {
  resize: ResizeSpec;
}

interface Item {
  id: number;
  file: File;
  name: string;
  originalSize: number;
  /** 缩小过的预览图；输出时由 Worker 从 file 重新解码原尺寸。 */
  preview: ImageBitmap | null;
  naturalWidth: number;
  naturalHeight: number;
  edit: EditSpec;
  status: "loading" | "ready" | "working" | "done" | "error";
  error: string | null;
  result: EncodeResult | null;
}

const FORMAT_LABELS: Record<OutputFormat, string> = {
  jpeg: "JPEG",
  webp: "WebP",
  avif: "AVIF",
  png: "PNG",
};

type WebpMode = "lossy" | "lossless";

const WEBP_MODES: readonly WebpMode[] = ["lossy", "lossless"];

const WEBP_MODE_LABELS: Record<WebpMode, string> = {
  lossy: "有損",
  lossless: "無損",
};

/** 缩放方式在 UI 上的顺序。有了这张表就不用对 Object.entries 的 string key 做断言。 */
const RESIZE_MODES: readonly ResizeSpec["mode"][] = ["original", "percent", "width", "longestEdge"];

/** 面板只有 17rem 宽，四个选项挤一排，标签要短；完整语意靠下面的输入栏与单位说明。 */
const RESIZE_LABELS: Record<ResizeSpec["mode"], string> = {
  original: "原始",
  percent: "百分比",
  width: "寬度",
  longestEdge: "最長邊",
};

const ASPECT_RATIOS: { label: string; value: number | null }[] = [
  { label: "自由", value: null },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "16:9", value: 16 / 9 },
];

const WATERMARK_MODES: readonly WatermarkMode[] = ["none", "text", "image", "tiledText"];

const WATERMARK_MODE_LABELS: Record<WatermarkMode, string> = {
  none: "無",
  text: "文字",
  image: "圖片",
  tiledText: "滿版文字",
};

/** 批次：N 张进 N 张出。拼贴：N 张合成一张。 */
type ToolMode = "batch" | "collage";

const TOOL_MODES: readonly ToolMode[] = ["batch", "collage"];

const TOOL_MODE_LABELS: Record<ToolMode, string> = {
  batch: "批次處理",
  collage: "拼貼",
};

const COLLAGE_LAYOUT_LABELS: Record<CollageLayout, string> = {
  grid: "網格",
  vertical: "垂直接圖",
  horizontal: "水平並排",
  justified: "自動排版",
};

const COLLAGE_FITS: readonly CollageSpec["fit"][] = ["cover", "contain"];

const COLLAGE_FIT_LABELS: Record<CollageSpec["fit"], string> = {
  cover: "裁切填滿",
  contain: "完整留白",
};

/** 座标换成百分比，裁切框才能不受预览显示尺寸影响地对齐。 */
const pct = (value: number, total: number) => `${((value / total) * 100).toFixed(3)}%`;

const HANDLE_CURSORS: Record<CropHandle, string> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  w: "ew-resize",
  e: "ew-resize",
  sw: "nesw-resize",
  s: "ns-resize",
  se: "nwse-resize",
};

/**
 * 把手的命中半径，单位是「萤幕上的 CSS 像素」。
 *
 * 不能写死画面座标：画面座标就是原图像素，同一颗把手在 800px 宽的图上是 12/800，
 * 在 6000px 的图上变成 12/6000，等于完全抓不到。先在萤幕上量，再换算回画面。
 */
const HANDLE_HIT_PX = 14;

/** 小于这个尺寸（画面像素）的新框一律当误触丢掉。 */
const MIN_CROP_PX = 8;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 复制成普通物件：一方面脱离 Solid 的 proxy 才能送进 Worker，一方面让 effect 追踪到每个栏位。 */
function cloneEdit(edit: EditSpec): EditSpec {
  return {
    ...edit,
    crop: edit.crop ? { ...edit.crop } : null,
    mosaic: {
      block: edit.mosaic.block,
      strokes: edit.mosaic.strokes.map(({ id, radius, points }) => ({ id, radius, points })),
    },
    resize: { ...edit.resize },
  };
}

function cloneWatermark(watermark: WatermarkSpec): WatermarkSpec {
  return {
    mode: watermark.mode,
    lang: document.documentElement.lang || undefined,
    text: { ...watermark.text },
    image: { ...watermark.image },
    tiledText: { ...watermark.tiledText },
  };
}

function singleJob(source: JobSource, format: OutputFormat, watermark: WatermarkSpec): RenderJob {
  return {
    kind: "single",
    source,
    watermark,
    // JPEG 不支援透明，先铺白底，否则透明区丢掉 alpha 会变成纯黑
    flattenBackground: format === "jpeg" ? "#ffffff" : null,
  };
}

function toEncodeResult(encoded: EncodedImage, format: OutputFormat, key: string): EncodeResult {
  const blob = new Blob([encoded.buffer], { type: MIME_TYPES[format] });
  return {
    url: URL.createObjectURL(blob),
    size: blob.size,
    width: encoded.width,
    height: encoded.height,
    format,
    key,
  };
}

/** navigator.deviceMemory 只有 Chromium 有，TypeScript 的 DOM 型别里没有。 */
function deviceMemoryGb(): number | undefined {
  const value: unknown = Reflect.get(navigator, "deviceMemory");
  return typeof value === "number" ? value : undefined;
}

function releaseResult(item: Item): void {
  if (item.result) URL.revokeObjectURL(item.result.url);
}

function downloadUrl(url: string, fileName: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.click();
}

function download(item: Item): void {
  if (!item.result) return;
  downloadUrl(item.result.url, outputFileName(item.name, item.result.format));
}

export default function ImageEditorTool() {
  let nextItemId = 1;

  const [items, setItems] = createStore<Item[]>([]);
  const [selectedId, setSelectedId] = createSignal<number | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [mode, setMode] = createSignal<ToolMode>("batch");

  // 输出设定是整批共用的
  const [format, setFormat] = createSignal<OutputFormat>("webp");
  /** null 代表沿用该格式的预设画质；使用者拉过滑桿之后才会有值。 */
  const [customQuality, setCustomQuality] = createSignal<number | null>(null);
  /** PNG 无损，能调的只有 oxipng 的最佳化强度，跟画质是不同的轴。 */
  const [pngLevel, setPngLevel] = createSignal(DEFAULT_PNG_LEVEL);
  /** WebP 可以切成 libwebp 的无损模式；此时画质滑桿变成「压缩要花多少力气」。 */
  const [webpLossless, setWebpLossless] = createSignal(false);
  const [resizeMode, setResizeMode] = createSignal<ResizeSpec["mode"]>("original");
  const [resizePercent, setResizePercent] = createSignal(75);
  const [resizeWidth, setResizeWidth] = createSignal(1600);
  const [resizeEdge, setResizeEdge] = createSignal(1920);

  // 浮水印跟输出设定一样是整批共用的，不放进 item.edit
  const [watermark, setWatermark] = createStore<WatermarkSpec>(createDefaultWatermark());
  const [watermarkImageName, setWatermarkImageName] = createSignal<string | null>(null);
  /** 换一张 Logo 就加一，结果指纹靠它分辨是不是同一张图。 */
  const [watermarkImageId, setWatermarkImageId] = createSignal(0);
  const [watermarkImageError, setWatermarkImageError] = createSignal<string | null>(null);

  // 拼贴同样是整批共用的设定；拼贴只会产出一份结果，所以另外存
  const [collage, setCollage] = createStore<CollageSpec>(createDefaultCollage());
  const [collageResult, setCollageResult] = createSignal<EncodeResult | null>(null);

  // 裁切／旋转／调色是逐张的，存在各自的 item.edit 里
  const [cropMode, setCropMode] = createSignal(false);
  /** 马赛克画笔。跟裁切、压缩对比一样会占用预览区，三者同时只能开一个。 */
  const [painting, setPainting] = createSignal(false);
  const [brush, setBrush] = createSignal(DEFAULT_BRUSH);
  /** 最后一次选的格子大小，还没涂过的图从这个值开始。 */
  const [mosaicBlock, setMosaicBlock] = createSignal(DEFAULT_MOSAIC_BLOCK);
  /** 正在画、还没放开的那一笔。放开才写进 item.edit。 */
  const [draftStroke, setDraftStroke] = createSignal<MosaicStroke | null>(null);

  /** 压缩对比。预设关着：打开才会下载编码器并开始试压。 */
  const [comparing, setComparing] = createSignal(false);
  const [aspectRatio, setAspectRatio] = createSignal<number | null>(null);

  const [processing, setProcessing] = createSignal(false);
  const [processedCount, setProcessedCount] = createSignal(0);
  const [batchSize, setBatchSize] = createSignal(0);

  const [canvasEl, setCanvasEl] = createSignal<HTMLCanvasElement | undefined>();
  let fileInputEl: HTMLInputElement | undefined;
  let stageEl: HTMLDivElement | undefined;
  const [dragOver, setDragOver] = createSignal(false);

  const selected = createMemo(() => items.find((item) => item.id === selectedId()) ?? null);

  const effectiveQuality = createMemo(() => customQuality() ?? defaultQuality(format()));

  /** 只有 WebP 有无损开关，其他格式选了也不该影响标签。 */
  const losslessWebp = createMemo(() => format() === "webp" && webpLossless());

  const resizeSpec = createMemo((): ResizeSpec => {
    switch (resizeMode()) {
      case "percent":
        return { mode: "percent", percent: resizePercent() };
      case "width":
        return { mode: "width", width: resizeWidth() };
      case "longestEdge":
        return { mode: "longestEdge", edge: resizeEdge() };
      default:
        return { mode: "original" };
    }
  });

  /** 目前选取图的旋转后画面尺寸，裁切框的座标系。 */
  const frame = createMemo(() => {
    const item = selected();
    return item
      ? rotatedFrameSize({ width: item.naturalWidth, height: item.naturalHeight }, item.edit)
      : { width: 0, height: 0 };
  });

  const predictedSize = createMemo(() => {
    const item = selected();
    return item
      ? outputSize(
          { width: item.naturalWidth, height: item.naturalHeight },
          { ...item.edit, resize: resizeSpec() },
        )
      : null;
  });

  const outputLabel = createMemo(() => {
    if (format() === "png") return `PNG／強度 ${pngLevel()}`;
    if (losslessWebp()) return `WebP 無損／力氣 ${effectiveQuality()}`;
    return `${FORMAT_LABELS[format()]}／畫質 ${effectiveQuality()}`;
  });

  const outputSettings = (): OutputSettings => ({
    format: format(),
    options: optionsForQuality(format(), effectiveQuality(), pngLevel(), webpLossless()),
    watermark,
    watermarkImageId: watermarkImageId(),
  });

  /** 做完之后设定又改过的那些图。设定改回去就会自动从这里消失。 */
  const staleIds = createMemo(() => {
    const settings = outputSettings();
    const resize = resizeSpec();
    const stale = new Set<number>();
    for (const item of items) {
      if (item.result && item.result.key !== batchResultKey(settings, resize, item.edit)) {
        stale.add(item.id);
      }
    }
    return stale;
  });

  /** 只统计跟目前设定一致的结果，过期的另外计数。 */
  const totals = createMemo(() => {
    let before = 0;
    let after = 0;
    let done = 0;
    for (const item of items) {
      if (!item.result || staleIds().has(item.id)) continue;
      before += item.originalSize;
      after += item.result.size;
      done += 1;
    }
    return { before, after, done };
  });

  const readyCount = createMemo(() => items.filter((item) => item.preview !== null).length);

  const batchSummary = createMemo(() => {
    const { before, after, done } = totals();
    const stale = staleIds().size;
    const parts: string[] = [];
    if (done > 0) {
      parts.push(
        `已完成 ${done} 張：${formatBytes(before)} → ${formatBytes(after)}（${formatSaving(before, after)}）`,
      );
    }
    if (stale > 0) parts.push(`${stale} 張的設定已變更，請重新處理`);
    return parts.length > 0 ? parts.join("；") : "設定好之後按「開始處理」";
  });

  /** 拼贴的来源：所有解码完成的图，顺序就是清单顺序（用 ↑↓ 调）。 */
  const collageSources = createMemo(() => {
    const sources: CollageSource[] = [];
    for (const item of items) {
      if (!item.preview) continue;
      sources.push({
        bitmap: item.preview,
        width: item.naturalWidth,
        height: item.naturalHeight,
        edit: item.edit,
      });
    }
    return sources;
  });

  /**
   * 拼贴的输出尺寸。纯数学，直接算真实设定下的版面，不必等预览渲染回报，
   * 也顺便拿到 clamped（撞到 canvas 单边上限被缩小过）。
   */
  const collageLayoutInfo = createMemo(() => {
    return computeCollageLayout(collageSources().map(collageSourceSize), collage);
  });

  const collageKey = createMemo(() =>
    collageResultKey(
      outputSettings(),
      collage,
      items.filter((item) => item.preview !== null),
    ),
  );

  const collageStale = createMemo(() => {
    const result = collageResult();
    return result !== null && result.key !== collageKey();
  });

  /**
   * 折叠起来的区块要在标题上显示现值，不然使用者得一个个点开找自己刚改过什么。
   *
   * 逐张的 `item.edit.resize` 一直是 original（缩放是整批设定，输出时才併进去），
   * 所以 isPristine 在这里等於「有没有转过、翻过、裁过」。
   */
  const geometryEdited = createMemo(() => {
    const edit = selected()?.edit;
    return edit ? !isPristine({ ...edit, mosaic: { block: 0, strokes: [] } }) : false;
  });

  const strokeCount = createMemo(() => selected()?.edit.mosaic.strokes.length ?? 0);
  /** 涂过的图显示它自己的格子大小，还没涂过的显示下一笔会用的大小。 */
  const activeBlock = createMemo(() => {
    const mosaic = selected()?.edit.mosaic;
    return mosaic && mosaic.strokes.length > 0 ? mosaic.block : mosaicBlock();
  });

  /** 拼贴模式看的是合成画面，只要有一张解码好就该显示；批次模式看选取的那一张。 */
  const canShowCanvas = createMemo(() =>
    mode() === "collage" ? collageSources().length > 0 : Boolean(selected()?.preview),
  );

  /** 对比看的是单张成品，拼贴没有这个检视。 */
  const compareActive = createMemo(
    () => comparing() && mode() === "batch" && Boolean(selected()?.preview),
  );

  /** 目前选取的图照现在的设定输出会是什么样子。key 没变就不会触发重新试压。 */
  const compareRequest = createMemo<CompareRequest | null>(
    () => {
      const item = selected();
      if (!compareActive() || !item) return null;
      const settings = outputSettings();
      const resize = resizeSpec();
      const watermarkSpec = cloneWatermark(watermark);
      if (watermarkSpec.mode !== "image") watermarkSpec.image.bitmap = null;
      return {
        key: `${item.id}:${batchResultKey(settings, resize, item.edit)}`,
        itemId: item.id,
        originalSize: item.originalSize,
        lossless: settings.format === "png" || losslessWebp(),
        label: outputLabel(),
        format: settings.format,
        options: settings.options,
        job: singleJob(
          {
            file: item.file,
            width: item.naturalWidth,
            height: item.naturalHeight,
            edit: { ...cloneEdit(item.edit), resize },
          },
          settings.format,
          watermarkSpec,
        ),
      };
    },
    null,
    { equals: (previous, next) => previous?.key === next?.key },
  );

  /** 裁切要在完整画面上拉框，跟对比检视不能同时开。 */
  function toggleCompare(): void {
    setComparing((value) => !value);
    if (comparing()) {
      setCropMode(false);
      setPainting(false);
    }
  }

  function toggleCrop(): void {
    setCropMode((value) => !value);
    if (cropMode()) {
      setComparing(false);
      setPainting(false);
    }
  }

  /** 手机版的面板在预览下方很远，按下「開始塗抹」时预览通常不在画面里，要带使用者回去。 */
  function revealStage(): void {
    if (!stageEl) return;
    const { top, bottom } = stageEl.getBoundingClientRect();
    const visible = Math.min(bottom, window.innerHeight) - Math.max(top, 0);
    if (visible >= (bottom - top) / 2) return;
    stageEl.scrollIntoView({
      block: "center",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  function togglePainting(): void {
    setPainting((value) => !value);
    if (painting()) {
      setComparing(false);
      setCropMode(false);
      revealStage();
    }
  }

  function setMosaic(update: (mosaic: EditSpec["mosaic"]) => EditSpec["mosaic"]): void {
    const item = selected();
    if (!item) return;
    setItems((candidate) => candidate.id === item.id, "edit", "mosaic", update);
  }

  function addStroke(stroke: MosaicStroke): void {
    const block = activeBlock();
    setMosaic((mosaic) => ({ block, strokes: [...mosaic.strokes, stroke] }));
  }

  function undoStroke(): void {
    setMosaic((mosaic) => ({ ...mosaic, strokes: mosaic.strokes.slice(0, -1) }));
  }

  function changeBlock(value: number): void {
    setMosaicBlock(value);
    setMosaic((mosaic) => ({ ...mosaic, block: value }));
  }

  /**
   * 读出这次预览需要的所有状态，回传真正动手画的函式；没东西可画就回传 null。
   *
   * 分成两步是因为 Solid 只追踪 effect 同步执行时读到的值，而画图要延到下一个画面才做。
   */
  function preparePreview(canvas: HTMLCanvasElement): (() => void) | null {
    // 对比检视开着时预览画布不在画面上
    if (compareActive()) return null;
    const pixelRatio = clampPixelRatio(window.devicePixelRatio);
    const watermarkSpec = cloneWatermark(watermark);

    if (mode() === "collage") {
      const sources = collageSources().map((source) => ({
        ...source,
        edit: cloneEdit(source.edit),
      }));
      if (sources.length === 0) return null;
      const spec = { ...collage };
      return () =>
        renderCollagePreview(canvas, sources, spec, watermarkSpec, PREVIEW_MAX, pixelRatio);
    }

    const item = selected();
    const preview = item?.preview;
    if (!item || !preview) return null;
    const natural = { width: item.naturalWidth, height: item.naturalHeight };
    const edit = cloneEdit(item.edit);
    const draft = draftStroke();
    if (draft) {
      edit.mosaic.block = activeBlock();
      edit.mosaic.strokes.push(draft);
    }
    return () =>
      renderPreview(canvas, preview, natural, edit, watermarkSpec, PREVIEW_MAX, pixelRatio);
  }

  // 预览：相关的设定一变就重画，但一个画面最多画一次 —— 拖滑桿时 input 事件比萤幕更新
  // 还密，每个事件都画的话工作只会越堆越多。
  let previewFrame = 0;
  createEffect(() => {
    cancelAnimationFrame(previewFrame);
    const canvas = canvasEl();
    if (!canvas) return;
    const draw = preparePreview(canvas);
    if (!draw) return;
    previewFrame = requestAnimationFrame(() => {
      try {
        draw();
      } catch (error) {
        setNotice(describeError(error));
      }
    });
  });

  function hasItem(id: number): boolean {
    return items.some((candidate) => candidate.id === id);
  }

  async function addFiles(fileList: FileList | File[] | null): Promise<void> {
    if (!fileList) return;
    const incoming = Array.from(fileList);
    const skipped: string[] = [];
    const accepted: File[] = [];

    for (const file of incoming) {
      if (!file.type.startsWith("image/")) {
        skipped.push(`${file.name}（不是圖片）`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        skipped.push(`${file.name}（超過 ${formatBytes(MAX_FILE_BYTES)}）`);
        continue;
      }
      if (items.length + accepted.length >= MAX_FILES) {
        skipped.push(`${file.name}（一次最多 ${MAX_FILES} 張）`);
        continue;
      }
      accepted.push(file);
    }

    setNotice(skipped.length > 0 ? `已略過：${skipped.join("、")}` : null);

    for (const file of accepted) {
      const id = nextItemId++;
      const item: Item = {
        id,
        file,
        name: file.name,
        originalSize: file.size,
        preview: null,
        naturalWidth: 0,
        naturalHeight: 0,
        edit: createDefaultEdit(),
        status: "loading",
        error: null,
        result: null,
      };
      setItems(items.length, item);
      if (selectedId() === null) setSelectedId(id);

      try {
        const { bitmap, naturalWidth, naturalHeight } = await decodePreview(
          file,
          PREVIEW_BITMAP_MAX,
        );
        // 解码期间可能已经被移除或清空
        if (!hasItem(id)) {
          bitmap.close();
          continue;
        }
        setItems((candidate) => candidate.id === id, {
          preview: bitmap,
          naturalWidth,
          naturalHeight,
          status: "ready",
        });
      } catch (error) {
        setItems((candidate) => candidate.id === id, {
          status: "error",
          error: `無法解碼：${describeError(error)}`,
        });
      }
    }
  }

  function onFileInput(event: Event & { currentTarget: HTMLInputElement }): void {
    const input = event.currentTarget;
    void addFiles(input.files);
    // 清掉 value，同一个档案才能被再次选取
    input.value = "";
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    setDragOver(false);
    void addFiles(event.dataTransfer?.files ?? null);
  }

  function onPaste(event: ClipboardEvent): void {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length > 0) void addFiles(files);
  }

  function releaseCollageResult(): void {
    const result = collageResult();
    if (result) URL.revokeObjectURL(result.url);
    setCollageResult(null);
  }

  function removeItem(item: Item): void {
    releaseResult(item);
    item.preview?.close();
    setItems(items.filter((candidate) => candidate.id !== item.id));
    if (selectedId() === item.id) {
      const next = items[0];
      setSelectedId(next ? next.id : null);
    }
  }

  /** 清单顺序就是拼贴的摆放顺序，所以要能调。 */
  function moveItem(item: Item, delta: -1 | 1): void {
    const index = items.findIndex((candidate) => candidate.id === item.id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    setItems(next);
  }

  function clearAll(): void {
    // 先取消：进行中的工作要确实收尾，「處理中」的状态才会解除
    cancelEncoding();
    for (const item of items) {
      releaseResult(item);
      item.preview?.close();
    }
    setItems([]);
    setSelectedId(null);
    setNotice(null);
    setProcessedCount(0);
    setPainting(false);
    setCropMode(false);
    releaseCollageResult();
    // 一并收掉 Worker，把 wasm 占的记忆体还给浏览器
    disposeCodecWorkers();
  }

  function rotate(delta: 90 | -90): void {
    const item = selected();
    if (!item) return;
    const next = (((item.edit.rotate + delta) % 360) + 360) % 360;
    // next 只会是 0/90/180/270：item.edit.rotate 本身是 RotateAngle，delta 只能是 ±90，
    // 模 360 之后必落在这四个值里，TS 推不出来但数学上是安全的窄化。
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 见上一行说明
    setItems((candidate) => candidate.id === item.id, "edit", "rotate", next as RotateAngle);
    // 画面转了，原本的裁切框在新座标系里已经没有意义
    setItems((candidate) => candidate.id === item.id, "edit", "crop", null);
    setHoverTarget(null);
  }

  function toggleFlip(axis: "flipH" | "flipV"): void {
    const item = selected();
    if (!item) return;
    setItems((candidate) => candidate.id === item.id, "edit", axis, !item.edit[axis]);
  }

  function resetEdit(): void {
    const item = selected();
    if (!item) return;
    setItems((candidate) => candidate.id === item.id, "edit", createDefaultEdit());
    setPainting(false);
    setCropMode(false);
    // 框没了，指标底下就不再有东西可抓；不重设的话游标会卡在 move/resize 的样子
    setHoverTarget(null);
  }

  function clearCrop(): void {
    const item = selected();
    if (!item) return;
    setItems((candidate) => candidate.id === item.id, "edit", "crop", null);
    setHoverTarget(null);
  }

  // ── 裁切框拖曳 ──────────────────────────────────────────────

  type DragSession =
    | { mode: "new"; start: FramePoint }
    | { mode: "move"; start: FramePoint; startRect: CropRect }
    | { mode: "resize"; handle: CropHandle; start: FramePoint; startRect: CropRect };

  let dragSession: DragSession | null = null;
  /** 没在拖的时候指标底下是什么，只拿来决定游标长相。 */
  const [hoverTarget, setHoverTarget] = createSignal<CropHandle | "move" | null>(null);

  /** 把裁切框写回 store，顺手正规化并压回画面范围。 */
  function writeCrop(item: Item, rect: CropRect | null): void {
    setItems(
      (candidate) => candidate.id === item.id,
      "edit",
      "crop",
      rect ? clampRectToFrame(rect, frame(), aspectRatio() !== null) : null,
    );
  }

  /** 把指标位置换算成「旋转后画面」的像素座标。 */
  function toFramePoint(event: PointerEvent, element: HTMLElement): FramePoint {
    const rect = element.getBoundingClientRect();
    const fx = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0;
    const fy = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0;
    const currentFrame = frame();
    return {
      x: Math.min(Math.max(fx, 0), 1) * currentFrame.width,
      y: Math.min(Math.max(fy, 0), 1) * currentFrame.height,
    };
  }

  /** 把手命中半径换算成画面座标；overlay 的显示尺寸跟画面尺寸不是 1:1。 */
  function hitSlop(element: HTMLElement): FramePoint {
    const rect = element.getBoundingClientRect();
    const currentFrame = frame();
    return {
      x: rect.width > 0 ? (HANDLE_HIT_PX / rect.width) * currentFrame.width : 0,
      y: rect.height > 0 ? (HANDLE_HIT_PX / rect.height) * currentFrame.height : 0,
    };
  }

  function onCropPointerDown(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const item = selected();
    if (!cropMode() || !item) return;
    const element = event.currentTarget;
    // 自己拿焦点，拖完就能直接用方向键微调，不必再点一次。
    // preventScroll 不能省：画布高到 60vh，文章里通常只露出一半，预设的 focus 会把它
    // 卷进视野 —— 页面在 pointerdown 当下位移，整段拖曳就从错的地方开始。
    element.focus({ preventScroll: true });
    element.setPointerCapture(event.pointerId);
    const point = toFramePoint(event, element);
    const existing = item.edit.crop ? normalizeRect(item.edit.crop) : null;

    if (existing) {
      const slop = hitSlop(element);
      const handle = handleAt(point, existing, slop.x, slop.y);
      if (handle) {
        dragSession = { mode: "resize", handle, start: point, startRect: existing };
        return;
      }
      if (isInsideRect(point, existing)) {
        dragSession = { mode: "move", start: point, startRect: existing };
        return;
      }
    }

    // 框外按下＝重画。这里刻意不先把旧框清掉：第一个 pointermove 本来就会整个覆写它，
    // 清了只是让「手滑点到框外一点点」变成没得复原的删除 —— 那跟原本「只能点第一次」
    // 是同一种难用。真的不想要框的话，面板上有「清除框」。
    dragSession = { mode: "new", start: point };
  }

  function onCropPointerMove(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const item = selected();
    const element = event.currentTarget;
    const session = dragSession;

    if (!session) {
      // 没在拖就只更新游标，让使用者看得出哪里抓得到、哪里是重画
      const existing = item?.edit.crop ? normalizeRect(item.edit.crop) : null;
      if (!existing) {
        setHoverTarget(null);
        return;
      }
      const slop = hitSlop(element);
      const point = toFramePoint(event, element);
      const handle = handleAt(point, existing, slop.x, slop.y);
      setHoverTarget(handle ?? (isInsideRect(point, existing) ? "move" : null));
      return;
    }

    if (!item) return;
    const point = toFramePoint(event, element);

    if (session.mode === "new") {
      writeCrop(
        item,
        fitAspect(
          {
            x: session.start.x,
            y: session.start.y,
            width: point.x - session.start.x,
            height: point.y - session.start.y,
          },
          aspectRatio(),
        ),
      );
      return;
    }

    if (session.mode === "move") {
      // 搬动只改位置：clampRectToFrame 会先夹尺寸再夹位置，撞到边会停住而不是被压扁
      writeCrop(item, {
        ...session.startRect,
        x: session.startRect.x + point.x - session.start.x,
        y: session.startRect.y + point.y - session.start.y,
      });
      return;
    }

    writeCrop(item, resizeCropRect(session.handle, session.startRect, point, aspectRatio()));
  }

  function onCropPointerUp(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const session = dragSession;
    if (!session) return;
    const element = event.currentTarget;
    if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId);
    dragSession = null;

    // 误触判定只对「新画」的框生效。搬动与拉把手时框本来就存在，拿同一把尺去量
    // 会变成手抖一下整个框就消失。
    if (session.mode !== "new") return;
    const item = selected();
    const crop = item?.edit.crop;
    if (item && crop && (crop.width < MIN_CROP_PX || crop.height < MIN_CROP_PX)) {
      writeCrop(item, null);
    }
  }

  /** 方向键微调：单按搬动 1px，Shift 一次 10px，Ctrl/Cmd 则是改大小。 */
  function onCropKeyDown(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    const item = selected();
    const crop = item?.edit.crop;
    if (!item || !crop) return;
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const dx = delta[0] * step;
    const dy = delta[1] * step;

    if (event.ctrlKey || event.metaKey) {
      writeCrop(
        item,
        fitAspect(
          {
            ...crop,
            width: Math.max(MIN_CROP_PX, crop.width + dx),
            height: Math.max(MIN_CROP_PX, crop.height + dy),
          },
          aspectRatio(),
        ),
      );
      return;
    }
    writeCrop(item, { ...crop, x: crop.x + dx, y: crop.y + dy });
  }

  /** 换比例时把现有的框一起改掉，不然按钮按下去画面没反应，看起来像坏了。 */
  function chooseAspectRatio(value: number | null): void {
    setAspectRatio(value);
    const item = selected();
    const crop = item?.edit.crop;
    if (!item || !crop || !value || value <= 0) return;
    // 绕着原本的中心重算，框才会留在原地而不是往左上角缩
    const fitted = normalizeRect(fitAspect(crop, value));
    writeCrop(item, {
      ...fitted,
      x: crop.x + (crop.width - fitted.width) / 2,
      y: crop.y + (crop.height - fitted.height) / 2,
    });
  }

  const cropCursor = createMemo(() => {
    const target = hoverTarget();
    if (!target) return "crosshair";
    return target === "move" ? "move" : HANDLE_CURSORS[target];
  });

  /** 裁切框换算成 CSS 百分比，overlay 才能不受显示尺寸影响地对齐。 */
  const cropStyle = createMemo(() => {
    const crop = selected()?.edit.crop;
    const currentFrame = frame();
    if (!crop || currentFrame.width <= 0 || currentFrame.height <= 0) return null;
    const rect = normalizeRect(crop);
    return `left:${pct(rect.x, currentFrame.width)};top:${pct(rect.y, currentFrame.height)};width:${pct(rect.width, currentFrame.width)};height:${pct(rect.height, currentFrame.height)}`;
  });

  // ── 输出 ────────────────────────────────────────────────────

  /** 依这批图的大小与装置能力决定同时编几张。 */
  function applyConcurrency(outputFormat: OutputFormat, sizes: number[]): void {
    setEncodeConcurrency(
      recommendedConcurrency({
        format: outputFormat,
        maxPixels: Math.max(1, ...sizes),
        cores: navigator.hardwareConcurrency,
        memoryGb: deviceMemoryGb(),
        touch: window.matchMedia("(pointer: coarse)").matches,
      }),
    );
  }

  /**
   * 固定住目前的设定。Logo 要另外复制一份：处理途中按「移除」会把原本那张关掉，
   * 还在排队的图就拿不到了。用完由呼叫端关闭。
   */
  async function takeSnapshot(): Promise<Snapshot> {
    const settings = outputSettings();
    const snapshot: Snapshot = {
      ...settings,
      watermark: cloneWatermark(watermark),
      resize: resizeSpec(),
    };
    const { bitmap } = snapshot.watermark.image;
    snapshot.watermark.image.bitmap =
      bitmap && snapshot.watermark.mode === "image" ? await createImageBitmap(bitmap) : null;
    return snapshot;
  }

  async function processItem(
    id: number,
    source: JobSource,
    key: string,
    snapshot: Snapshot,
  ): Promise<void> {
    try {
      const encoded = await encodeImage({
        format: snapshot.format,
        options: snapshot.options,
        job: singleJob(source, snapshot.format, snapshot.watermark),
        onStart: () => {
          setItems((candidate) => candidate.id === id, { status: "working", error: null });
        },
      });
      const item = items.find((candidate) => candidate.id === id);
      // 处理途中被移除了，结果没有地方放
      if (!item) return;
      releaseResult(item);
      setItems((candidate) => candidate.id === id, {
        status: "done",
        result: toEncodeResult(encoded, snapshot.format, key),
      });
    } catch (error) {
      const item = items.find((candidate) => candidate.id === id);
      if (!item) return;
      if (error instanceof EncodeCancelledError) {
        setItems((candidate) => candidate.id === id, { status: item.result ? "done" : "ready" });
        return;
      }
      releaseResult(item);
      setItems((candidate) => candidate.id === id, {
        status: "error",
        error: describeError(error),
        result: null,
      });
    }
  }

  async function processBatch(snapshot: Snapshot): Promise<void> {
    const jobs = items
      .filter((item) => item.preview !== null)
      .map((item) => {
        const source: JobSource = {
          file: item.file,
          width: item.naturalWidth,
          height: item.naturalHeight,
          edit: { ...cloneEdit(item.edit), resize: snapshot.resize },
        };
        return { id: item.id, source, key: batchResultKey(snapshot, snapshot.resize, source.edit) };
      });
    setBatchSize(jobs.length);
    applyConcurrency(
      snapshot.format,
      jobs.map(({ source }) => source.width * source.height),
    );
    await Promise.all(
      jobs.map(async ({ id, source, key }) => {
        await processItem(id, source, key, snapshot);
        setProcessedCount((count) => count + 1);
      }),
    );
  }

  /** 拼贴只编码一次：整张合成图在 Worker 里画好并编码，出来就是唯一的那个档案。 */
  async function processCollage(snapshot: Snapshot): Promise<void> {
    const included = items.filter((item) => item.preview !== null);
    if (included.length === 0) return;
    const spec = { ...collage };
    const sources = included.map((item) => ({
      id: item.id,
      file: item.file,
      width: item.naturalWidth,
      height: item.naturalHeight,
      edit: cloneEdit(item.edit),
    }));
    const key = collageResultKey(snapshot, spec, sources);
    setEncodeConcurrency(1);
    try {
      const encoded = await encodeImage({
        format: snapshot.format,
        options: snapshot.options,
        job: { kind: "collage", sources, collage: spec, watermark: snapshot.watermark },
      });
      releaseCollageResult();
      setCollageResult(toEncodeResult(encoded, snapshot.format, key));
    } catch (error) {
      if (!(error instanceof EncodeCancelledError)) setNotice(describeError(error));
    }
  }

  async function processAll(): Promise<void> {
    if (processing()) return;
    setProcessing(true);
    setProcessedCount(0);
    let snapshot: Snapshot | null = null;
    try {
      const target = mode();
      snapshot = await takeSnapshot();
      await (target === "collage" ? processCollage(snapshot) : processBatch(snapshot));
    } catch (error) {
      setNotice(describeError(error));
    } finally {
      snapshot?.watermark.image.bitmap?.close();
      trimCodecWorkers();
      setProcessing(false);
    }
  }

  function downloadCollage(): void {
    const result = collageResult();
    if (!result) return;
    downloadUrl(result.url, `collage.${EXTENSIONS[result.format]}`);
  }

  async function downloadAll(): Promise<void> {
    for (const item of items) {
      if (!item.result || staleIds().has(item.id)) continue;
      download(item);
      // 连续触发多个下载会被浏览器挡掉，隔开一点比较可靠
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  async function loadWatermarkImage(file: File): Promise<void> {
    setWatermarkImageError(null);
    try {
      const bitmap = await decodeImageFile(file);
      watermark.image.bitmap?.close();
      setWatermark("image", "bitmap", bitmap);
      setWatermarkImageId((id) => id + 1);
      setWatermarkImageName(file.name);
    } catch (error) {
      setWatermarkImageError(`無法解碼：${describeError(error)}`);
    }
  }

  function onWatermarkImageInput(event: Event & { currentTarget: HTMLInputElement }): void {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) void loadWatermarkImage(file);
  }

  function clearWatermarkImage(): void {
    watermark.image.bitmap?.close();
    setWatermark("image", "bitmap", null);
    setWatermarkImageName(null);
    setWatermarkImageError(null);
  }

  onMount(() => {
    window.addEventListener("paste", onPaste);
  });

  onCleanup(() => {
    window.removeEventListener("paste", onPaste);
    for (const item of items) {
      releaseResult(item);
      item.preview?.close();
    }
    releaseCollageResult();
    watermark.image.bitmap?.close();
    cancelAnimationFrame(previewFrame);
    disposeCodecWorkers();
  });

  return (
    <section class="iet" aria-label="圖片編輯與壓縮工具">
      <div
        class="iet-drop"
        classList={{ "is-over": dragOver() }}
        role="button"
        tabindex="0"
        onClick={() => fileInputEl?.click()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            fileInputEl?.click();
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => {
          setDragOver(false);
        }}
        onDrop={onDrop}
      >
        <span class="iet-drop-title">拖放圖片、貼上，或點此選擇檔案</span>
        <span class="iet-drop-hint">
          支援 JPEG / PNG / WebP / AVIF / GIF；一次最多 {MAX_FILES} 張，單檔上限{" "}
          {formatBytes(MAX_FILE_BYTES)}。所有處理都在你的瀏覽器完成，不會上傳。
        </span>
        <input
          ref={(el) => (fileInputEl = el)}
          type="file"
          accept="image/*"
          multiple
          data-testid="iet-file-input"
          onChange={onFileInput}
        />
      </div>

      <Show when={notice()}>
        <p class="iet-warn" style={{ margin: "0 1rem 0.5rem" }}>
          {notice()}
        </p>
      </Show>

      <Show when={items.length > 0}>
        <div class="iet-body">
          <div class="iet-stage-column" ref={(el) => (stageEl = el)}>
            <Show
              when={compareActive()}
              fallback={
                <div class="iet-stage">
                  <Show
                    when={canShowCanvas()}
                    fallback={
                      <p class="iet-stage-empty">
                        {selected()?.status === "loading"
                          ? "正在解碼…"
                          : (selected()?.error ?? "選一張圖片開始編輯")}
                      </p>
                    }
                  >
                    <div class="iet-canvas-wrap">
                      <canvas ref={setCanvasEl} class="iet-canvas" aria-label="預覽" />
                      <Show when={painting() && mode() === "batch" && selected()}>
                        {(item) => (
                          <MosaicPainter
                            natural={{
                              width: item().naturalWidth,
                              height: item().naturalHeight,
                            }}
                            edit={item().edit}
                            brush={brush()}
                            onDraft={setDraftStroke}
                            onCommit={addStroke}
                            onUndo={undoStroke}
                          />
                        )}
                      </Show>
                      <Show when={cropMode() && mode() === "batch"}>
                        <div
                          class="iet-cropper"
                          role="group"
                          aria-label="裁切範圍"
                          tabindex="0"
                          style={{ cursor: cropCursor() }}
                          onPointerDown={onCropPointerDown}
                          onPointerMove={onCropPointerMove}
                          onPointerUp={onCropPointerUp}
                          onPointerCancel={onCropPointerUp}
                          onPointerLeave={() => {
                            if (!dragSession) setHoverTarget(null);
                          }}
                          onKeyDown={onCropKeyDown}
                          // Chromium 会把「按住再往旁边移」判成原生拖曳而送出 pointercancel，
                          // 整段拖曳在第一个 pointermove 之后就断掉 —— 框跟着走一步就卡住。
                          // pointerdown 上的 preventDefault 挡不掉（滑鼠的相容事件不受它影响），
                          // 只有把 dragstart 本身挡下来才有用。
                          onDragStart={(event) => event.preventDefault()}
                        >
                          <Show when={cropStyle()}>
                            <div class="iet-crop-box" style={cropStyle() ?? undefined}>
                              {/* 把手只负责让使用者看得见抓点在哪，命中判定是在 cropper 上算几何的，
                            所以整盒维持 pointer-events: none，pointer capture 的目标不用改 */}
                              <For each={CROP_HANDLES}>
                                {(handle) => <span class={`iet-crop-handle is-${handle}`} />}
                              </For>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  </Show>
                </div>
              }
            >
              <ImageEditorCompare request={compareRequest()} paused={processing()} />
            </Show>
            <Show when={painting() && mode() === "batch"}>
              <MosaicToolbar
                brush={brush()}
                strokeCount={strokeCount()}
                onBrush={setBrush}
                onUndo={undoStroke}
                onDone={() => setPainting(false)}
              />
            </Show>
            <Show when={mode() === "batch"}>
              <button
                class="iet-btn"
                type="button"
                aria-pressed={comparing()}
                disabled={!selected()?.preview}
                data-testid="iet-compare-toggle"
                onClick={toggleCompare}
              >
                {comparing() ? "回到編輯預覽" : "壓縮前後對比"}
              </button>
            </Show>
          </div>

          <div class="iet-panel">
            <div class="iet-group">
              <div class="iet-group-title">
                <span>模式</span>
              </div>
              <div class="iet-segmented">
                <For each={TOOL_MODES}>
                  {(value) => (
                    <button
                      type="button"
                      aria-pressed={mode() === value}
                      data-testid={`iet-mode-${value}`}
                      onClick={() => setMode(value)}
                    >
                      {TOOL_MODE_LABELS[value]}
                    </button>
                  )}
                </For>
              </div>
              <p class="iet-note">
                {mode() === "collage"
                  ? "把清單裡的圖合成一張輸出。逐張的旋轉與翻轉會套用在各自的格子上。"
                  : "每張圖各自輸出一個檔案。"}
              </p>
            </div>

            <div class="iet-group">
              <div class="iet-group-title">
                <span>輸出</span>
                <span class="iet-group-value">{outputLabel()}</span>
              </div>
              <div class="iet-segmented">
                {OUTPUT_FORMATS.map((value) => (
                  <button
                    type="button"
                    aria-pressed={format() === value}
                    data-testid={`iet-format-${value}`}
                    onClick={() => {
                      setFormat(value);
                      // 换格式就回到该格式的预设画质：同一个数字在不同 codec 上的观感
                      // 并不通用，把 WebP 的 80 原封不动带到 AVIF 只会莫名变肥
                      setCustomQuality(null);
                    }}
                  >
                    {FORMAT_LABELS[value]}
                  </button>
                ))}
              </div>
              <Show when={format() === "webp"}>
                <div class="iet-segmented iet-reveal">
                  <For each={WEBP_MODES}>
                    {(value) => (
                      <button
                        type="button"
                        aria-pressed={webpLossless() === (value === "lossless")}
                        data-testid={`iet-webp-${value}`}
                        onClick={() => setWebpLossless(value === "lossless")}
                      >
                        {WEBP_MODE_LABELS[value]}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
              <Show
                when={isLossy(format())}
                fallback={
                  <>
                    <label class="iet-note" for="iet-png-level">
                      最佳化強度 {pngLevel()}／{PNG_LEVEL_MAX}
                    </label>
                    <input
                      id="iet-png-level"
                      class="iet-slider"
                      type="range"
                      min={PNG_LEVEL_MIN}
                      max={PNG_LEVEL_MAX}
                      step="1"
                      data-testid="iet-png-level"
                      value={pngLevel()}
                      onInput={(event) => {
                        setPngLevel(clampPngLevel(Number(event.currentTarget.value)));
                      }}
                    />
                    <p class="iet-note">
                      PNG 走無損（oxipng），只會重新整理檔案結構，畫質一點都不會掉；強度越高檔案越
                      小，但耗時成長得很快，四種格式裡就屬它最慢，大張照片可能要十幾秒。想真的大幅變小請改用
                      WebP 或 AVIF。
                    </p>
                  </>
                }
              >
                <label class="iet-note" for="iet-quality">
                  {losslessWebp() ? `壓縮力氣 ${effectiveQuality()}` : `畫質 ${effectiveQuality()}`}
                </label>
                <input
                  id="iet-quality"
                  class="iet-slider"
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  data-testid="iet-quality"
                  value={effectiveQuality()}
                  onInput={(event) => {
                    setCustomQuality(clampQuality(Number(event.currentTarget.value)));
                  }}
                />
                <Show when={losslessWebp()}>
                  <p class="iet-note iet-reveal">
                    逐像素無損，並保留透明。滑桿調的是壓縮花多少力氣：越大檔案越小、編碼越慢，畫質
                    一律不變。同一張 PNG 轉成無損 WebP 通常還能再小一截。
                  </p>
                </Show>
                <Show when={format() === "avif"}>
                  <p class="iet-note iet-reveal">
                    AVIF 壓縮率最好，但第一次使用要先下載 3.4 MB 的編碼器。
                  </p>
                </Show>
              </Show>
            </div>

            <Show when={mode() === "collage"}>
              <details class="iet-fold" open>
                <summary class="iet-group-title">
                  <span>拼貼版面</span>
                  <span class="iet-group-value" data-testid="iet-collage-output-size">
                    {collageLayoutInfo().width}×{collageLayoutInfo().height}
                  </span>
                </summary>
                <div class="iet-group iet-fold-body">
                  <div class="iet-segmented">
                    <For each={COLLAGE_LAYOUTS}>
                      {(value) => (
                        <button
                          type="button"
                          aria-pressed={collage.layout === value}
                          data-testid={`iet-collage-layout-${value}`}
                          onClick={() => setCollage("layout", value)}
                        >
                          {COLLAGE_LAYOUT_LABELS[value]}
                        </button>
                      )}
                    </For>
                  </div>
                  <p class="iet-note">
                    {collage.layout === "grid"
                      ? "等大方格，每格依「填滿方式」裁切或留白。"
                      : collage.layout === "vertical"
                        ? "全部等寬往下接，適合長截圖拼接；不裁切。"
                        : collage.layout === "horizontal"
                          ? "全部等高並排，適合 before/after；不裁切。"
                          : "保留每張原始比例的自動排版：每列等高、寬度按比例分配，一張都不裁。"}
                  </p>

                  <Show when={collage.layout === "grid" || collage.layout === "justified"}>
                    <div class="iet-row iet-reveal">
                      <span class="iet-note">
                        {collage.layout === "grid" ? "列數" : "每列約幾張"}
                      </span>
                      <input
                        type="number"
                        min="1"
                        max="8"
                        value={collage.columns}
                        data-testid="iet-collage-columns"
                        onInput={(event) =>
                          setCollage("columns", Number(event.currentTarget.value))
                        }
                        aria-label={collage.layout === "grid" ? "列數" : "每列約幾張"}
                      />
                    </div>
                  </Show>

                  <Show when={collage.layout === "grid"}>
                    <div class="iet-segmented iet-reveal">
                      <For each={COLLAGE_FITS}>
                        {(value) => (
                          <button
                            type="button"
                            aria-pressed={collage.fit === value}
                            data-testid={`iet-collage-fit-${value}`}
                            onClick={() => setCollage("fit", value)}
                          >
                            {COLLAGE_FIT_LABELS[value]}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>

                  <div class="iet-row">
                    <span class="iet-note">
                      {collage.layout === "horizontal" ? "輸出高度" : "輸出寬度"}
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="16383"
                      value={collage.targetSize}
                      data-testid="iet-collage-target-size"
                      onInput={(event) =>
                        setCollage("targetSize", Number(event.currentTarget.value))
                      }
                      aria-label={collage.layout === "horizontal" ? "輸出高度" : "輸出寬度"}
                    />
                    <span class="iet-note">px</span>
                  </div>

                  <div class="iet-row">
                    <span class="iet-note">間距</span>
                    <input
                      type="number"
                      min="0"
                      max="400"
                      value={collage.gap}
                      onInput={(event) => setCollage("gap", Number(event.currentTarget.value))}
                      aria-label="間距"
                    />
                    <span class="iet-note">px</span>
                    <input
                      type="color"
                      aria-label="底色"
                      value={collage.background}
                      onInput={(event) => setCollage("background", event.currentTarget.value)}
                    />
                  </div>

                  <Show when={collageLayoutInfo().clamped}>
                    <p class="iet-warn iet-reveal">
                      合成後超過單邊上限（16383px，WebP
                      編碼器的硬限制），已整體等比縮小。想要原尺寸請減少張數或 調低輸出寬度。
                    </p>
                  </Show>
                  <p class="iet-note">擺放順序就是下方清單的順序，用每一項的 ↑↓ 調整。</p>
                </div>
              </details>
            </Show>

            <Show when={mode() === "batch"}>
              <details class="iet-fold">
                <summary class="iet-group-title">
                  <span>尺寸</span>
                  <span class="iet-group-value">{RESIZE_LABELS[resizeMode()]}</span>
                </summary>
                <div class="iet-group iet-fold-body">
                  <div class="iet-segmented">
                    <For each={RESIZE_MODES}>
                      {(value) => (
                        <button
                          type="button"
                          aria-pressed={resizeMode() === value}
                          data-testid={`iet-resize-${value}`}
                          onClick={() => setResizeMode(value)}
                        >
                          {RESIZE_LABELS[value]}
                        </button>
                      )}
                    </For>
                  </div>
                  <Show when={resizeMode() === "percent"}>
                    <div class="iet-row iet-reveal">
                      <input
                        type="number"
                        min="1"
                        max="400"
                        value={resizePercent()}
                        onInput={(event) => setResizePercent(Number(event.currentTarget.value))}
                        aria-label="縮放百分比"
                      />
                      <span class="iet-note">%</span>
                    </div>
                  </Show>
                  <Show when={resizeMode() === "width"}>
                    <div class="iet-row iet-reveal">
                      <input
                        type="number"
                        min="1"
                        max="16383"
                        value={resizeWidth()}
                        onInput={(event) => setResizeWidth(Number(event.currentTarget.value))}
                        aria-label="目標寬度"
                      />
                      <span class="iet-note">px</span>
                    </div>
                  </Show>
                  <Show when={resizeMode() === "longestEdge"}>
                    <div class="iet-row iet-reveal">
                      <input
                        type="number"
                        min="1"
                        max="16383"
                        value={resizeEdge()}
                        onInput={(event) => setResizeEdge(Number(event.currentTarget.value))}
                        aria-label="最長邊上限"
                      />
                      <span class="iet-note">px（只縮不放）</span>
                    </div>
                  </Show>
                  <Show when={selected() && predictedSize()}>
                    <p class="iet-note iet-reveal">
                      {selected()?.naturalWidth}×{selected()?.naturalHeight} →{" "}
                      {predictedSize()?.width}×{predictedSize()?.height}
                    </p>
                  </Show>
                </div>
              </details>
            </Show>

            <details
              class="iet-fold"
              onToggle={(event) => {
                // 收起区块的时候要一起退出裁切模式，否则预览上会留着一层拉不掉的十字准线
                // 而画面上已经没有任何可以关掉它的控件了。裁切框本身存在 item.edit.crop，
                // 退出模式不会把它清掉。
                if (!event.currentTarget.open) setCropMode(false);
              }}
            >
              <summary class="iet-group-title">
                <span>旋轉與裁切</span>
                <span class="iet-group-value">{geometryEdited() ? "已調整" : "原樣"}</span>
              </summary>
              <div class="iet-group iet-fold-body">
                <div class="iet-icon-row">
                  <button
                    class="iet-btn"
                    type="button"
                    disabled={!selected()?.preview}
                    onClick={() => rotate(-90)}
                  >
                    ↺ 左轉
                  </button>
                  <button
                    class="iet-btn"
                    type="button"
                    disabled={!selected()?.preview}
                    onClick={() => rotate(90)}
                  >
                    ↻ 右轉
                  </button>
                  <button
                    class="iet-btn"
                    type="button"
                    aria-pressed={selected()?.edit.flipH ?? false}
                    disabled={!selected()?.preview}
                    onClick={() => toggleFlip("flipH")}
                  >
                    ⇄ 水平
                  </button>
                  <button
                    class="iet-btn"
                    type="button"
                    aria-pressed={selected()?.edit.flipV ?? false}
                    disabled={!selected()?.preview}
                    onClick={() => toggleFlip("flipV")}
                  >
                    ⇅ 垂直
                  </button>
                  {/* 裁切跟旋转翻转同一排：它自己占一行的时候只是一颗孤零零的按钮。
                      比例锁与清除框才是「进了裁切模式」之后才该出现的东西，那才值得独立一行 */}
                  <button
                    class="iet-btn"
                    type="button"
                    aria-pressed={cropMode()}
                    disabled={!selected()?.preview || mode() === "collage"}
                    data-testid="iet-crop-toggle"
                    onClick={toggleCrop}
                  >
                    ▣ 裁切
                  </button>
                </div>
                <Show when={cropMode() && mode() === "batch"}>
                  <div class="iet-icon-row iet-reveal">
                    <For each={ASPECT_RATIOS}>
                      {(ratio) => (
                        <button
                          class="iet-btn"
                          type="button"
                          aria-pressed={aspectRatio() === ratio.value}
                          onClick={() => chooseAspectRatio(ratio.value)}
                        >
                          {ratio.label}
                        </button>
                      )}
                    </For>
                    <button class="iet-btn" type="button" onClick={clearCrop}>
                      清除框
                    </button>
                  </div>
                  <p class="iet-note iet-reveal">
                    在預覽上拖曳選取要保留的範圍。框出來之後：拖框內可以整塊移動，拉四角或四邊可以改大小，
                    點框外重新畫一個。選取範圍取得焦點時，方向鍵微調位置（Shift 一次 10px），Ctrl/⌘
                    加方向鍵改大小。
                  </p>
                </Show>
                <Show when={mode() === "collage"}>
                  <p class="iet-note">
                    拼貼模式的預覽是合成畫面，沒有單張的座標系可以拉框，所以裁切先停用；旋轉與翻轉照樣
                    會套用在那一張自己的格子上。
                  </p>
                </Show>
              </div>
            </details>

            <details
              class="iet-fold"
              onToggle={(event) => {
                // 理由同裁切：收起来之后就没有地方可以关掉画笔了
                if (!event.currentTarget.open) setPainting(false);
              }}
            >
              <summary class="iet-group-title">
                <span>馬賽克</span>
                <span class="iet-group-value">
                  {strokeCount() > 0 ? `${strokeCount()} 筆` : "無"}
                </span>
              </summary>
              <MosaicPanel
                painting={painting() && mode() === "batch"}
                available={Boolean(selected()?.preview)}
                collage={mode() === "collage"}
                brush={brush()}
                block={activeBlock()}
                strokeCount={strokeCount()}
                onToggle={togglePainting}
                onBrush={setBrush}
                onBlock={changeBlock}
                onUndo={undoStroke}
                onClear={() => setMosaic((mosaic) => ({ ...mosaic, strokes: [] }))}
              />
            </details>

            <details class="iet-fold">
              <summary class="iet-group-title">
                <span>浮水印</span>
                <span class="iet-group-value">{WATERMARK_MODE_LABELS[watermark.mode]}</span>
              </summary>
              <div class="iet-group iet-fold-body">
                <div class="iet-segmented">
                  <For each={WATERMARK_MODES}>
                    {(watermarkMode) => (
                      <button
                        type="button"
                        aria-pressed={watermark.mode === watermarkMode}
                        data-testid={`iet-watermark-mode-${watermarkMode}`}
                        onClick={() => setWatermark("mode", watermarkMode)}
                      >
                        {WATERMARK_MODE_LABELS[watermarkMode]}
                      </button>
                    )}
                  </For>
                </div>

                <Show when={watermark.mode === "text"}>
                  <div class="iet-row iet-reveal">
                    <input
                      type="text"
                      placeholder="輸入浮水印文字"
                      value={watermark.text.text}
                      data-testid="iet-watermark-text-input"
                      onInput={(event) => setWatermark("text", "text", event.currentTarget.value)}
                    />
                  </div>
                  <div class="iet-row">
                    <input
                      type="color"
                      aria-label="文字顏色"
                      value={watermark.text.color}
                      onInput={(event) => setWatermark("text", "color", event.currentTarget.value)}
                    />
                    <input
                      class="iet-slider"
                      type="range"
                      min="0"
                      max="100"
                      aria-label="不透明度"
                      value={watermark.text.opacity}
                      onInput={(event) =>
                        setWatermark("text", "opacity", Number(event.currentTarget.value))
                      }
                    />
                    <span class="iet-note">{watermark.text.opacity}%</span>
                  </div>
                  <label class="iet-note" for="iet-watermark-text-size">
                    字級 {watermark.text.size}%
                  </label>
                  <input
                    id="iet-watermark-text-size"
                    class="iet-slider"
                    type="range"
                    min="2"
                    max="20"
                    value={watermark.text.size}
                    onInput={(event) =>
                      setWatermark("text", "size", Number(event.currentTarget.value))
                    }
                  />
                  <div class="iet-anchor-grid">
                    <For each={WATERMARK_ANCHORS}>
                      {(anchor) => (
                        <button
                          class="iet-btn"
                          type="button"
                          aria-pressed={watermark.text.anchor === anchor}
                          onClick={() => setWatermark("text", "anchor", anchor)}
                        >
                          {WATERMARK_ANCHOR_LABELS[anchor]}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>

                <Show when={watermark.mode === "image"}>
                  <div class="iet-row iet-reveal">
                    <input
                      type="file"
                      accept="image/*"
                      data-testid="iet-watermark-image-input"
                      onChange={onWatermarkImageInput}
                    />
                  </div>
                  <Show when={watermarkImageError()}>
                    <p class="iet-warn">{watermarkImageError()}</p>
                  </Show>
                  <Show when={watermarkImageName()}>
                    <p class="iet-note">
                      已載入：{watermarkImageName()}{" "}
                      <button class="iet-btn" type="button" onClick={clearWatermarkImage}>
                        移除
                      </button>
                    </p>
                  </Show>
                  <div class="iet-row">
                    <input
                      class="iet-slider"
                      type="range"
                      min="0"
                      max="100"
                      aria-label="不透明度"
                      value={watermark.image.opacity}
                      onInput={(event) =>
                        setWatermark("image", "opacity", Number(event.currentTarget.value))
                      }
                    />
                    <span class="iet-note">{watermark.image.opacity}%</span>
                  </div>
                  <label class="iet-note" for="iet-watermark-image-scale">
                    大小 {watermark.image.scale}%
                  </label>
                  <input
                    id="iet-watermark-image-scale"
                    class="iet-slider"
                    type="range"
                    min="5"
                    max="60"
                    value={watermark.image.scale}
                    onInput={(event) =>
                      setWatermark("image", "scale", Number(event.currentTarget.value))
                    }
                  />
                  <div class="iet-anchor-grid">
                    <For each={WATERMARK_ANCHORS}>
                      {(anchor) => (
                        <button
                          class="iet-btn"
                          type="button"
                          aria-pressed={watermark.image.anchor === anchor}
                          onClick={() => setWatermark("image", "anchor", anchor)}
                        >
                          {WATERMARK_ANCHOR_LABELS[anchor]}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>

                <Show when={watermark.mode === "tiledText"}>
                  <div class="iet-row iet-reveal">
                    <input
                      type="text"
                      placeholder="輸入重複鋪滿的文字"
                      value={watermark.tiledText.text}
                      data-testid="iet-watermark-tiled-text-input"
                      onInput={(event) =>
                        setWatermark("tiledText", "text", event.currentTarget.value)
                      }
                    />
                  </div>
                  <div class="iet-row">
                    <input
                      type="color"
                      aria-label="文字顏色"
                      value={watermark.tiledText.color}
                      onInput={(event) =>
                        setWatermark("tiledText", "color", event.currentTarget.value)
                      }
                    />
                    <input
                      class="iet-slider"
                      type="range"
                      min="0"
                      max="100"
                      aria-label="不透明度"
                      value={watermark.tiledText.opacity}
                      onInput={(event) =>
                        setWatermark("tiledText", "opacity", Number(event.currentTarget.value))
                      }
                    />
                    <span class="iet-note">{watermark.tiledText.opacity}%</span>
                  </div>
                  <label class="iet-note" for="iet-watermark-tiled-size">
                    字級 {watermark.tiledText.size}%
                  </label>
                  <input
                    id="iet-watermark-tiled-size"
                    class="iet-slider"
                    type="range"
                    min="2"
                    max="16"
                    value={watermark.tiledText.size}
                    onInput={(event) =>
                      setWatermark("tiledText", "size", Number(event.currentTarget.value))
                    }
                  />
                  <label class="iet-note" for="iet-watermark-tiled-angle">
                    角度 {watermark.tiledText.angle}°
                  </label>
                  <input
                    id="iet-watermark-tiled-angle"
                    class="iet-slider"
                    type="range"
                    min="-90"
                    max="90"
                    value={watermark.tiledText.angle}
                    onInput={(event) =>
                      setWatermark("tiledText", "angle", Number(event.currentTarget.value))
                    }
                  />
                  <label class="iet-note" for="iet-watermark-tiled-spacing">
                    間距 {watermark.tiledText.spacing}×
                  </label>
                  <input
                    id="iet-watermark-tiled-spacing"
                    class="iet-slider"
                    type="range"
                    min="1.2"
                    max="5"
                    step="0.1"
                    value={watermark.tiledText.spacing}
                    onInput={(event) =>
                      setWatermark("tiledText", "spacing", Number(event.currentTarget.value))
                    }
                  />
                </Show>
              </div>
            </details>

            <button
              class="iet-btn iet-btn-primary"
              type="button"
              disabled={processing() || readyCount() === 0}
              data-testid="iet-process"
              onClick={processAll}
            >
              {processing()
                ? mode() === "collage"
                  ? "合成中…"
                  : `處理中 ${processedCount()}/${batchSize()}…`
                : mode() === "collage"
                  ? `合成拼貼（${readyCount()} 張）`
                  : `開始處理（${readyCount()} 張）`}
            </button>
            <Show when={processing()}>
              <button
                class="iet-btn"
                type="button"
                data-testid="iet-cancel"
                onClick={cancelEncoding}
              >
                取消
              </button>
            </Show>
            <button
              class="iet-btn"
              type="button"
              disabled={!selected()?.preview}
              onClick={resetEdit}
            >
              重設這張的編輯
            </button>

            <Show when={collageResult()}>
              {(result) => (
                <div class="iet-group">
                  <div class="iet-group-title">
                    <span>拼貼結果</span>
                    <span class="iet-group-value">
                      {result().width}×{result().height}
                    </span>
                  </div>
                  <p class="iet-note">
                    {FORMAT_LABELS[result().format]}／{formatBytes(result().size)}
                  </p>
                  <Show when={collageStale()}>
                    <p class="iet-warn" data-testid="iet-collage-stale">
                      設定已變更，這份是舊的結果，請重新合成。
                    </p>
                  </Show>
                  <button
                    class="iet-btn"
                    type="button"
                    data-testid="iet-collage-download"
                    onClick={downloadCollage}
                  >
                    {collageStale() ? "下載舊版" : "下載拼貼"}
                  </button>
                </div>
              )}
            </Show>
          </div>
        </div>

        <ul class="iet-list" data-testid="iet-list">
          <For each={items}>
            {(item, index) => (
              <li class="iet-list-item">
                <div
                  class="iet-item"
                  classList={{ "is-selected": item.id === selectedId() }}
                  role="button"
                  tabindex="0"
                  onClick={() => setSelectedId(item.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedId(item.id);
                    }
                  }}
                >
                  <span class="iet-item-index">{index() + 1}</span>
                  <span class="iet-item-main">
                    <span class="iet-item-name" title={item.name}>
                      {item.name}
                    </span>
                    <span class="iet-item-meta">
                      <span>{formatBytes(item.originalSize)}</span>
                      <Show
                        when={item.status !== "working" && item.result}
                        fallback={
                          item.status === "working" ? (
                            <span class="iet-status">編碼中…</span>
                          ) : item.status === "loading" ? (
                            <span class="iet-status">解碼中…</span>
                          ) : item.error ? (
                            <span class="iet-error">{item.error}</span>
                          ) : (
                            <span class="iet-status">
                              {item.naturalWidth}×{item.naturalHeight}
                            </span>
                          )
                        }
                      >
                        {(result) => (
                          <>
                            <span>→ {formatBytes(result().size)}</span>
                            <Show when={staleIds().has(item.id)}>
                              <span class="iet-badge is-stale" data-testid="iet-stale">
                                設定已變更
                              </span>
                            </Show>
                            <span
                              class="iet-badge"
                              classList={{
                                "is-good": savingRatio(item.originalSize, result().size) > 0,
                                "is-bad": savingRatio(item.originalSize, result().size) < 0,
                              }}
                              data-testid="iet-saving"
                            >
                              {formatSaving(item.originalSize, result().size)}
                            </span>
                            <span>
                              {result().width}×{result().height}
                            </span>
                          </>
                        )}
                      </Show>
                    </span>
                  </span>
                  <span class="iet-item-actions">
                    <button
                      class="iet-btn"
                      type="button"
                      aria-label={`把 ${item.name} 往前移`}
                      disabled={index() === 0}
                      onClick={(event) => {
                        event.stopPropagation();
                        moveItem(item, -1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      class="iet-btn"
                      type="button"
                      aria-label={`把 ${item.name} 往後移`}
                      disabled={index() === items.length - 1}
                      onClick={(event) => {
                        event.stopPropagation();
                        moveItem(item, 1);
                      }}
                    >
                      ↓
                    </button>
                    <Show when={item.result}>
                      <button
                        class="iet-btn"
                        type="button"
                        data-testid="iet-download"
                        onClick={(event) => {
                          event.stopPropagation();
                          download(item);
                        }}
                      >
                        {staleIds().has(item.id) ? "下載舊版" : "下載"}
                      </button>
                    </Show>
                    <button
                      class="iet-btn"
                      type="button"
                      aria-label={`移除 ${item.name}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        removeItem(item);
                      }}
                    >
                      ✕
                    </button>
                  </span>
                </div>
              </li>
            )}
          </For>
        </ul>

        <div class="iet-actions">
          <span class="iet-summary">
            {mode() === "collage"
              ? collageStale()
                ? "設定已變更，請重新合成"
                : collageResult()
                  ? `已合成 ${readyCount()} 張：${collageResult()?.width}×${collageResult()?.height}／${formatBytes(collageResult()?.size ?? 0)}`
                  : "設定好版面之後按「合成拼貼」"
              : batchSummary()}
          </span>
          <span class="iet-spacer" />
          <Show
            when={mode() === "collage"}
            fallback={
              <button
                class="iet-btn"
                type="button"
                disabled={totals().done === 0}
                onClick={downloadAll}
              >
                全部下載
              </button>
            }
          >
            <button
              class="iet-btn"
              type="button"
              disabled={!collageResult() || collageStale()}
              onClick={downloadCollage}
            >
              下載拼貼
            </button>
          </Show>
          <button class="iet-btn" type="button" onClick={clearAll}>
            清空
          </button>
        </div>
      </Show>
    </section>
  );
}
