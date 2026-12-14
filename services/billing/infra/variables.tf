variable "localstack_url" {
  description = "A qué LocalStack hablar. Lo pone scripts/lib.sh (el ensayo usa http://localhost:4567)."
  type        = string
  default     = "http://localhost:4566"
}

variable "web_url" {
  description = "La web: Checkout y el portal de Stripe vuelven a su página del plan."
  type        = string
  default     = "http://localhost:3000"
}
