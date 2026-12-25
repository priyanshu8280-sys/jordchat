import { createEffect, createSignal, For, lazy, on, onCleanup, Show, Suspense } from 'solid-js';
import { explain, notify } from './engine.ts';
import { shrink } from './images.ts';
import { Icon, IconButton } from './ui.tsx';

const Emoji = lazy(() => import('./emoji.tsx'));
const drafts = new Map<string, string>();
const touch = matchMedia('(pointer: coarse)');
type Photo = { blob: Blob; url: string };

export function Composer(p: {
  id: string; placeholder: string; photos: { most: number; side: number; bytes: number }; reply: { name: string; text: string } | null; onCancelReply: () => void;
  onTyping?: () => void; onSend: (text: string, photos: Blob[]) => Promise<unknown>;
}) {
  let input!: HTMLTextAreaElement, file!: HTMLInputElement;
  const [text, setText] = createSignal('');
  const [photos, setPhotos] = createSignal<Photo[]>([]);
  const [emoji, setEmoji] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const fit = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
  const clearPhotos = () => { photos().forEach((x) => URL.revokeObjectURL(x.url)); setPhotos([]); };
  createEffect(on(() => p.id, (id) => {
    setText(drafts.get(id) ?? '');
    setEmoji(false);
    clearPhotos();
    // Focus once, after the slide-in ends. Phones keep the keyboard closed.
    const timer = setTimeout(() => { fit(); if (!touch.matches) input.focus({ preventScroll: true }); }, 260);
    onCleanup(() => clearTimeout(timer));
  }));
  createEffect(on(() => p.reply, (r) => r && input.focus({ preventScroll: true }), { defer: true }));
  onCleanup(clearPhotos);
  const change = (value: string) => { setText(value); drafts.set(p.id, value); queueMicrotask(fit); };
  const add = async (files: Iterable<File>) => {
    for (const f of [...files].slice(0, p.photos.most - photos().length)) {
      try { const blob = await shrink(f, p.photos.side, p.photos.bytes); setPhotos((l) => [...l, { blob, url: URL.createObjectURL(blob) }]); } catch (e) { notify((e as Error).message); }
    }
    file.value = '';
  };
  const ready = () => !busy() && (text().trim() !== '' || photos().length > 0);
  const submit = async () => {
    if (!ready()) return;
    const value = text().trim(), sending = photos().map((x) => x.blob);
    setBusy(sending.length > 0);
    change('');
    if (!emoji()) input.focus({ preventScroll: true });
    try { await p.onSend(value, sending); clearPhotos(); p.onCancelReply(); } catch (e) { change(value); notify(explain(e)); }
    setBusy(false);
  };
  const insert = (e: string) => { const at = input.selectionStart ?? text().length; change(text().slice(0, at) + e + text().slice(input.selectionEnd ?? at)); queueMicrotask(() => input.setSelectionRange(at + e.length, at + e.length)); };
  return (
    <footer class="composer">
      <Show when={p.reply}>{(r) => <div class="replying"><span><b>{r().name}</b><small>{r().text}</small></span><IconButton icon="close" label="Cancel reply" onClick={p.onCancelReply} /></div>}</Show>
      <Show when={photos().length}><div class="picked"><For each={photos()}>{(x) => <span><img src={x.url} alt="Photo to send" /><button type="button" aria-label="Remove photo" onClick={() => { URL.revokeObjectURL(x.url); setPhotos((l) => l.filter((y) => y !== x)); }}><Icon name="close" /></button></span>}</For></div></Show>
      <div class="composer-line">
        <div class="composer-box">
          <IconButton icon="clip" label="Add photo" onClick={() => file.click()} disabled={photos().length >= p.photos.most} />
          <input ref={file} type="file" accept="image/*" multiple={p.photos.most > 1} hidden aria-label="Choose photos" onChange={(e) => add(e.currentTarget.files ?? [])} />
          <textarea ref={input} rows="1" maxlength="4000" placeholder={p.placeholder} aria-label="Message" value={text()}
            onInput={(e) => { change(e.currentTarget.value); p.onTyping?.(); }} onFocus={() => touch.matches && setEmoji(false)}
            onPaste={(e) => { const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); add(files); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch.matches) { e.preventDefault(); submit(); } if (e.key === 'Escape') { setEmoji(false); p.onCancelReply(); } }} />
          <IconButton icon="smile" label="Emoji" aria-expanded={emoji()} onClick={() => { setEmoji(!emoji()); if (emoji()) input.blur(); }} />
        </div>
        <button type="button" class="send" aria-label="Send" disabled={!ready()} onPointerDown={(e) => e.preventDefault()} onClick={submit}><Icon name="send" /></button>
      </div>
      <Show when={emoji()}><Suspense fallback={<div class="emoji" />}><Emoji onPick={insert} /></Suspense></Show>
    </footer>
  );
}
