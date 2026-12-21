import { expect, it } from 'vitest';
import { plainError } from './errors';

it('distinguishes API credit, quota, rate limits and subscription messages', () => {
  expect(plainError('429 credit_balance_exhausted')).toContain('same key');
  expect(plainError('OpenAI reports no credits remaining.')).toContain('Credit grants');
  expect(plainError('429 insufficient_quota')).toContain('spending limit');
  expect(plainError('429 rate_limit_exceeded')).toContain('Wait a minute');
  const subscription = 'Quillgon will not fall back to API billing.';
  expect(plainError(subscription)).toEqual(subscription);
});
