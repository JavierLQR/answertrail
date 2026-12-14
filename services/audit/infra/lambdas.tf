# Las Lambdas de audit: el consumer (los eventos auditables de todos los servicios → el historial)
# y la api (GET /audit). El API, el bus y el tema de alarmas los crea infra/shared, que se despliega
# antes, y aquí se buscan por su nombre.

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
  name       = "answertrail-audit-consumer-${local.environment}"
  source_dir = "${path.module}/../dist/consumer"

  bus_name = data.aws_cloudwatch_event_bus.main.name
  # Los eventos auditables (AUDITED_EVENTS en packages/contracts), cada uno solo de su servicio:
  # otro no puede hacerse pasar por él. Un tipo que el consumer no conoce iría a su DLQ.
  event_pattern = jsonencode({
    "$or" = [
      {
        source = ["answertrail.accounts"]
        "detail-type" = [
          "UserInvited",
          "UserJoined",
          "UserRemoved",
          "InviteCancelled",
          "ApiKeyCreated",
          "ApiKeyDeleted",
        ]
      },
      {
        source        = ["answertrail.documents"]
        "detail-type" = ["DocumentReceived", "DocumentDeleted", "DocumentFailed"]
      },
      {
        source = ["answertrail.questionnaires"]
        "detail-type" = [
          "QuestionnaireReceived",
          "QuestionnaireOutOfQuota",
          "QuestionnaireReady",
          "QuestionnaireFailed",
          "QuestionReviewed",
          "QuestionnaireApproved",
          "QuestionnaireExported",
        ]
      },
      {
        source        = ["answertrail.notifications"]
        "detail-type" = ["WebhookChanged"]
      },
      {
        source        = ["answertrail.billing"]
        "detail-type" = ["PlanChanged", "CreditsPurchased", "TrialWillEnd", "PaymentFailed"]
      },
      {
        source        = ["answertrail.usage"]
        "detail-type" = ["QuotaWarning"]
      },
    ]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    TABLE_NAME              = aws_dynamodb_table.audit.name
    POWERTOOLS_SERVICE_NAME = "audit"
  }

  policy_statements = [{
    # Una entrada (PutItem condicionado) y un nombre (UpdateItem).
    actions   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.audit.arn]
  }]
}

module "api" {
  source     = "../../../infra/modules/lambda"
  name       = "answertrail-audit-api-${local.environment}"
  source_dir = "${path.module}/../dist/api"

  environment = {
    TABLE_NAME              = aws_dynamodb_table.audit.name
    JWT_PUBLIC_KEY_PARAM    = local.jwt_public_key_param
    POWERTOOLS_SERVICE_NAME = "audit"
  }

  policy_statements = [
    {
      # Las entradas de una página y los nombres de la empresa: dos Query.
      actions   = ["dynamodb:Query"]
      resources = [aws_dynamodb_table.audit.arn]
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
