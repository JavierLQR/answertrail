# Las Lambdas de accounts: la api y el authorizer (con su permiso para que el API Gateway compartido
# las invoque) y, desde la fase 2, el relay. El API, el bus y el tema de alarmas los crea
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
  jwt_prefix            = "/answertrail/${local.environment}/jwt"
  jwt_private_key_param = "${local.jwt_prefix}/private-key"
  jwt_public_key_param  = "${local.jwt_prefix}/public-key"
  parameters            = "arn:aws:ssm:us-east-1:${data.aws_caller_identity.current.account_id}:parameter"
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-accounts-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME              = aws_dynamodb_table.accounts.name
    JWT_PRIVATE_KEY_PARAM   = local.jwt_private_key_param
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    GOOGLE_CLIENT_ID        = var.google_client_id
    COOKIE_SECURE           = tostring(var.cookie_secure)
    COOKIE_PATH_PREFIX      = var.cookie_path_prefix
    POWERTOOLS_SERVICE_NAME = "accounts"
  }

  policy_statements = [
    {
      # Las transacciones no tienen permiso propio: cuentan las acciones que llevan dentro.
      actions = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",              # el equipo (A2) y las llaves (A4)
        "dynamodb:ConditionCheckItem", # quitar a alguien: quien quita sigue siendo admin
        "dynamodb:UpdateItem",         # quién quita, cancela o borra, justo antes (fase 4)
      ]
      resources = [aws_dynamodb_table.accounts.arn]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.jwt_prefix}/*"]
    },
    {
      # Para descifrar la clave privada (SecureString), y solo a través de SSM.
      actions   = ["kms:Decrypt"]
      resources = ["*"]
      conditions = [{
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["ssm.us-east-1.amazonaws.com"]
      }]
    },
  ]
}

module "authorizer" {
  source      = "../../../infra/modules/lambda"
  name        = "answertrail-accounts-authorizer-${local.environment}"
  source_dir  = "${path.module}/../dist/authorizer"
  timeout     = 5
  memory_size = 128

  environment = {
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    POWERTOOLS_SERVICE_NAME = "accounts"
  }

  policy_statements = [{
    actions   = ["ssm:GetParameter"]
    resources = ["${local.parameters}${local.jwt_public_key_param}"]
  }]
}

# Statement ids propios: LocalStack se reserva los FunctionURL*.
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/*/*"
}

resource "aws_lambda_permission" "authorizer" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.authorizer.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/authorizers/*"
}

# El outbox de accounts (fase 2): el stream de la tabla → UserInvited, UserJoined y UserRemoved.
# Los refresh tokens también pasan por el stream, aunque no publican nada: lotes grandes.
module "relay" {
  source     = "../../../infra/modules/stream-relay"
  name       = "answertrail-accounts-relay-${local.environment}"
  source_dir = "${path.module}/../dist/relay"

  batch_size = 100

  environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "accounts"
  }

  event_source    = "answertrail.accounts"
  stream_arn      = aws_dynamodb_table.accounts.stream_arn
  bus_arn         = data.aws_cloudwatch_event_bus.main.arn
  alarm_topic_arn = data.aws_sns_topic.alarms.arn
}

# El límite de personas del plan de cada empresa (fase 3): lo trae PlanChanged, de billing.
module "limits" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-accounts-limits-${local.environment}"
  source_dir = "${path.module}/../dist/limits"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.billing"]
    "detail-type" = ["PlanChanged"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.accounts.name
    POWERTOOLS_SERVICE_NAME = "accounts"
  }

  policy_statements = [{
    # Una sola ficha (LIMITS), escrita con una condición: un cambio más viejo no pisa.
    actions   = ["dynamodb:PutItem"]
    resources = [aws_dynamodb_table.accounts.arn]
  }]
}
