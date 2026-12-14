# La tabla de questionnaires: la cabecera de cada cuestionario (COMPANY#/QNR#) y sus preguntas
# (QNR#/Q#0001…), con claves genéricas PK/SK (diseño en docs/design, Modelo de datos · questionnaires).
# Su stream alimenta al relay, que publica los eventos (el outbox).
resource "aws_dynamodb_table" "questionnaires" {
  name         = "answertrail-questionnaires-${local.environment}"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  # El relay compara el antes y el después de cada cambio: necesita las dos imágenes.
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

  # Las subidas abandonadas (PENDING sin archivo) se borran solas al día.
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
