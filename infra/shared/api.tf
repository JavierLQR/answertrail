# El API Gateway de todo AnswerTrail: la superficie de la API vive aquí. Cada prefijo lleva a la
# Lambda `api` del servicio dueño (buscada por su nombre), y Nest reparte las rutas de dentro. Así un
# servicio cambia sus rutas sin tocar este archivo; solo un prefijo nuevo pasa por aquí.

locals {
  routes = {
    auth           = { service = "accounts", public = true } # entrar, renovar, salir y canjear una llave: aún sin sesión
    me             = { service = "accounts", public = false }
    team           = { service = "accounts", public = false }
    keys           = { service = "accounts", public = false }
    documents      = { service = "documents", public = false }
    questionnaires = { service = "questionnaires", public = false }
    realtime       = { service = "notifications", public = false }
    webhook        = { service = "notifications", public = false }
    emails         = { service = "emails", public = true } # la baja: se abre desde un correo, sin sesión
    usage          = { service = "usage", public = false }
    billing        = { service = "billing", public = false }
    audit          = { service = "audit", public = false }
  }

  # Una ruta sin sesión dentro de un prefijo que la pide: el webhook de Stripe no trae cookie (lo
  # protege su firma). La ruta concreta gana a {proxy+}.
  public_paths = {
    "billing/webhook" = { service = "billing", prefix = "billing", path = "webhook" }
  }

  # Cada prefijo tiene dos recursos: /<prefijo> y /<prefijo>/{proxy+}, los dos con ANY.
  endpoints = merge(
    { for prefix, route in local.routes : prefix => merge(route, {
      resource_id = aws_api_gateway_resource.prefix[prefix].id
    }) },
    { for prefix, route in local.routes : "${prefix}/proxy" => merge(route, {
      resource_id = aws_api_gateway_resource.proxy[prefix].id
    }) },
    { for key, route in local.public_paths : key => {
      service     = route.service
      public      = true
      resource_id = aws_api_gateway_resource.public_path[key].id
    } },
  )

  functions = "arn:aws:lambda:us-east-1:${data.aws_caller_identity.current.account_id}:function"
  invoke    = "arn:aws:apigateway:us-east-1:lambda:path/2015-03-31/functions"
}

data "aws_caller_identity" "current" {}

resource "aws_api_gateway_rest_api" "main" {
  name = "answertrail-${local.environment}"

  lifecycle {
    precondition {
      condition     = contains(["dev", "prod"], local.environment)
      error_message = "Usa el workspace dev o prod (terraform workspace select dev)."
    }
  }
}

resource "aws_api_gateway_resource" "prefix" {
  for_each    = local.routes
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_rest_api.main.root_resource_id
  path_part   = each.key
}

resource "aws_api_gateway_resource" "proxy" {
  for_each    = local.routes
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_resource.prefix[each.key].id
  path_part   = "{proxy+}"
}

resource "aws_api_gateway_resource" "public_path" {
  for_each    = local.public_paths
  rest_api_id = aws_api_gateway_rest_api.main.id
  parent_id   = aws_api_gateway_resource.prefix[each.value.prefix].id
  path_part   = each.value.path
}

resource "aws_api_gateway_method" "endpoint" {
  for_each      = local.endpoints
  rest_api_id   = aws_api_gateway_rest_api.main.id
  resource_id   = each.value.resource_id
  http_method   = "ANY"
  authorization = each.value.public ? "NONE" : "CUSTOM"
  authorizer_id = each.value.public ? null : aws_api_gateway_authorizer.jwt.id
}

resource "aws_api_gateway_integration" "endpoint" {
  for_each                = local.endpoints
  rest_api_id             = aws_api_gateway_rest_api.main.id
  resource_id             = each.value.resource_id
  http_method             = aws_api_gateway_method.endpoint[each.key].http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = "${local.invoke}/${local.functions}:answertrail-${each.value.service}-api-${local.environment}/invocations"
}

# Comprueba el JWT en la puerta. En LocalStack no se ejecuta: ahí lo hace el guard de cada servicio.
resource "aws_api_gateway_authorizer" "jwt" {
  name                             = "jwt"
  rest_api_id                      = aws_api_gateway_rest_api.main.id
  type                             = "REQUEST"
  authorizer_uri                   = "${local.invoke}/${local.functions}:answertrail-accounts-authorizer-${local.environment}/invocations"
  identity_source                  = "method.request.header.Cookie" # el Bearer de sistemas: paso 7
  authorizer_result_ttl_in_seconds = 0
}

# Un despliegue nuevo cuando cambian las rutas o el authorizer. Se hashean los ids, no los objetos
# enteros, así un segundo "plan" no ve cambios que no hay.
resource "aws_api_gateway_deployment" "main" {
  rest_api_id = aws_api_gateway_rest_api.main.id

  triggers = {
    redeployment = sha1(jsonencode([
      local.routes,
      local.public_paths,
      [for key, integration in aws_api_gateway_integration.endpoint : integration.id],
      aws_api_gateway_authorizer.jwt.id,
    ]))
  }

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [aws_api_gateway_integration.endpoint]
}

resource "aws_api_gateway_stage" "main" {
  rest_api_id   = aws_api_gateway_rest_api.main.id
  deployment_id = aws_api_gateway_deployment.main.id
  stage_name    = local.environment
}
