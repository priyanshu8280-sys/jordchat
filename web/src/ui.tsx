import { createEffect, createSignal, onCleanup, onMount, Show, splitProps, type JSX } from 'solid-js';
import { explain } from './engine.ts';

const paths = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16.2 16.2 20 20', back: 'M19 12H5m6-7-7 7 7 7', close: 'M6 6l12 12M18 6 6 18',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', send: 'M5 12h13M12 5l7 7-7 7', smile: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 14c2 3 6 3 8 0M9 9.5v.2M15 9.5v.2',
  chat: 'M4 5h16v11h-8l-4 4v-4H4z', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', down: 'M6 10l6 6 6-6',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 20c1-7 15-7 16 0', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1',
  eye: 'M2 12c5-8 15-8 20 0-5 8-15 8-20 0M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5', device: 'M7 3h10v18H7zM11 18h2', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  key: 'M8 12a4 4 0 1 0 0 8 4 4 0 0 0 0-8M11 13l9-9M16 8l3 3', list: 'M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1', out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9', stop: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M6 6l12 12', copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
};
export type IconName = keyof typeof paths;
export const Icon = (p: { name: IconName }) => <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[p.name]} /></svg>;
export const Verified = () => <svg class="verified" viewBox="0 0 24 24" role="img" aria-label="Verified admin"><path class="seal" d="M12 1.5l2.8 2.3 3.6-.3 1 3.5 3 2-1.2 3.4 1.2 3.4-3 2-1 3.5-3.6-.3L12 23.3l-2.8-2.3-3.6.3-1-3.5-3-2 1.2-3.4L1.6 9l3-2 1-3.5 3.6.3z" /><path class="tick" d="M7.5 12.3l3 3 6-6.3" /></svg>;
export const Logo = () => <img class="logo" src="/icon.svg" alt="" />;

const colours = 8;
const shade = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % colours;
export const Avatar = (p: { id: string; name: string; online?: boolean }) => (
  <span class={`avatar shade-${shade(p.id)}`} aria-hidden="true">
    {p.name.split(' ').filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()}
    <Show when={p.online}><i class="dot" /></Show>
  </span>
);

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
export function Form(p: { action: string; onSubmit: () => Promise<unknown>; children: JSX.Element; disabled?: boolean; danger?: boolean }) {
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
