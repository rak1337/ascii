// Exports: a still at up to 4K, the picture as plain text, and a recording of the motion.
import { cellsToText } from './engine/text';

export function download(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

/** Reads the canvas right after a render (the drawing buffer is only valid until the frame ends). */
export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('PNG encode failed'))), 'image/png'));
}

export function textOf(cells: Uint8Array, cols: number, rows: number, glyphs: string[]) {
  return cellsToText(cells, cols, rows, glyphs);
}

/** Picks a container the browser can record: WebM (VP9, then VP8) or MP4 (Safari). */
export function recordingType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const [mime, ext] of [['video/webm;codecs=vp9', 'webm'], ['video/webm;codecs=vp8', 'webm'], ['video/webm', 'webm'], ['video/mp4;codecs=avc1', 'mp4'], ['video/mp4', 'mp4']] as const) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return null;
}

export class Recorder {
  private rec: MediaRecorder | null = null;
  private parts: Blob[] = [];
  private type: { mime: string; ext: string } | null = null;

  get active() { return !!this.rec; }

  /** Starts recording the canvas. Bitrate scales with pixels: about 40 Mb/s at 4K. */
  start(canvas: HTMLCanvasElement, fps = 60) {
    this.type = recordingType();
    if (!this.type) throw new Error('This browser cannot record video.');
    const stream = canvas.captureStream(fps);
    const bits = Math.round(Math.min(60e6, Math.max(6e6, canvas.width * canvas.height * 4.8)));
    this.parts = [];
    this.rec = new MediaRecorder(stream, { mimeType: this.type.mime, videoBitsPerSecond: bits });
    this.rec.ondataavailable = (e) => { if (e.data.size) this.parts.push(e.data); };
    this.rec.start(250);
  }

  stop(): Promise<{ blob: Blob; ext: string }> {
    const rec = this.rec, type = this.type!;
    this.rec = null;
    return new Promise((ok) => {
      if (!rec) return ok({ blob: new Blob(), ext: type.ext });
      rec.onstop = () => { rec.stream.getTracks().forEach((t) => t.stop()); ok({ blob: new Blob(this.parts, { type: type.mime.split(';')[0] }), ext: type.ext }); };
      rec.stop();
    });
  }
}
