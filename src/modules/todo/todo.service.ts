import { HttpService } from '@nestjs/axios';
import { BadRequestException, Inject, Injectable, Scope } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { REQUEST } from '@nestjs/core';

import { UpstreamClient } from '../../common/http/upstream-client';
import type {
  GatewayUser,
  RequestWithContext,
} from '../../common/interfaces/request-context.interface';
import { InternalRequestSignatureService } from '../../common/security/internal-request-signature.service';
import { UserService } from '../user/user.service';
import type { CreateTaskDto } from './dto/create-task.dto';
import type { MyTaskQueryDto, TaskQueryDto } from './dto/task-query.dto';
import type { UpcomingDeadlineQueryDto } from './dto/upcoming-deadline-query.dto';
import type { UpdateTaskDto } from './dto/update-task.dto';

type Row = Record<string, unknown>;

/** Giữ id `createdBy`/`assignedTo`, thêm `creator`/`assignee` lấy từ danh bạ (null khi không có hồ sơ). */
function attachPeople(body: unknown, directory: Map<string, unknown>) {
  const person = (id: unknown) =>
    id == null ? null : (directory.get(String(id)) ?? null);
  const withPeople = (task: Row) => ({
    ...task,
    creator: person(task.createdBy),
    assignee: person(task.assignedTo),
  });
  const { tasks, task } = (body ?? {}) as { tasks?: unknown; task?: unknown };
  if (Array.isArray(tasks)) {
    return { ...(body as Row), tasks: (tasks as Row[]).map(withPeople) };
  }
  if (task && typeof task === 'object') {
    return { ...(body as Row), task: withPeople(task as Row) };
  }
  return body;
}

@Injectable({ scope: Scope.REQUEST })
export class TodoService {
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
      service: 'todo',
      baseUrl: configService.get<string>(
        'TODO_SERVICE_URL',
        'http://localhost:5003',
      ),
      label: 'Dịch vụ công việc',
    });
  }

  /** Todo chỉ giữ id người tạo và người được giao; danh bạ đọc song song với Todo. */
  private async withPeople(read: Promise<unknown>, caller: GatewayUser) {
    const [body, directory] = await Promise.all([
      read,
      this.userService.directoryById(caller),
    ]);
    return attachPeople(body, directory);
  }

  /** Todo không gọi User nên Gateway kiểm tra người được giao trước khi ghi. */
  private async assertAssignee(userId: string, caller: GatewayUser) {
    if (!(await this.userService.exists(userId, caller))) {
      throw new BadRequestException({
        message: 'Người dùng được giao không tồn tại',
      });
    }
  }

  getMyTasks(query: MyTaskQueryDto, user: GatewayUser) {
    return this.upstream.get('/api/todo/my-tasks', { params: query, user });
  }

  updateTaskStatus(id: string, status: string, user: GatewayUser) {
    return this.upstream.patch(
      `/api/todo/${encodeURIComponent(id)}/status`,
      { status },
      { user },
    );
  }

  async createTask(dto: CreateTaskDto, user: GatewayUser) {
    if (dto.assignedTo) await this.assertAssignee(dto.assignedTo, user);
    return this.upstream.post('/api/todo', dto, { user });
  }

  async assignTask(id: string, assignedTo: string, user: GatewayUser) {
    await this.assertAssignee(assignedTo, user);
    return this.upstream.patch(
      `/api/todo/${encodeURIComponent(id)}/assign`,
      { assignedTo },
      { user },
    );
  }

  updateTask(id: string, dto: UpdateTaskDto, user: GatewayUser) {
    return this.upstream.patch(`/api/todo/${encodeURIComponent(id)}`, dto, {
      user,
    });
  }

  updateTaskPriority(id: string, priority: string, user: GatewayUser) {
    return this.upstream.patch(
      `/api/todo/${encodeURIComponent(id)}/priority`,
      { priority },
      { user },
    );
  }

  getAllTasks(query: TaskQueryDto, user: GatewayUser) {
    return this.withPeople(
      this.upstream.get('/api/todo', { params: query, user }),
      user,
    );
  }

  getTaskById(id: string, user: GatewayUser) {
    return this.withPeople(
      this.upstream.get(`/api/todo/${encodeURIComponent(id)}`, { user }),
      user,
    );
  }

  updateTaskDeadline(id: string, deadline: string, user: GatewayUser) {
    return this.upstream.patch(
      `/api/todo/${encodeURIComponent(id)}/deadline`,
      { deadline },
      { user },
    );
  }

  updateTaskProgress(id: string, progress: number, user: GatewayUser) {
    return this.upstream.patch(
      `/api/todo/${encodeURIComponent(id)}/progress`,
      { progress },
      { user },
    );
  }

  getOverdue(user: GatewayUser) {
    return this.withPeople(
      this.upstream.get('/api/todo/overdue', { user }),
      user,
    );
  }

  getUpcomingDeadline(query: UpcomingDeadlineQueryDto, user: GatewayUser) {
    return this.withPeople(
      this.upstream.get('/api/todo/upcoming-deadline', { params: query, user }),
      user,
    );
  }

  deleteTask(id: string, user: GatewayUser) {
    return this.upstream.delete(`/api/todo/${encodeURIComponent(id)}`, {
      user,
    });
  }
}
