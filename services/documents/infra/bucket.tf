# Los archivos de documents: companies/<empresa>/documents/<id>/original.pdf y text.json. El navegador
# sube el PDF directo aquí con un permiso firmado, y S3 avisa al extractor.
resource "aws_s3_bucket" "documents" {
  bucket        = "answertrail-documents-${local.environment}"
  force_destroy = true # es de LocalStack: así un destroy no se queda a medias por un bucket con PDFs
}

# La web sube desde otro origen (localhost:3000): el navegador necesita que el bucket lo permita. Vale
# cualquier origen porque lo que protege es la firma del permiso, no de dónde viene la petición.
resource "aws_s3_bucket_cors_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id

  cors_rule {
    allowed_methods = ["POST"]
    allowed_origins = ["*"]
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

# S3 puede invocar al extractor, pero solo con avisos de este bucket.
resource "aws_lambda_permission" "extractor_from_s3" {
  statement_id  = "AllowS3Invoke"
  action        = "lambda:InvokeFunction"
  function_name = module.extractor.function_name
  principal     = "s3.amazonaws.com"
  source_arn    = aws_s3_bucket.documents.arn
}

# El aviso: cada original.pdf que llega. El text.json que escribe el extractor no lo despierta.
resource "aws_s3_bucket_notification" "documents" {
  bucket = aws_s3_bucket.documents.id

  lambda_function {
    lambda_function_arn = module.extractor.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "companies/"
    filter_suffix       = "/original.pdf"
  }

  depends_on = [aws_lambda_permission.extractor_from_s3]
}
