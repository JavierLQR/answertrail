# answering: el indexer (DocumentTextExtracted y DocumentDeleted → embeddings en Pinecone) y el answerer
# (QuestionReceived → el grafo → QuestionAnswered). Los dos leen las claves de la IA de SSM y publican
# en el bus. El bus y el tema de alarmas los crea infra/shared, y aquí se buscan por su nombre.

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

  # Lo que comparten el indexer y el answerer: dónde están las claves y el índice.
  ai_environment = {
    EVENT_BUS_NAME          = data.aws_cloudwatch_event_bus.main.name
    GEMINI_API_KEY_PARAM    = local.gemini_key_param
    PINECONE_API_KEY_PARAM  = local.pinecone_key_param
    PINECONE_INDEX          = "answertrail-${local.environment}"
    POWERTOOLS_SERVICE_NAME = "answering"
  }
  ai_statements = [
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

  environment = merge(local.ai_environment, { DOCUMENTS_BUCKET = local.documents_bucket })

  policy_statements = concat(local.ai_statements, [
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
  ])
}

# Responde las preguntas de los cuestionarios, de una en una: la guarda de tiempo del answerer es por
# pregunta, y con un lote mayor las últimas se quedarían sin tiempo.
module "answerer" {
  source     = "../../../infra/modules/event-consumer"
  name       = "answertrail-answering-answerer-${local.environment}"
  source_dir = "${path.module}/../dist/answerer"

  timeout     = 120 # unas 9 llamadas a Gemini y Pinecone; la guarda de tiempo corta antes
  memory_size = 512
  batch_size  = 1
  # Un día de esperas de cuota (una por hora) y algún reintento: ver la regla del último intento.
  max_receive_count = 30
  # Dos preguntas a la vez como mucho: el límite por minuto de Gemini es para todos.
  maximum_concurrency = 2

  bus_name = data.aws_cloudwatch_event_bus.main.name
  event_pattern = jsonencode({
    source        = ["answertrail.questionnaires"]
    "detail-type" = ["QuestionReceived"]
  })
  alarm_topic_arn = data.aws_sns_topic.alarms.arn

  environment       = merge(local.ai_environment, { GEMINI_CHAT_MODEL = var.gemini_chat_model })
  policy_statements = local.ai_statements
}
