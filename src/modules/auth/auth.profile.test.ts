import assert from 'node:assert/strict';
import test from 'node:test';

import type { GatewayUser } from '../../common/interfaces/request-context.interface';
import type { UserService } from '../user/user.service';
import { AuthController } from './auth.controller';
import type { AuthService, Registered, Session } from './auth.service';

const MEMBER: GatewayUser = {
  _id: 'member-id',
  email: 'an@example.com',
  username: 'An',
  role: 'user',
};

function harness(auth: Partial<Record<keyof AuthService, unknown>>) {
  const steps: string[] = [];
  const userService = {
    ensureProfile: (account: GatewayUser) => {
      steps.push(`ensure ${account._id} ${account.username}`);
      return Promise.resolve('Tên trong User');
    },
    deleteProfile: (userId: string, caller: GatewayUser) => {
      steps.push(`delete ${userId} by ${caller._id}`);
      return Promise.resolve();
    },
  } as unknown as UserService;
  const controller = new AuthController(
    auth as unknown as AuthService,
    userService,
  );
  return { controller, steps };
}

test('đăng ký: Auth tạo tài khoản trước, rồi mới tạo hồ sơ với username đã nhập', async () => {
  const registered: Registered = { message: 'ok', userId: 'new-id' };
  const { controller, steps } = harness({
    register: () => {
      steps.push('auth');
      return Promise.resolve(registered);
    },
  });

  assert.equal(
    await controller.register({
      email: 'moi@example.com',
      password: 'password123',
      username: 'Người mới',
    }),
    registered,
  );
  assert.deepEqual(steps, ['auth', 'ensure new-id Người mới']);
});

test('đăng ký lỗi ở Auth thì không tạo hồ sơ', async () => {
  const { controller, steps } = harness({
    register: () => Promise.reject(new Error('Email đã được đăng ký')),
  });

  await assert.rejects(
    controller.register({
      email: 'moi@example.com',
      password: 'password123',
      username: 'Người mới',
    }),
  );
  assert.deepEqual(steps, []);
});

test('đăng nhập OTP, Google và làm mới token: bảo đảm có hồ sơ và điền username từ User vào phiên', async () => {
  // Auth không còn đặt username vào phiên; Google chỉ gửi kèm tên Google để tạo hồ sơ lần đầu.
  const fromAuth: Session = {
    token: 't',
    user: { _id: MEMBER._id, email: MEMBER.email, role: 'user' },
  };
  const fromGoogle: Session = {
    token: 't',
    user: { ...fromAuth.user, username: 'Tên Google' },
  };
  const { controller, steps } = harness({
    verifyOtp: () => Promise.resolve(fromAuth),
    loginWithGoogle: () => Promise.resolve(fromGoogle),
    refresh: () => Promise.resolve(fromAuth),
  });
  const expected = {
    token: 't',
    user: { ...fromAuth.user, username: 'Tên trong User' },
  };

  assert.deepEqual(
    await controller.verifyOtp({ email: MEMBER.email!, otp: '123456' }),
    expected,
  );
  assert.deepEqual(
    await controller.loginWithGoogle({ token: 'google' }),
    expected,
  );
  assert.deepEqual(await controller.refresh({ refreshToken: 'r' }), expected);
  assert.deepEqual(steps, [
    'ensure member-id undefined',
    'ensure member-id Tên Google',
    'ensure member-id undefined',
  ]);
});

test('xóa tài khoản ở Auth rồi mới xóa hồ sơ; Auth lỗi thì giữ hồ sơ', async () => {
  const admin: GatewayUser = { _id: 'admin-id', role: 'admin' };
  const { controller, steps } = harness({
    deleteMyAccount: () => {
      steps.push('auth me');
      return Promise.resolve({ message: 'ok' });
    },
    deleteUserByAdmin: (userId: string) =>
      userId === 'missing'
        ? Promise.reject(new Error('Không tìm thấy tài khoản'))
        : Promise.resolve({ message: 'ok' }),
  });

  await controller.deleteMyAccount({ user: MEMBER } as never);
  await controller.deleteUserByAdmin('target', { user: admin } as never);
  await assert.rejects(
    controller.deleteUserByAdmin('missing', { user: admin } as never),
  );

  assert.deepEqual(steps, [
    'auth me',
    'delete member-id by member-id',
    'delete target by admin-id',
  ]);
});
