/**
 * La configuración común de los clientes del SDK de AWS. En LocalStack, AWS_ENDPOINT_URL apunta a
 * LocalStack (lo define él dentro de cada Lambda); en AWS real no existe y el SDK usa lo normal.
 */
export function awsClientConfig(): { endpoint?: string } {
  const endpoint = process.env.AWS_ENDPOINT_URL;
  return endpoint ? { endpoint } : {};
}
