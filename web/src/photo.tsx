import { createEffect, createSignal, onCleanup, onMount, Show } from 'solid-js';
import { explain, savePhoto, state } from './engine.ts';
import { Avatar } from './ui.tsx';

const VIEW = 280, SAVED = 384;

/** Shows the current photo with buttons to change or remove it. Choosing one opens the crop view. */
export function PhotoPicker() {
  let input!: HTMLInputElement;
  const [picture, setPicture] = createSignal<ImageBitmap | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const choose = async (file?: File) => {
    input.value = '';
    if (!file) return;
    setError('');
    try { setPicture(await createImageBitmap(file, { imageOrientation: 'from-image' })); } catch { setError('That file could not be opened. Choose a JPG, PNG or WebP picture.'); }
  };
  const save = async (blob: Blob | null) => {
    setBusy(true); setError('');
    try { await savePhoto(blob); setPicture(null); } catch (e) { setError(explain(e)); }
    setBusy(false);
  };
  return (
    <div class="photo">
      <Show when={picture()} fallback={<>
        <Avatar id={state.me!.id} name={state.me!.displayName} photo={state.me!.photo} />
        <div class="photo-buttons">
          <button type="button" class="secondary" disabled={busy()} onClick={() => input.click()}>{state.me!.photo ? 'Change photo' : 'Add photo'}</button>
          <Show when={state.me!.photo}><button type="button" class="secondary danger" disabled={busy()} onClick={() => save(null)}>Remove</button></Show>
        </div>
      </>}>{(p) => <Crop picture={p()} busy={busy()} onCancel={() => setPicture(null)} onSave={save} />}</Show>
      <input ref={input} type="file" accept="image/*" hidden aria-label="Choose a photo" onChange={(e) => choose(e.currentTarget.files?.[0])} />
      <Show when={error()}><p class="bad" role="alert">{error()}</p></Show>
    </div>
  );
}

function Crop(p: { picture: ImageBitmap; busy: boolean; onCancel: () => void; onSave: (blob: Blob) => void }) {
  let canvas!: HTMLCanvasElement;
  const picture = p.picture; // kept here because it is still needed while this view closes
  const [zoom, setZoom] = createSignal(1);
  const [at, setAt] = createSignal({ x: 0, y: 0 }); // how far the picture's centre is from the circle's centre
  const base = VIEW / Math.min(picture.width, picture.height);
  const keepInside = (x: number, y: number, z = zoom()) => {
    const roomX = Math.max(0, (picture.width * base * z - VIEW) / 2), roomY = Math.max(0, (picture.height * base * z - VIEW) / 2);
    setAt({ x: Math.max(-roomX, Math.min(roomX, x)), y: Math.max(-roomY, Math.min(roomY, y)) });
  };
  const resize = (z: number) => { const by = z / zoom(); setZoom(z); keepInside(at().x * by, at().y * by, z); };
  const draw = (to: HTMLCanvasElement, size: number) => {
    const c = to.getContext('2d')!, k = size / VIEW, w = picture.width * base * zoom() * k, h = picture.height * base * zoom() * k;
    c.imageSmoothingQuality = 'high';
    c.fillStyle = '#fff';
    c.fillRect(0, 0, size, size);
    c.drawImage(picture, size / 2 + at().x * k - w / 2, size / 2 + at().y * k - h / 2, w, h);
  };
  onMount(() => createEffect(() => draw(canvas, canvas.width)));
  onCleanup(() => picture.close());

  const save = async () => {
    // Drawing it again also removes hidden details such as where the photo was taken.
    const out = document.createElement('canvas');
    out.width = out.height = SAVED;
    draw(out, SAVED);
    for (const quality of [.86, .7, .5, .3]) {
      const blob = await new Promise<Blob | null>((ok) => out.toBlob(ok, 'image/jpeg', quality));
      if (blob && blob.size < 95_000) return p.onSave(blob);
    }
  };
  const fingers = new Map<number, PointerEvent>();
  const gap = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a!.clientX - b!.clientX, a!.clientY - b!.clientY); };
  const moved = (e: PointerEvent) => {
    const last = fingers.get(e.pointerId);
    if (!last) return;
    const before = fingers.size === 2 ? gap() : 0;
    fingers.set(e.pointerId, e);
    if (before) return resize(Math.max(1, Math.min(4, (zoom() * gap()) / before)));
    keepInside(at().x + e.clientX - last.clientX, at().y + e.clientY - last.clientY);
  };
  const keys: Record<string, [number, number]> = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };
  return (
    <>
      <canvas ref={canvas} class="crop" width={VIEW * 2} height={VIEW * 2} tabindex="0" role="img" aria-label="Your photo. Drag it, or use the arrow keys, to choose what shows in the circle."
        onPointerDown={(e) => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e); }} onPointerMove={moved}
        onPointerUp={(e) => fingers.delete(e.pointerId)} onPointerCancel={(e) => fingers.delete(e.pointerId)}
        onKeyDown={(e) => { const by = keys[e.key]; if (by) { e.preventDefault(); keepInside(at().x + by[0], at().y + by[1]); } }} />
      <label class="zoom"><span>Zoom</span><input type="range" min="1" max="4" step="0.01" value={zoom()} onInput={(e) => resize(Number(e.currentTarget.value))} /></label>
      <div class="pair"><button type="button" class="secondary" onClick={p.onCancel}>Cancel</button><button type="button" class="primary" disabled={p.busy} onClick={save}>{p.busy ? 'Saving' : 'Use photo'}</button></div>
    </>
  );
}
