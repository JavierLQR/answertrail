# La tabla de billing: la suscripción de cada empresa (SUBSCRIPTION), su cliente de Stripe
# (CUSTOMER#, para encontrar la empresa desde un webhook), las compras del paquete (PURCHASE#), los
# avisos de Stripe (NOTICE#) y los eventos de Stripe ya atendidos (STRIPEEVENT#) (diseño en
# docs/design, Modelo de datos · billing). Su stream alimenta al relay (el outbox).
resource "aws_dynamodb_table" "billing" {
  name         = "answertrail-billing-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  # El relay compara el plan de antes y el de después: necesita las dos imágenes.
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  # Los eventos de Stripe atendidos se olvidan a los 30 días (Stripe reintenta durante 3).
  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  lifecycle {
    precondition {
      condition     = contains(["dev", "prod"], local.environment)
      error_message = "Usa el workspace dev o prod (terraform workspace select dev)."
    }
  }
}
