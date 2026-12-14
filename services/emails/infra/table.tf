# La tabla de emails: los contactos (su copia del equipo, de los eventos de accounts) y el registro
# de envíos (diseño en docs/design, Modelo de datos · emails).
resource "aws_dynamodb_table" "emails" {
  name         = "answertrail-emails-${local.environment}"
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

  # El registro de envíos se borra solo a los 90 días; los contactos no caducan.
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
