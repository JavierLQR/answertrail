import type { Principal } from '@answertrail/auth';
import { AdminOnly, CurrentUser } from '@answertrail/auth/nest';
import {
  WebhookBody,
  type WebhookDeliveries,
  type WebhookResponse,
  type WebhookSaved,
} from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';

import { getDeliveries } from '../domain/sender';
import { deleteWebhook, getWebhook, rotateSecret, saveWebhook } from '../domain/webhook';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** El webhook de la empresa de quien llama: solo un admin. */
@Controller('webhook')
@UseGuards(JwtGuard)
@AdminOnly()
export class WebhookController {
  @Get()
  async get(@CurrentUser() user: Principal): Promise<WebhookResponse> {
    return getWebhook(user, await getDeps());
  }

  /** La primera vez devuelve el secreto (una sola vez); después solo cambia la URL. */
  @Put()
  @Header('Cache-Control', 'no-store')
  async save(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(WebhookBody)) body: WebhookBody,
  ): Promise<WebhookSaved> {
    return saveWebhook(user, body, await getDeps());
  }

  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal): Promise<void> {
    await deleteWebhook(user, await getDeps());
  }

  /** Las últimas 50 entregas (cada intento), la más nueva primero. */
  @Get('deliveries')
  async deliveries(@CurrentUser() user: Principal): Promise<WebhookDeliveries> {
    return getDeliveries(user, await getDeps());
  }

  /** Rota el secreto: el nuevo se devuelve una vez; el anterior sigue firmando 24 horas. */
  @Post('secret')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async rotate(@CurrentUser() user: Principal): Promise<WebhookSaved> {
    return rotateSecret(user, await getDeps());
  }
}
