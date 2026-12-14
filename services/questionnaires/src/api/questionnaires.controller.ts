import type { Principal } from '@answertrail/auth';
import { AllowSystem, CurrentUser } from '@answertrail/auth/nest';
import {
  CreateQuestionnaireUploadBody,
  type ExportTicket,
  ListQuestionnairesQuery,
  QuestionId,
  type QuestionView,
  ReviewQuestionBody,
  type QuestionnaireDetail,
  QuestionnaireId,
  type QuestionnaireList,
  type QuestionnaireView,
  type QuestionnaireUploadTicket,
} from '@answertrail/contracts';
import { ZodPipe } from '@answertrail/lambda/nest';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import {
  approveQuestionnaire,
  cancelUpload,
  exportQuestionnaire,
  getQuestionnaire,
  listQuestionnaires,
  retryQuestionnaire,
  reviewQuestion,
  startUpload,
} from '../domain/questionnaires';
import { getDeps } from './deps';
import { JwtGuard } from './guard';

/**
 * Los cuestionarios de la empresa de quien llama: todas las rutas exigen sesión. Una llave de API
 * (`system`) solo lista, ve y exporta (los aprobados).
 */
@Controller('questionnaires')
@UseGuards(JwtGuard)
export class QuestionnairesController {
  /** Crea el cuestionario y devuelve el permiso para subir su archivo directo a S3. */
  @Post('uploads')
  @HttpCode(201)
  async upload(
    @CurrentUser() user: Principal,
    @Body(new ZodPipe(CreateQuestionnaireUploadBody)) body: CreateQuestionnaireUploadBody,
  ): Promise<QuestionnaireUploadTicket> {
    return startUpload(user, body, await getDeps());
  }

  @Get()
  @AllowSystem()
  async list(
    @CurrentUser() user: Principal,
    @Query(new ZodPipe(ListQuestionnairesQuery, 'invalid-query')) query: ListQuestionnairesQuery,
  ): Promise<QuestionnaireList> {
    return listQuestionnaires(user, query.cursor, await getDeps());
  }

  @Get(':id')
  @AllowSystem()
  async get(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<QuestionnaireDetail> {
    return getQuestionnaire(user, id, await getDeps());
  }

  /** Cancela una subida que no llegó a S3 (solo si sigue esperando su archivo). */
  @Delete(':id')
  @HttpCode(204)
  async cancel(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<void> {
    await cancelUpload(user, id, await getDeps());
  }

  /** Uno "sin cupo" vuelve a pedirlo (tras comprar el paquete). */
  @Post(':id/retry')
  @HttpCode(200)
  async retry(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<QuestionnaireView> {
    return retryQuestionnaire(user, id, await getDeps());
  }

  /** Una persona corrige o acepta la respuesta de una pregunta. */
  @Patch(':id/questions/:questionId')
  async review(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
    @Param('questionId', new ZodPipe(QuestionId, 'invalid-id')) questionId: string,
    @Body(new ZodPipe(ReviewQuestionBody)) body: ReviewQuestionBody,
  ): Promise<QuestionView> {
    return reviewQuestion(user, id, questionId, body, await getDeps());
  }

  /** Aprueba el cuestionario: sale QuestionnaireApproved (y, en el paso 7, el webhook). */
  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<QuestionnaireView> {
    return approveQuestionnaire(user, id, await getDeps());
  }

  /** Arma el Excel respondido, lo guarda en S3 y devuelve su URL de descarga. */
  @Post(':id/export')
  @HttpCode(200)
  @AllowSystem()
  async export(
    @CurrentUser() user: Principal,
    @Param('id', new ZodPipe(QuestionnaireId, 'invalid-id')) id: string,
  ): Promise<ExportTicket> {
    return exportQuestionnaire(user, id, await getDeps());
  }
}
