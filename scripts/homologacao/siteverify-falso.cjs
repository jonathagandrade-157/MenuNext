/* eslint-disable @typescript-eslint/no-require-imports -- pré-carga do servidor local, roda com `node --require` */
// Siteverify FALSO, só para o ensaio do anti-robô no app local (ver anti-robo.e2e.cjs). Entra por NODE_OPTIONS=--require
// e responde no lugar da Cloudflare; o código do app não muda. O modo é lido de um arquivo a cada chamada.
const fs = require("node:fs");

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const used = new Set();
const real = globalThis.fetch;
const mode = () => {
  try {
    return fs.readFileSync(process.env.FAKE_SITEVERIFY_MODE, "utf8").trim() || "ok";
  } catch {
    return "ok";
  }
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = async function fakeSiteverify(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url !== VERIFY_URL) return real.call(this, input, init);

  const token = new URLSearchParams(String(init?.body)).get("response");
  const current = mode();
  fs.appendFileSync(process.env.FAKE_SITEVERIFY_LOG, `${current}\n`);
  if (current === "fora") throw new TypeError("fetch failed");
  if (current === "erro500") return json({}, 500);
  if (current === "lixo") return new Response("<html>indisponível</html>", { status: 200 });
  // nunca responde: quem encerra é o limite de tempo do app
  if (current === "lento") return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  if (current === "vencido" || used.has(token)) return json({ success: false, "error-codes": ["timeout-or-duplicate"] });
  used.add(token);
  return json({ success: true, hostname: current === "outro-site" ? "outro-site.example" : "localhost", action: current === "outra-acao" ? "login" : "pedido" });
};
