# La tabla de usage: el plan y los créditos de cada empresa (PLAN), lo usado cada mes (MONTH#), las
# reservas de la saga del cupo (RESERVATION#), las compras ya sumadas (PURCHASE#) y los documentos
# (DOC#) (diseño en docs/design, Modelo de datos · usage). No publica desde la tabla: el consumer
# publica directo al bus tras escribir.
resource "aws_dynamodb_table" "usage" {
  name         = "answertrail-usage-${local.environment}"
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

  lifecycle {
    precondition {
      condition     = contains(["dev", "prod"], local.environment)
      error_message = "Usa el workspace dev o prod (terraform workspace select dev)."
    }
  }
}
