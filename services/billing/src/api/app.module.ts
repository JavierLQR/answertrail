import { Module } from '@nestjs/common';

import { BillingController, WebhookController } from './billing.controller';

@Module({ controllers: [BillingController, WebhookController] })
export class AppModule {}
