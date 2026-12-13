import type { Principal } from '@answertrail/auth';
import { CurrentUser } from '@answertrail/auth/nest';
import type { MeResponse } from '@answertrail/contracts';
import { Controller, Get, UseGuards } from '@nestjs/common';

import { getMe } from '../domain/me';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** Quién soy: la web lo pide al arrancar para saber si hay sesión. */
@Controller('me')
export class MeController {
  @Get()
  @UseGuards(JwtGuard)
  async me(@CurrentUser() user: Principal): Promise<MeResponse> {
    return getMe(user, await getDeps());
  }
}
