// JON-118, controle 1: nada exclusivo do servidor vai para o navegador. Roda depois do build. O CI compila com todo
// segredo de servidor valendo um texto que começa por SENTINELA; se ele aparecer num arquivo servido, algo passou a
// embutir o valor. Também reprova source map publicado.
//
//   node scripts/seguranca/conferir-bundle.mjs [pasta .next]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const SENTINELA = "sentinela-segredo-de-servidor";

const files = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
    : [];

/** Problemas encontrados; vazio quando o build passa. */
export function conferirBundle(next) {
  const browser = files(path.join(next, "static"));
  if (browser.length === 0) return [`nenhum arquivo em ${next}/static: compile antes`];
  // páginas pré-renderizadas também saem para o navegador
  const pages = files(path.join(next, "server", "app")).filter((file) => /\.(html|rsc|body)$/.test(file));
  const relative = (file) => path.relative(next, file);
  return [
    ...browser.filter((file) => file.endsWith(".map")).map((file) => `source map publicado: ${relative(file)}`),
    ...[...browser, ...pages]
      .filter((file) => readFileSync(file, "utf8").includes(SENTINELA))
      .map((file) => `segredo de servidor em arquivo servido: ${relative(file)}`),
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problems = conferirBundle(process.argv[2] ?? ".next");
  for (const problem of problems) console.error(problem);
  if (problems.length === 0) console.log("build conferido: nenhum segredo de servidor nem source map no que vai ao navegador");
  process.exit(problems.length ? 1 : 0);
}
