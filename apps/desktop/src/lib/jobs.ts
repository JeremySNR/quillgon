import { useEffect, useRef } from 'react';
import { get, post, subscribe } from './api';
import { useApp } from './app';
import type { Job } from './types';

/**
 * AI work runs on the server and carries on when you leave a page. These let a page that
 * comes back find its job again: show that it is still working, and pick up the result.
 */

const matches = (j: Job, path: string, about: Record<string, unknown> = {}) => j.path === path && Object.entries(about).every(([k, v]) => v === undefined || String(j.about?.[k]) === String(v));

/** The running job this page started (same API path, and the same values for `about`'s keys), if any. */
export function useRunningJob(path: string | null, about?: Record<string, unknown>): Job | undefined {
  const { jobs } = useApp();
  return path ? jobs.find((j) => j.state === 'running' && matches(j, path, about)) : undefined;
}

/**
 * Call `onDone` when a job on this path finishes, even one started before the page was opened,
 * and on opening, for one that finished while you were away and no page has shown yet.
 */
export function useJobFinished(path: string | null, onDone: (job: Job) => void, about?: Record<string, unknown>) {
  const cb = useRef(onDone);
  cb.current = onDone;
  const note = useRef(useApp().noteFailure);
  const key = JSON.stringify(about ?? {});
  useEffect(() => {
    if (!path) return;
    const want = JSON.parse(key) as Record<string, unknown>;
    const deliver = (j: Job) => {
      void post(`/jobs/${j.id}/seen`).catch(() => undefined);
      // A failure nobody was here to see (the page was closed or reloaded) still gets shown.
      if (j.state === 'error' && j.error) note.current({ path, about: j.about, message: j.error });
      cb.current(j);
    };
    let live = true;
    get<Job[]>('/jobs?finished=1').then(
      (js) => live && js.filter((j) => matches(j, path, want)).forEach(deliver),
      () => undefined,
    );
    const off = subscribe((type, data: Job) => {
      if (type === 'job' && data.state !== 'running' && matches(data, path, want)) deliver(data);
    });
    return () => ((live = false), off());
  }, [path, key]);
}

/** Both at once: the running job for this page, and `onDone` when it (or a later one) finishes. */
export function useResumable(path: string | null, about: Record<string, unknown> | undefined, onDone: (job: Job) => void): Job | undefined {
  useJobFinished(path, onDone, about);
  return useRunningJob(path, about);
}

/** The failure of the last job this page started on `path`, with a way to dismiss it. */
export function useFailure(path: string | null, about?: Record<string, unknown>) {
  const { failures, clearFailure } = useApp();
  const f = path ? failures.find((x) => x.path === path && Object.entries(about ?? {}).every(([k, v]) => v === undefined || String(x.about?.[k]) === String(v))) : undefined;
  return { failure: f ?? null, dismiss: () => path && clearFailure(path) };
}
