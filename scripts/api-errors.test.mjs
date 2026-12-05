import test from 'node:test';
import assert from 'node:assert/strict';
import { apiErrorInfo, canRetryGeneration, errorSummary, errorText } from '../src/apiErrors.ts';

const error = { schema: 'gpt-img-studio.api-error.v1', message: '服务限流', suggestion: '稍后重试', stage: '服务返回', raw: '{"error":{"code":"rate_limit_exceeded"}}', statusCode: 429, requestId: 'req-demo', retryAfter: '30' };
test('diagnostics survive string IPC/storage and retain copyable original errors', () => {
  const decoded = apiErrorInfo(JSON.stringify(error));
  assert.deepEqual(decoded, error);
  assert.equal(errorSummary(new Error(JSON.stringify(error))), '服务限流');
  assert.match(errorText(decoded), /HTTP 状态：429/);
  assert.match(errorText(decoded), /请求 ID：req-demo/);
  assert.match(errorText(decoded), /Retry-After：30/);
  assert.match(errorText(decoded), /rate_limit_exceeded/);
});
test('legacy errors remain readable and malformed diagnostic fields are rejected', () => {
  assert.equal(errorSummary('旧的错误信息'), '旧的错误信息');
  for (const value of [null, '{', {}, { ...error, raw: null }, { ...error, requestId: {} }]) assert.equal(apiErrorInfo(value), null);
});

test('manual generation retry is offered for transient failures only', () => {
  const allows = fields => canRetryGeneration('failed', JSON.stringify({ ...error, raw: '', ...fields }));
  for (const fields of [{code:'network_error', statusCode:null}, {code:'request_timeout', statusCode:200}, {statusCode:502}, {statusCode:429}]) assert.ok(allows(fields));
  for (const code of ['moderation_blocked', 'image_content_policy_violation', 'content_policy_violation', 'content_filter', 'refusal', 'insufficient_quota', 'invalid_request_error']) {
    assert.equal(allows({code, statusCode:500}), false, code);
  }
  const wrapped = {code:'server_error', raw:'{"error":{"message":"Request rejected by the safety system"}}', statusCode:503};
  assert.equal(allows(wrapped), false);
  assert.match(apiErrorInfo({...error, ...wrapped}).suggestion, /修改提示词或参考图/);
  assert.equal(allows({code:'network_error', stage:'下载生成图片'}), false);
  assert.equal(allows({code:'network_error', statusCode:403}), false);
  assert.equal(canRetryGeneration('failed', '连接服务或读取响应失败'), true);
  assert.equal(canRetryGeneration('failed', '未知错误'), false);
  assert.equal(canRetryGeneration('interrupted', '上次运行已中断'), true);
  assert.equal(canRetryGeneration('completed', error), false);
});
