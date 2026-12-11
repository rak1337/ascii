// Small DOM helpers for the control panel. Each control writes straight into the settings object and
// calls `changed`, which re-renders and saves.
import type { Settings } from '../engine/renderer';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('data-') || k.startsWith('aria-') || k === 'style' || k === 'for') e.setAttribute(k, String(v));
    else (e as unknown as Record<string, unknown>)[k] = v;
  }
  e.append(...kids);
  return e;
}

type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

export class Panel {
  private sync: (() => void)[] = [];
  constructor(readonly root: HTMLElement, readonly st: Settings, readonly changed: () => void) {}

  head(text: string) { this.root.append(el('h2', {}, text)); }

  slider(key: NumKey, label: string, min: number, max: number, step: number, fmt = (v: number) => String(+v.toFixed(2))) {
    const id = `s-${key}`;
    const input = el('input', { type: 'range', id, min: String(min), max: String(max), step: String(step) });
    const out = el('output', { for: id });
    input.addEventListener('input', () => { (this.st[key] as number) = +input.value; out.textContent = fmt(+input.value); this.changed(); });
    this.sync.push(() => { input.value = String(this.st[key]); out.textContent = fmt(this.st[key] as number); });
    this.root.append(el('div', { className: 'row' }, el('label', { htmlFor: id }, label), input, out));
  }

  seg<T extends string>(options: [T, string][], get: () => T, set: (v: T) => void, label?: string) {
    const box = el('div', { className: 'seg', role: 'group', ...(label ? { 'aria-label': label } : {}) });
    const bs = options.map(([v, text]) => {
      const b = el('button', { type: 'button' }, text);
      b.addEventListener('click', () => { set(v); this.refresh(); this.changed(); });
      box.append(b);
      return [v, b] as const;
    });
    this.sync.push(() => bs.forEach(([v, b]) => b.setAttribute('aria-pressed', String(get() === v))));
    this.root.append(box);
    return box;
  }

  check(key: BoolKey, label: string) {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => { (this.st[key] as boolean) = input.checked; this.refresh(); this.changed(); });
    this.sync.push(() => { input.checked = this.st[key] as boolean; });
    this.root.append(el('label', { className: 'check' }, input, label));
  }

  buttons(...bs: HTMLElement[]) { this.root.append(el('div', { className: 'btns' }, ...bs)); }

  add(...nodes: (Node | string)[]) { this.root.append(...nodes); }

  /** Re-reads every control from the settings (after a reset or a load). */
  refresh() { this.sync.forEach((f) => f()); }
}
