/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-225: recursos do piloto por restaurante. Só no ambiente LOCAL, com dados sintéticos.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais, WHATSAPP_NOTICES=simulado e
//    CART_REMINDERS=simulado)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/recursos-por-loja.e2e.cjs
//
// Torna owner-z@ administrador da plataforma no banco local e altera a loja sintética `lanchonete-teste`.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const BASE = process.env.E2E_BASE_URL || "http://localhost:3111";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE)) throw new Error("este ensaio só roda contra o app local");
const SHOTS = process.env.E2E_SHOTS || "";
const DB = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] })
  .toString()
  .match(/^DB_URL="([^"]+)"/m)[1];
if (!/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("este ensaio só roda contra o banco local");
const PASSWORD = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"))).password;
const sql = (q) => execFileSync("psql", [DB, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const SLUG = "lanchonete-teste";
const STORE = sql(`select id from public.restaurants where slug = '${SLUG}'`);
const OTHER = sql("select id from public.restaurants where slug = 'loja-z'");
const WHATSAPP = "Quero receber avisos deste pedido por WhatsApp";
const CART = "Se eu não concluir, podem me lembrar uma vez por WhatsApp";

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

(async () => {
  sql("delete from public.rate_limits");
  sql("update public.profiles set is_master = true where user_id = (select id from auth.users where email = 'owner-z@homologacao.invalid')");
  const browser = await chromium.launch();
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return page;
  };
  const go = async (page, to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1200);
  };
  const login = async (email) => {
    const page = await open();
    await go(page, "/cadastro?mode=login");
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('input[name="password"]').press("Enter");
    await page.waitForURL(/\/(painel|master)/);
    await page.waitForTimeout(1500);
    return page;
  };

  const customer = await open();
  await go(customer, `/loja/${SLUG}`);
  await customer.getByText("X-Burger Teste", { exact: true }).first().click();
  await customer.waitForTimeout(2000);
  await customer.getByRole("button", { name: /Adicionar à sacola/ }).click();
  await customer.waitForTimeout(1500);
  const offers = async () => {
    await go(customer, `/loja/${SLUG}/checkout`);
    await customer.getByText("X-Burger Teste").first().waitFor();
    return [await customer.getByText(WHATSAPP).count(), await customer.getByText(CART).count()].join(",");
  };
  ok("loja sem liberação: o checkout não oferece aviso nem lembrete", (await offers()) === "0,0");

  const master = await login("owner-z@homologacao.invalid");
  await go(master, `/master/restaurantes/${STORE}`);
  const card = master.getByRole("heading", { name: "Recursos do piloto" }).locator("xpath=../..");
  ok("Master: os dois recursos começam desligados", (await card.getByText("Desligado", { exact: true }).count()) === 2);
  for (const name of ["Ligar Avisos por WhatsApp", "Ligar Lembrete de carrinho"]) {
    await master.getByRole("button", { name, exact: true }).click();
    await master.getByRole("button", { name: name.replace("Ligar", "Desligar"), exact: true }).waitFor();
  }
  ok("Master: ligou os dois e registrou quem mudou", (await card.getByText("Ligado", { exact: true }).count()) === 2 && (await card.getByText(/Alterado por /).count()) === 2);
  const side = await master.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok("Master em 360 px: sem rolagem lateral", side <= 0, `${side}px`);
  if (SHOTS) {
    await card.scrollIntoViewIfNeeded();
    await master.screenshot({ path: path.join(SHOTS, "master-recursos.png") });
  }
  ok("auditoria registra as duas mudanças", (await master.getByText(/Recurso "(Avisos por WhatsApp|Lembrete de carrinho)" ligado/).count()) === 2);
  ok("loja liberada: o checkout oferece os dois", (await offers()) === "1,1", await offers());
  ok("a outra loja continua sem nada", sql("select public.get_store_features('loja-z')") === "{}" && sql(`select count(*) from public.restaurant_features where restaurant_id = '${OTHER}'`) === "0");

  const owner = await login("owner-a@homologacao.invalid");
  await go(owner, `/master/restaurantes/${STORE}`);
  ok("lojista não chega à tela do Master", !new URL(owner.url()).pathname.startsWith("/master"), owner.url());

  await go(master, `/master/restaurantes/${STORE}`);
  for (const name of ["Desligar Avisos por WhatsApp", "Desligar Lembrete de carrinho"]) {
    // exact: "Ligar X" também é trecho de "Desligar X"
    await master.getByRole("button", { name, exact: true }).click();
    await master.getByRole("button", { name: name.replace("Desligar", "Ligar"), exact: true }).waitFor();
  }
  const after = await offers();
  ok("desligado: some do checkout", after === "0,0", after);

  await browser.close();
  sql("update public.profiles set is_master = false where user_id = (select id from auth.users where email = 'owner-z@homologacao.invalid')");
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message);
  process.exit(1);
});
