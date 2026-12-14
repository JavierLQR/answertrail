variable "localstack_url" {
  description = "A qué LocalStack hablar. Lo pone scripts/lib.sh (el ensayo usa http://localhost:4567)."
  type        = string
  default     = "http://localhost:4566"
}
