import { HttpService } from '@nestjs/axios';
import { Inject, Injectable, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REQUEST } from '@nestjs/core';

import { UpstreamClient } from '../../common/http/upstream-client';
import type {
  GatewayUser,
  RequestWithContext,
} from '../../common/interfaces/request-context.interface';
import { appLogger } from '../../common/logging/logger';
import { InternalRequestSignatureService } from '../../common/security/internal-request-signature.service';
import { UserService } from '../user/user.service';
import type { CreateScheduleRequestDto } from './dto/create-request.dto';
import type {
  BulkApproveDto,
  RejectRequestDto,
  ScanAttendanceDto,
  UpdatePolicyDto,
  UpdateScheduleEntriesDto,
} from './dto/update-entries.dto';
import type { CreateWorkRequestDto } from './dto/work-request.dto';

type QueryParams = Record<string, string>;

const SCHEDULE = '/api/workschedule/schedule';
const ATTENDANCE = '/api/workschedule/attendance';
const POLICY = '/api/workschedule/policy';
const WORK_REQUESTS = '/api/workschedule/requests';

type Row = Record<string, unknown>;

interface Employee {
  _id: string;
  [field: string]: unknown;
}

/** Gắn `employee` theo `employee_id` vào `data` (một danh sách hoặc một đơn); không có trong danh bạ thì `null`. */
function attachEmployees(body: unknown, directory: Map<string, Employee>) {
  const withEmployee = (row: Row) => ({
    ...row,
    employee: directory.get(String(row.employee_id)) ?? null,
  });
  const { data } = (body ?? {}) as { data?: unknown };
  if (Array.isArray(data)) {
    return { ...(body as Row), data: (data as Row[]).map(withEmployee) };
  }
  if (data && typeof data === 'object') {
    return { ...(body as Row), data: withEmployee(data as Row) };
  }
  return body;
}

@Injectable({ scope: Scope.REQUEST })
export class WorkscheduleService {
  private readonly upstream: UpstreamClient;

  constructor(
    httpService: HttpService,
    configService: ConfigService,
    @Inject(REQUEST) request: RequestWithContext,
    signatureService: InternalRequestSignatureService,
    private readonly userService: UserService,
  ) {
    this.upstream = new UpstreamClient({
      httpService,
      signatureService,
      request,
      service: 'workschedule',
      baseUrl: configService.get<string>(
        'WORKSCHEDULE_SERVICE_URL',
        'http://localhost:5004',
      ),
      label: 'Dịch vụ lịch làm việc',
    });
  }

  /**
   * Workschedule chỉ giữ `employee_id`. Danh bạ đọc song song qua UserService: tên từ User, thêm
   * email và vai trò từ Auth khi người xem là admin.
   */
  private async withEmployees(read: Promise<unknown>, caller: GatewayUser) {
    const [body, directory] = await Promise.all([read, this.directory(caller)]);
    return attachEmployees(body, directory);
  }

  /** Danh bạ lỗi thì màn hình quản lý vẫn có dữ liệu, chỉ thiếu tên nhân viên. */
  private async directory(caller: GatewayUser): Promise<Map<string, Employee>> {
    try {
      const { users } = (await this.userService.getAllUsers(caller)) as {
        users: Employee[];
      };
      return new Map(users.map((user) => [String(user._id), user]));
    } catch (error: unknown) {
      appLogger.warn(
        {
          'event.name': 'user.directory.enrichment.skipped',
          'error.message':
            error instanceof Error ? error.message : String(error),
        },
        'Không đọc được danh bạ; trả lịch làm không kèm thông tin nhân viên',
      );
      return new Map();
    }
  }

  getPendingRequests(query: QueryParams, user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${SCHEDULE}/pending`, { params: query, user }),
      user,
    );
  }

  getAllRequests(query: QueryParams, user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${SCHEDULE}/all`, { params: query, user }),
      user,
    );
  }

  approveRequest(id: string, user: GatewayUser) {
    return this.upstream.post(
      `${SCHEDULE}/requests/${encodeURIComponent(id)}/approve`,
      undefined,
      { user },
    );
  }

  rejectRequest(id: string, dto: RejectRequestDto, user: GatewayUser) {
    return this.upstream.post(
      `${SCHEDULE}/requests/${encodeURIComponent(id)}/reject`,
      dto,
      { user },
    );
  }

  bulkApprove(dto: BulkApproveDto, user: GatewayUser) {
    return this.upstream.post(`${SCHEDULE}/requests/bulk-approve`, dto, {
      user,
    });
  }

  getHeatmap(query: QueryParams, user: GatewayUser) {
    return this.upstream.get(`${SCHEDULE}/heatmap`, { params: query, user });
  }

  scanAttendance(dto: ScanAttendanceDto, user: GatewayUser) {
    return this.upstream.post(`${ATTENDANCE}/scan`, dto, { user });
  }

  getMyAttendance(query: QueryParams, user: GatewayUser) {
    return this.upstream.get(`${ATTENDANCE}/my`, { params: query, user });
  }

  generateQrToken(user: GatewayUser) {
    return this.upstream.post(`${ATTENDANCE}/qr/generate`, undefined, {
      user,
    });
  }

  getTodayAttendance(user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${ATTENDANCE}/today`, { user }),
      user,
    );
  }

  getReport(query: QueryParams, user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${ATTENDANCE}/report`, { params: query, user }),
      user,
    );
  }

  getPolicy() {
    return this.upstream.get(POLICY);
  }

  updatePolicy(dto: UpdatePolicyDto, user: GatewayUser) {
    return this.upstream.patch(POLICY, dto, { user });
  }

  getMySchedules(query: QueryParams, user: GatewayUser) {
    return this.upstream.get(`${SCHEDULE}/my`, { params: query, user });
  }

  getMonthlyOverview(month: string, user: GatewayUser) {
    return this.upstream.get(`${SCHEDULE}/monthly-overview`, {
      params: { month },
      user,
    });
  }

  createRequest(dto: CreateScheduleRequestDto, user: GatewayUser) {
    return this.upstream.post(`${SCHEDULE}/requests`, dto, { user });
  }

  resubmitRequest(
    id: string,
    dto: UpdateScheduleEntriesDto,
    user: GatewayUser,
  ) {
    return this.upstream.post(
      `${SCHEDULE}/requests/${encodeURIComponent(id)}/resubmit`,
      dto,
      { user },
    );
  }

  getRequestInfo(id: string, user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${SCHEDULE}/requests/${encodeURIComponent(id)}`, {
        user,
      }),
      user,
    );
  }

  updateEntries(id: string, dto: UpdateScheduleEntriesDto, user: GatewayUser) {
    return this.upstream.patch(
      `${SCHEDULE}/requests/${encodeURIComponent(id)}`,
      dto,
      { user },
    );
  }

  deleteRequest(id: string, user: GatewayUser) {
    return this.upstream.delete(
      `${SCHEDULE}/requests/${encodeURIComponent(id)}`,
      { user },
    );
  }

  getMyWorkRequestStats(month: string, user: GatewayUser) {
    return this.upstream.get(`${WORK_REQUESTS}/my/stats`, {
      params: month ? { month } : undefined,
      user,
    });
  }

  getMyWorkRequests(query: QueryParams, user: GatewayUser) {
    return this.upstream.get(`${WORK_REQUESTS}/my`, { params: query, user });
  }

  createWorkRequest(dto: CreateWorkRequestDto, user: GatewayUser) {
    return this.upstream.post(WORK_REQUESTS, dto, { user });
  }

  cancelWorkRequest(id: string, user: GatewayUser) {
    return this.upstream.patch(
      `${WORK_REQUESTS}/${encodeURIComponent(id)}/cancel`,
      undefined,
      { user },
    );
  }

  getAdminWorkRequests(query: QueryParams, user: GatewayUser) {
    return this.withEmployees(
      this.upstream.get(`${WORK_REQUESTS}/admin`, { params: query, user }),
      user,
    );
  }

  approveWorkRequest(id: string, user: GatewayUser) {
    return this.upstream.post(
      `${WORK_REQUESTS}/${encodeURIComponent(id)}/approve`,
      undefined,
      { user },
    );
  }

  rejectWorkRequest(id: string, dto: RejectRequestDto, user: GatewayUser) {
    return this.upstream.post(
      `${WORK_REQUESTS}/${encodeURIComponent(id)}/reject`,
      dto,
      { user },
    );
  }
}
