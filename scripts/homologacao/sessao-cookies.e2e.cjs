/* eslint-disable @typescript-eslint/no-require-imports */
// JON-118, controle 9: cookies de sessão no build de produção local — login, renovação no proxy e saída de quem já
// estava logado com o cookie antigo (sem Secure); e Server Action enviada de outra origem. Só contra o Supabase local,
// com a conta sintética.
//
//   NODE_PATH=$(npm root -g) node scripts/homologacao/sessao-cookies.e2e.cjs
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const BASE = process.env.E2E_BASE_URL || "http://localhost:3111";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error("só roda contra o app local");
const ROOT = path.resolve(__dirname, "../..");
const PASSWORD = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"))).password;

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, extra ? `[${extra}]` : "");
};

/** Set-Cookie de sessão de uma resposta, sem o valor (é o token). */
async function sessionSetCookies(response) {
  const headers = await response.headersArray();
  return headers
    .filter((h) => h.name.toLowerCase() === "set-cookie")
    .flatMap((h) => h.value.split("\n"))
    .filter((v) => v.startsWith("sb-"))
    .map((v) => v.replace(/^([^=]+)=[^;]*/, (_, name) => `${name}=<${/^[^=]+=;/.test(v) ? "vazio" : "token"}>`));
}
const sessionCookies = async (context) => (await context.cookies()).filter((c) => c.name.startsWith("sb-"));

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen = [];
  page.on("response", (response) => {
    seen.push(sessionSetCookies(response).then((cookies) => ({ url: response.url(), method: response.request().method(), cookies })));
  });
  const setSince = async (mark) => (await Promise.all(seen.slice(mark))).filter((r) => r.cookies.length);

  // ---------- login ----------
  await page.goto(`${BASE}/cadastro?mode=login`);
  await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await page.locator('input[name="password"]').fill(PASSWORD);
  let mark = seen.length;
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/);
  // conta sem o aceite dos termos vigentes passa antes pela tela de aceite
  await page.waitForLoadState("networkidle");
  const terms = page.getByRole("button", { name: "Aceitar e continuar" });
  if (await terms.count()) {
    await page.getByRole("checkbox").first().check();
    await terms.click();
    await terms.waitFor({ state: "detached" });
  }
  const login = (await setSince(mark)).filter((r) => r.method === "POST").flatMap((r) => r.cookies);
  console.log(`login, Set-Cookie:\n  ${login.join("\n  ")}`);
  ok("login: Set-Cookie da sessão com Secure", login.length > 0 && login.every((c) => /;\s*Secure/i.test(c)));
  ok("login: SameSite=Lax e Path=/", login.every((c) => /SameSite=lax/i.test(c) && /Path=\//i.test(c)));

  // ---------- renovação no proxy ----------
  const [cookie] = await sessionCookies(context);
  const decode = (value) => JSON.parse(Buffer.from(value.replace(/^base64-/, ""), "base64url").toString());
  const session = decode(cookie.value);
  const before = session.refresh_token;
  session.expires_at = Math.floor(Date.now() / 1000) - 10; // vencida: o proxy tem de renovar
  await context.addCookies([{ ...cookie, value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}` }]);
  mark = seen.length;
  await page.goto(`${BASE}/painel/pedidos`);
  const renewal = (await setSince(mark)).filter((r) => r.method === "GET" && r.url.endsWith("/painel/pedidos")).flatMap((r) => r.cookies);
  console.log(`renovação no proxy, Set-Cookie:\n  ${renewal.join("\n  ")}`);
  ok("renovação: o proxy regrava a sessão com Secure", renewal.length > 0 && renewal.every((c) => /;\s*Secure/i.test(c)));
  const [renewed] = await sessionCookies(context);
  ok("renovação: token de renovação novo", decode(renewed.value).refresh_token !== before);

  // ---------- quem já estava logado, com cookie sem Secure ----------
  const old = await sessionCookies(context);
  await context.clearCookies();
  await context.addCookies(old.map((c) => ({ ...c, secure: false })));
  ok("cenário: sessão antiga, sem Secure", (await sessionCookies(context)).every((c) => c.secure === false));
  await page.goto(`${BASE}/painel`);
  ok("sessão antiga continua entrando", page.url().includes("/painel"));
  // recoloca sem Secure caso a página tenha regravado
  await context.addCookies((await sessionCookies(context)).map((c) => ({ ...c, secure: false })));
  mark = seen.length;
  await page.getByRole("button", { name: "Sair" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/painel"));
  const signOut = (await setSince(mark)).flatMap((r) => r.cookies);
  console.log(`saída, Set-Cookie:\n  ${signOut.join("\n  ")}`);
  const left = await sessionCookies(context);
  ok("saída: nenhum cookie de sessão sobra", left.length === 0, left.map((c) => `${c.name} secure=${c.secure}`).join(", "));
  await page.goto(`${BASE}/painel`);
  ok("saída: o painel pede login de novo", page.url().includes("/cadastro"));

  // ---------- Server Action enviada de outra origem (CSRF) ----------
  await page.goto(`${BASE}/cadastro?mode=login`);
  await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/);
  await page.waitForLoadState("networkidle");
  // guarda o envio de "Sair" sem deixá-lo chegar ao servidor, para repeti-lo com outra origem
  let action;
  await page.route("**/*", (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"]) return route.continue();
    action = { url: request.url(), headers: request.headers(), data: request.postDataBuffer() };
    return route.abort();
  });
  await page.getByRole("button", { name: "Sair" }).click();
  for (let i = 0; i < 50 && !action; i += 1) await page.waitForTimeout(100);
  await page.unroute("**/*");
  const send = (origin) => context.request.post(action.url, { headers: { ...action.headers, origin }, data: action.data, maxRedirects: 0 });
  const foreign = await send("https://outro-site.example");
  await page.goto(`${BASE}/painel/pedidos`);
  ok("outra origem: a ação é recusada e a sessão continua", foreign.status() >= 400 && page.url().includes("/painel"), `HTTP ${foreign.status()}`);
  const own = await send(BASE);
  ok("controle: o mesmo envio, da própria origem, encerra a sessão", own.status() < 400 && (await sessionCookies(context)).length === 0, `HTTP ${own.status()}`);

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.log("ERRO", e.message);
  process.exit(1);
});
