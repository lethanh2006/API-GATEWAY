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
import { TodoService } from './todo.service';

const MANAGER: GatewayUser = {
  _id: 'manager-id',
  email: 'admin@example.com',
  role: 'admin',
};
const AN = { _id: 'an-id', username: 'An', email: 'an@x.vn', role: 'user' };
const BOSS = { _id: 'manager-id', username: 'Quản lý' };

/** Fake Todo theo `METHOD url`; danh bạ và kiểm tra tồn tại thay cho UserService. */
function harness(routes: Record<string, unknown>, existing: string[] = []) {
  const steps: string[] = [];
  const httpService = {
    axiosRef: {
      request: (config: Record<string, unknown>) => {
        steps.push(`${String(config.method)} ${String(config.url)}`);
        return Promise.resolve({
          status: 200,
          data: routes[`${String(config.method)} ${String(config.url)}`],
        });
      },
    },
  } as unknown as HttpService;
  const userService = {
    directoryById: () =>
      Promise.resolve(
        new Map<string, unknown>([
          [AN._id, AN],
          [BOSS._id, BOSS],
        ]),
      ),
    exists: (userId: string) => {
      steps.push(`exists ${userId}`);
      return Promise.resolve(existing.includes(userId));
    },
  } as unknown as UserService;
  const config = new ConfigService({
    JWT_SECRET: '0123456789abcdef0123456789abcdef',
    TODO_SERVICE_URL: 'http://todo:5003',
    TODO_INTERNAL_SECRET: 'fedcba9876543210fedcba9876543210',
  });
  const service = new TodoService(
    httpService,
    config,
    { requestContext: { requestId: 'request-1' } } as RequestWithContext,
    new InternalRequestSignatureService(config),
    userService,
  );
  return { service, steps };
}

test('danh sách và chi tiết: giữ id, thêm creator và assignee từ danh bạ (null khi không có hồ sơ)', async () => {
  const { service } = harness({
    'GET http://todo:5003/api/todo': {
      tasks: [
        { _id: 't1', createdBy: 'manager-id', assignedTo: 'an-id' },
        { _id: 't2', createdBy: 'manager-id', assignedTo: 'gone-id' },
      ],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
    },
    'GET http://todo:5003/api/todo/t1': {
      task: { _id: 't1', createdBy: 'manager-id', assignedTo: 'an-id' },
    },
  });

  assert.deepEqual(await service.getAllTasks({ page: 1, limit: 20 }, MANAGER), {
    tasks: [
      {
        _id: 't1',
        createdBy: 'manager-id',
        assignedTo: 'an-id',
        creator: BOSS,
        assignee: AN,
      },
      {
        _id: 't2',
        createdBy: 'manager-id',
        assignedTo: 'gone-id',
        creator: BOSS,
        assignee: null,
      },
    ],
    pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
  });
  assert.deepEqual(await service.getTaskById('t1', MANAGER), {
    task: {
      _id: 't1',
      createdBy: 'manager-id',
      assignedTo: 'an-id',
      creator: BOSS,
      assignee: AN,
    },
  });
});

test('tạo và giao việc: người được giao không có hồ sơ thì 400, không gọi Todo', async () => {
  const { service, steps } = harness({}, []);

  await assert.rejects(
    service.createTask({ title: 'Kiểm kho', assignedTo: 'gone-id' }, MANAGER),
    { status: 400, message: 'Người dùng được giao không tồn tại' },
  );
  await assert.rejects(service.assignTask('t1', 'gone-id', MANAGER), {
    status: 400,
  });
  assert.deepEqual(steps, ['exists gone-id', 'exists gone-id']);
});

test('tạo việc chưa giao ai thì không kiểm tra; giao cho người có hồ sơ thì gọi Todo', async () => {
  const { service, steps } = harness(
    {
      'POST http://todo:5003/api/todo': { message: 'ok' },
      'PATCH http://todo:5003/api/todo/t1/assign': { message: 'ok' },
    },
    ['an-id'],
  );

  await service.createTask({ title: 'Chưa giao' }, MANAGER);
  await service.assignTask('t1', 'an-id', MANAGER);
  assert.deepEqual(steps, [
    'POST http://todo:5003/api/todo',
    'exists an-id',
    'PATCH http://todo:5003/api/todo/t1/assign',
  ]);
});
