# El outbox de un servicio: AWS lee el stream de su tabla y llama al relay con cada lote de cambios,
# en orden; el relay los publica en el bus. Si un registro falla, se reintenta desde él; si sigue
# fallando, el lote acaba en la DLQ y salta la alarma. Así ningún cambio se pierde en silencio.

module "relay" {
  source      = "../lambda"
  name        = var.name
  source_dir  = var.source_dir
  environment = var.environment
  timeout     = var.timeout

  policy_statements = [
    {
      actions = [
        "dynamodb:DescribeStream",
        "dynamodb:GetRecords",
        "dynamodb:GetShardIterator",
        "dynamodb:ListStreams",
      ]
      resources = [var.stream_arn]
    },
    {
      actions   = ["events:PutEvents"]
      resources = [var.bus_arn]
      conditions = [{
        test     = "StringEquals"
        variable = "events:source"
        values   = [var.event_source]
      }]
    },
    {
      # El trigger deja en la DLQ los lotes que agotan sus reintentos, con el permiso del relay.
      actions   = ["sqs:SendMessage"]
      resources = [aws_sqs_queue.dlq.arn]
    },
  ]
}

resource "aws_sqs_queue" "dlq" {
  name                      = "${var.name}-dlq"
  message_retention_seconds = 1209600 # 14 días: tiempo de sobra para mirar qué falló
}

resource "aws_lambda_event_source_mapping" "stream" {
  event_source_arn = var.stream_arn
  function_name    = module.relay.arn

  # LATEST: empieza por los cambios que lleguen desde ahora (TRIM_HORIZON repetiría las últimas 24 h).
  starting_position = "LATEST"
  batch_size        = var.batch_size

  # El relay devuelve qué registro falló, y AWS reintenta desde él (sin repetir los anteriores).
  function_response_types = ["ReportBatchItemFailures"]
  # Si un lote falla entero, lo parte en dos para aislar el registro culpable.
  bisect_batch_on_function_error = true
  # Sin límite, un registro que nunca se publica pararía el stream para siempre.
  maximum_retry_attempts = 10

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.dlq.arn
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "dlq" {
  alarm_name          = "${var.name}-dlq"
  alarm_description   = "El relay no pudo publicar unos cambios: están en la DLQ ${aws_sqs_queue.dlq.name}"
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
