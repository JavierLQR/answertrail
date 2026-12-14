# Las Lambdas de notifications: la api (POST /realtime/auth y /webhook, detrás del API Gateway
# compartido), live (los eventos que la web enseña → Pusher) y sender (QuestionnaireApproved → el
# webhook de la empresa). El API, el bus y el tema de alarmas los crea infra/shared, que se despliega
# antes, y aquí se buscan por su nombre. Las claves de Pusher las pone scripts/secrets.sh en SSM; sin
# ellas todo despliega, y la web no tiene avisos en vivo.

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
  parameters           = "arn:aws:ssm:us-east-1:${data.aws_caller_identity.current.account_id}:parameter"
  jwt_public_key_param = "/answertrail/${local.environment}/jwt/public-key"
  pusher_param         = "/answertrail/${local.environment}/pusher"
  # Un SecureString por empresa: <prefijo><companyId>. Los crea y borra la api; el sender los lee.
  webhooks_prefix = "/answertrail/${local.environment}/webhooks/"
  # En dev valen http y los dominios de LocalStack (resuelven a direcciones privadas); en prod, no.
  allow_local_webhooks = tostring(local.environment == "dev")

  # Descifrar (y, la api, cifrar) los SecureString, solo a través de SSM.
  kms_via_ssm = {
    test     = "StringEquals"
    variable = "kms:ViaService"
    values   = ["ssm.us-east-1.amazonaws.com"]
  }

  # Leer las claves de Pusher (un SecureString): el parámetro, y descifrarlo solo a través de SSM.
  pusher_statements = [
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.pusher_param}"]
    },
    {
      actions    = ["kms:Decrypt"]
      resources  = ["*"]
      conditions = [local.kms_via_ssm]
    },
  ]
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-notifications-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME              = aws_dynamodb_table.notifications.name
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    PUSHER_PARAM            = local.pusher_param
    WEBHOOKS_PARAM_PREFIX   = local.webhooks_prefix
    ALLOW_LOCAL_WEBHOOKS    = local.allow_local_webhooks
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "notifications"
  }

  policy_statements = concat(local.pusher_statements, [
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.jwt_public_key_param}"]
    },
    {
      # Las suscripciones de webhook: leerlas, guardarlas (cifradas) y borrarlas.
      actions   = ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"]
      resources = ["${local.parameters}${local.webhooks_prefix}*"]
    },
    {
      actions    = ["kms:Encrypt"]
      resources  = ["*"]
      conditions = [local.kms_via_ssm]
    },
    {
      # GET /webhook/deliveries (N2).
      actions   = ["dynamodb:Query"]
      resources = [aws_dynamodb_table.notifications.arn]
    },
    {
      # WebhookChanged, para el historial (fase 4): solo puede publicar como notifications.
      actions   = ["events:PutEvents"]
      resources = [data.aws_cloudwatch_event_bus.main.arn]
      conditions = [{
        test     = "StringEquals"
        variable = "events:source"
        values   = ["answertrail.notifications"]
      }]
    },
  ])
}

# Statement id propio: LocalStack se reserva los FunctionURL*.
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/*/*"
}

# Los eventos que la web enseña, de los cuatro servicios que los publican.
module "live" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-notifications-live-${local.environment}"
  source_dir = "${path.module}/../dist/live"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  # Cada tipo, solo de su servicio: otro no puede hacerse pasar por él.
  event_pattern = jsonencode({
    "$or" = [
      {
        source        = ["answertrail.documents"]
        "detail-type" = ["DocumentReceived", "DocumentTextExtracted", "DocumentFailed"]
      },
      {
        source = ["answertrail.answering"]
        "detail-type" = [
          "DocumentIndexingProgress",
          "DocumentIndexed",
          "QuestionAnswered",
          "QuestionDelayed",
        ]
      },
      {
        source = ["answertrail.questionnaires"]
        "detail-type" = [
          "QuestionnaireReceived",
          "QuestionnaireParsed",
          "QuestionnaireReady",
          "QuestionnaireApproved",
          "QuestionnaireFailed",
          "QuestionnaireSubmitted",
          "QuestionnaireOutOfQuota",
        ]
      },
      {
        source        = ["answertrail.usage"]
        "detail-type" = ["QuotaWarning"]
      },
    ]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    PUSHER_PARAM            = local.pusher_param
    POWERTOOLS_SERVICE_NAME = "notifications"
  }

  policy_statements = local.pusher_statements
}

# Los cuestionarios aprobados → el webhook de su empresa. Un aviso por invocación (cada POST puede
# tardar hasta 5 s), y 10 intentos: los reintentos esperan 30 s, 1 min, 2 min… (los decide el
# sender); tras el décimo, la DLQ y su alarma.
module "sender" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-notifications-sender-${local.environment}"
  source_dir = "${path.module}/../dist/sender"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.questionnaires"]
    "detail-type" = ["QuestionnaireApproved"]
  })
  alarm_topic_arn   = data.aws_sns_topic.alarms.arn
  batch_size        = 1
  max_receive_count = 10 # = MAX_ATTEMPTS en src/domain/sender.ts

  environment = {
    TABLE_NAME              = aws_dynamodb_table.notifications.name
    WEBHOOKS_PARAM_PREFIX   = local.webhooks_prefix
    ALLOW_LOCAL_WEBHOOKS    = local.allow_local_webhooks
    POWERTOOLS_SERVICE_NAME = "notifications"
  }

  policy_statements = [
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.webhooks_prefix}*"]
    },
    {
      actions    = ["kms:Decrypt"]
      resources  = ["*"]
      conditions = [local.kms_via_ssm]
    },
    {
      # Cada intento, un ítem nuevo en el registro de entregas.
      actions   = ["dynamodb:PutItem"]
      resources = [aws_dynamodb_table.notifications.arn]
    },
  ]
}
