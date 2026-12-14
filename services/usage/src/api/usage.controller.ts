import type { Principal } from '@answertrail/auth';
import { CurrentUser } from '@answertrail/auth/nest';
import type { UsageView } from '@answertrail/contracts';
import { Controller, Get, UseGuards } from '@nestjs/common';

import { getUsage } from '../domain/usage-view';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** El uso de la empresa de quien llama: cualquier persona (una llave de API, no). */
@Controller('usage')
@UseGuards(JwtGuard)
export class UsageController {
  @Get()
  async usage(@CurrentUser() user: Principal): Promise<UsageView> {
    return getUsage(user, await getDeps(), new Date());
  }
}
