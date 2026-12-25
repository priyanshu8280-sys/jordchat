import jsQR from 'jsqr';
import { createSignal, onCleanup, onMount } from 'solid-js';
import { readCode } from './qr.tsx';
import { Icon, IconButton } from './ui.tsx';

const start = 'Point the camera at a JordChat QR code';
/** Reads JordChat codes with the camera, or from a saved picture. Nothing leaves the device. */
export default function Scanner(p: { onFound: (path: string) => void; onClose: () => void }) {
  let el!: HTMLDialogElement, video!: HTMLVideoElement, file!: HTMLInputElement;
  const [note, setNote] = createSignal(start);
  const canvas = document.createElement('canvas');
  let stream: MediaStream | undefined, timer = 0, done = false;
  const look = (from: CanvasImageSource, w: number, h: number, most: number) => {
    const k = Math.min(1, most / Math.max(w, h));
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    c.drawImage(from, 0, 0, canvas.width, canvas.height);
    const px = c.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(px.data, px.width, px.height)?.data ?? null;
  };
  const found = (text: string) => {
    const path = readCode(text);
    if (!path) return setNote('That is not a JordChat code.');
    done = true;
    navigator.vibrate?.(20);
    p.onFound(path);
  };
  const step = () => {
    if (done) return;
    if (video.readyState >= 2 && video.videoWidth) { const text = look(video, video.videoWidth, video.videoHeight, 640); if (text) found(text); }
    timer = window.setTimeout(step, 140);
  };
  onMount(async () => {
    el.showModal();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      if (done) return stream.getTracks().forEach((t) => t.stop());
      video.srcObject = stream;
      await video.play();
      step();
    } catch { if (note() === start) setNote('The camera is not available. Allow it for JordChat in your browser, or choose a picture of the code.'); }
  });
  onCleanup(() => { done = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); el.close(); });
  const pick = async (f?: File) => {
    file.value = '';
    if (!f) return;
    try { const b = await createImageBitmap(f); const text = look(b, b.width, b.height, 1400) ?? look(b, b.width, b.height, 700); b.close(); text ? found(text) : setNote('No QR code found in that picture.'); } catch { setNote('That picture could not be opened.'); }
  };
  return (
    <dialog ref={el} class="viewer scanner" aria-label="Scan a QR code" onCancel={(e) => { e.preventDefault(); p.onClose(); }}>
      <video ref={video} playsinline muted />
      <div class="frame"><i /></div>
      <div class="scan-foot"><p role="status">{note()}</p><button type="button" class="secondary" onClick={() => file.click()}><Icon name="qr" />Choose a picture</button><input ref={file} type="file" accept="image/*" hidden aria-label="Picture of a QR code" onChange={(e) => pick(e.currentTarget.files?.[0])} /></div>
      <IconButton icon="close" label="Close scanner" onClick={p.onClose} />
    </dialog>
  );
}
