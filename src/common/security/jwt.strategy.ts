import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { createJwtKey } from '../config/jwt-secret';
import { AppException } from '../errors/app.exception';
import { throwUpstreamError } from '../http/upstream-error';
import type {
  GatewayUser,
  RequestWithContext,
} from '../interfaces/request-context.interface';
import { IdentityIntrospectionCache } from './identity-introspection-cache';

const AUTH_SERVICE_LABEL = 'Dịch vụ xác thực';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt-1gio') {
  private readonly authServiceUrl: string;
  private readonly identityCache: IdentityIntrospectionCache<GatewayUser>;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    const jwtKey = createJwtKey(configService.get<string>('JWT_SECRET'));
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      // Kiểu của passport-jwt thiếu KeyObject, nhưng jsonwebtoken vẫn nhận lúc chạy.
      secretOrKeyProvider: (_request, _token, done) =>
        done(null, jwtKey as unknown as Buffer),
      algorithms: ['HS256'],
      passReqToCallback: true,
    });
    this.authServiceUrl = this.configService.get<string>(
      'AUTH_SERVICE_URL',
      'http://localhost:4000',
    );
    const cacheTtlMs = Number(
      this.configService.get<string>(
        'GATEWAY_AUTH_INTROSPECTION_CACHE_TTL_MS',
      ) ?? 0,
    );
    this.identityCache = new IdentityIntrospectionCache(cacheTtlMs);
  }

  async validate(request: RequestWithContext): Promise<GatewayUser> {
    const authorization = request.headers.authorization;
    // Passport chỉ gọi validate khi đã đọc được token; dòng này để thu hẹp kiểu.
    if (!authorization) throw new AppException('AUTH_REQUIRED');

    const started = performance.now();
    try {
      // Passport đã xác minh chữ ký và hạn của access token này. Chỉ lưu bản băm,
      // và chỉ cache quyết định thành công của Auth trong thời gian ngắn, có giới
      // hạn, để giảm số lần introspect lặp lại khi request dồn dập.
      const cacheKey = createHash('sha256').update(authorization).digest('hex');
      const identity = await this.identityCache.get(cacheKey, () =>
        this.introspect(authorization, request.requestContext?.requestId),
      );
      return { ...identity };
    } finally {
      if (request.requestContext) {
        (request.requestContext.perf ??= {}).authMs =
          performance.now() - started;
      }
    }
  }

  /**
   * Auth từ chối token (thu hồi, tài khoản đã xoá) thì trả 401 kèm mã và mã đó đi nguyên ra
   * client; Auth không trả lời được là lỗi hạ tầng, không phải token sai.
   */
  private async introspect(
    authorization: string,
    requestId: string | undefined,
  ): Promise<GatewayUser> {
    const { data } = await this.httpService.axiosRef
      .post<{ valid?: boolean; user?: unknown }>(
        `${this.authServiceUrl}/api/auth/introspect`,
        {},
        {
          headers: {
            Authorization: authorization,
            ...(requestId ? { 'x-request-id': requestId } : {}),
          },
        },
      )
      .catch((error: unknown) => throwUpstreamError(error, AUTH_SERVICE_LABEL));
    if (
      !data?.valid ||
      typeof data.user !== 'object' ||
      data.user === null ||
      Array.isArray(data.user)
    ) {
      throw new AppException('TOKEN_INVALID');
    }
    return data.user as GatewayUser;
  }
}
