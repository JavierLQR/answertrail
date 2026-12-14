# Las Lambdas de emails: el consumer (los eventos del equipo, los cuestionarios listos y los avisos
# del plan → contactos y correos por Brevo) y la api (solo la baja, sin sesión). El API, el bus y el tema de alarmas los
# crea infra/shared, que se despliega antes, y aquí se buscan por su nombre. Las claves de Brevo y
# el secreto de las bajas los pone scripts/secrets.sh en SSM.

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
  parameters               = "arn:aws:ssm:us-east-1:${data.aws_caller_identity.current.account_id}:parameter"
  brevo_param              = "/answertrail/${local.environment}/brevo"
  unsubscribe_secret_param = "/answertrail/${local.environment}/emails/unsubscribe-secret"
  # En dev, la web y la API van por el mismo origen (el proxy de next dev): la baja es /api/….
  # ponytail: en prod la web es estática y sin proxy; la URL de la baja sería la del API Gateway.
  unsubscribe_url = "${var.web_url}/api/emails/unsubscribe"

  # Descifrar los SecureString, solo a través de SSM.
  kms_via_ssm = {
    actions   = ["kms:Decrypt"]
    resources = ["*"]
    conditions = [{
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.us-east-1.amazonaws.com"]
    }]
  }
}

module "consumer" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-emails-consumer-${local.environment}"
  source_dir = "${path.module}/../dist/consumer"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  # Cada tipo, solo de su servicio: otro no puede hacerse pasar por él.
  event_pattern = jsonencode({
    "$or" = [
      {
        source        = ["answertrail.accounts"]
        "detail-type" = ["UserInvited", "UserJoined", "UserRemoved"]
      },
      {
        source        = ["answertrail.questionnaires"]
        "detail-type" = ["QuestionnaireReady"]
      },
      {
        source        = ["answertrail.billing"]
        "detail-type" = ["TrialWillEnd", "PaymentFailed"]
      },
      {
        source        = ["answertrail.usage"]
        "detail-type" = ["QuotaWarning"]
      },
    ]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn
  # Un evento por invocación (cada correo puede esperar 10 s a Brevo, y el timeout es de 30 s) y 10
  # intentos: con Brevo caído, las esperas doblan desde 1 min hasta 1 hora (las pide el consumer).
  batch_size        = 1
  max_receive_count = 10

  environment = {
    TABLE_NAME               = aws_dynamodb_table.emails.name
    BREVO_PARAM              = local.brevo_param
    BREVO_SANDBOX            = tostring(coalesce(var.brevo_sandbox, local.environment == "dev"))
    UNSUBSCRIBE_SECRET_PARAM = local.unsubscribe_secret_param
    UNSUBSCRIBE_URL          = local.unsubscribe_url
    WEB_URL                  = var.web_url
    POWERTOOLS_SERVICE_NAME  = "emails"
  }

  policy_statements = [
    {
      # Query: los admins de una empresa, para los avisos del plan.
      actions = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
      ]
      resources = [aws_dynamodb_table.emails.arn]
    },
    {
      actions = ["ssm:GetParameter"]
      resources = [
        "${local.parameters}${local.brevo_param}",
        "${local.parameters}${local.unsubscribe_secret_param}",
      ]
    },
    local.kms_via_ssm,
  ]
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-emails-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME               = aws_dynamodb_table.emails.name
    UNSUBSCRIBE_SECRET_PARAM = local.unsubscribe_secret_param
    POWERTOOLS_SERVICE_NAME  = "emails"
  }

  policy_statements = [
    {
      # Darse de baja: poner unsubscribedAt en el contacto.
      actions   = ["dynamodb:UpdateItem"]
      resources = [aws_dynamodb_table.emails.arn]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.unsubscribe_secret_param}"]
    },
    local.kms_via_ssm,
  ]
}

# Statement id propio: LocalStack se reserva los FunctionURL*.
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/*/*"
}
