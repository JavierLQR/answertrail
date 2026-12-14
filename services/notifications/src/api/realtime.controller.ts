import type { Principal } from '@answertrail/auth';
import { CurrentUser } from '@answertrail/auth/nest';
import { type RealtimeAuth, RealtimeAuthBody } from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';

import { authorizeChannel } from '../domain/realtime-auth';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

@Controller('realtime')
@UseGuards(JwtGuard)
export class RealtimeController {
  /** El permiso de pusher-js para el canal de la empresa de la sesión. */
  @Post('auth')
  @HttpCode(200)
  async auth(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(RealtimeAuthBody)) body: RealtimeAuthBody,
  ): Promise<RealtimeAuth> {
    return authorizeChannel(user, body, await getDeps());
  }
}
