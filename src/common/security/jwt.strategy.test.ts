import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AxiosError, type AxiosResponse } from 'axios';

import { AppException } from '../errors/app.exception';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import {
  UpstreamHttpException,
  UpstreamTransportException,
} from '../http/upstream-error';
import type { RequestWithContext } from '../interfaces/request-context.interface';
import { JwtStrategy } from './jwt.strategy';

const CONFIG: Record<string, string> = {
  JWT_SECRET: 'kiem-thu-gateway-jwt-secret-du-32-byte-tro-len',
  AUTH_SERVICE_URL: 'http://auth:4000',
};

function strategyAnswering(post: () => Promise<unknown>) {
  return new JwtStrategy(
    { axiosRef: { post } } as never,
    { get: (name: string) => CONFIG[name] } as never,
  );
}

function bearerRequest(): RequestWithContext {
  return {
    headers: { authorization: 'Bearer token' },
    requestContext: { requestId: 'req-1' },
  } as unknown as RequestWithContext;
}

function httpContext(headers: Record<string, string>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

test('Auth xác nhận token thì trả danh tính và ghi thời gian introspect', async () => {
  const request = bearerRequest();
  const strategy = strategyAnswering(() =>
    Promise.resolve({
      data: { valid: true, user: { _id: 'u1', role: 'user' } },
    }),
  );

  assert.deepEqual(await strategy.validate(request), {
    _id: 'u1',
    role: 'user',
  });
  assert.equal(typeof request.requestContext?.perf?.authMs, 'number');
});

test('Auth từ chối token thì mã lỗi của Auth đi nguyên ra client', async () => {
  const response = {
    status: 401,
    data: {
      statusCode: 401,
      code: 'ACCOUNT_DELETED',
      message: 'Tài khoản đã bị xoá',
    },
  } as AxiosResponse;
  const strategy = strategyAnswering(() =>
    Promise.reject(
      new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, {}, response),
    ),
  );

  await assert.rejects(strategy.validate(bearerRequest()), (error) => {
    assert.ok(error instanceof UpstreamHttpException);
    assert.equal(error.getStatus(), 401);
    assert.equal(
      (error.getResponse() as { code: string }).code,
      'ACCOUNT_DELETED',
    );
    return true;
  });
});

test('Auth không trả lời thì là 502 UPSTREAM_UNAVAILABLE, không phải 401', async () => {
  const strategy = strategyAnswering(() =>
    Promise.reject(new Error('connect ECONNREFUSED')),
  );

  await assert.rejects(strategy.validate(bearerRequest()), (error) => {
    assert.ok(error instanceof UpstreamTransportException);
    assert.equal(error.getStatus(), 502);
    return true;
  });
});

test('Auth trả danh tính sai dạng thì TOKEN_INVALID', async () => {
  const strategy = strategyAnswering(() =>
    Promise.resolve({ data: { valid: true, user: null } }),
  );

  await assert.rejects(strategy.validate(bearerRequest()), {
    code: 'TOKEN_INVALID',
  });
});

test('JwtAuthGuard: lỗi từ JwtStrategy giữ nguyên, Passport từ chối thì 401 theo có token hay không', () => {
  const guard = new JwtAuthGuard(new Reflector());
  const outage = new UpstreamTransportException(
    'Dịch vụ xác thực',
    new Error('down'),
  );

  assert.throws(
    () => guard.handleRequest(outage, false, undefined, httpContext({})),
    (error) => error === outage,
  );
  assert.throws(
    () =>
      guard.handleRequest(
        null,
        false,
        undefined,
        httpContext({ authorization: 'Bearer hết-hạn' }),
      ),
    (error) => error instanceof AppException && error.code === 'TOKEN_INVALID',
  );
  assert.throws(
    () => guard.handleRequest(null, false, undefined, httpContext({})),
    (error) => error instanceof AppException && error.code === 'AUTH_REQUIRED',
  );
  assert.deepEqual(
    guard.handleRequest(null, { _id: 'u1' }, undefined, httpContext({})),
    { _id: 'u1' },
  );
});
