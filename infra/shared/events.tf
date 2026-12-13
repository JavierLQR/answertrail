# El bus de eventos de todo AnswerTrail y el tema de las alarmas. Los servicios los buscan por su
# nombre, igual que el API Gateway: cada uno publica en el bus y avisa al tema si algo va mal.
resource "aws_cloudwatch_event_bus" "main" {
  name = "answertrail-${local.environment}"
}

# Las alarmas de todos los servicios avisan aquí. Sin suscriptores por ahora: en LocalStack basta con
# ver la alarma; en AWS real se le suscribiría un email.
resource "aws_sns_topic" "alarms" {
  name = "answertrail-alarms-${local.environment}"
}
