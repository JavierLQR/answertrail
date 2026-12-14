# Las Lambdas de billing: la api (el plan, Checkout, el paquete, el portal y el webhook de Stripe) y
# el relay (el stream → PlanChanged, CreditsPurchased, TrialWillEnd y PaymentFailed). El API, el bus
# y el tema de alarmas los crea infra/shared, que se despliega antes, y aquí se buscan por su
# nombre. Las claves de Stripe (opcionales) las pone scripts/secrets.sh en SSM.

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
  stripe_param         = "/answertrail/${local.environment}/stripe"
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-billing-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"
  # Checkout llama a Stripe dos o tres veces (cliente, precio, sesión).
  timeout = 20

  environment = {
    TABLE_NAME              = aws_dynamodb_table.billing.name
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    STRIPE_PARAM            = local.stripe_param
    WEB_URL                 = var.web_url
    POWERTOOLS_SERVICE_NAME = "billing"
  }

  policy_statements = [
    {
      actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
      resources = [aws_dynamodb_table.billing.arn]
    },
    {
      actions = ["ssm:GetParameter"]
      resources = [
        "${local.parameters}${local.jwt_public_key_param}",
        "${local.parameters}${local.stripe_param}",
      ]
    },
    {
      # Descifrar el SecureString de Stripe, solo a través de SSM.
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

# Statement id propio: LocalStack se reserva los FunctionURL*.
resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = module.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_api_gateway_rest_api.main.execution_arn}/*/*"
}

module "relay" {
  source     = "../../../infra/modules/stream-relay"
  name       = "answertrail-billing-relay-${local.environment}"
  source_dir = "${path.module}/../dist/relay"

  environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "billing"
  }

  event_source    = "answertrail.billing"
  stream_arn      = aws_dynamodb_table.billing.stream_arn
  bus_arn         = data.aws_cloudwatch_event_bus.main.arn
  alarm_topic_arn = data.aws_sns_topic.alarms.arn
}
