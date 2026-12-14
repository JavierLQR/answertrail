# La tabla de accounts: empresas, usuarios, invitaciones, llaves, fichas de búsqueda (email y huella
# de llave) y refresh tokens, todos en una tabla con claves genéricas PK/SK (diseño en docs/design,
# Modelo de datos · accounts).
resource "aws_dynamodb_table" "accounts" {
  name         = "answertrail-accounts-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  # Desde la fase 2, el relay publica los cambios del equipo (UserInvited, UserJoined, UserRemoved):
  # compara el antes y el después de cada cambio, así que necesita las dos imágenes.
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

  # DynamoDB borra solos los refresh tokens y las invitaciones caducadas (puede tardar: el código
  # también mira la fecha).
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
