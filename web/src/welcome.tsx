import { createEffect, createSignal, Match, Show, Switch } from 'solid-js';
import { api } from './api.ts';
import { set, signedIn, state } from './engine.ts';
import { Scene } from './scene.tsx';
import { Field, Form, Logo, Name, RecoveryCodes, Tabs } from './ui.tsx';

type Mode = 'login' | 'register' | 'recover';
const [typedName, setTypedName] = createSignal('');
const [locked, setLocked] = createSignal(false);

export function Welcome(p: { joining: boolean }) {
  const [mode, setMode] = createSignal<Mode>('login');
  const change = (to: Mode) => { setMode(to); setTypedName(''); setLocked(false); };
  return (
    <main class="welcome">
      <Scene name={typedName()} locked={locked() || state.phase === 'codes'} />
      <div class="welcome-side">
        <section class="welcome-card">
          <div class="brand"><Logo /><Name /></div>
          <Show when={p.joining && state.phase !== 'codes'}><p class="joining">You scanned a group code. Log in or create an account to join.</p></Show>
          <Show when={state.phase !== 'codes'} fallback={<div class="step"><h1>Save your recovery codes</h1><RecoveryCodes codes={state.codes} username={state.me!.username} onDone={() => set({ codes: [], phase: 'ready' })} /></div>}>
            <Show when={mode() !== 'recover'}><Tabs label="Log in or create an account" value={mode() as 'login' | 'register'} options={[['login', 'Log in'], ['register', 'Create account']]} onChange={change} /></Show>
            <Switch>
              <Match when={mode() === 'login'}><div class="step"><Login /><p class="switch"><button type="button" onClick={() => change('recover')}>Forgot your password?</button></p></div></Match>
              <Match when={mode() === 'register'}><div class="step"><Register /></div></Match>
              <Match when={mode() === 'recover'}><div class="step"><Recover /><p class="switch"><button type="button" onClick={() => change('login')}>Back to log in</button></p></div></Match>
            </Switch>
          </Show>
        </section>
      </div>
    </main>
  );
}

function Login() {
  const [name, setName] = createSignal(''), [password, setPassword] = createSignal('');
  return (
    <>
      <h1>Welcome back</h1>
      <Form action="Log in" onSubmit={async () => { const r = await api('POST', '/api/auth/login', { username: name().trim(), password: password() }); await signedIn(r.me, r.session); }}>
        <Field label="Username" name="username" autocomplete="username" autocapitalize="none" spellcheck={false} required maxlength={40} value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        <Field label="Password" name="password" type="password" autocomplete="current-password" required value={password()} onInput={(e) => { setPassword(e.currentTarget.value); setLocked(e.currentTarget.value.length > 0); }} />
      </Form>
    </>
  );
}

function Register() {
  const [name, setName] = createSignal(''), [display, setDisplay] = createSignal(''), [password, setPassword] = createSignal('');
  const [check, setCheck] = createSignal<{ text: string; ok: boolean } | null>(null);
  let timer = 0;
  const typed = (value: string) => {
    const v = value.toLowerCase().replace(/\s/g, '');
    setName(v); setCheck(null); clearTimeout(timer);
    if (!v) return;
    if (!/^[a-z][a-z0-9_]{2,19}$/.test(v)) return void setCheck({ ok: false, text: 'Use 3 to 20 letters, numbers or _. Start with a letter.' });
    timer = window.setTimeout(async () => {
      const r = await api('GET', '/api/auth/available?username=' + v).catch(() => null);
      if (r && name() === v) setCheck(r.available ? { ok: true, text: `@${v} is available` } : { ok: false, text: r.reason === 'taken' ? 'That username is taken.' : 'That looks like an official account. Choose another.' });
    }, 300);
  };
  return (
    <>
      <h1>Create your account</h1>
      <p class="dim">No phone number or email needed.</p>
      <Form action="Create account" disabled={check()?.ok === false} onSubmit={async () => {
        const r = await api('POST', '/api/auth/register', { username: name(), displayName: display(), password: password() });
        await signedIn(r.me, r.session, r.recoveryCodes);
      }}>
        <Field label="Username" name="username" autocomplete="username" autocapitalize="none" spellcheck={false} required maxlength={20} value={name()} onInput={(e) => typed(e.currentTarget.value)} hint={check()?.ok ? check()!.text : undefined} good={check()?.ok} error={check()?.ok === false ? check()!.text : undefined} />
        <Field label="Your name" name="name" autocomplete="name" required maxlength={40} value={display()} onInput={(e) => { setDisplay(e.currentTarget.value); setTypedName(e.currentTarget.value); }} hint="People see this in chats." />
        <Field label="Password" name="password" type="password" autocomplete="new-password" required minlength={10} value={password()} onInput={(e) => { setPassword(e.currentTarget.value); setLocked(e.currentTarget.value.length >= 10); }}
          hint={password().length >= 10 ? 'Long enough' : password() ? `${10 - password().length} more to go. Three random words work well.` : 'At least 10 characters. Three random words work well.'} good={password().length >= 10} />
        <i class="meter"><i ref={(el) => createEffect(() => { el.style.transform = `scaleX(${Math.min(1, password().length / 10)})`; })} classList={{ full: password().length >= 10 }} /></i>
      </Form>
    </>
  );
}

function Recover() {
  const [name, setName] = createSignal(''), [code, setCode] = createSignal(''), [password, setPassword] = createSignal('');
  return (
    <>
      <h1>Use a recovery code</h1>
      <p class="dim">This sets a new password and logs out all your devices.</p>
      <Form action="Set new password" onSubmit={async () => { const r = await api('POST', '/api/auth/recover', { username: name().trim(), code: code(), newPassword: password() }); await signedIn(r.me, r.session); }}>
        <Field label="Username" name="username" autocomplete="username" autocapitalize="none" spellcheck={false} required value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        <Field label="Recovery code" name="code" autocomplete="off" autocapitalize="characters" spellcheck={false} required maxlength={40} placeholder="XXXX-XXXX-XXXX-XXXX" value={code()} onInput={(e) => setCode(e.currentTarget.value)} />
        <Field label="New password" name="new-password" type="password" autocomplete="new-password" required minlength={10} value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
      </Form>
    </>
  );
}
