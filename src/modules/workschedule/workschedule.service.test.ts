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
import { WorkscheduleService } from './workschedule.service';

const ADMIN: GatewayUser = {
  _id: 'admin-id',
  email: 'admin@example.com',
  username: 'Quản trị',
  role: 'admin',
};
const AN = {
  _id: 'an-id',
  username: 'An',
  email: 'an@example.com',
  role: 'user',
};

/** Fake Workschedule theo `METHOD url`, fake danh bạ thay cho UserService. */
function harness(
  routes: Record<string, unknown>,
  directory: () => Promise<unknown>,
) {
  const steps: string[] = [];
  const httpService = {
    axiosRef: {
      request: (config: Record<string, unknown>) => {
        const key = `${String(config.method)} ${String(config.url)}`;
        steps.push(key);
        return Promise.resolve({ status: 200, data: routes[key] });
      },
    },
  } as unknown as HttpService;
  const userService = {
    getAllUsers: (caller: GatewayUser) => {
      steps.push(`directory as ${caller._id}`);
      return directory();
    },
  } as unknown as UserService;
  const config = new ConfigService({
    JWT_SECRET: '0123456789abcdef0123456789abcdef',
    WORKSCHEDULE_SERVICE_URL: 'http://workschedule:5004',
    WORKSCHEDULE_INTERNAL_SECRET: 'fedcba9876543210fedcba9876543210',
  });
  const service = new WorkscheduleService(
    httpService,
    config,
    { requestContext: { requestId: 'request-123' } } as RequestWithContext,
    new InternalRequestSignatureService(config),
    userService,
  );
  return { service, steps };
}

test('danh sách quản lý: Gateway gắn employee (tên, email, vai trò) theo employee_id', async () => {
  const { service, steps } = harness(
    {
      'GET http://workschedule:5004/api/workschedule/attendance/today': {
        success: true,
        count: 2,
        data: [
          { _id: 'a1', employee_id: 'an-id' },
          { _id: 'a2', employee_id: 'deleted-id' },
        ],
      },
    },
    () => Promise.resolve({ users: [AN] }),
  );

  assert.deepEqual(await service.getTodayAttendance(ADMIN), {
    success: true,
    count: 2,
    data: [
      { _id: 'a1', employee_id: 'an-id', employee: AN },
      { _id: 'a2', employee_id: 'deleted-id', employee: null },
    ],
  });
  assert.deepEqual(steps.sort(), [
    'GET http://workschedule:5004/api/workschedule/attendance/today',
    'directory as admin-id',
  ]);
});

test('chi tiết một đơn: data là một đối tượng cũng được gắn employee', async () => {
  const { service } = harness(
    {
      'GET http://workschedule:5004/api/workschedule/schedule/requests/r1': {
        success: true,
        data: { _id: 'r1', employee_id: 'an-id', entries: [] },
      },
    },
    () => Promise.resolve({ users: [AN] }),
  );

  assert.deepEqual(await service.getRequestInfo('r1', ADMIN), {
    success: true,
    data: { _id: 'r1', employee_id: 'an-id', entries: [], employee: AN },
  });
});

test('danh bạ lỗi thì vẫn trả danh sách, employee là null', async () => {
  const { service } = harness(
    {
      'GET http://workschedule:5004/api/workschedule/requests/admin': {
        success: true,
        count: 1,
        data: [{ _id: 'w1', employee_id: 'an-id' }],
      },
    },
    () => Promise.reject(new Error('User không phản hồi')),
  );

  assert.deepEqual(await service.getAdminWorkRequests({}, ADMIN), {
    success: true,
    count: 1,
    data: [{ _id: 'w1', employee_id: 'an-id', employee: null }],
  });
});
