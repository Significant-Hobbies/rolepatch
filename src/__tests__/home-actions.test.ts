import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

function home() {
  const html = readFileSync('landing-astro/src/pages/index.astro', 'utf8');
  const script = [...html.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)].find(([, body]) =>
    body.includes('flushForNavigation')
  )?.[1];
  if (!script) throw new Error('Missing home action listener');
  const tracker = { track: vi.fn(), flushForNavigation: vi.fn() };
  const window: { appHealth?: typeof tracker } = {};
  const listeners = new Map<string, (event?: unknown) => void>();
  const register = (name: string, cb: () => void) => listeners.set(name, cb);
  runInNewContext(script, {
    window,
    document: {
      addEventListener: register,
      querySelector: () => ({ addEventListener: register }),
    },
  });
  return {
    tracker,
    ready() {
      window.appHealth = tracker;
      listeners.get('load')?.();
    },
    click(href: string, label?: string) {
      const getAttribute = (key: string) => (key === 'href' ? href : label);
      listeners.get('click')?.({ target: { closest: () => ({ getAttribute }) } });
    },
  };
}

it('hands off each destination once during the click, even when explicitly labelled', () => {
  const page = home();
  page.ready();
  page.click('/resume-builder');
  page.click('/pricing', 'pricing_opened');
  page.click('/tools/keywords');
  page.click('/faq');
  expect(page.tracker.track.mock.calls).toEqual([
    ['workspace_opened'],
    ['pricing_opened'],
    ['free_tools_opened'],
  ]);
  expect(page.tracker.flushForNavigation).toHaveBeenCalledTimes(3);
  expect(page.tracker.track.mock.invocationCallOrder[0]).toBeLessThan(
    page.tracker.flushForNavigation.mock.invocationCallOrder[0]
  );
});

it('retains a pre-load click if the page stays open without creating a second tracker', () => {
  const page = home();
  page.click('/tools');
  expect(page.tracker.track).not.toHaveBeenCalled();
  page.ready();
  expect(page.tracker.track.mock.calls).toEqual([['free_tools_opened']]);
  expect(page.tracker.flushForNavigation).toHaveBeenCalledTimes(1);
});
