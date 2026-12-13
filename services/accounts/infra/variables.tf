variable "localstack_url" {
  description = "A qué LocalStack hablar. Lo pone scripts/lib.sh (el ensayo usa http://localhost:4567)."
  type        = string
  default     = "http://localhost:4566"
}

variable "google_client_id" {
  description = "El ID de cliente OAuth de Google (sale de GOOGLE_CLIENT_ID en .env)."
  type        = string
}

variable "cookie_secure" {
  description = "Marcar las cookies como Secure: solo cuando la web vaya por https."
  type        = bool
  default     = false
}

variable "cookie_path_prefix" {
  description = "Dónde ve el navegador la API. Con el proxy de next dev es /api."
  type        = string
  default     = "/api"
}
