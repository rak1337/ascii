// Where pictures come from: the built-in demo, an image or video file (open, drop or paste), or the
// camera. Each returns a renderer Source; live ones (video, camera, demo) are redrawn every frame.
import type { Source } from './engine/renderer';

export interface Live { source: Source; live: boolean; mirror: boolean; name: string; stop?: () => void }

export const demo = (): Live => ({ source: { kind: 'demo', size: { w: 960, h: 540 } }, live: true, mirror: false, name: 'demo' });

export async function fromFile(file: File): Promise<Live> {
  if (file.type.startsWith('video/')) return fromVideoUrl(URL.createObjectURL(file), file.name, true);
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name)) throw new Error(`Not an image or video: ${file.name}`);
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  return { source: { kind: 'image', el: bmp, size: { w: bmp.width, h: bmp.height } }, live: false, mirror: false, name: file.name, stop: () => bmp.close() };
}

async function fromVideoUrl(url: string, name: string, revoke: boolean): Promise<Live> {
  const v = Object.assign(document.createElement('video'), { src: url, muted: true, loop: true, playsInline: true, crossOrigin: 'anonymous' });
  await new Promise<void>((ok, no) => { v.onloadeddata = () => ok(); v.onerror = () => no(new Error(`Could not play ${name}`)); });
  await v.play().catch(() => {});
  return {
    source: { kind: 'video', el: v, size: { w: v.videoWidth, h: v.videoHeight } }, live: true, mirror: false, name,
    stop: () => { v.pause(); v.removeAttribute('src'); v.load(); if (revoke) URL.revokeObjectURL(url); },
  };
}

export async function camera(): Promise<Live> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera access in this browser.');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: 'user' }, audio: false });
  const v = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true });
  await new Promise<void>((ok) => { v.onloadeddata = () => ok(); });
  await v.play();
  return {
    source: { kind: 'video', el: v, size: { w: v.videoWidth, h: v.videoHeight } }, live: true, mirror: true, name: 'camera',
    stop: () => stream.getTracks().forEach((t) => t.stop()),
  };
}

/** The first image or video in a paste or drop, if any. */
export function fileFrom(items: DataTransferItemList | null | undefined, files?: FileList | null): File | null {
  for (const f of Array.from(files ?? [])) if (/^(image|video)\//.test(f.type)) return f;
  for (const it of Array.from(items ?? [])) if (it.kind === 'file' && /^(image|video)\//.test(it.type)) return it.getAsFile();
  return null;
}
