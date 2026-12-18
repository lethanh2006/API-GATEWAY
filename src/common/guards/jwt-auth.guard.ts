import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AppException } from '../errors/app.exception';
import type { RequestWithContext } from '../interfaces/request-context.interface';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt-1gio') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    return isPublic || super.canActivate(context);
  }

  /**
   * Passport báo thiếu token, sai chữ ký hoặc hết hạn bằng `user = false`. Lỗi ném từ
   * `JwtStrategy.validate` (Auth từ chối token, Auth không trả lời) đi nguyên ra bộ lọc lỗi,
   * để lúc Auth sập client không nhận nhầm 401 rồi bị đăng xuất.
   */
  handleRequest<TUser>(
    error: unknown,
    user: TUser | false,
    _info: unknown,
    context: ExecutionContext,
  ): TUser {
    if (error) throw error;
    if (user) return user;
    const { headers } = context.switchToHttp().getRequest<RequestWithContext>();
    throw new AppException(
      headers.authorization ? 'TOKEN_INVALID' : 'AUTH_REQUIRED',
    );
  }
}
