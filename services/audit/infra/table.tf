# La tabla de audit: las entradas del historial de cada empresa (AT#<occurredAt>#<eventId>) y los
# nombres de quien actúa (ACTOR#<id>) (diseño en docs/design, Modelo de datos · audit). No publica:
# solo escucha.
resource "aws_dynamodb_table" "audit" {
  name         = "answertrail-audit-${local.environment}"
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

  # Una entrada se borra sola al año; los nombres, no.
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
