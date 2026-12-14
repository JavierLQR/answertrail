import { Module } from '@nestjs/common';

import { RealtimeController } from './realtime.controller';
import { WebhookController } from './webhook.controller';

@Module({ controllers: [RealtimeController, WebhookController] })
export class AppModule {}
