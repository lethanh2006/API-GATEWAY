import { Module } from '@nestjs/common';

import { UpstreamHttpModule } from '../../common/http/upstream-http.module';
import { UserModule } from '../user/user.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [UpstreamHttpModule, UserModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
