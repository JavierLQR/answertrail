import type { Principal } from '@answertrail/auth';
import { AdminOnly, CurrentUser } from '@answertrail/auth/nest';
import { InviteBody, type TeamInvite, type TeamView } from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';

import { cancelInvite, getTeam, invite, removeMember } from '../domain/team';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/** El equipo de la empresa de quien llama: solo un admin. */
@Controller('team')
@UseGuards(JwtGuard)
@AdminOnly()
export class TeamController {
  @Get()
  async team(@CurrentUser() user: Principal): Promise<TeamView> {
    return getTeam(user, await getDeps());
  }

  @Post('invites')
  @HttpCode(201)
  async invite(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(InviteBody)) body: InviteBody,
  ): Promise<TeamInvite> {
    return invite(user, body, await getDeps());
  }

  @Delete('invites/:email')
  @HttpCode(204)
  async cancelInvite(@CurrentUser() user: Principal, @Param('email') email: string): Promise<void> {
    await cancelInvite(user, email, await getDeps());
  }

  @Delete('users/:userId')
  @HttpCode(204)
  async remove(@CurrentUser() user: Principal, @Param('userId') userId: string): Promise<void> {
    await removeMember(user, userId, await getDeps());
  }
}
