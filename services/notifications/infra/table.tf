# La tabla de notifications: el registro de entregas del webhook (diseño en docs/design, Modelo de
# datos · notifications). Solo se añade: cada intento es un ítem nuevo que nunca se modifica.
resource "aws_dynamodb_table" "notifications" {
  name         = "answertrail-notifications-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  # Las entregas se borran solas a los 30 días.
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
