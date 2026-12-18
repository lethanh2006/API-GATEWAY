import assert from 'node:assert/strict';
import test from 'node:test';

import { AppException } from '../../common/errors/app.exception';
import {
  filterSupportedChatImage,
  isSupportedChatImageMimeType,
} from './chat-image-upload';

test('chỉ chấp nhận MIME JPEG, PNG và GIF', () => {
  for (const mimeType of ['image/jpeg', 'image/png', 'image/gif']) {
    assert.equal(isSupportedChatImageMimeType(mimeType), true);
  }
  assert.equal(
    isSupportedChatImageMimeType(' IMAGE/JPEG; charset=binary '),
    true,
  );

  let receivedError: Error | null = new Error('callback chưa chạy');
  let accepted = false;
  filterSupportedChatImage({ mimetype: 'image/png' }, (error, acceptFile) => {
    receivedError = error;
    accepted = acceptFile;
  });

  assert.equal(receivedError, null);
  assert.equal(accepted, true);
});

test('từ chối các định dạng image khác trước khi chuyển tiếp', () => {
  for (const mimeType of [
    'image/webp',
    'image/heic',
    'image/svg+xml',
    'application/pdf',
    '',
    undefined,
  ]) {
    let receivedError: Error | null = null;
    let accepted = true;

    filterSupportedChatImage({ mimetype: mimeType }, (error, acceptFile) => {
      receivedError = error;
      accepted = acceptFile;
    });

    assert.equal(accepted, false);
    assert.ok(receivedError instanceof AppException);
    assert.equal(receivedError.code, 'IMAGE_TYPE_UNSUPPORTED');
    assert.equal(receivedError.getStatus(), 400);
  }
});
