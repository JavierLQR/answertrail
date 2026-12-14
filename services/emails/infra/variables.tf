variable "localstack_url" {
  description = "A qué LocalStack hablar. Lo pone scripts/lib.sh (el ensayo usa http://localhost:4567)."
  type        = string
  default     = "http://localhost:4566"
}

variable "brevo_sandbox" {
  description = "Brevo en sandbox (valida y no entrega). Sin valor: en dev sí, en prod no. Para probar una entrega de verdad en dev: TF_VAR_brevo_sandbox=false."
  type        = bool
  default     = null
}

variable "web_url" {
  description = "Dónde abre la web quien recibe un correo: los enlaces de los correos van ahí."
  type        = string
  default     = "http://localhost:3000"
}
