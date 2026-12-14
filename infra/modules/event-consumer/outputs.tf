output "function_name" {
  value = module.consumer.function_name
}

output "queue_url" {
  value = aws_sqs_queue.queue.url
}
