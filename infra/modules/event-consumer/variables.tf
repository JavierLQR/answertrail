variable "name" {
  description = "Nombre completo de la Lambda consumidora: answertrail-<servicio>-<pieza>-<env>."
  type        = string
}

variable "source_dir" {
  description = "La carpeta con el bundle de la Lambda (dist/<pieza>)."
  type        = string
}

variable "environment" {
  description = "Variables de entorno de la Lambda (el módulo añade QUEUE_URL)."
  type        = map(string)
  default     = {}
}

variable "policy_statements" {
  description = "Permisos extra de la función (los de su cola ya los pone el módulo)."
  type = list(object({
    actions   = list(string)
    resources = list(string)
    conditions = optional(list(object({
      test     = string
      variable = string
      values   = list(string)
    })), [])
  }))
  default = []
}

variable "bus_name" {
  description = "El bus de EventBridge del que escucha."
  type        = string
}

variable "event_pattern" {
  description = "Qué eventos van a su cola (JSON de EventBridge: source, detail-type…)."
  type        = string
}

variable "alarm_topic_arn" {
  description = "El tema SNS al que avisa la alarma de la DLQ."
  type        = string
}

variable "timeout" {
  description = "Segundos que puede durar una invocación (la visibilidad de la cola es 6 veces esto)."
  type        = number
  default     = 30
}

variable "memory_size" {
  description = "Memoria en MB."
  type        = number
  default     = 256
}

variable "batch_size" {
  description = "Mensajes por invocación."
  type        = number
  default     = 10
}

variable "max_receive_count" {
  description = "Intentos de un mensaje antes de ir a la DLQ."
  type        = number
  default     = 5
}

variable "maximum_concurrency" {
  description = "Cuántas invocaciones a la vez como mucho (null: sin límite). Frena a quien llama a una API con cuota."
  type        = number
  default     = null
}
