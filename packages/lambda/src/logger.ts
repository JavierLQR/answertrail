import { Logger } from '@aws-lambda-powertools/logger';

/** Logs en JSON. El nombre del servicio sale de POWERTOOLS_SERVICE_NAME. */
export const logger = new Logger();
