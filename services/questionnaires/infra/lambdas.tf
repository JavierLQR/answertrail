# Las Lambdas de questionnaires: la api (detrás del API Gateway compartido), el parser (lo despierta S3),
# el relay (el stream de la tabla) y results (lo que responde answering). El API, el bus y el tema de
# alarmas los crea infra/shared, que se despliega antes, y aquí se buscan por su nombre.

data "aws_caller_identity" "current" {}

data "aws_api_gateway_rest_api" "main" {
  name = "answertrail-${local.environment}"
}

data "aws_cloudwatch_event_bus" "main" {
  name = "answertrail-${local.environment}"
}

data "aws_sns_topic" "alarms" {
  name = "answertrail-alarms-${local.environment}"
}

locals {
  jwt_public_key_param = "/answertrail/${local.environment}/jwt/public-key"
  parameters           = "arn:aws:ssm:us-east-1:${data.aws_caller_identity.current.account_id}:parameter"
  # Permisos al archivo justo: el original (Excel o CSV) de cualquier cuestionario de cualquier empresa.
  originals = [
    for format in ["xlsx", "csv"] :
    "${aws_s3_bucket.questionnaires.arn}/companies/*/questionnaires/*/original.${format}"
  ]
  # El Excel respondido que arma la api al exportar.
  exports = "${aws_s3_bucket.questionnaires.arn}/companies/*/questionnaires/*/export.xlsx"
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-questionnaires-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"
  # Exportar abre el Excel original entero: un archivo de 5 MB pide ~5 s y ~900 MB con una vCPU
  # entera (1.769 MB la da), y la API tiene 29 s como mucho (el límite de API Gateway).
  memory_size = 1769
  timeout     = 29

  environment = {
    TABLE_NAME           = aws_dynamodb_table.questionnaires.name
    BUCKET_NAME          = aws_s3_bucket.questionnaires.bucket
    JWT_PUBLIC_KEY_PARAM = local.jwt_public_key_param
    # La dirección de S3 que ve el navegador, para firmar las subidas (en AWS real no haría falta).
    UPLOADS_ENDPOINT        = var.localstack_url
    POWERTOOLS_SERVICE_NAME = "questionnaires"
  }

  policy_statements = [
    {
      # Corregir es una transacción (UpdateItem de la pregunta, y UpdateItem o ConditionCheckItem de
      # la cabecera); aprobar, un UpdateItem.
      actions = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:Query",
        "dynamodb:DeleteItem",
        "dynamodb:UpdateItem",
        "dynamodb:ConditionCheckItem",
      ]
      resources = [aws_dynamodb_table.questionnaires.arn]
    },
    {
      # El permiso de subida se firma con las credenciales de la api: S3 solo lo acepta si ella
      # puede escribir ese original. Leerlo, para exportar.
      actions   = ["s3:PutObject", "s3:GetObject"]
      resources = local.originals
    },
    {
      # Escribir el Excel respondido, y firmar su descarga (que S3 acepta si ella puede leerlo).
      actions   = ["s3:PutObject", "s3:GetObject"]
      resources = [local.exports]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.jwt_public_key_param}"]
    },
  ]
}

module "parser" {
  source      = "../../../infra/modules/lambda"
  name        = "answertrail-questionnaires-parser-${local.environment}"
  source_dir  = "${path.module}/../dist/parser"
  timeout     = 60
  memory_size = 1024 # exceljs abre el Excel entero en memoria (también reparte más CPU)

  environment = {
    TABLE_NAME              = aws_dynamodb_table.questionnaires.name
    BUCKET_NAME             = aws_s3_bucket.questionnaires.bucket
    POWERTOOLS_SERVICE_NAME = "questionnaires"
  }

  policy_statements = [
    {
      # Reclamar, empezar, fallar y cerrar (UpdateItem); guardar las preguntas (PutItem).
      actions   = ["dynamodb:UpdateItem", "dynamodb:PutItem"]
      resources = [aws_dynamodb_table.questionnaires.arn]
    },
    {
      actions   = ["s3:GetObject"]
      resources = local.originals
    },
  ]
}

module "relay" {
  source     = "../../../infra/modules/stream-relay"
  name       = "answertrail-questionnaires-relay-${local.environment}"
  source_dir = "${path.module}/../dist/relay"

  # Cada pregunta guardada es un cambio del stream: lotes grandes, y tiempo para publicarlos.
  batch_size = 1000
  timeout    = 120

  environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "questionnaires"
  }

  event_source    = "answertrail.questionnaires"
  stream_arn      = aws_dynamodb_table.questionnaires.stream_arn
  bus_arn         = data.aws_cloudwatch_event_bus.main.arn
  alarm_topic_arn = data.aws_sns_topic.alarms.arn
}

# Statement id propio: LocalStack se reserva los FunctionURL*.
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/*/*"
}

# Si el parser falla (también en los dos reintentos de S3), el cuestionario se queda en "Leyendo".
resource "aws_cloudwatch_metric_alarm" "parser_errors" {
  alarm_name          = "answertrail-questionnaires-parser-errors-${local.environment}"
  alarm_description   = "El parser de questionnaires falla: algún cuestionario puede quedarse en PARSING"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = module.parser.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = [data.aws_sns_topic.alarms.arn]
}

# Lo que responde answering: cada pregunta respondida (o en espera de la cuota).
module "results" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-questionnaires-results-${local.environment}"
  source_dir = "${path.module}/../dist/results"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.answering"]
    "detail-type" = ["QuestionAnswered", "QuestionDelayed"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.questionnaires.name
    POWERTOOLS_SERVICE_NAME = "questionnaires"
  }

  policy_statements = [{
    # La respuesta y el contador van en una transacción de dos UpdateItem.
    actions   = ["dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.questionnaires.arn]
  }]
}

# La saga del cupo (fase 3): la respuesta de usage. Con cupo, la cabecera pasa a ANSWERING y las
# preguntas de HELD a PENDING; sin él, NO_QUOTA.
module "quota" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-questionnaires-quota-${local.environment}"
  source_dir = "${path.module}/../dist/quota"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.usage"]
    "detail-type" = ["QuotaReserved", "QuotaRejected"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.questionnaires.name
    POWERTOOLS_SERVICE_NAME = "questionnaires"
  }

  policy_statements = [{
    # Leer la cabecera y sus preguntas retenidas, y cambiar sus estados.
    actions   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.questionnaires.arn]
  }]
}
