terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }

  # Igual que infra/shared: el endpoint del state lo pone scripts/lib.sh en AWS_ENDPOINT_URL_S3.
  backend "s3" {
    bucket                      = "terraform-state"
    key                         = "answertrail/accounts/terraform.tfstate"
    region                      = "us-east-1"
    use_lockfile                = true
    use_path_style              = true
    access_key                  = "test"
    secret_key                  = "test"
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_requesting_account_id  = true
  }
}

locals {
  environment = terraform.workspace
}

provider "aws" {
  region     = "us-east-1"
  access_key = "test"
  secret_key = "test"

  s3_use_path_style           = true
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true

  endpoints {
    apigateway = var.localstack_url
    cloudwatch = var.localstack_url # la alarma de la DLQ del relay
    dynamodb   = var.localstack_url
    events     = var.localstack_url # el bus al que publica el relay
    iam        = var.localstack_url
    lambda     = var.localstack_url
    logs       = var.localstack_url
    s3         = var.localstack_url
    sns        = var.localstack_url # el tema de las alarmas
    sqs        = var.localstack_url # la DLQ del relay
    ssm        = var.localstack_url
    sts        = var.localstack_url
  }
}
