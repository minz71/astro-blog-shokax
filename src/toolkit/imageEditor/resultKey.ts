import type {
  CodecOptions,
  CollageSpec,
  EditSpec,
  OutputFormat,
  ResizeSpec,
  WatermarkSpec,
} from "./types";

/**
 * 「这份结果是用哪些设定做出来的」的指纹。
 *
 * 处理完把指纹存在结果里，之后只要目前设定算出来的指纹不同，就知道结果过期了。比起在
 * 每个控件的事件里各自标记，这样不会漏，而且设定改回去时结果会自动恢复有效。
 */

export interface OutputSettings {
  format: OutputFormat;
  options: CodecOptions;
  watermark: WatermarkSpec;
  /** ImageBitmap 没办法序列化，换图时由呼叫端递增这个编号。 */
  watermarkImageId: number;
}

/** 只取真的会影响画面的部分：没启用的模式、空白文字、还没选图都等于没有浮水印。 */
function watermarkSignature(watermark: WatermarkSpec, imageId: number): unknown {
  switch (watermark.mode) {
    case "text":
      return watermark.text.text.trim() ? ["text", { ...watermark.text }] : null;
    case "tiledText":
      return watermark.tiledText.text.trim() ? ["tiledText", { ...watermark.tiledText }] : null;
    case "image": {
      const { bitmap, opacity, scale, anchor } = watermark.image;
      return bitmap ? ["image", imageId, opacity, scale, anchor] : null;
    }
    default:
      return null;
  }
}

/** 逐张的 `resize` 一直是 original（缩放是整批设定），不列入。 */
function editSignature(edit: EditSpec): unknown {
  const { crop, mosaic } = edit;
  return [
    edit.rotate,
    edit.flipH,
    edit.flipV,
    crop ? [crop.x, crop.y, crop.width, crop.height] : null,
    // 笔画不会被修改，记编号就够；没有笔画时格子大小没有作用
    mosaic.strokes.length > 0 ? [mosaic.block, mosaic.strokes.map((stroke) => stroke.id)] : null,
  ];
}

function outputSignature(settings: OutputSettings): unknown {
  return [
    settings.format,
    settings.options,
    watermarkSignature(settings.watermark, settings.watermarkImageId),
  ];
}

export function batchResultKey(
  settings: OutputSettings,
  resize: ResizeSpec,
  edit: EditSpec,
): string {
  return JSON.stringify([outputSignature(settings), resize, editSignature(edit)]);
}

/** 拼贴的结果还取决于有哪些图、顺序如何。 */
export function collageResultKey(
  settings: OutputSettings,
  collage: CollageSpec,
  sources: readonly { id: number; edit: EditSpec }[],
): string {
  return JSON.stringify([
    outputSignature(settings),
    { ...collage },
    sources.map((source) => [source.id, editSignature(source.edit)]),
  ]);
}
