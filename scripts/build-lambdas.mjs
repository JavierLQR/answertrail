// Empaqueta las Lambdas de un servicio con esbuild: cada src/handlers/<nombre>.ts sale como
// dist/<nombre>/index.js (con su .map), con todas sus dependencias dentro, listo para que Terraform
// lo comprima. Los paquetes del monorepo entran tal cual, sin compilarlos antes.
//   node scripts/build-lambdas.mjs accounts
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const service = process.argv[2];
if (!service) {
  console.error('Uso: node scripts/build-lambdas.mjs <servicio>');
  process.exit(1);
}

const root = join(import.meta.dirname, '..', 'services', service);
const handlersDir = join(root, 'src', 'handlers');
const dist = join(root, 'dist');

// Nest intenta cargar estos módulos dentro de un try: son opcionales y aquí no se usan.
const NEST_OPTIONAL = [
  '@nestjs/microservices',
  '@nestjs/websockets',
  '@nestjs/microservices/microservices-module',
  '@nestjs/websockets/socket-module',
  'class-transformer',
  'class-transformer/storage',
  'class-validator',
];

const handlers = readdirSync(handlersDir).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'),
);
rmSync(dist, { recursive: true, force: true });

for (const file of handlers) {
  const name = file.replace(/\.ts$/, '');
  await build({
    entryPoints: [join(handlersDir, file)],
    outfile: join(dist, name, 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    sourcemap: true,
    // Sin esto, esbuild renombra una clase que choca con otra (AbortSignal → AbortSignal2) y las
    // librerías que comprueban `constructor.name` fallan: node-fetch rechazaba la señal del timeout de
    // Pusher y ningún aviso llegaba.
    keepNames: true,
    external: NEST_OPTIONAL,
    logLevel: 'warning',
  });
  // El bundle es CommonJS, pero el servicio declara "type": "module". Este package.json le dice a
  // Node cómo leerlo, tanto aquí (en los tests) como dentro del zip de la Lambda.
  writeFileSync(join(dist, name, 'package.json'), '{ "type": "commonjs" }\n');
  console.log(`${service}/${name} → dist/${name}/index.js`);
}
