variable "name" {
  description = "Nombre completo de la función: answertrail-<servicio>-<pieza>-<env>."
  type        = string
}

variable "source_dir" {
  description = "La carpeta con el bundle (index.js y su .map), la que deja scripts/build-lambdas.mjs."
  type        = string
}

variable "environment" {
  description = "Variables de entorno de la función."
  type        = map(string)
  default     = {}
}

variable "policy_statements" {
  description = "Permisos de la función, además de escribir sus logs. Los mínimos que necesite."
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

variable "timeout" {
  description = "Segundos que puede durar una invocación."
  type        = number
  default     = 10
}

variable "memory_size" {
  description = "Memoria en MB (también reparte CPU)."
  type        = number
  default     = 256
}
