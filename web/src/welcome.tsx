import { createSignal, Match, Show, Switch } from 'solid-js';
import { api } from './api.ts';
import { set, signedIn, state } from './engine.ts';
import { Field, Form, Logo, RecoveryCodes } from './ui.tsx';

export function Welcome() {
  const [mode, setMode] = createSignal<'login' | 'register' | 'recover'>('login');
  return (
    <main class="welcome">
      <section class="welcome-card">
        <Logo />
        <Show when={state.phase !== 'codes'} fallback={<><h1>Save your recovery codes</h1><RecoveryCodes codes={state.codes} username={state.me!.username} onDone={() => set({ codes: [], phase: 'ready' })} /></>}>
          <Switch>
            <Match when={mode() === 'login'}><Login /><p class="switch">New here? <button type="button" onClick={() => setMode('register')}>Create an account</button></p><p class="switch"><button type="button" onClick={() => setMode('recover')}>Forgot your password?</button></p></Match>
            <Match when={mode() === 'register'}><Register /><p class="switch">Already have an account? <button type="button" onClick={() => setMode('login')}>Log in</button></p></Match>
            <Match when={mode() === 'recover'}><Recover /><p class="switch"><button type="button" onClick={() => setMode('login')}>Back to log in</button></p></Match>
          </Switch>
        </Show>
      </section>
    </main>
  );
}

function Login() {
  const [name, setName] = createSignal(''), [password, setPassword] = createSignal('');
  return (
    <>
      <h1>Log in to JordChat</h1>
      <Form action="Log in" onSubmit={async () => { const r = await api('POST', '/api/auth/login', { username: name().trim(), password: password() }); await signedIn(r.me, r.session); }}>
        <Field label="Username" name="username" autocomplete="username" autocapitalize="none" spellcheck={false} required maxlength={40} value={name()} onInput={(e) => setName(e.currentTarget.value)} />
        <Field label="Password" name="password" type="password" autocomplete="current-password" required value={password()} onInput={(e) => setPassword(e.currentTarget.value)} />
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
        <Field label="Your name" name="name" autocomplete="name" required maxlength={40} value={display()} onInput={(e) => setDisplay(e.currentTarget.value)} hint="People see this in chats." />
        <Field label="Password" name="password" type="password" autocomplete="new-password" required minlength={10} value={password()} onInput={(e) => setPassword(e.currentTarget.value)} hint="At least 10 characters. Three random words work well." />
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
