import type { Principal } from '@answertrail/auth';
import { AdminOnly, CurrentUser } from '@answertrail/auth/nest';
import { AuditCursor, type AuditPage } from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';

import { listAudit } from '../domain/audit-view';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** "Ajustes → Actividad": el historial de la empresa, solo para un admin. */
@Controller('audit')
@UseGuards(JwtGuard)
@AdminOnly()
export class AuditController {
  @Get()
  async list(
    @CurrentUser() user: Principal,
    @Query('cursor', new ZodPipe(AuditCursor.optional())) cursor: string | undefined,
  ): Promise<AuditPage> {
    return listAudit(user, cursor, (await getDeps()).store);
  }
}
