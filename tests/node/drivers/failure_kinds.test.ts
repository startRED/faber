// What kind of failure a turn that did not finish says, from what each CLI itself reports.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCodexNotification } from '../../../src/drivers/codex/notifications.ts';
import { resultEvents } from '../../../src/drivers/claude/usage.ts';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import { rules } from './codex-rules.ts';

const reasonOf = (events: readonly EngineEvent[]): string | undefined => events.flatMap((e) => (e.type === 'reason' ? [e.key] : []))[0];
const codex = (codexErrorInfo: unknown, message = 'something went wrong') => reasonOf(parseCodexNotification({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'failed', error: { message, codexErrorInfo } } } }, turnState(false), rules));

test("a Codex turn that failed says the kind its error names, and the message's words only when it names none", () => {
  for (const [info, key] of [
    ['usageLimitExceeded', 'reason.fail.limit'],
    ['serverOverloaded', 'reason.fail.overloaded'],
    ['internalServerError', 'reason.fail.overloaded'],
    ['rateLimitExceeded', 'reason.fail.rateLimit'],
    ['contextWindowExceeded', 'reason.fail.contextFull'],
    ['unauthorized', 'reason.fail.signIn'],
    ['badRequest', 'reason.fail.rejected'],
    [{ httpConnectionFailed: { httpStatusCode: null } }, 'reason.fail.connection'],
    [{ responseStreamDisconnected: { httpStatusCode: null } }, 'reason.fail.connection'],
    [{ responseStreamConnectionFailed: { httpStatusCode: 401 } }, 'reason.fail.signIn'],
    [{ httpConnectionFailed: { httpStatusCode: 429 } }, 'reason.fail.rateLimit'],
    [{ httpConnectionFailed: { httpStatusCode: 403 } }, 'reason.fail.rejected'],
    [{ responseTooManyFailedAttempts: { httpStatusCode: 503 } }, 'reason.fail.overloaded'],
    ['other', 'reason.failed'],
    ['sandboxError', 'reason.failed'],
    ['aWordFromANewerCodex', 'reason.failed'],
  ] as const) assert.equal(codex(info), key, JSON.stringify(info));
  assert.equal(codex(null, 'stream disconnected before completion'), 'reason.fail.connection');
  assert.equal(codex(null), 'reason.failed');
});

test('a Codex notice that it will retry is no error of the turn', () => {
  const notice = (willRetry?: boolean) => parseCodexNotification({ method: 'error', params: { threadId: 't', turnId: 'u', ...(willRetry === undefined ? {} : { willRetry }), error: { message: 'The stream stopped.' } } }, turnState(false), rules);
  assert.deepEqual(notice(true), []);
  for (const will of [false, undefined]) assert.deepEqual(notice(will), [{ type: 'error', message: 'The stream stopped.', fatal: false }]);
});

const claude = (result: object) => reasonOf(resultEvents({ type: 'result', subtype: 'success', is_error: true, usage: {}, ...result }));
const SAID: readonly (readonly [words: string, key: string])[] = [
  ["API Error: 529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}", "reason.fail.overloaded"],
  ["API Error: 500 {\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"Internal server error\"}}", "reason.fail.overloaded"],
  ["API Error: 429 {\"type\":\"error\",\"error\":{\"type\":\"rate_limit_error\",\"message\":\"Number of requests has exceeded your rate limit\"}}", "reason.fail.rateLimit"],
  ["API Error: Connection error.", "reason.fail.connection"],
  ["API Error: Request timed out.", "reason.fail.connection"],
  ["Invalid API key · Please run /login", "reason.fail.signIn"],
  ["OAuth token has expired. Please obtain a new token or refresh your existing token.", "reason.fail.signIn"],
  ["Failed to authenticate: OAuth session expired and could not be refreshed", "reason.fail.signIn"],
  ["Prompt is too long", "reason.fail.contextFull"],
  ["Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row. A file being read or a tool output is likely too large for the context window.", "reason.fail.refilled"],
  ["API Error: 500 RAM critical (508 MiB free < 1024 MiB hard floor): request stopped; other programs took 4866 MiB since the engine was ready. This is a server-side issue, usually temporary — try again in a moment. If it persists, check your inference gateway (127.0.0.1:56421).", "reason.fail.memory"],
  ["API Error: 503 RAM ran out loading (812 MiB free); the resident copy is only 900 MiB, so something else is holding the memory", "reason.fail.memory"],
  // Basalt 0.12.0 with a game on the same card, 2027-01-01.
  ["API Error: 500 the KV pool had no room for this conversation to grow while every running request waited for room; the conversation is kept, so asking again continues it", "reason.fail.memory"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"engine reported request exceeds the context window: prompt (59376 tokens) exceeds the context the KV pool has room for\"}}", "reason.fail.memory"],
  ["API Error: 500 RAM low (1277 MiB free < 2048 MiB guard): request stopped", "reason.fail.memory"],
  ["Credit balance is too low", "reason.fail.limit"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"messages: text content blocks must be non-empty\"}}", "reason.fail.rejected"],
  ["API Error: 403 {\"type\":\"error\",\"error\":{\"type\":\"permission_error\",\"message\":\"not allowed to use this model\"}}", "reason.fail.rejected"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"network is not a supported parameter\"}}", "reason.fail.rejected"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"max_tokens is larger than the context window\"}}", "reason.fail.rejected"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"Your credit balance is too low\"}}", "reason.fail.limit"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"prompt is too long: 210000 tokens > 200000 maximum\"}}", "reason.fail.contextFull"],
  ["The tool timed out while reading the network share", "reason.fail.connection"],
  ["You've hit your session limit · resets 3:45pm", "reason.fail.limit"],
  ["You've hit your weekly limit · resets Mon 12:00am", "reason.fail.limit"],
  ["You've hit your Opus limit · resets 3:45pm", "reason.fail.limit"],
  ["You've hit your Sonnet limit · resets 3:45pm", "reason.fail.limit"],
  ["You've hit your org's monthly spend limit · visit https://claude.ai/admin-settings/usage to raise it", "reason.fail.limit"],
  ["You've hit your team's shared budget · ask your admin to raise it", "reason.fail.limit"],
  ["Fable limit reached · continuing on Fable 5.1 uses usage credits", "reason.fail.limit"],
  ["API Error: Server is temporarily limiting requests (not your usage limit)", "reason.fail.rateLimit"],
  ["API Error: Request rejected (429) · this may be a temporary capacity issue", "reason.fail.rateLimit"],
  ["Rate limit reached for gpt-6.1-sol on tokens per min. Please try again in 20s.", "reason.fail.rateLimit"],
  ["API Error: Server error mid-response. The response above may be incomplete.", "reason.fail.overloaded"],
  ["API Error: Connection lost mid-response. The response above may be incomplete.", "reason.fail.connection"],
  ["API Error: Your computer went to sleep mid-response. The response above may be incomplete.", "reason.fail.connection"],
  ["API Error: The response stopped arriving. The response above may be incomplete.", "reason.fail.connection"],
  ["API Error: Part of the response never arrived. The response above may be incomplete.", "reason.fail.connection"],
  ["API Error: Connection lost before a response was produced. Try again.", "reason.fail.connection"],
  ["API Error: The response stalled before a response was produced. Try again.", "reason.fail.connection"],
  ["Unable to connect to API (ConnectionRefused)", "reason.fail.connection"],
  ["API Error: Stream idle timeout - no chunks received", "reason.fail.connection"],
  ["API Error: 400 Claude Code 2.1.219 does not support this model; version 2.1.255 or newer is required. Run 'claude update'.", "reason.fail.cliTooOld"],
  ["API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"details\":{\"error_code\":\"claude_code_version_too_old\"}}}", "reason.fail.cliTooOld"],
  ["Context limit reached · /compact or /clear to continue", "reason.fail.contextFull"],
  ["Something unexpected happened", "reason.failed"],
];

test("a Claude turn that failed says the kind its error words name, in its result or in its errors", () => {
  for (const [words, key] of SAID) {
    assert.equal(claude({ result: words }), key, `result: ${words}`);
    assert.equal(claude({ subtype: 'error_during_execution', errors: [words] }), key, `errors: ${words}`);
  }
});

test("the CLI's own ending word says why before its error words", () => {
  assert.equal(claude({ subtype: 'error_max_turns', result: 'API Error: Connection error.' }), 'reason.turnLimit');
  assert.equal(claude({ subtype: 'error_during_execution', terminal_reason: 'aborted_streaming', errors: ['Request timed out'] }), 'reason.interrupted');
});
