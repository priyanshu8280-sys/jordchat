import { createEffect, createSignal, For, onCleanup, onMount, Show, splitProps, type JSX } from 'solid-js';
import { explain } from './engine.ts';

const paths = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16.2 16.2 20 20', back: 'M19 12H5m6-7-7 7 7 7', close: 'M6 6l12 12M18 6 6 18',
  pencil: 'M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6M10 14l1-3.5L18.5 3l2.5 2.5L13.5 13z', send: 'M21 3 10 14M21 3l-6.5 18-4.5-7-7-4.5z', next: 'M9 6l6 6-6 6', people: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M2.5 20c.5-6.5 12.5-6.5 13 0M16 5.500a3.5 3.5 0 0 1 0 6.3M18.5 14.500c1.8.9 2.9 2.7 3 5.5', smile: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 14c2 3 6 3 8 0M9 9.5v.2M15 9.5v.2',
  chat: 'M4 5h16v11h-8l-4 4v-4H4z', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', down: 'M6 10l6 6 6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5', user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 20c1-7 15-7 16 0', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1',
  eye: 'M2 12c5-8 15-8 20 0-5 8-15 8-20 0M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', device: 'M7 3h10v18H7zM11 18h2', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  key: 'M8 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8M11 13l9-9M16 8l3 3', reply: 'M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6', forward: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6', star: 'M12 4l2.5 5 5.5.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.5-.8z', info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8v.1', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5', select: 'M4 5h6v6H4zM14 8l2 2 4-4M4 15h6v6H4zM14 18l2 2 4-4', more: 'M12 5.5v.1M12 12v.1M12 18.5v.1', clip: 'M19 11l-7.5 7.5a4.5 4.5 0 0 1-6.4-6.4L13 4.2a3 3 0 0 1 4.3 4.3l-7.7 7.6a1.5 1.5 0 0 1-2.2-2.1L14 7.5', groups: 'M12 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6M6 20c0-7 12-7 12 0M4.5 7.5a2.5 2.5 0 0 0 0 4.5M19.5 7.5a2.5 2.5 0 0 1 0 4.5M1.5 17c.2-1.5 1-2.5 2.2-3M22.5 17c-.2-1.5-1-2.5-2.2-3', channel: 'M4 10v4h3l8 4.5v-13L7 10zM18 9a4 4 0 0 1 0 6', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z', mute: 'M6 16v-5a6 6 0 0 1 9-5.2M18 11v5l2 2H8M10 21h4M4 4l16 16', bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4', tag: 'M4 4h8l8 8-8 8-8-8zM8 8v.1', plus: 'M12 5v14M5 12h14', scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16', refresh: 'M20 11a8 8 0 0 0-14.6-3.5L4 9M4 4v5h5M4 13a8 8 0 0 0 14.6 3.5L20 15M20 20v-5h-5', qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 20h2', restore: 'M4 12a8 8 0 1 0 2.5-5.8L4 8.5M4 4v4.5h4.5M12 8v4l3 2', broom: 'M14 4l6 6M12.5 6.5l5 5M11 8l5 5-4 7H4l1-3-2-1z', dm: 'M4 5h16v11h-9l-4 4v-4H4zM8 9h8M8 12h5',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1', out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9', stop: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M6 6l12 12', copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
};
export type IconName = keyof typeof paths;
export const Icon = (p: { name: IconName }) => <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[p.name]} /></svg>;
export const Verified = () => <svg class="verified" viewBox="0 0 24 24" role="img" aria-label="Blue tick"><path class="seal" d="M12 1.5l2.8 2.3 3.6-.3 1 3.5 3 2-1.2 3.4 1.2 3.4-3 2-1 3.5-3.6-.3L12 23.3l-2.8-2.3-3.6.3-1-3.5-3-2 1.2-3.4L1.6 9l3-2 1-3.5 3.6.3z" /><path class="tick" d="M7.5 12.3l3 3 6-6.3" /></svg>;
/** The blue tick, for admins and people JordChat trusts. Only admins also carry the word. */
export const Badge = (p: { verified?: boolean; admin?: boolean }) => <><Show when={p.verified || p.admin}><Verified /></Show><Show when={p.admin}><span class="admin-tag">Admin</span></Show></>;
export const mark = 'M576 295H800C858 295 892 330 892 385V555C892 675 805 757 680 757H522L385 818 441 709C396 672 374 622 374 552 402 598 448 627 505 627H632C684 627 715 596 715 545V405C715 345 668 312 576 295Z';
/** The mark on its tile: black on silver in the light theme, silver on black in the dark one. */
export const Logo = () => <span class="logo" aria-hidden="true"><svg viewBox="346 268 574 577"><path d={mark} /></svg></span>;
export const Name = () => <span class="name"><b>Jord</b>chat</span>;

const colours = 8;
const shade = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % colours;
/** The person's photo, or their initials when there is none or it cannot load. */
export function Avatar(p: { id: string; name: string; photo?: string | null; online?: boolean }) {
  const [broken, setBroken] = createSignal<string>();
  return (
    <span class={`avatar shade-${shade(p.id)}`} aria-hidden="true">
      {p.name.split(' ').filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()}
      <Show when={p.photo && broken() !== p.photo}><img src={'/api/photos/' + p.photo} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(p.photo!)} /></Show>
      <Show when={p.online}><i class="dot" /></Show>
    </span>
  );
}

/** Photos fill the screen. Swipe or use the arrow keys for the next one. */
export function Viewer(p: { photos: string[]; start?: number; onClose: () => void }) {
  let el!: HTMLDialogElement, strip!: HTMLDivElement;
  onMount(() => { el.showModal(); strip.children[p.start ?? 0]?.scrollIntoView({ behavior: 'instant', inline: 'center' }); });
  onCleanup(() => el.close());
  return (
    <dialog ref={el} class="viewer" aria-label="Photos" onCancel={(e) => { e.preventDefault(); p.onClose(); }}>
      <div class="strip" ref={strip} tabindex="0"><For each={p.photos}>{(src) => <div onClick={(e) => e.target === e.currentTarget && p.onClose()}><img src={src} alt="Photo" /></div>}</For></div>
      <IconButton icon="close" label="Close photos" onClick={p.onClose} />
    </dialog>
  );
}

/** A row of tabs with one highlight that slides between them. */
export function Tabs<T extends string>(p: { label: string; value: T; options: [T, JSX.Element][]; onChange: (value: T) => void; class?: string }) {
  const at = () => Math.max(0, p.options.findIndex(([v]) => v === p.value));
  return (
    <div class={'slide-tabs ' + (p.class ?? '')} role="group" aria-label={p.label} ref={(el) => el.style.setProperty('--count', String(p.options.length))}>
      <i ref={(el) => createEffect(() => { el.style.transform = `translateX(${at() * 100}%)`; })} />
      {p.options.map(([value, label]) => <button type="button" aria-pressed={p.value === value} onClick={() => p.onChange(value)}>{label}</button>)}
    </div>
  );
}

export const IconButton = (p: { icon: IconName; label: string } & JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
  const [own, rest] = splitProps(p, ['icon', 'label']);
  return <button type="button" class="icon-button" aria-label={own.label} title={own.label} {...rest}><Icon name={own.icon} /></button>;
};

export function Field(p: { label: string; hint?: string; error?: string; good?: boolean } & JSX.InputHTMLAttributes<HTMLInputElement>) {
  const [own, rest] = splitProps(p, ['label', 'hint', 'error', 'good']);
  const [shown, setShown] = createSignal(false);
  const note = () => own.error || own.hint;
  return (
    <label class="field">
      <span>{own.label}</span>
      <span class="input">
        <input {...rest} type={rest.type === 'password' && shown() ? 'text' : rest.type} aria-invalid={own.error ? true : undefined} />
        <Show when={rest.type === 'password'}><button type="button" onClick={() => setShown(!shown())}>{shown() ? 'Hide' : 'Show'}</button></Show>
      </span>
      <small class={own.error ? 'bad' : own.good ? 'good' : ''} aria-live="polite">{note()}</small>
    </label>
  );
}

/** A form that shows its own progress and errors. */
export function Form(p: { action: string; onSubmit: () => Promise<unknown>; children?: JSX.Element; disabled?: boolean; danger?: boolean }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (busy()) return;
      setBusy(true); setError('');
      try { await p.onSubmit(); } catch (err) { setError(explain(err)); }
      setBusy(false);
    }}>
      {p.children}
      <Show when={error()}><p class="bad" role="alert">{error()}</p></Show>
      <button class={p.danger ? 'primary danger' : 'primary'} disabled={busy() || p.disabled}>{busy() ? 'Please wait' : p.action}</button>
    </form>
  );
}

export function Dialog(p: { title: string; onClose: () => void; children: JSX.Element }) {
  let el!: HTMLDialogElement;
  onMount(() => el.showModal());
  onCleanup(() => el.close());
  return (
    <dialog ref={el} aria-label={p.title} onCancel={(e) => { e.preventDefault(); p.onClose(); }} onClick={(e) => e.target === el && p.onClose()}>
      <header><h2>{p.title}</h2><IconButton icon="close" label="Close" onClick={p.onClose} /></header>
      <div class="dialog-body">{p.children}</div>
    </dialog>
  );
}

export function RecoveryCodes(p: { codes: string[]; username: string; onDone: () => void }) {
  const [saved, setSaved] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  createEffect(() => p.codes && setCopied(false));
  const text = () => `JordChat recovery codes for @${p.username}\nEach code works once. Never share them with anyone.\n\n${p.codes.join('\n')}\n`;
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text()], { type: 'text/plain' }));
    a.download = 'jordchat-recovery-codes.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <>
      <p>If you forget your password, one of these codes is the only way back in. Each works once. No admin will ever ask you for them.</p>
      <ol class="codes">{p.codes.map((c) => <li>{c}</li>)}</ol>
      <div class="pair">
        <button type="button" class="secondary" onClick={download}>Download</button>
        <button type="button" class="secondary" onClick={() => navigator.clipboard.writeText(text()).then(() => setCopied(true))}>{copied() ? 'Copied' : 'Copy'}</button>
      </div>
      <label class="check"><input type="checkbox" checked={saved()} onChange={(e) => setSaved(e.currentTarget.checked)} /> I saved these codes somewhere safe</label>
      <button type="button" class="primary" disabled={!saved()} onClick={p.onDone}>Continue</button>
    </>
  );
}
