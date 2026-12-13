terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # El state va en un bucket de S3 dentro de LocalStack. El endpoint no se escribe aquí: lo pone
  # scripts/lib.sh en AWS_ENDPOINT_URL_S3, así el mismo código sirve para tu LocalStack y para el de
  # ensayo. Sin esa variable, "init" falla en vez de escribir en otro sitio.
  backend "s3" {
    bucket                      = "terraform-state"
    key                         = "answertrail/shared/terraform.tfstate"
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
  # Cada entorno es un workspace de Terraform (dev o prod), con su propio state.
  environment = terraform.workspace
}

# Todo apunta a LocalStack. Las credenciales "test" son de mentira: LocalStack las pide pero no las
# comprueba.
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
    dynamodb   = var.localstack_url
    events     = var.localstack_url
    iam        = var.localstack_url
    lambda     = var.localstack_url
    logs       = var.localstack_url
    s3         = var.localstack_url
    sns        = var.localstack_url
    ssm        = var.localstack_url
    sts        = var.localstack_url
  }
}
