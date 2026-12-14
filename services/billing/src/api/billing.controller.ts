import type { Principal } from '@answertrail/auth';
import { AdminOnly, CurrentUser } from '@answertrail/auth/nest';
import { type BillingView, CheckoutBody, type StripeRedirect } from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { buyPack, getBilling, openPortal, startCheckout } from '../domain/checkout';
import { handleWebhook } from '../domain/webhook';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** "Ajustes → Plan": solo un admin de la empresa (ni un miembro, ni una llave de API). */
@Controller('billing')
@UseGuards(JwtGuard)
@AdminOnly()
export class BillingController {
  @Get()
  async view(@CurrentUser() user: Principal): Promise<BillingView> {
    return getBilling(user, await getDeps());
  }

  @Post('checkout')
  @HttpCode(200)
  async checkout(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(CheckoutBody)) body: CheckoutBody,
  ): Promise<StripeRedirect> {
    return startCheckout(user, body, await getDeps());
  }

  @Post('pack')
  @HttpCode(200)
  async pack(@CurrentUser() user: Principal): Promise<StripeRedirect> {
    return buyPack(user, await getDeps());
  }

  /** La URL del portal abre la cuenta de Stripe de la empresa mientras dure: no se guarda. */
  @Post('portal')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async portal(@CurrentUser() user: Principal): Promise<StripeRedirect> {
    return openPortal(user, await getDeps());
  }
}

/** Los webhooks de Stripe: sin sesión, los protege su firma sobre el cuerpo tal cual llegó. */
@Controller('billing')
export class WebhookController {
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() request: { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string | undefined,
  ): Promise<{ received: true }> {
    return handleWebhook(request.rawBody?.toString('utf8') ?? '', signature, await getDeps());
  }
}
