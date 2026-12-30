import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initProject } from '@quillgon/core';
import { NovelServer } from '../src/index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adaptive-server-'));
const server = new NovelServer();
let base = '';

async function api(method: string, route: string, input?: unknown) {
  const response = await fetch(base + '/api' + route, {
    method, headers: { 'content-type': 'application/json', 'x-quillgon-token': server.token },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const data: any = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}
beforeAll(async () => {
  const store = await initProject(dir, { title: 'Backstage', offline: true, kind: 'screenplay', screenplay: { pages: 6 } });
  store.close();
  server.open(dir);
  base = 'http://127.0.0.1:' + await server.listen(0);
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('desktop version controls', () => {
  it('requires dedicated settings and a separate instruction to start writing', async () => {
    expect((await api('GET', '/adaptive')).settings.enabled).toBe(false);
    await expect(api('PUT', '/book', { book: { adaptive: { enabled: true } } })).rejects.toMatchObject({ status: 409 });
    await expect(api('PUT', '/adaptive', { enabled: true, extra: 'unknown' })).rejects.toMatchObject({ status: 400 });
    await expect(api('PUT', '/adaptive', { enabled: true, budget_usd: -1 })).rejects.toMatchObject({ status: 400 });
    await expect(api('POST', '/adaptive/draft', { confirm: true })).rejects.toMatchObject({ status: 409 });
    const enabled = await api('PUT', '/adaptive', { enabled: true, budget_usd: 2.25 });
    const patched = await api('PUT', '/adaptive', { preserve: false });
    expect(patched.settings).toMatchObject({ enabled: true, budget_usd: 2.25, preserve: false });
    expect(patched.checkpoint).toBe(enabled.checkpoint);
    await expect(api('POST', '/adaptive/draft', {})).rejects.toMatchObject({ status: 400 });
    await expect(api('POST', '/adaptive/another', {})).rejects.toMatchObject({ status: 400 });
    await expect(api('POST', '/adaptive/compare', { branch: 'another', budget: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(api('POST', '/adaptive/compare', { branch: 'another', budget: 1, version: 'x', confirm: true })).rejects.toMatchObject({ status: 409 });
    await expect(api('POST', '/adaptive/reading', { branch: 'main' })).rejects.toMatchObject({ status: 400 });
    await expect(api('POST', '/adaptive/panel', { branch: '--help' })).rejects.toMatchObject({ status: 400 });
    expect((await api('GET', '/jobs')).length).toBe(0);
    expect((await api('GET', '/project')).estimate.adaptive_remaining_usd).toBe(2.25);
    expect((await api('GET', '/branches')).all).toContain(enabled.checkpoint);
    await expect(api('POST', '/history/continue', { hash: 'HEAD~1' })).rejects.toMatchObject({ status: 400 });
  });

  it('prevents switching, editing the allowance or opening a past version during a job', async () => {
    let done!: () => void;
    const work = new Promise<void>((resolve) => { done = resolve; });
    const { job } = server.job('write', () => work);
    try {
      await expect(api('PUT', '/adaptive', { enabled: false })).rejects.toMatchObject({ status: 409 });
      await expect(api('POST', '/history/continue', { hash: 'a'.repeat(40) })).rejects.toMatchObject({ status: 409 });
      await expect(api('POST', '/branches/switch', { name: 'main' })).rejects.toMatchObject({ status: 409 });
      await expect(api('POST', '/adaptive/another', { confirm: true })).rejects.toMatchObject({ status: 409 });
      await expect(api('POST', '/adaptive/panel', { branch: 'main' })).rejects.toMatchObject({ status: 409 });
    } finally {
      done();
      await work;
      await expect.poll(async () => (await api('GET', '/jobs/' + job)).state).toBe('done');
    }
  });

  it('resumes a film and opens an earlier branch without losing the final draft', async () => {
    const { hash } = (await api('GET', '/history'))[0];
    const request = { confirm: true, premise: 'A comedian returns to the club where she learned to cook.' };
    if (!(await api('GET', '/adaptive')).settings.enabled) await api('PUT', '/adaptive', { enabled: true });
    const { job } = await api('POST', '/adaptive/draft', request);
    const read = () => api('GET', '/jobs/' + job);
    await expect.poll(async () => (await read()).state, { timeout: 40000, interval: 80 }).toBe('done');
    expect((await read()).result).toMatchObject({ missing: 0, delta: 0 });
    const complete = await api('GET', '/project');
    const { from, name } = await api('POST', '/history/continue', { hash });
    expect(from).toBe('main');
    const previous = await api('GET', '/project');
    expect(previous.totals.words).toBe(0);
    expect(previous.branches.current).toBe(name);
    await api('POST', '/branches/switch', { name: from });
    expect((await api('GET', '/project')).totals).toEqual(complete.totals);
    const { checkpoint } = await api('GET', '/adaptive');
    const copy = await api('POST', '/branches/switch', { name: checkpoint });
    expect(copy.copied).toBe(true);
    expect(copy.current).toMatch(/^version-/);
    expect((await api('GET', '/adaptive')).settings.enabled).toBe(false);
    expect((await api('GET', '/project')).branches.current).toBe(copy.current);
    await api('POST', '/branches/switch', { name: from });
    expect((await api('GET', '/project')).totals).toEqual(complete.totals);
  }, 60000);
});
