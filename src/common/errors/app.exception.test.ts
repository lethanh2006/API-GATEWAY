import assert from 'node:assert/strict';
import test from 'node:test';
import { handleOriginHttpException } from '@nrapp/observability';

import { appLogger } from '../logging/logger';
import { AppException } from './app.exception';
import { ERRORS } from './error-codes';

test('AppException lấy status và thông báo theo mã; bộ lọc lỗi trả mã cho client', () => {
  const error = new AppException('AUTH_REQUIRED');

  assert.equal(error.getStatus(), ERRORS.AUTH_REQUIRED.status);
  assert.deepEqual(
    handleOriginHttpException(appLogger, error, { requestId: 'req-1' }).body,
    {
      statusCode: ERRORS.AUTH_REQUIRED.status,
      code: 'AUTH_REQUIRED',
      message: ERRORS.AUTH_REQUIRED.message,
      requestId: 'req-1',
    },
  );
});

test('mọi mã là lỗi HTTP có thông báo', () => {
  for (const { status, message } of Object.values(ERRORS)) {
    const statusCode: number = status;
    assert.ok(statusCode >= 400 && statusCode < 600);
    assert.ok(message);
  }
});
