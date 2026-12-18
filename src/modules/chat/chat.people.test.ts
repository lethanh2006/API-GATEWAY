import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';

import type {
  GatewayUser,
  RequestWithContext,
} from '../../common/interfaces/request-context.interface';
import { InternalRequestSignatureService } from '../../common/security/internal-request-signature.service';
import type { UserService } from '../user/user.service';
import { ChatService } from './chat.service';

const ME: GatewayUser = { _id: 'me-id', email: 'me@x.vn', role: 'user' };
const AN = { _id: 'an-id', username: 'An' };

/** Fake Chat theo `METHOD url`; danh bạ và kiểm tra tồn tại thay cho UserService. */
function harness(routes: Record<string, unknown>, existing: string[] = []) {
  const steps: string[] = [];
  const httpService = {
    axiosRef: {
      request: (config: Record<string, unknown>) => {
        const key = `${String(config.method)} ${String(config.url)}`;
        steps.push(key);
        return Promise.resolve({ status: 201, data: routes[key] });
      },
    },
  } as unknown as HttpService;
  const userService = {
    directoryById: () =>
      Promise.resolve(new Map<string, unknown>([[AN._id, AN]])),
    exists: (userId: string) => {
      steps.push(`exists ${userId}`);
      return Promise.resolve(existing.includes(userId));
    },
  } as unknown as UserService;
  const config = new ConfigService({
    JWT_SECRET: '0123456789abcdef0123456789abcdef',
    CHAT_SERVICE_URL: 'http://chat:5002',
    CHAT_INTERNAL_SECRET: 'fedcba9876543210fedcba9876543210',
  });
  const service = new ChatService(
    httpService,
    config,
    { requestContext: { requestId: 'request-1' } } as RequestWithContext,
    new InternalRequestSignatureService(config),
    userService,
  );
  return { service, steps };
}

test('danh sách chat: gắn hồ sơ người còn lại theo chat.users, không có thì hồ sơ tạm', async () => {
  const chatOne = { _id: 'c1', users: ['me-id', 'an-id'], unseenCount: 2 };
  const chatTwo = { _id: 'c2', users: ['gone-id', 'me-id'], unseenCount: 0 };
  const { service } = harness({
    'GET http://chat:5002/api/chat/chat/all': {
      chats: [{ chat: chatOne }, { chat: chatTwo }],
    },
  });

  assert.deepEqual(await service.getAllChats(ME), {
    chats: [
      { user: { user: AN }, chat: chatOne },
      { user: { _id: 'gone-id', name: 'Unknown User' }, chat: chatTwo },
    ],
  });
});

test('lịch sử tin: thay partnerId bằng hồ sơ người còn lại', async () => {
  const { service } = harness({
    'GET http://chat:5002/api/chat/message/c1': {
      messages: [{ text: 'chào' }],
      partnerId: 'an-id',
    },
    'GET http://chat:5002/api/chat/message/c2': {
      messages: [],
      partnerId: 'gone-id',
    },
  });

  assert.deepEqual(await service.getMessages('c1', ME), {
    messages: [{ text: 'chào' }],
    user: { user: AN },
  });
  assert.deepEqual(await service.getMessages('c2', ME), {
    messages: [],
    user: { _id: 'gone-id', name: 'unknown User' },
  });
});

test('tạo chat: người kia không có hồ sơ thì 404 và không gọi Chat', async () => {
  const { service, steps } = harness(
    {
      'POST http://chat:5002/api/chat/chat/new': {
        message: 'ok',
        chatId: 'c1',
      },
    },
    ['an-id'],
  );

  await assert.rejects(service.createChat({ otherUserId: 'gone-id' }, ME), {
    status: 404,
  });
  assert.deepEqual(await service.createChat({ otherUserId: 'an-id' }, ME), {
    statusCode: 201,
    body: { message: 'ok', chatId: 'c1' },
  });
  assert.deepEqual(steps, [
    'exists gone-id',
    'exists an-id',
    'POST http://chat:5002/api/chat/chat/new',
  ]);
});
