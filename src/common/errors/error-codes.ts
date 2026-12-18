import { HttpStatus } from '@nestjs/common';

import type { ErrorDefinition } from './app.exception';

/**
 * Lỗi do chính Gateway quyết định. Lỗi của service phía sau giữ nguyên mã của service đó
 * (`upstream-error.ts`); service không trả lời được là `UPSTREAM_UNAVAILABLE`, không nằm ở đây.
 */
export const ERRORS = {
  AUTH_REQUIRED: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Bạn chưa đăng nhập',
  },
  TOKEN_INVALID: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Token không hợp lệ hoặc đã hết hạn',
  },
  ROLE_FORBIDDEN: {
    status: HttpStatus.FORBIDDEN,
    message: 'Bạn không có quyền thực hiện thao tác này',
  },

  CHAT_PARTNER_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    message: 'Không tìm thấy người dùng để tạo cuộc trò chuyện',
  },
  IMAGE_TYPE_UNSUPPORTED: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Định dạng ảnh chưa được hỗ trợ. Chỉ chấp nhận ảnh JPG, PNG hoặc GIF.',
  },
  TASK_ASSIGNEE_NOT_FOUND: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Người dùng được giao không tồn tại',
  },
  ORDER_NOT_PAYABLE: {
    status: HttpStatus.CONFLICT,
    message: 'Đơn hàng không còn chờ thanh toán',
  },
} satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERRORS;
