# Las Lambdas de usage: el consumer (la saga del cupo, los tokens, los documentos y el plan) y la api
# (GET /usage). El API, el bus y el tema de alarmas los crea infra/shared, que se despliega antes, y
# aquí se buscan por su nombre.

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
}

module "consumer" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-usage-consumer-${local.environment}"
  source_dir = "${path.module}/../dist/consumer"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  # Cada tipo, solo de su servicio: otro no puede hacerse pasar por él.
  event_pattern = jsonencode({
    "$or" = [
      {
        source        = ["answertrail.questionnaires"]
        "detail-type" = ["QuestionnaireSubmitted"]
      },
      {
        # DocumentIndexed lo publica answering, que es quien indexa (no documents).
        source        = ["answertrail.answering"]
        "detail-type" = ["QuestionAnswered", "DocumentIndexed"]
      },
      {
        source        = ["answertrail.documents"]
        "detail-type" = ["DocumentDeleted"]
      },
      {
        source        = ["answertrail.billing"]
        "detail-type" = ["PlanChanged", "CreditsPurchased"]
      },
    ]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn
  # El consumer sabe que la quinta entrega es la última (LAST_RECEIVE): si reservar sigue fallando,
  # contesta "sin cupo" en vez de dejar el cuestionario esperando.
  max_receive_count = 5

  environment = {
    TABLE_NAME              = aws_dynamodb_table.usage.name
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    POWERTOOLS_SERVICE_NAME = "usage"
  }

  policy_statements = [
    {
      # La reserva y la compra son transacciones: cuentan las acciones que llevan dentro (UpdateItem
      # del mes y de los créditos, PutItem de la reserva o la compra). Los documentos se cuentan con
      # una Query.
      actions = [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
      ]
      resources = [aws_dynamodb_table.usage.arn]
    },
    {
      # La respuesta de la saga (QuotaReserved o QuotaRejected) y el aviso del 80 %. Solo puede
      # publicar como usage: nadie más escucha a un "billing" que no sea billing.
      actions   = ["events:PutEvents"]
      resources = [data.aws_cloudwatch_event_bus.main.arn]
      conditions = [{
        test     = "StringEquals"
        variable = "events:source"
        values   = ["answertrail.usage"]
      }]
    },
  ]
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-usage-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME              = aws_dynamodb_table.usage.name
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    POWERTOOLS_SERVICE_NAME = "usage"
  }

  policy_statements = [
    {
      actions   = ["dynamodb:GetItem", "dynamodb:Query"]
      resources = [aws_dynamodb_table.usage.arn]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.jwt_public_key_param}"]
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
