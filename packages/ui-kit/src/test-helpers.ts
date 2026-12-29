import { Updates } from '@lushly-dev/fast-element';

import { expect, vi } from 'vitest';
import type { CommandClient } from './client';
import type { ElementResult } from './result';

/** Hold the server reply until both clicks have reached the panel. */
export async function expectSingleConfirm(
  client: CommandClient,
  confirm: () => Promise<ElementResult<unknown>>,
) {
  let finish!: () => void;
  const reply = new Promise<Awaited<ReturnType<CommandClient['run']>>>((resolve) => {
    finish = () => resolve({ success: true, data: {} });
  });
  vi.mocked(client.run).mockClear().mockReturnValue(reply);
  const first = confirm();
  const second = confirm();
  finish();
  const [done, duplicate] = await Promise.all([first, second]);
  expect(client.run).toHaveBeenCalledOnce();
  expect(client.run).toHaveBeenCalledWith(expect.any(String), expect.anything(), {
    confirmToken: 'tok',
  });
  expect(done.success).toBe(true);
  expect(duplicate).toMatchObject({ success: false, error: { code: 'COMMAND_DISABLED' } });
}

/** Mount an element, let FAST render, and return it. */
export async function mount<T extends HTMLElement>(markup: string): Promise<T> {
  const host = document.createElement('div');
  host.innerHTML = markup;
  document.body.append(host);
  await settle();
  return host.firstElementChild as T;
}

/** Wait for FAST's update queue (bindings, attribute reflection) to flush. */
export async function settle(): Promise<void> {
  await Updates.next();
  await Updates.next();
}

/** The element's rendered shadow text, whitespace collapsed. */
export function shadowText(el: Element): string {
  return (el.shadowRoot?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function cleanup(): void {
  document.body.replaceChildren();
}
