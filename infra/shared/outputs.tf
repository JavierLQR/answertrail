# La URL de la API en LocalStack, en su formato por ruta: no depende del puerto (vale para el
# ensayo) ni de la cabecera Host (vale detrás del proxy de next dev).
output "api_url" {
  value = "${var.localstack_url}/_aws/execute-api/${aws_api_gateway_rest_api.main.id}/${aws_api_gateway_stage.main.stage_name}"
}
