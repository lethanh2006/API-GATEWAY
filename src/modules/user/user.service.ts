import { HttpService } from '@nestjs/axios';
import { HttpStatus, Inject, Injectable, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REQUEST } from '@nestjs/core';

import { Role } from '../../common/enums/role.enum';
import { UpstreamClient } from '../../common/http/upstream-client';
import { UpstreamHttpException } from '../../common/http/upstream-error';
import type {
  GatewayUser,
  RequestWithContext,
} from '../../common/interfaces/request-context.interface';
import { appLogger } from '../../common/logging/logger';
import { InternalRequestSignatureService } from '../../common/security/internal-request-signature.service';
import type { UpdateUserDto } from './dto/update-user.dto';

const USER = '/api/user';

interface Profile {
  _id: string;
  username?: string;
  [field: string]: unknown;
}

interface Account {
  _id: string;
  email: string;
  role: string;
}

/** Tên tạm khi User chưa có hồ sơ (bước tạo lúc đăng ký lỗi): phần trước @ của email. */
function fallbackName(email?: string): string {
  return email?.split('@')[0] ?? '';
}

/** Hồ sơ chưa có thì User trả 404; lỗi khác vẫn ném ra. */
async function unlessMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error: unknown) {
    if (
      error instanceof UpstreamHttpException &&
      error.getStatus() === Number(HttpStatus.NOT_FOUND)
    ) {
      return null;
    }
    throw error;
  }
}

function byName(left: Profile, right: Profile): number {
  const a = `${left.username ?? ''}\0${left._id}`;
  const b = `${right.username ?? ''}\0${right._id}`;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * User giữ username, Auth giữ email và vai trò. Màn hình cần cả hai thì ghép ở đây: email và
 * vai trò của chính người gọi có sẵn trong `req.user` (Auth vừa introspect), của người khác thì
 * đọc Auth song song với User.
 */
@Injectable({ scope: Scope.REQUEST })
export class UserService {
  private readonly auth: UpstreamClient;
  private readonly user: UpstreamClient;

  constructor(
    httpService: HttpService,
    configService: ConfigService,
    @Inject(REQUEST) request: RequestWithContext,
    signatureService: InternalRequestSignatureService,
  ) {
    this.auth = new UpstreamClient({
      httpService,
      signatureService,
      request,
      service: 'auth',
      baseUrl: configService.get<string>(
        'AUTH_SERVICE_URL',
        'http://localhost:4000',
      ),
      label: 'Dịch vụ xác thực',
    });
    this.user = new UpstreamClient({
      httpService,
      signatureService,
      request,
      service: 'user',
      baseUrl: configService.get<string>(
        'USER_SERVICE_URL',
        'http://localhost:5000',
      ),
      label: 'Dịch vụ người dùng',
    });
  }

  async getMyProfile(caller: GatewayUser) {
    const found = (await unlessMissing(
      this.user.get(`${USER}/me`, { user: caller }),
    )) as { user: Profile } | null;
    return {
      user: {
        ...found?.user,
        _id: caller._id,
        username: found?.user.username ?? fallbackName(caller.email),
        email: caller.email,
        role: caller.role,
      },
    };
  }

  getPublicProfile(userId: string, caller: GatewayUser) {
    return this.user.get(`${USER}/user/${encodeURIComponent(userId)}`, {
      user: caller,
    });
  }

  async getFullProfileByAdmin(userId: string, caller: GatewayUser) {
    const id = encodeURIComponent(userId);
    const [found, account] = (await Promise.all([
      unlessMissing(
        this.user.get(`${USER}/internal/admin/${id}`, { user: caller }),
      ),
      this.auth.get(`/api/auth/users/${id}`, { user: caller }),
    ])) as [{ user: Profile } | null, Account];
    return {
      user: {
        ...found?.user,
        _id: account._id,
        username: found?.user.username ?? fallbackName(account.email),
        email: account.email,
        role: account.role,
      },
    };
  }

  /** Admin nhận thêm email và vai trò; danh sách lấy theo Auth nên tài khoản đã xóa không hiện. */
  async getAllUsers(caller: GatewayUser) {
    if (caller.role?.toUpperCase() !== Role.ADMIN.toString()) {
      return this.user.get(`${USER}/user/all`, { user: caller });
    }
    const [directory, accounts] = (await Promise.all([
      this.user.get(`${USER}/user/all`, { user: caller }),
      this.auth.get('/api/auth/users', { user: caller }),
    ])) as [{ users: Profile[] }, { users: Account[] }];
    const names = new Map(
      directory.users.map((profile) => [profile._id, profile.username]),
    );
    return {
      users: accounts.users
        .map(({ _id, email, role }) => ({
          _id,
          username: names.get(_id) ?? fallbackName(email),
          email,
          role,
        }))
        .sort(byName),
    };
  }

  /**
   * Danh bạ theo id cho các màn gắn thông tin người (lịch làm, công việc, trò chuyện): người
   * thường nhận tên, admin nhận thêm email và vai trò. Không ném lỗi: danh bạ lỗi thì màn hình
   * vẫn có dữ liệu, chỉ thiếu thông tin người.
   */
  async directoryById(caller: GatewayUser): Promise<Map<string, Profile>> {
    try {
      const { users } = (await this.getAllUsers(caller)) as {
        users: Profile[];
      };
      return new Map(users.map((user) => [String(user._id), user]));
    } catch (error: unknown) {
      appLogger.warn(
        {
          'event.name': 'user.directory.enrichment.skipped',
          'error.message':
            error instanceof Error ? error.message : String(error),
        },
        'Không đọc được danh bạ; trả dữ liệu không kèm thông tin người',
      );
      return new Map();
    }
  }

  /** Người dùng có hồ sơ bên User không; lỗi khác 404 vẫn ném ra. */
  async exists(userId: string, caller: GatewayUser): Promise<boolean> {
    return (
      (await unlessMissing(this.getPublicProfile(userId, caller))) !== null
    );
  }

  async updateUser(dto: UpdateUserDto, caller: GatewayUser) {
    const result = (await this.user.post(`${USER}/update/user`, dto, {
      user: caller,
    })) as { message: string; user: Profile };
    return {
      ...result,
      user: { ...result.user, email: caller.email, role: caller.role },
    };
  }

  /**
   * Tạo hồ sơ cho tài khoản nếu User chưa có (ký thay chính tài khoản đó) và trả username hiện
   * tại; hồ sơ đã có thì giữ nguyên tên. Không bao giờ ném lỗi: thao tác chính ở Auth đã xong,
   * User lỗi thì trả tên tạm và lần đăng nhập sau sẽ gọi lại.
   */
  async ensureProfile(account: GatewayUser): Promise<string> {
    const username = account.username?.trim() || fallbackName(account.email);
    try {
      const result = (await this.user.post(
        `${USER}/internal/create-profile`,
        { username },
        { user: account },
      )) as { user?: Profile };
      return result.user?.username?.trim() || username;
    } catch (error: unknown) {
      appLogger.warn(
        {
          'event.name': 'user.profile.create_failed',
          'user.id': account._id,
          'error.message':
            error instanceof Error ? error.message : String(error),
        },
        'Không tạo được hồ sơ bên User; tên tạm lấy từ email tới lần đăng nhập sau',
      );
      return username;
    }
  }

  /**
   * Xóa hồ sơ sau khi Auth đã xóa tài khoản. Không bao giờ ném lỗi; hồ sơ sót lại chỉ còn tên và
   * không hiện trong danh bạ admin (danh bạ đó lấy theo Auth).
   */
  async deleteProfile(userId: string, caller: GatewayUser): Promise<void> {
    try {
      await this.user.delete(`${USER}/internal/${encodeURIComponent(userId)}`, {
        user: caller,
      });
    } catch (error: unknown) {
      appLogger.warn(
        {
          'event.name': 'user.profile.delete_failed',
          'user.id': userId,
          'error.message':
            error instanceof Error ? error.message : String(error),
        },
        'Không xóa được hồ sơ bên User sau khi xóa tài khoản',
      );
    }
  }
}
