import test from 'node:test';
import assert from 'node:assert/strict';
import { modelAnswerError } from '../agent/ai-answer-errors.ts';

test('assistant reports actionable provider failures without exposing request details', () => {
  const rejected = modelAnswerError({lastError:{statusCode:401, message:'private request detail'}});
  assert.match(rejected.message,/OPENROUTER_API_KEY/);
  assert.doesNotMatch(rejected.message,/private request detail/);
  assert.match(modelAnswerError({statusCode:429}).message,/rate limiting/);
  assert.match(modelAnswerError({statusCode:402}).message,/credits/);
  assert.match(modelAnswerError({statusCode:404}).message,/OPENROUTER_MODEL/);
  assert.equal(modelAnswerError(new Error('connection failed')).status,502);
});
