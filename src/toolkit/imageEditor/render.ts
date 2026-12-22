import {
  MAX_DIMENSION,
  clampCropRect,
  outputSize,
  resolveTargetSize,
  rotatedFrameSize,
} from "./geometry";
import {
  computeTiledOrigins,
  resolveAnchorAlignment,
  resolveAnchorPoint,
  resolveImageOrigin,
} from "./watermarkLayout";
import { computeCollageLayout } from "./collageLayout";
import { mosaicGrid, mosaicRuns } from "./mosaic";
import type { CollageCell } from "./collageLayout";
import type {
  CollageSpec,
  EditSpec,
  ImageWatermarkSpec,
  JobSource,
  MosaicSpec,
  RenderJob,
  TextWatermarkSpec,
  TiledTextWatermarkSpec,
  WatermarkSpec,
} from "./types";

/** 浮水印离画面边缘的留白，画面短边的百分比；不做成滑桿，固定值就够用。 */
const WATERMARK_MARGIN_RATIO = 0.03;

function clampAlpha(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value / 100));
}

/**
 * canvas 绘制管线：解码、旋转/翻转、裁切、缩放、浮水印、拼贴。
 *
 * 全部走浏览器原生实作，不牵涉任何 wasm。同一份程式码跑在两个地方：
 * - 预览在主执行绪，画到 DOM 上的 canvas，来源是缩小过的预览用点阵图
 * - 输出在 codecWorker，画到 OffscreenCanvas，来源是从档案重新解码的原尺寸
 * 所以这个档案不能假设 `document` 存在。
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type AnyContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface Size {
  width: number;
  height: number;
}

/** 浏览器解码。带上 EXIF 方向，手机拍的直式照片才不会躺着。 */
export async function decodeImageFile(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // imageOrientation 不是所有浏览器都支援，退回预设行为也比整个失败好
    return await createImageBitmap(file);
  }
}

/**
 * 解码并缩成预览用的大小。
 *
 * 原尺寸点阵图不留着：一张 12MP 就是 48MB，24 张会吃掉超过 1GB，而预览根本用不到那么
 * 多像素。输出时由 Worker 从原始档案重新解码。
 */
export async function decodePreview(
  file: Blob,
  maxSize: number,
): Promise<{ bitmap: ImageBitmap; naturalWidth: number; naturalHeight: number }> {
  const full = await decodeImageFile(file);
  const { width, height } = full;
  const fit = maxSize / Math.max(width, height);
  if (fit >= 1) return { bitmap: full, naturalWidth: width, naturalHeight: height };
  try {
    const bitmap = await createImageBitmap(full, {
      resizeWidth: Math.max(1, Math.round(width * fit)),
      resizeHeight: Math.max(1, Math.round(height * fit)),
      resizeQuality: "high",
    });
    full.close();
    return { bitmap, naturalWidth: width, naturalHeight: height };
  } catch {
    // 缩不动就留原尺寸，只是比较吃记忆体，功能不受影响
    return { bitmap: full, naturalWidth: width, naturalHeight: height };
  }
}

function context2d(canvas: AnyCanvas): AnyContext {
  // 两个分支长得一样是刻意的：联集型别的 getContext 多载要先收窄才呼叫得了
  const ctx =
    "convertToBlob" in canvas
      ? canvas.getContext("2d", { alpha: true })
      : canvas.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("這個瀏覽器無法建立 canvas 2D 繪圖環境");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

function createCanvas(width: number, height: number): AnyCanvas {
  const w = Math.max(1, Math.min(Math.round(width), MAX_DIMENSION));
  const h = Math.max(1, Math.min(Math.round(height), MAX_DIMENSION));
  if (typeof document === "undefined") return new OffscreenCanvas(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

/** 中间用的 canvas 用完立刻归零，不等 GC —— 大图时同时留着两三张就是上百 MB。 */
function releaseCanvas(source: AnyCanvas | ImageBitmap): void {
  if ("close" in source) return;
  source.width = 0;
  source.height = 0;
}

/**
 * 把来源图以「旋转 + 翻转」后的样子画满整个 canvas。
 *
 * canvas 的宽高必须已经是旋转后的比例（用 rotatedFrameSize 算），这个函式只负责把
 * 内容铺满，不做裁切也不改变长宽比。预览与输出共用同一段几何，避免两边算出不同结果。
 */
function drawRotated(
  ctx: AnyContext,
  source: AnyCanvas | ImageBitmap,
  edit: EditSpec,
  targetWidth: number,
  targetHeight: number,
): void {
  const quarterTurn = edit.rotate === 90 || edit.rotate === 270;
  // 在旋转后的座标系里，图本身的宽高要跟着换轴
  const drawWidth = quarterTurn ? targetHeight : targetWidth;
  const drawHeight = quarterTurn ? targetWidth : targetHeight;

  ctx.save();
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  ctx.translate(targetWidth / 2, targetHeight / 2);
  if (edit.rotate !== 0) ctx.rotate((edit.rotate * Math.PI) / 180);
  // 先翻转再旋转（变换是由内往外套用），符合「先把照片镜像，再转正」的直觉
  if (edit.flipH || edit.flipV) {
    ctx.scale(edit.flipH ? -1 : 1, edit.flipV ? -1 : 1);
  }
  ctx.drawImage(source, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  ctx.restore();
}

/**
 * Worker 里没有 document，字型回退拿不到页面的语言，中文可能会选到日文或简体的字形。
 * 支援 ctx.lang 的浏览器就明确指定；不支援的不会走到 Worker（见 canRenderInWorker）。
 */
function applyTextLang(ctx: AnyContext, lang: string | undefined): void {
  if (lang && "lang" in ctx) Reflect.set(ctx, "lang", lang);
}

function drawTextWatermark(
  ctx: AnyContext,
  spec: TextWatermarkSpec,
  frameWidth: number,
  frameHeight: number,
): void {
  if (!spec.text.trim()) return;
  const fontSize = (spec.size / 100) * Math.min(frameWidth, frameHeight);
  if (fontSize < 1) return;
  const margin = Math.min(frameWidth, frameHeight) * WATERMARK_MARGIN_RATIO;
  const { textAlign, textBaseline } = resolveAnchorAlignment(spec.anchor);
  const { x, y } = resolveAnchorPoint(spec.anchor, frameWidth, frameHeight, margin, margin);

  ctx.save();
  ctx.globalAlpha = clampAlpha(spec.opacity);
  ctx.fillStyle = spec.color;
  ctx.font = `${fontSize}px sans-serif`;
  ctx.textAlign = textAlign;
  ctx.textBaseline = textBaseline;
  ctx.fillText(spec.text, x, y);
  ctx.restore();
}

function drawImageWatermark(
  ctx: AnyContext,
  spec: ImageWatermarkSpec,
  frameWidth: number,
  frameHeight: number,
): void {
  if (!spec.bitmap) return;
  const targetWidth = (spec.scale / 100) * frameWidth;
  if (targetWidth < 1) return;
  const targetHeight = targetWidth * (spec.bitmap.height / spec.bitmap.width);
  const margin = Math.min(frameWidth, frameHeight) * WATERMARK_MARGIN_RATIO;
  const point = resolveAnchorPoint(spec.anchor, frameWidth, frameHeight, margin, margin);
  const origin = resolveImageOrigin(spec.anchor, point, targetWidth, targetHeight);

  ctx.save();
  ctx.globalAlpha = clampAlpha(spec.opacity);
  ctx.drawImage(spec.bitmap, origin.x, origin.y, targetWidth, targetHeight);
  ctx.restore();
}

/** 以固定角度重复铺满整张画面，像证件照那样的满版文字浮水印。 */
function drawTiledTextWatermark(
  ctx: AnyContext,
  spec: TiledTextWatermarkSpec,
  frameWidth: number,
  frameHeight: number,
): void {
  if (!spec.text.trim()) return;
  const fontSize = (spec.size / 100) * Math.min(frameWidth, frameHeight);
  if (fontSize < 1) return;

  ctx.save();
  ctx.font = `${fontSize}px sans-serif`;
  const textWidth = ctx.measureText(spec.text).width;
  const cellWidth = textWidth + fontSize * spec.spacing;
  const cellHeight = fontSize * spec.spacing;
  const origins = computeTiledOrigins(frameWidth, frameHeight, cellWidth, cellHeight);

  ctx.globalAlpha = clampAlpha(spec.opacity);
  ctx.fillStyle = spec.color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.translate(frameWidth / 2, frameHeight / 2);
  ctx.rotate((spec.angle * Math.PI) / 180);
  for (const origin of origins) {
    ctx.fillText(spec.text, origin.x, origin.y);
  }
  ctx.restore();
}

/**
 * 把浮水印盖在画布的某一块区域上，位置与大小都以那块区域为准。
 *
 * 必须画在 `drawRotated` 的 `ctx.restore()` 之后：浮水印不该被照片的旋转/翻转一并套用。
 * 区域就是**裁切后**的画面 —— 以裁切前的整张图为准的话，裁掉右下角时右下角的浮水印
 * 会整个不见。
 */
function drawWatermark(
  ctx: AnyContext,
  watermark: WatermarkSpec,
  region: { x: number; y: number; width: number; height: number },
): void {
  if (watermark.mode === "none") return;
  ctx.save();
  // 滿版文字与超长文字会画出区域外，预览时那里是被裁掉的部分，不能弄脏
  ctx.beginPath();
  ctx.rect(region.x, region.y, region.width, region.height);
  ctx.clip();
  ctx.translate(region.x, region.y);
  applyTextLang(ctx, watermark.lang);
  switch (watermark.mode) {
    case "text":
      drawTextWatermark(ctx, watermark.text, region.width, region.height);
      break;
    case "image":
      drawImageWatermark(ctx, watermark.image, region.width, region.height);
      break;
    default:
      drawTiledTextWatermark(ctx, watermark.tiledText, region.width, region.height);
  }
  ctx.restore();
}

/**
 * 在来源图上盖马赛克。没有笔画时直接回传来源本身。
 *
 * 每一格是先把整张图缩成「一格一个像素」取平均，再放大回来，所以格子里不会留下任何
 * 原本的细节。格子怎么切由 `natural` 决定，预览用的小图跟输出用的原图会盖在同一处。
 */
function renderMosaic(
  source: ImageBitmap,
  natural: Size,
  mosaic: MosaicSpec,
): AnyCanvas | ImageBitmap {
  if (mosaic.strokes.length === 0) return source;
  const { width, height } = source;
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  ctx.drawImage(source, 0, 0);

  const grid = mosaicGrid(natural, mosaic.block);
  const averaged = createCanvas(grid.columns, grid.rows);
  drawDownscaled(source, 0, 0, width, height, averaged);

  ctx.imageSmoothingEnabled = false;
  for (const run of mosaicRuns(natural, mosaic)) {
    // 边界取整数像素：落在半个像素上会反锯齿，边缘就会透出底下的内容
    const left = Math.round((run.start * width) / grid.columns);
    const right = Math.round((run.end * width) / grid.columns);
    const top = Math.round((run.row * height) / grid.rows);
    const bottom = Math.round(((run.row + 1) * height) / grid.rows);
    // 先清空再画：半透明的平均色直接叠上去，原图会从底下透出来
    ctx.clearRect(left, top, right - left, bottom - top);
    ctx.drawImage(
      averaged,
      run.start,
      run.row,
      run.end - run.start,
      1,
      left,
      top,
      right - left,
      bottom - top,
    );
  }
  releaseCanvas(averaged);
  return canvas;
}

/**
 * 盖上马赛克并旋转/翻转后（未裁切、未缩放）的画面。什么都没改时直接回传来源本身，
 * 省掉一整张原尺寸 canvas。`scale` 只有拼贴预览会用到。
 */
function renderStaged(
  source: ImageBitmap,
  natural: Size,
  edit: EditSpec,
  scale = 1,
): AnyCanvas | ImageBitmap {
  const base = renderMosaic(source, natural, edit.mosaic);
  if (edit.rotate === 0 && !edit.flipH && !edit.flipV) return base;
  const frame = rotatedFrameSize(natural, edit);
  const staged = createCanvas(frame.width * scale, frame.height * scale);
  drawRotated(context2d(staged), base, edit, staged.width, staged.height);
  releaseCanvas(base);
  return staged;
}

/**
 * 画预览。刻意**不套用裁切与缩放**：裁切框由 DOM overlay 叠在上面显示，使用者才能
 * 看到框外被裁掉的部分；缩放只影响输出档，预览维持同样大小以免每次调数值画面跳动。
 *
 * `source` 是缩小过的预览图，`natural` 才是原图尺寸，也就是裁切框的座标系。
 */
export function renderPreview(
  canvas: HTMLCanvasElement,
  source: ImageBitmap,
  natural: Size,
  edit: EditSpec,
  watermark: WatermarkSpec,
  maxSize: number,
  pixelRatio = 1,
): void {
  const frame = rotatedFrameSize(natural, edit);
  const fit = Math.min(1, maxSize / Math.max(frame.width, frame.height));
  const scale = fit * clampPixelRatio(pixelRatio);
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));

  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = context2d(canvas);
  const base = renderMosaic(source, natural, edit.mosaic);
  drawRotated(ctx, base, edit, width, height);
  releaseCanvas(base);

  const crop = edit.crop
    ? clampCropRect(edit.crop, frame)
    : { x: 0, y: 0, width: frame.width, height: frame.height };
  const scaleX = width / frame.width;
  const scaleY = height / frame.height;
  drawWatermark(ctx, watermark, {
    x: crop.x * scaleX,
    y: crop.y * scaleY,
    width: crop.width * scaleX,
    height: crop.height * scaleY,
  });
}

/** 预览最多画到 2 倍像素密度，再高看不出差别只是更慢。 */
export function clampPixelRatio(pixelRatio: number): number {
  return Math.max(1, Math.min(pixelRatio, 2));
}

/**
 * 逐步减半的降采样。
 *
 * 单次 drawImage 从 4000px 缩到 800px，即使开了 imageSmoothingQuality: "high"，多数
 * 浏览器也只取有限的样本，结果会有明显的锯齿与摩尔纹。每次最多砍一半、砍到接近目标
 * 再做最后一次，画质明显好得多，而且成本只是几次额外的 GPU blit。
 */
function drawDownscaled(
  source: AnyCanvas | ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  target: AnyCanvas,
): void {
  let current = source;
  let cx = sx;
  let cy = sy;
  let cw = sw;
  let ch = sh;

  while (cw >= target.width * 2 && ch >= target.height * 2 && cw > 2 && ch > 2) {
    const nextW = Math.max(target.width, Math.floor(cw / 2));
    const nextH = Math.max(target.height, Math.floor(ch / 2));
    const step = createCanvas(nextW, nextH);
    context2d(step).drawImage(current, cx, cy, cw, ch, 0, 0, nextW, nextH);
    if (current !== source) releaseCanvas(current);
    current = step;
    cx = 0;
    cy = 0;
    cw = nextW;
    ch = nextH;
  }

  context2d(target).drawImage(current, cx, cy, cw, ch, 0, 0, target.width, target.height);
  if (current !== source) releaseCanvas(current);
}

/** 跑完整条编辑管线（旋转/翻转 → 裁切 → 缩放 → 浮水印），取出可以直接编码的 RGBA 像素。 */
function renderSingle(
  source: ImageBitmap,
  edit: EditSpec,
  watermark: WatermarkSpec,
  /**
   * 不支援透明的格式（JPEG）要先铺一层底色，否则透明区在丢掉 alpha 之后会变成纯黑。
   * 传 null 代表保留 alpha。
   */
  flattenBackground: string | null,
): ImageData {
  const staged = renderStaged(source, source, edit);

  const crop = edit.crop
    ? clampCropRect(edit.crop, { width: staged.width, height: staged.height })
    : { x: 0, y: 0, width: staged.width, height: staged.height };

  const target = resolveTargetSize(crop.width, crop.height, edit.resize);
  const output = createCanvas(target.width, target.height);
  const ctx = context2d(output);

  if (flattenBackground) {
    ctx.fillStyle = flattenBackground;
    ctx.fillRect(0, 0, output.width, output.height);
  }

  // 只有真的要缩小时才走多段降采样
  if (output.width < crop.width && output.height < crop.height) {
    drawDownscaled(staged, crop.x, crop.y, crop.width, crop.height, output);
  } else {
    ctx.drawImage(
      staged,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      output.width,
      output.height,
    );
  }
  releaseCanvas(staged);

  // 浮水印最后才盖：以成品画面定位，字也是在最终解析度上画的，不会跟着照片一起缩糊
  drawWatermark(ctx, watermark, { x: 0, y: 0, width: output.width, height: output.height });

  const pixels = ctx.getImageData(0, 0, output.width, output.height);
  releaseCanvas(output);
  return pixels;
}

// ── 拼贴 ──────────────────────────────────────────────────────

/** 预览用的拼贴来源：缩小过的点阵图 + 原图尺寸。 */
export interface CollageSource extends Size {
  bitmap: ImageBitmap;
  edit: EditSpec;
}

/** 版面只看长宽比，所以要餵「旋转 + 裁切之后」的尺寸（缩放交给拼贴自己的输出尺寸）。 */
export function collageSourceSize(source: Size & { edit: EditSpec }): Size {
  return outputSize(
    { width: source.width, height: source.height },
    { ...source.edit, resize: { mode: "original" } },
  );
}

/**
 * 画一格。
 *
 * `cell.source*` 是以「原图尺寸、旋转并裁切之后」的画面为座标系；`bitmap` 可能是缩小过的
 * 预览图，所以取样前要先加回裁切偏移，再换算成 bitmap 的实际比例。
 */
function drawCollageCell(
  ctx: AnyContext,
  bitmap: ImageBitmap,
  source: Size & { edit: EditSpec },
  cell: CollageCell,
  quality: "preview" | "output",
): void {
  const { edit } = source;
  const frame = rotatedFrameSize(source, edit);
  const crop = edit.crop ? clampCropRect(edit.crop, frame) : { x: 0, y: 0 };

  // 预览只需要格子那么大的画面，没必要先转出一张全尺寸的
  const available = bitmap.width / source.width;
  const needed = Math.max(cell.width / cell.sourceWidth, cell.height / cell.sourceHeight);
  const scale = quality === "preview" ? Math.min(available, needed) : available;
  const staged = renderStaged(bitmap, source, edit, scale);

  const ratioX = staged.width / frame.width;
  const ratioY = staged.height / frame.height;
  const sx = (crop.x + cell.sourceX) * ratioX;
  const sy = (crop.y + cell.sourceY) * ratioY;
  const sw = cell.sourceWidth * ratioX;
  const sh = cell.sourceHeight * ratioY;

  // 缩超过一半就走多段降采样，理由跟 drawDownscaled 的注释一样
  if (quality === "output" && sw >= cell.width * 2 && sh >= cell.height * 2) {
    const stepped = createCanvas(cell.width, cell.height);
    drawDownscaled(staged, sx, sy, sw, sh, stepped);
    ctx.drawImage(stepped, cell.x, cell.y, cell.width, cell.height);
    releaseCanvas(stepped);
  } else {
    ctx.drawImage(staged, sx, sy, sw, sh, cell.x, cell.y, cell.width, cell.height);
  }
  releaseCanvas(staged);
}

function fillCollageBackground(ctx: AnyContext, size: Size, background: string): void {
  ctx.clearRect(0, 0, size.width, size.height);
  // 间距与 contain 的留白一律铺底色：留着透明的话输出 JPEG 会变成黑块
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size.width, size.height);
}

/**
 * 画拼贴预览。
 *
 * 版面先按真实设定算一次（纯数学、几乎不花钱）取得输出比例，再把 `targetSize` 与 `gap`
 * **同比例**缩到预览大小重算一次——只缩 targetSize 不缩 gap 的话，预览的间距看起来会比
 * 成品粗。
 */
export function renderCollagePreview(
  canvas: HTMLCanvasElement,
  sources: readonly CollageSource[],
  spec: CollageSpec,
  watermark: WatermarkSpec,
  maxSize: number,
  pixelRatio = 1,
): void {
  const sizes = sources.map(collageSourceSize);
  const full = computeCollageLayout(sizes, spec);
  const fit = Math.min(1, maxSize / Math.max(full.width, full.height));
  const scale = fit * clampPixelRatio(pixelRatio);
  const layout = computeCollageLayout(sizes, {
    ...spec,
    targetSize: Math.max(1, spec.targetSize * scale),
    gap: spec.gap * scale,
  });

  if (canvas.width !== layout.width) canvas.width = layout.width;
  if (canvas.height !== layout.height) canvas.height = layout.height;

  const ctx = context2d(canvas);
  fillCollageBackground(ctx, layout, spec.background);
  for (const cell of layout.cells) {
    const source = sources[cell.index];
    if (source) drawCollageCell(ctx, source.bitmap, source, cell, "preview");
  }
  // 浮水印只盖一次，盖在合成好的整张图上
  drawWatermark(ctx, watermark, { x: 0, y: 0, width: canvas.width, height: canvas.height });
}

/** 合成拼贴成品。来源逐张解码、画完就关掉，24 张大图也不会同时躺在记忆体里。 */
async function renderCollage(
  sources: readonly JobSource[],
  spec: CollageSpec,
  watermark: WatermarkSpec,
): Promise<ImageData> {
  const layout = computeCollageLayout(sources.map(collageSourceSize), spec);
  const canvas = createCanvas(layout.width, layout.height);
  const ctx = context2d(canvas);
  fillCollageBackground(ctx, layout, spec.background);

  for (const cell of layout.cells) {
    const source = sources[cell.index];
    if (!source) continue;
    const bitmap = await decodeImageFile(source.file);
    drawCollageCell(ctx, bitmap, source, cell, "output");
    bitmap.close();
  }

  drawWatermark(ctx, watermark, { x: 0, y: 0, width: canvas.width, height: canvas.height });
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  releaseCanvas(canvas);
  return pixels;
}

// ── 输出工作 ──────────────────────────────────────────────────

/** 从原始档案跑到 RGBA 像素。平常在 Worker 里执行，不支援的浏览器才在主执行绪跑。 */
export async function renderJob(job: RenderJob): Promise<ImageData> {
  if (job.kind === "collage") return await renderCollage(job.sources, job.collage, job.watermark);
  const bitmap = await decodeImageFile(job.source.file);
  try {
    return renderSingle(bitmap, job.source.edit, job.watermark, job.flattenBackground);
  } finally {
    bitmap.close();
  }
}

/**
 * 这份工作能不能整份丢给 Worker 画。
 *
 * 两个条件：OffscreenCanvas 要有 2D 环境（Safari 16.4 之前没有）；有文字浮水印时还要能
 * 指定 ctx.lang，否则中文字形可能跟预览对不上。
 */
export function canRenderInWorker(watermark: WatermarkSpec): boolean {
  if (typeof OffscreenCanvas === "undefined") return false;
  try {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d");
    if (!ctx) return false;
    const hasText = watermark.mode === "text" || watermark.mode === "tiledText";
    return !hasText || "lang" in ctx;
  } catch {
    return false;
  }
}
