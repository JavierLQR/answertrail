variable "localstack_url" {
  description = "A qué LocalStack hablar. Lo pone scripts/lib.sh (el ensayo usa http://localhost:4567)."
  type        = string
  default     = "http://localhost:4566"
}

variable "gemini_chat_model" {
  description = "El modelo de chat de Gemini del answerer. Flash-Lite: el de más cuota diaria gratis."
  type        = string
  default     = "gemini-2.5-flash-lite"
}
