# Las dos Lambdas de accounts y su permiso para que el API Gateway compartido las invoque. El API se
# busca por su nombre: lo crea infra/shared, que se despliega antes.

data "aws_caller_identity" "current" {}

data "aws_api_gateway_rest_api" "main" {
  name = "answertrail-${local.environment}"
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
        "dynamodb:Query", # el equipo (A2) y las llaves (A4)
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
