const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const week = new Intl.DateTimeFormat(undefined, { weekday: 'long' });

export const dayKey = (at: number) => new Date(at).toDateString();
const daysAgo = (at: number) => Math.round((new Date(new Date().toDateString()).getTime() - new Date(dayKey(at)).getTime()) / 86_400_000);
export const clockTime = (at: number) => clock.format(at);
export const shortTime = (at: number) => { const n = daysAgo(at); return n <= 0 ? clock.format(at) : n === 1 ? 'Yesterday' : day.format(at); };
export const dayName = (at: number) => { const n = daysAgo(at); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 7 ? week.format(at) : full.format(at); };
export const longTime = (at: number | string) => { const t = new Date(at).getTime(); const n = daysAgo(t); return `${n <= 0 ? 'today' : n === 1 ? 'yesterday' : day.format(t)} at ${clock.format(t)}`; };
export const dayOf = (at: string) => full.format(new Date(at));
