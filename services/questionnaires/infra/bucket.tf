# Los archivos de questionnaires: companies/<empresa>/questionnaires/<id>/original.xlsx o .csv. El
# navegador sube el archivo directo aquí con un permiso firmado, y S3 avisa al parser.
resource "aws_s3_bucket" "questionnaires" {
  bucket        = "answertrail-questionnaires-${local.environment}"
  force_destroy = true # es de LocalStack: así un destroy no se queda a medias por un bucket con archivos
}

# La web sube desde otro origen (localhost:3000): el navegador necesita que el bucket lo permita. Vale
# cualquier origen porque lo que protege es la firma del permiso, no de dónde viene la petición.
resource "aws_s3_bucket_cors_configuration" "questionnaires" {
  bucket = aws_s3_bucket.questionnaires.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["*"]
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

# S3 puede invocar al parser, pero solo con avisos de este bucket.
resource "aws_lambda_permission" "parser_from_s3" {
  statement_id  = "AllowS3Invoke"
  action        = "lambda:InvokeFunction"
  function_name = module.parser.function_name
  principal     = "s3.amazonaws.com"
  source_arn    = aws_s3_bucket.questionnaires.arn
}

# El aviso: cada original que llega, Excel o CSV (S3 no admite dos sufijos en un mismo filtro).
resource "aws_s3_bucket_notification" "questionnaires" {
  bucket = aws_s3_bucket.questionnaires.id

  dynamic "lambda_function" {
    for_each = ["xlsx", "csv"]
    content {
      lambda_function_arn = module.parser.arn
      events              = ["s3:ObjectCreated:*"]
      filter_prefix       = "companies/"
      filter_suffix       = "/original.${lambda_function.value}"
    }
  }

  depends_on = [aws_lambda_permission.parser_from_s3]
}
