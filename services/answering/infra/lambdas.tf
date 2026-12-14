# answering, de momento con su indexer: escucha DocumentTextExtracted y DocumentDeleted en su cola,
# lee el texto del bucket de documents, guarda los embeddings en Pinecone y publica en el bus. El bus y
# el tema de alarmas los crea infra/shared, y aquí se buscan por su nombre.

data "aws_caller_identity" "current" {}

data "aws_cloudwatch_event_bus" "main" {
  name = "answertrail-${local.environment}"
}

data "aws_sns_topic" "alarms" {
  name = "answertrail-alarms-${local.environment}"
}

locals {
  parameters         = "arn:aws:ssm:us-east-1:${data.aws_caller_identity.current.account_id}:parameter"
  gemini_key_param   = "/answertrail/${local.environment}/gemini/api-key"
  pinecone_key_param = "/answertrail/${local.environment}/pinecone/api-key"
  # El bucket de documents, por su nombre: el evento trae el puntero al texto (claim check).
  documents_bucket = "answertrail-documents-${local.environment}"
}

module "indexer" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-answering-indexer-${local.environment}"
  source_dir = "${path.module}/../dist/indexer"

  timeout     = 300  # un documento entero, tanda a tanda
  memory_size = 1024 # LangChain y los embeddings en memoria
  batch_size  = 1    # un documento por invocación: uno largo no frena a los demás
  # Un día de esperas de cuota (una por hora) y algún reintento: ver la regla del último intento.
  max_receive_count = 30
  # Dos documentos a la vez como mucho: el límite por minuto de Gemini es para todos.
  maximum_concurrency = 2

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.documents"]
    "detail-type" = ["DocumentTextExtracted", "DocumentDeleted"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    DOCUMENTS_BUCKET        = local.documents_bucket
    GEMINI_API_KEY_PARAM    = local.gemini_key_param
    PINECONE_API_KEY_PARAM  = local.pinecone_key_param
    PINECONE_INDEX          = "answertrail-${local.environment}"
    POWERTOOLS_SERVICE_NAME = "answering"
  }

  policy_statements = [
    {
      # Solo el texto de los documentos (GetObject también cubre HeadObject).
      actions   = ["s3:GetObject"]
      resources = ["arn:aws:s3:::${local.documents_bucket}/companies/*/documents/*/text.json"]
    },
    {
      # Sin esto, S3 responde 403 (y no 404) a un texto que ya no existe: el indexer no sabría que
      # el documento se borró.
      actions   = ["s3:ListBucket"]
      resources = ["arn:aws:s3:::${local.documents_bucket}"]
      conditions = [{
        test     = "StringLike"
        variable = "s3:prefix"
        values   = ["companies/*"]
      }]
    },
    {
      actions   = ["ssm:GetParameter"]
      resources = ["${local.parameters}${local.gemini_key_param}", "${local.parameters}${local.pinecone_key_param}"]
    },
    {
      # Las claves son SecureString: descifrarlas, y solo a través de SSM.
      actions   = ["kms:Decrypt"]
      resources = ["*"]
      conditions = [{
        test     = "StringEquals"
        variable = "kms:ViaService"
        values   = ["ssm.us-east-1.amazonaws.com"]
      }]
    },
    {
      # Solo puede publicar como answering.
      actions   = ["events:PutEvents"]
      resources = [data.aws_cloudwatch_event_bus.main.arn]
      conditions = [{
        test     = "StringEquals"
        variable = "events:source"
        values   = ["answertrail.answering"]
      }]
    },
  ]
}
