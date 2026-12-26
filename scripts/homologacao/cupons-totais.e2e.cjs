/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-28: cupom e promoção no balcão, em 360 px: o total da tela é o total gravado e o que entra no caixa.
// Só no ambiente LOCAL, com dados sintéticos.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/cupons-totais.e2e.cjs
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
const sql = (q) => execFileSync("psql", [DB, "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const STORE = sql("select id from public.restaurants where slug = 'lanchonete-teste'");

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

(async () => {
  sql("delete from public.rate_limits");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const go = async (to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1200);
  };
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  const text = async () => (await page.locator("body").innerText()).replace(/\u00a0/g, " ");

  await go("/cadastro?mode=login");
  await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/);
  await go("/painel/caixa");
  const terms = page.getByRole("button", { name: "Aceitar e continuar" });
  if (await terms.count()) {
    await page.getByRole("checkbox").first().check();
    await terms.click();
    await page.waitForTimeout(2500);
    await go("/painel/caixa");
  }
  const openCash = page.getByRole("button", { name: "Abrir caixa" });
  if (await openCash.count()) {
    await openCash.first().click();
    const cash = page.getByRole("dialog");
    await cash.locator("input").first().fill("100");
    await cash.getByRole("button", { name: "Abrir caixa" }).click();
    await cash.waitFor({ state: "hidden" });
    await page.waitForTimeout(1500);
  }

  const add = async (name) => {
    await page.getByRole("button", { name: new RegExp(name) }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: /Adicionar ·/ }).click();
    await page.waitForTimeout(2000);
  };
  const finish = page.getByRole("button", { name: /Finalizar venda/ });
  const screen = async () => (await finish.innerText()).replace(/\u00a0/g, " ").match(/R\$ [\d.,]+/)?.[0];
  const brl = (v) => `R$ ${Number(v).toFixed(2).replace(".", ",")}`;
  const pay = async () => {
    await page.getByRole("button", { name: /Dinheiro/ }).first().click();
  };
  const orders = () => Number(sql(`select count(*) from public.orders where restaurant_id = '${STORE}'`));
  const last = () => sql(`select total from public.orders where restaurant_id = '${STORE}' order by order_number desc limit 1`);
  const coupon = async (code) => {
    await page.getByPlaceholder("Código").fill(code);
    await page.getByRole("button", { name: "Aplicar" }).click();
    await page.waitForTimeout(2500);
  };
  const reset = async () => {
    await go("/painel/caixa");
  };

  // 1. o carrinho cresce depois do cupom aplicado
  await add("X-Burger Teste");
  await coupon("TESTE10");
  ok("balcão: cupom de 10% sobre R$ 25,00", (await screen()) === "R$ 22,50", await screen());
  await add("X-Burger Teste");
  ok("balcão: item novo depois do cupom refaz o desconto", (await screen()) === "R$ 45,00", await screen());
  await shot("cupons-balcao-cresceu");
  await pay();
  let shown = await screen();
  let before = orders();
  await finish.click();
  await page.waitForTimeout(4000);
  ok("balcão: total da tela = total gravado", orders() === before + 1 && brl(last()) === shown, `tela ${shown}, gravado ${brl(last())}`);

  // 2. o carrinho cai abaixo do mínimo do cupom
  await reset();
  await add("X-Burger Teste");
  await add("Refrigerante Teste");
  await coupon("TESTE10");
  await page.locator("div.border-b", { hasText: "X-Burger Teste" }).getByRole("button", { name: "Remover" }).click();
  await page.waitForTimeout(2500);
  ok("balcão: abaixo do mínimo, o cupom sai da conta com o motivo", (await screen()) === "R$ 6,00" && /m[íi]nimo/i.test(await text()), `${await screen()} ${(await text()).slice(-500)}`);

  // 3. o preço muda enquanto a venda está aberta
  await reset();
  await add("X-Burger Teste");
  await pay();
  sql(`update public.products set price = 27 where restaurant_id = '${STORE}' and name = 'X-Burger Teste'`);
  shown = await screen();
  before = orders();
  await finish.click();
  await page.waitForTimeout(4000);
  ok("balcão: preço mudou, nada é gravado sem a pessoa ver o novo valor", orders() === before, `tela ${shown}, gravado ${brl(last())}`);
  ok("balcão: a tela mostra o novo total e pede confirmação", /total mudou/i.test(await text()) && (await screen()) === "R$ 27,00", `${await screen()} ${(await text()).slice(-400)}`);
  await shot("cupons-balcao-mudou");
  if (orders() === before) {
    await finish.click();
    await page.waitForTimeout(4000);
    ok("balcão: confirmado, grava o valor mostrado", orders() === before + 1 && last() === "27.00", last());
  }
  sql(`update public.products set price = 25 where restaurant_id = '${STORE}' and name = 'X-Burger Teste'`);

  // o que entrou no caixa é o que foi gravado (com o desconto)
  const session = sql(`select id from public.cash_sessions where restaurant_id = '${STORE}' and closed_at is null`);
  const booked = sql(`select total_sales || '|' || cash_sales from public._cash_session_sales('${session}')`);
  const saved = sql(`select coalesce(sum(total), 0)::numeric(10,2) || '|' || coalesce(sum(total) filter (where payment_method = 'cash'), 0)::numeric(10,2) from public.orders where cash_session_id = '${session}' and status <> 'cancelled'`);
  ok("caixa: vendas da sessão = soma dos pedidos gravados", booked === saved && !booked.startsWith("0"), `caixa ${booked}, pedidos ${saved}`);

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 4).join(" / "));
  process.exit(1);
});
