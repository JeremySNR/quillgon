import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { ask, post, job, fail } = vi.hoisted(() => ({
  ask: vi.fn(), post: vi.fn(), job: vi.fn(), fail: vi.fn(() => vi.fn()),
}));

vi.mock('../lib/api', () => ({ post }));
vi.mock('../lib/jobs', () => ({ useResumable: () => undefined }));
vi.mock('../lib/app', () => ({ useApp: () => ({
  project: { mode: 'live', branches: { current: 'main', all: ['main', 'before-adaptive-7bd5cf4322', 'winter', 'east'] } },
  job, jobs: [], fail, toast: vi.fn(),
}) }));
vi.mock('../components/confirm', () => ({ useConfirm: () => ask }));

const { DraftReading } = await import('./draft-reading');
const details = { current: 'main', branch: 'winter', model: 'local-test', provider: 'openai', version: '123' };
const vote = { winner: 'a', a: 'Was it Tuesday?', b: 'She never came back.', reason: 'Changing her mind felt earned.', risk: '' };
const open = { agreement: 'consistent', winner: 'a', votes: [vote, { ...vote, winner: 'b', a: vote.b, b: vote.a }] };

describe('whole draft reading', () => {
  beforeEach(() => { vi.clearAllMocks(); post.mockResolvedValue(details); });
  afterEach(cleanup);

  it('waits for explicit approval and keeps a disputed comparison separate from the pages', async () => {
    ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const craft = { agreement: 'unverified', winner: 'tie', votes: [], unmatched: [
      { order: 2, letter: 'a', project: 'second', claimed: 'Missing sentence.' },
    ] };
    job.mockResolvedValue({ ...details, file: 'export/review.json', estimatedUSD: .03, result: { open, craft, winner: 'tie', agreement: 'unverified' } });
    render(<DraftReading />);
    const button = screen.getByText('Ask the AI reader') as HTMLButtonElement;
    const budget = screen.getByLabelText('Comparison budget (USD)');
    expect(screen.getByLabelText<HTMLSelectElement>('Other version').options.length).toBe(2);
    for (const value of ['0', '0.001', '101', '']) {
      fireEvent.change(budget, { target: { value } });
      expect(button.disabled).toBe(true);
    }
    fireEvent.change(budget, { target: { value: '0.25' } });
    fireEvent.click(button);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(ask.mock.calls[0][0].message).toContain('local-test');
    expect(ask.mock.calls[0][0].message).toContain('four readings');
    expect(job).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(job).toHaveBeenCalledTimes(1));
    expect(job).toHaveBeenCalledWith('/adaptive/compare', { ...details, confirm: true, budget: .25 }, 'Compare drafts');
    expect(screen.getByText('A quotation could not be verified')).toBeTruthy();
    expect(screen.getByText(/Saved report · export/)).toBeTruthy();
    expect(screen.getByText(/Reading 2 · Missing from “winter”/)).toBeTruthy();
    expect(screen.getByText('Reading 2 · A = winter · B = main')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Other version'), { target: { value: 'east' } });
    expect(screen.queryByText('A quotation could not be verified')).toBeNull();
  });

  it('shows subscription use and the order split even if one question chose a winner', async () => {
    post.mockResolvedValue({ ...details, provider: 'codex' });
    ask.mockResolvedValue(true);
    job.mockResolvedValue({ ...details, result: { winner: 'tie', agreement: 'split', open, craft: { ...open, agreement: 'split', winner: 'tie' } } });
    render(<DraftReading />);
    fireEvent.click(screen.getByText('Ask the AI reader'));
    await screen.findByText('The choice changed with reading order');
    expect(ask.mock.calls[0][0].message).toContain('subscription quota');
  });
});
