import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { conferirBundle, SENTINELA } from "./conferir-bundle.mjs";

let dir;
const put = (file, text) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "bundle-"));
  put("static/chunks/app.js", "console.log('ok')");
  put("server/app/index.html", "<html></html>");
  put("server/chunks/admin.js", `const k = "${SENTINELA}"; // código de servidor pode ter`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("conferirBundle", () => {
  it("passa quando nada de servidor foi para o navegador", () => {
    expect(conferirBundle(dir)).toEqual([]);
  });
  it("aponta valor de segredo em arquivo servido ao navegador", () => {
    put("static/chunks/pagina.js", `fetch(url, { headers: { apikey: "${SENTINELA}-service" } })`);
    expect(conferirBundle(dir)).toEqual([expect.stringContaining("static/chunks/pagina.js")]);
  });
  it("aponta valor de segredo em página pré-renderizada", () => {
    put("server/app/loja.rsc", `1:["${SENTINELA}"]`);
    expect(conferirBundle(dir)).toEqual([expect.stringContaining("server/app/loja.rsc")]);
  });
  it("aponta source map publicado", () => {
    put("static/chunks/app.js.map", "{}");
    expect(conferirBundle(dir)).toEqual([expect.stringContaining("source map")]);
  });
  it("build ausente reprova em vez de passar vazio", () => {
    expect(conferirBundle(path.join(dir, "nao-existe"))).not.toEqual([]);
  });
});
