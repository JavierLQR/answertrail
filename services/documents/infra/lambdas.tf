# Las tres Lambdas de documents: la api (detrás del API Gateway compartido), el extractor (lo despierta
# S3) y el relay (lo despierta el stream de la tabla). El API, el bus y el tema de alarmas los crea
# infra/shared, que se despliega antes, y aquí se buscan por su nombre.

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
  # Permisos al archivo justo: el PDF original y su texto, de cualquier documento de cualquier empresa.
  original_pdfs = "${aws_s3_bucket.documents.arn}/companies/*/documents/*/original.pdf"
  text_files    = "${aws_s3_bucket.documents.arn}/companies/*/documents/*/text.json"
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-documents-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME           = aws_dynamodb_table.documents.name
    BUCKET_NAME          = aws_s3_bucket.documents.bucket
    JWT_PUBLIC_KEY_PARAM = local.jwt_public_key_param
    # La dirección de S3 que ve el navegador, para firmar las subidas (en AWS real no haría falta).
    UPLOADS_ENDPOINT        = var.localstack_url
    POWERTOOLS_SERVICE_NAME = "documents"
  }

  policy_statements = [
    {
      actions = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:Query",
        "dynamodb:DeleteItem",
        "dynamodb:UpdateItem", # quién lo borra, justo antes (fase 4)
      ]
      resources = [aws_dynamodb_table.documents.arn]
    },
    {
      # El permiso de subida se firma con las credenciales de la api: S3 solo lo acepta si ella
      # puede escribir ese original.pdf.
      actions   = ["s3:PutObject"]
      resources = [local.original_pdfs]
    },
    {
      # Al borrar un documento, la api borra sus dos archivos.
      actions   = ["s3:DeleteObject"]
      resources = [local.original_pdfs, local.text_files]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.jwt_public_key_param}"]
    },
  ]
}

module "extractor" {
  source      = "../../../infra/modules/lambda"
  name        = "answertrail-documents-extractor-${local.environment}"
  source_dir  = "${path.module}/../dist/extractor"
  timeout     = 120  # un PDF grande tarda en leerse
  memory_size = 1024 # y pdf.js necesita memoria (también reparte más CPU)

  environment = {
    TABLE_NAME              = aws_dynamodb_table.documents.name
    BUCKET_NAME             = aws_s3_bucket.documents.bucket
    POWERTOOLS_SERVICE_NAME = "documents"
  }

  policy_statements = [
    {
      actions   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
      resources = [aws_dynamodb_table.documents.arn]
    },
    {
      actions   = ["s3:GetObject"]
      resources = [local.original_pdfs]
    },
    {
      actions   = ["s3:PutObject"]
      resources = [local.text_files]
    },
    {
      # Los archivos de un documento que se borró mientras se leía (o cuyo PDF llegó tarde).
      actions   = ["s3:DeleteObject"]
      resources = [local.original_pdfs, local.text_files]
    },
  ]
}

module "relay" {
  source     = "../../../infra/modules/stream-relay"
  name       = "answertrail-documents-relay-${local.environment}"
  source_dir = "${path.module}/../dist/relay"

  environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "documents"
  }

  event_source    = "answertrail.documents"
  stream_arn      = aws_dynamodb_table.documents.stream_arn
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

# Si el extractor falla (también en los dos reintentos de S3), el documento se queda en "Leyendo".
resource "aws_cloudwatch_metric_alarm" "extractor_errors" {
  alarm_name          = "answertrail-documents-extractor-errors-${local.environment}"
  alarm_description   = "El extractor de documents falla: algún documento puede quedarse en EXTRACTING"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = module.extractor.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  alarm_actions       = [data.aws_sns_topic.alarms.arn]
}

# Cuando answering termina (o no puede), el documento pasa a READY o a FAILED.
module "indexed" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-documents-indexed-${local.environment}"
  source_dir = "${path.module}/../dist/indexed"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.answering"]
    "detail-type" = ["DocumentIndexed", "DocumentIndexFailed"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.documents.name
    POWERTOOLS_SERVICE_NAME = "documents"
  }

  policy_statements = [{
    actions   = ["dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.documents.arn]
  }]
}

# El límite de documentos del plan de cada empresa (fase 3): lo trae PlanChanged, de billing.
module "limits" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-documents-limits-${local.environment}"
  source_dir = "${path.module}/../dist/limits"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.billing"]
    "detail-type" = ["PlanChanged"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.documents.name
    POWERTOOLS_SERVICE_NAME = "documents"
  }

  policy_statements = [{
    # Una sola ficha (LIMITS), escrita con una condición: un cambio más viejo no pisa.
    actions   = ["dynamodb:PutItem"]
    resources = [aws_dynamodb_table.documents.arn]
  }]
}
