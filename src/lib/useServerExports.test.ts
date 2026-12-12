import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Arquivo "use server" só pode exportar funções async (Server Actions). Uma constante exportada passa no tsc e nos
 * testes, mas quebra o `next build` ("The module has no exports at all"). Esta guarda pega isso antes do build.
 */
const SRC = path.resolve(__dirname, "..");

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(full);
  }
  return files;
}

describe('arquivos "use server"', () => {
  it("exportam só funções async e tipos", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const source = fs.readFileSync(file, "utf8");
      if (!/^\s*["']use server["'];?/.test(source)) continue;
      source.split("\n").forEach((line, i) => {
        if (!/^export\s/.test(line)) return;
        if (/^export\s+(async\s+function|type\s|interface\s)/.test(line)) return;
        offenders.push(`${path.relative(SRC, file)}:${i + 1}: ${line.trim().slice(0, 80)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
