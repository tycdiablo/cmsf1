// Junta migraciones en un solo archivo para pegarlas de una vez en el SQL editor de Supabase.
// Uso: node scripts/bundle-migrations.mjs 20261209000075_sugerencias_de_pilotos.sql 20261209000076_expedientes.sql ...
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = join(root, 'supabase', 'migrations');
const files = process.argv.slice(2);
if (!files.length) {
  console.error('Pasá los nombres de las migraciones a juntar, en orden.');
  process.exit(1);
}

// Sólo nombres de migraciones de esa carpeta (nada de rutas a otros archivos)
const raros = files.filter((f) => !/^\d{14}_[a-z0-9_]+\.sql$/i.test(f));
if (raros.length) {
  console.error(`No son migraciones: ${raros.join(', ')}`);
  process.exit(1);
}

const stamp = files[0].slice(0, 8);
const out = join(root, 'docs', `aplicar-migraciones-${stamp}.sql`);
const partes = files.map((f) => {
  const sql = readFileSync(join(dir, f), 'utf8').trimEnd().replace(/;$/, ''); // el punto y coma lo pone la unión
  return `-- ─────────────────────────────────────────────────────────────\n-- ${f}\n-- ─────────────────────────────────────────────────────────────\n${sql}`;
});

const cabecera = [
  `-- Archivo generado por scripts/bundle-migrations.mjs — NO EDITAR A MANO.`,
  `-- Aplicar en Supabase → SQL Editor (como postgres) en este orden:`,
  ...files.map((f, i) => `--   ${i + 1}) ${f}`),
  `-- Se puede pegar todo junto: son${files.length === 1 ? ' 1 migración' : ` ${files.length} migraciones`} independientes.`,
  `--`,
  `-- Generado: ${new Date().toISOString()}`,
  '',
].join('\n');

writeFileSync(out, `${cabecera}${partes.join('\n;\n\n')}\n;\n`, 'utf8');
console.log(`Listo: ${basename(out)}`);
