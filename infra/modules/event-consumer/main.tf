# Un consumidor de eventos: una regla del bus deja en su cola SQS los eventos que le interesan, y AWS
# llama a la Lambda con lotes de esa cola. Lo que falla se reintenta; lo que agota sus intentos va a
# la DLQ, que dispara una alarma. Cada consumidor tiene su cola: un fallo no frena a los demás.

resource "aws_sqs_queue" "dlq" {
  name                      = "${var.name}-dlq"
  message_retention_seconds = 1209600 # 14 días: tiempo de sobra para mirar qué falló
}

resource "aws_sqs_queue" "queue" {
  name = "${var.name}-queue"
  # Mientras la Lambda trabaja un mensaje, nadie más lo ve (AWS recomienda 6 veces su timeout).
  visibility_timeout_seconds = var.timeout * 6
  message_retention_seconds  = 345600 # 4 días: da para las esperas de cuota de un día entero
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq.arn
    maxReceiveCount     = var.max_receive_count
  })
}

resource "aws_cloudwatch_event_rule" "events" {
  name           = var.name
  event_bus_name = var.bus_name
  event_pattern  = var.event_pattern
}

resource "aws_cloudwatch_event_target" "queue" {
  rule           = aws_cloudwatch_event_rule.events.name
  event_bus_name = var.bus_name
  arn            = aws_sqs_queue.queue.arn

  # Si EventBridge no puede dejar el evento en la cola, va a la DLQ (y salta su alarma) en vez de
  # perderse en silencio.
  dead_letter_config {
    arn = aws_sqs_queue.dlq.arn
  }
}

# Solo esta regla puede escribir en la cola y, si falla la entrega, en la DLQ.
data "aws_iam_policy_document" "from_rule" {
  for_each = { queue = aws_sqs_queue.queue.arn, dlq = aws_sqs_queue.dlq.arn }

  statement {
    actions   = ["sqs:SendMessage"]
    resources = [each.value]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_event_rule.events.arn]
    }
  }
}

resource "aws_sqs_queue_policy" "queue" {
  queue_url = aws_sqs_queue.queue.id
  policy    = data.aws_iam_policy_document.from_rule["queue"].json
}

resource "aws_sqs_queue_policy" "dlq" {
  queue_url = aws_sqs_queue.dlq.id
  policy    = data.aws_iam_policy_document.from_rule["dlq"].json
}

module "consumer" {
  source      = "../lambda"
  name        = var.name
  source_dir  = var.source_dir
  timeout     = var.timeout
  memory_size = var.memory_size
  environment = merge(var.environment, {
    QUEUE_URL = aws_sqs_queue.queue.url
    DLQ_URL   = aws_sqs_queue.dlq.url
  })

  policy_statements = concat(var.policy_statements, [
    {
      # Leer y borrar sus mensajes, esconder uno para más tarde (las esperas de cuota) y reencolar
      # una copia con un error más (onEvent: retryAfterError).
      actions = [
        "sqs:ReceiveMessage",
        "sqs:DeleteMessage",
        "sqs:GetQueueAttributes",
        "sqs:ChangeMessageVisibility",
        "sqs:SendMessage",
      ]
      resources = [aws_sqs_queue.queue.arn]
    },
    {
      # Los eventos que no cumplen su contrato van directos a la DLQ, sin reintentos.
      actions   = ["sqs:SendMessage"]
      resources = [aws_sqs_queue.dlq.arn]
    },
  ])
}

resource "aws_lambda_event_source_mapping" "queue" {
  event_source_arn = aws_sqs_queue.queue.arn
  function_name    = module.consumer.arn
  batch_size       = var.batch_size
  # Sin esto AWS ignora la lista de fallidos que devuelve onEvent y repite el lote entero.
  function_response_types = ["ReportBatchItemFailures"]

  dynamic "scaling_config" {
    for_each = var.maximum_concurrency == null ? [] : [var.maximum_concurrency]
    content {
      maximum_concurrency = scaling_config.value
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "dlq" {
  alarm_name          = "${var.name}-dlq"
  alarm_description   = "Hay eventos que ${var.name} no pudo procesar: están en ${aws_sqs_queue.dlq.name}"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dlq.name }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  alarm_actions       = [var.alarm_topic_arn]
}
