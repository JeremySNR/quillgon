/**
 * What went wrong, in words an author can act on. The technical message is kept for the
 * tooltip and for bug reports; the plain one says what happened and what to do next.
 */
const PLAIN: [RegExp, string][] = [
  [/credit_balance_exhausted|no credits remaining/i, 'OpenAI reports no credits remaining. Check Billing → Credit grants for this project’s API organisation. Eligible ChatGPT subscribers can claim API credits in Settings → Billing. Once the balance is available, resume with the same key.'],
  [/insufficient_quota|exceeded your current quota|billing_hard_limit_reached/i, 'OpenAI reports insufficient API quota. Check the project’s balance and spending limit at platform.openai.com before resuming.'],
  [/\b429\b|rate.?limit|too many requests/i, 'The AI service is turning requests away for now (too many at once, or the account has run out of credit). Wait a minute, then try again.'],
  [/no json found|response incomplete|unexpected token|unexpected end of json|invalid json|did not match|zod|invalid_type/i, 'The AI’s answer came back garbled. Trying again usually fixes it.'],
  [/fetch failed|econn|enotfound|etimedout|network|socket hang up|stalled|timed? ?out/i, 'Quillgon couldn’t reach the AI service. Check your internet connection, then try again.'],
  [/\b(500|502|503|504|529)\b|overloaded|server error/i, 'The AI service had a problem of its own. Try again in a moment.'],
  [/wait for the running job/i, 'Something else is still running. Wait for it to finish, then try again.'],
  [/card and prose both changed/i, 'This scene’s plan and its text have both changed since they last matched. Open the scene and choose which one is right first.'],
  [/accept or reject the \d+ proposed plot point/i, 'Some suggested plot points are still waiting for a yes or no. Accept or reject each one first.'],
  [/still needs decisions/i, 'Some scenes in this step are still waiting for your decision. Accept or reject each one first.'],
  [/could not be saved, so nothing was run/i, 'Your latest edits could not be saved, so nothing was started. Check the disk is not full, then try again.'],
  [/pandoc/i, 'This format needs a free tool called Pandoc, which isn’t installed on this computer. Markdown export works without it.'],
];

/** The plain version of an error message; messages already written for the author pass through. */
export function plainError(message: string): string {
  for (const [re, plain] of PLAIN) if (re.test(message)) return plain;
  return message;
}

/** The technical text, when it differs from the plain one: for a tooltip or a bug report. */
export const technicalDetail = (message: string) => (plainError(message) === message ? undefined : message);
