variable "name" {
  description = "Nombre completo del relay: answertrail-<servicio>-relay-<env>."
  type        = string
}

variable "source_dir" {
  description = "La carpeta con el bundle del relay (dist/relay)."
  type        = string
}

variable "environment" {
  description = "Variables de entorno del relay (al menos EVENT_BUS_NAME)."
  type        = map(string)
  default     = {}
}

variable "stream_arn" {
  description = "El stream de la tabla que se publica (NEW_AND_OLD_IMAGES)."
  type        = string
}

variable "event_source" {
  description = "El Source de sus eventos (answertrail.<servicio>): el relay solo puede publicar con ese."
  type        = string
}

variable "bus_arn" {
  description = "El bus de EventBridge donde publica."
  type        = string
}

variable "batch_size" {
  description = "Cuántos cambios del stream le llegan como mucho en cada llamada."
  type        = number
  default     = 100
}

variable "timeout" {
  description = "Segundos que tiene el relay para publicar un lote (un PutEvents por cambio)."
  type        = number
  default     = 30
}

variable "alarm_topic_arn" {
  description = "El tema SNS al que avisa la alarma de la DLQ."
  type        = string
}
