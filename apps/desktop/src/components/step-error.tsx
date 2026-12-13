import { useFailure } from '../lib/jobs';
import { JobError } from './ui';

/** The failure of the last piece of work started on `path`, on the page that started it, with Try again. */
export function StepError({ path, about, retry, hidden }: { path: string; about?: Record<string, unknown>; retry?: () => void; hidden?: boolean }) {
  const { failure, dismiss } = useFailure(path, about);
  if (hidden || !failure) return null;
  return <JobError failure={failure} onRetry={retry && (() => (dismiss(), retry()))} onDismiss={dismiss} />;
}
