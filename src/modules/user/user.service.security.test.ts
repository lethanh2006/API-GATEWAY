import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';

import type {
  GatewayUser,
  RequestWithContext,
} from '../../common/interfaces/request-context.interface';
import { InternalRequestSignatureService } from '../../common/security/internal-request-signature.service';
import { UserService } from './user.service';

const ADMIN: GatewayUser = {
  _id: 'admin-id',
  email: 'admin@example.com',
  username: 'Quản trị',
  role: 'admin',
};
const MEMBER: GatewayUser = {
  _id: 'member-id',
  email: 'an.nguyen@example.com',
  username: 'An',
  role: 'user',
};

type Reply = { status?: number; data: unknown };

/** Fake upstream theo `METHOD url`; route không khai báo trả 404 như User khi chưa có hồ sơ. */
function harness(routes: Record<string, Reply>) {
  const calls: Array<{ key: string; data: unknown; payload?: GatewayUser }> =
    [];
  const httpService = {
    axiosRef: {
      request: (config: Record<string, unknown>) => {
        const key = `${String(config.method)} ${String(config.url)}`;
        const headers = config.headers as Record<string, string>;
        const encoded = headers['x-user-payload'];
        calls.push({
          key,
          data: config.data,
          payload: encoded
            ? (JSON.parse(
                Buffer.from(encoded, 'base64').toString(),
              ) as GatewayUser)
            : undefined,
        });
        const reply = routes[key] ?? {
          status: 404,
          data: { message: 'User not found.' },
        };
        if ((reply.status ?? 200) >= 400) {
          return Promise.reject(
            Object.assign(new Error(`HTTP ${reply.status}`), {
              isAxiosError: true,
              response: { status: reply.status, data: reply.data },
            }),
          );
        }
        return Promise.resolve({ status: 200, data: reply.data });
      },
    },
  } as unknown as HttpService;
  const config = new ConfigService({
    JWT_SECRET: '0123456789abcdef0123456789abcdef',
    AUTH_SERVICE_URL: 'http://auth:4000',
    USER_SERVICE_URL: 'http://user:5000',
  });
  const service = new UserService(
    httpService,
    config,
    { requestContext: { requestId: 'request-123' } } as RequestWithContext,
    new InternalRequestSignatureService(config),
  );
  return { service, calls };
}

test('me ghép hồ sơ User với email, vai trò của người gọi mà không gọi Auth', async () => {
  const { service, calls } = harness({
    'GET http://user:5000/api/user/me': {
      data: {
        user: { _id: MEMBER._id, username: 'An Mới', createdAt: '2026-12-01' },
      },
    },
  });

  assert.deepEqual(await service.getMyProfile(MEMBER), {
    user: {
      _id: MEMBER._id,
      username: 'An Mới',
      createdAt: '2026-12-01',
      email: MEMBER.email,
      role: 'user',
    },
  });
  assert.deepEqual(
    calls.map((call) => call.key),
    ['GET http://user:5000/api/user/me'],
  );
});

test('me vẫn trả khi User chưa có hồ sơ: tên tạm là phần trước @ của email', async () => {
  const { service } = harness({});

  assert.deepEqual(await service.getMyProfile(MEMBER), {
    user: {
      _id: MEMBER._id,
      username: 'an.nguyen',
      email: MEMBER.email,
      role: 'user',
    },
  });
});

test('me không nuốt lỗi khác 404 của User', async () => {
  const { service } = harness({
    'GET http://user:5000/api/user/me': { status: 503, data: {} },
  });

  await assert.rejects(service.getMyProfile(MEMBER), { status: 503 });
});

test('danh bạ admin đọc User và Auth song song, lấy theo Auth và sắp theo tên', async () => {
  const { service, calls } = harness({
    'GET http://user:5000/api/user/user/all': {
      data: {
        users: [
          { _id: 'b', username: 'Bình' },
          { _id: 'orphan', username: 'Đã xóa ở Auth' },
          { _id: 'a', username: 'An' },
        ],
      },
    },
    'GET http://auth:4000/api/auth/users': {
      data: {
        users: [
          { _id: 'b', email: 'binh@example.com', role: 'admin' },
          { _id: 'a', email: 'an@example.com', role: 'user' },
          { _id: 'c', email: 'chua.co.ho.so@example.com', role: 'user' },
        ],
      },
    },
  });

  assert.deepEqual(await service.getAllUsers(ADMIN), {
    users: [
      { _id: 'a', username: 'An', email: 'an@example.com', role: 'user' },
      { _id: 'b', username: 'Bình', email: 'binh@example.com', role: 'admin' },
      {
        _id: 'c',
        username: 'chua.co.ho.so',
        email: 'chua.co.ho.so@example.com',
        role: 'user',
      },
    ],
  });
  assert.deepEqual(calls.map((call) => call.key).sort(), [
    'GET http://auth:4000/api/auth/users',
    'GET http://user:5000/api/user/user/all',
  ]);
  assert.ok(calls.every((call) => call.payload?._id === ADMIN._id));
});

test('người dùng thường chỉ nhận danh bạ id và tên của User, không gọi Auth', async () => {
  const directory = { users: [{ _id: 'a', username: 'An' }] };
  const { service, calls } = harness({
    'GET http://user:5000/api/user/user/all': { data: directory },
  });

  assert.deepEqual(await service.getAllUsers(MEMBER), directory);
  assert.equal(calls.length, 1);
});

test('hồ sơ đầy đủ cho admin ghép User với tài khoản Auth', async () => {
  const { service, calls } = harness({
    'GET http://auth:4000/api/auth/users/target': {
      data: { _id: 'target', email: 'target@example.com', role: 'admin' },
    },
  });

  assert.deepEqual(await service.getFullProfileByAdmin('target', ADMIN), {
    user: {
      _id: 'target',
      username: 'target',
      email: 'target@example.com',
      role: 'admin',
    },
  });
  assert.ok(
    calls.some(
      (call) =>
        call.key === 'GET http://user:5000/api/user/internal/admin/target',
    ),
  );
});

test('đổi tên trả lại email, vai trò của người gọi như trước', async () => {
  const { service, calls } = harness({
    'POST http://user:5000/api/user/update/user': {
      data: {
        message: 'Username updated successfully.',
        user: { _id: MEMBER._id, username: 'An Mới' },
      },
    },
  });

  assert.deepEqual(await service.updateUser({ username: 'An Mới' }, MEMBER), {
    message: 'Username updated successfully.',
    user: {
      _id: MEMBER._id,
      username: 'An Mới',
      email: MEMBER.email,
      role: 'user',
    },
  });
  assert.deepEqual(calls[0].data, { username: 'An Mới' });
});

test('ensureProfile ký thay chính tài khoản, dùng tên tạm khi chưa có username và trả tên của hồ sơ', async () => {
  const { service, calls } = harness({
    'POST http://user:5000/api/user/internal/create-profile': {
      data: {
        message: 'User profile is ready.',
        user: { _id: MEMBER._id, username: 'An đã có hồ sơ' },
      },
    },
  });

  assert.equal(
    await service.ensureProfile({ ...MEMBER, username: '' }),
    'An đã có hồ sơ',
  );
  assert.equal(calls[0].payload?._id, MEMBER._id);
  assert.deepEqual(calls[0].data, { username: 'an.nguyen' });
});

test('ensureProfile và deleteProfile không làm hỏng thao tác chính khi User lỗi', async () => {
  const { service, calls } = harness({
    'POST http://user:5000/api/user/internal/create-profile': {
      status: 503,
      data: {},
    },
    'DELETE http://user:5000/api/user/internal/target': {
      status: 503,
      data: {},
    },
  });

  assert.equal(await service.ensureProfile(MEMBER), 'An');
  await service.deleteProfile('target', ADMIN);

  assert.deepEqual(
    calls.map((call) => [call.key, call.payload?._id]),
    [
      ['POST http://user:5000/api/user/internal/create-profile', MEMBER._id],
      ['DELETE http://user:5000/api/user/internal/target', ADMIN._id],
    ],
  );
});

test('directoryById: admin nhận email, vai trò; danh bạ lỗi trả rỗng thay vì ném lỗi', async () => {
  const { service } = harness({
    'GET http://user:5000/api/user/user/all': {
      data: { users: [{ _id: MEMBER._id, username: 'An' }] },
    },
    'GET http://auth:4000/api/auth/users': {
      data: {
        users: [{ _id: MEMBER._id, email: MEMBER.email, role: 'user' }],
      },
    },
  });
  assert.deepEqual(
    [...(await service.directoryById(ADMIN)).entries()],
    [
      [
        MEMBER._id,
        { _id: MEMBER._id, username: 'An', email: MEMBER.email, role: 'user' },
      ],
    ],
  );

  const broken = harness({
    'GET http://user:5000/api/user/user/all': { status: 503, data: {} },
  });
  assert.equal((await broken.service.directoryById(MEMBER)).size, 0);
});

test('exists: có hồ sơ là true, 404 là false, lỗi khác vẫn ném ra', async () => {
  const { service } = harness({
    'GET http://user:5000/api/user/user/an-id': {
      data: { user: { _id: 'an-id', username: 'An' } },
    },
    'GET http://user:5000/api/user/user/down-id': { status: 503, data: {} },
  });

  assert.equal(await service.exists('an-id', MEMBER), true);
  assert.equal(await service.exists('missing-id', MEMBER), false);
  await assert.rejects(service.exists('down-id', MEMBER));
});
