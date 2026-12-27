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

  // cupom que vence com a venda aberta: nada gravado, o desconto sai da tela
  await reset();
  await add("X-Burger Teste");
  await coupon("TESTE10");
  await pay();
  sql(`update public.coupons set expires_at = now() - interval '1 minute' where restaurant_id = '${STORE}' and code = 'TESTE10'`);
  before = orders();
  await finish.click();
  await page.waitForTimeout(5000);
  ok("balcão: cupom vencido no envio, nada gravado, o desconto sai e o motivo aparece", orders() === before && (await screen()) === "R$ 25,00" && /cupom expirou/i.test(await text()), `${await screen()} ${(await text()).slice(-400)}`);
  sql(`update public.coupons set expires_at = null where restaurant_id = '${STORE}' and code = 'TESTE10'`);

  // o cupom ainda está sendo conferido: a venda não pode sair sem ele
  await reset();
  await add("X-Burger Teste");
  await pay();
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const hold = async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  };
  await page.route(/\/painel\/caixa/, hold);
  await page.getByPlaceholder("Código").fill("TESTE10");
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(800);
  before = orders();
  const blocked = await finish.isDisabled();
  if (!blocked) await finish.click();
  release();
  await page.waitForTimeout(5000);
  await page.unroute(/\/painel\/caixa/, hold);
  ok("balcão: com o cupom em conferência, finalizar espera", blocked && orders() === before, `botão ${blocked ? "parado" : "liberado"}; gravado ${orders() === before ? "nada" : brl(last())}`);
  if (blocked) {
    ok("balcão: conferido o cupom, o desconto aparece", (await screen()) === "R$ 22,50", await screen());
    await finish.click();
    await page.waitForTimeout(4000);
    ok("balcão: a venda sai com o desconto", orders() === before + 1 && last() === "22.50", last());
  }

  // ---------- canais do cliente com promoção ativa: tela = gravado ----------
  const burger = sql(`select id from public.products where restaurant_id = '${STORE}' and name = 'X-Burger Teste'`);
  sql(`update public.restaurants set service_pickup = true, service_delivery = true, payment_pix = true, payment_cash = true, delivery_fee = 5, minimum_order_value = 0, delivery_fee_method = 'fixed', delivery_radius_km = null where id = '${STORE}'`);
  sql(`delete from public.delivery_zones where restaurant_id = '${STORE}'`);
  const table = (label, kiosk) => sql(`insert into public.restaurant_tables (restaurant_id, label, is_kiosk) values ('${STORE}', '${label}' || floor(random() * 100000)::int, ${kiosk}) returning code`);
  const mesa = table("C", false);
  const totem = table("K", true);
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values ('${STORE}', true, 30, 50, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 50`);
  sql(`insert into public.promotions (restaurant_id, name, discount_type, discount_value) values ('${STORE}', 'Semana Teste', 'percent', 20)`);

  const open = async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    await ctx.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
    const tab = await ctx.newPage();
    tab.setDefaultTimeout(30000);
    return tab;
  };
  const store = async (tab, to) => {
    await tab.goto(`${BASE}/loja/lanchonete-teste${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await tab.waitForTimeout(1500);
  };
  const body = async (tab) => (await tab.locator("body").innerText()).replace(/\u00a0/g, " ");
  const field = (tab, id, value) => tab.locator(`input[id="${id}"], input[placeholder="${id}"]`).first().fill(value);
  const addBurger = async (tab) => {
    await store(tab, `/produto/${burger}`);
    await tab.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await tab.waitForTimeout(1500);
  };
  const shownTotal = async (tab) => {
    const found = [...(await body(tab)).matchAll(/(?:^|\n)\s*Total(?: deste pedido)?\s*R\$ ([0-9.,]+)/g)];
    return found.length ? found[found.length - 1][1].replace(".", "").replace(",", ".") : "";
  };
  const submit = async (tab) => {
    sql("delete from public.rate_limits");
    await tab.getByRole("button", { name: /Enviar para a cozinha|Confirmar retirada agendada|(Finalizar|Confirmar) pedido/ }).click();
    await tab.waitForTimeout(6000);
  };
  const savedBy = (who) => sql(`select total || '|' || discount_amount || '|' || coalesce(promotion_name, coupon_code, '-') from public.orders where restaurant_id = '${STORE}' and customer_name = '${who}' order by created_at desc limit 1`);
  const same = (channel, shown, who, expected) =>
    ok(`${channel}: tela = gravado, com o desconto`, `${shown}|${savedBy(who).split("|").slice(1).join("|")}` === expected && savedBy(who) === expected, `tela ${shown}, gravado ${savedBy(who)}`);

  const pickup = async (who, phone, coupon) => {
    const tab = await open();
    await addBurger(tab);
    await store(tab, "/checkout");
    await field(tab, "customerName", who);
    await field(tab, "customerPhone", phone);
    for (const value of ["pickup", "pix"]) {
      const radio = tab.locator(`input[value="${value}"][type="radio"]`);
      if (await radio.count()) await radio.first().check({ force: true });
    }
    if (coupon) {
      await tab.getByPlaceholder("Código do cupom").fill(coupon);
      await tab.getByRole("button", { name: "Aplicar" }).click();
    }
    await tab.waitForTimeout(3500);
    return tab;
  };
  {
    const tab = await pickup("Retira Promo", "11970000501", "TESTE10");
    const shown = await shownTotal(tab);
    await submit(tab);
    same("retirada com cupom menor que a promoção", shown, "Retira Promo", "20.00|5.00|Semana Teste");
    await tab.context().close();
  }
  {
    const tab = await open();
    await addBurger(tab);
    await store(tab, "/agendar");
    await tab.getByRole("group", { name: "Horários disponíveis" }).getByRole("button").first().click();
    await field(tab, "scheduleName", "Agenda Promo");
    await field(tab, "schedulePhone", "11970000502");
    await tab.waitForTimeout(3000);
    const shown = await shownTotal(tab);
    await submit(tab);
    same("agendado", shown, "Agenda Promo", "20.00|5.00|Semana Teste");
    await tab.context().close();
  }
  for (const [channel, code, who] of [["mesa", mesa, "Mesa Promo"], ["totem", totem, "Totem Promo"]]) {
    const tab = await open();
    await store(tab, `/${channel}/${code}`);
    if (channel === "totem") {
      await tab.getByRole("button", { name: "Ligar o totem" }).click();
      await tab.waitForURL(/\/loja\/lanchonete-teste$/);
    }
    await tab.waitForTimeout(2000);
    await addBurger(tab);
    await store(tab, "/checkout");
    await field(tab, "tableName", who);
    await tab.waitForTimeout(3000);
    const shown = await shownTotal(tab);
    await submit(tab);
    same(channel, shown, who, "20.00|5.00|Semana Teste");
    await tab.context().close();
  }

  // balcão com a promoção ativa: a tela mostra o desconto dela e é o que grava
  await reset();
  await add("X-Burger Teste");
  await pay();
  shown = await screen();
  before = orders();
  await finish.click();
  await page.waitForTimeout(4000);
  ok("balcão com promoção: tela = gravado, com o desconto", shown === "R$ 20,00" && orders() === before + 1 && last() === "20.00", `tela ${shown}, gravado ${last()}`);

  // cupom que vence entre o "Aplicar" e o envio: nada gravado, motivo claro, e dá para concluir sem ele
  sql(`delete from public.promotions where restaurant_id = '${STORE}'`);
  {
    const tab = await pickup("Retira Vencido", "11970000503", "TESTE10");
    ok("cupom aplicado na tela", (await shownTotal(tab)) === "22.50", await shownTotal(tab));
    sql(`update public.coupons set expires_at = now() - interval '1 minute' where restaurant_id = '${STORE}' and code = 'TESTE10'`);
    await submit(tab);
    ok("cupom vencido no envio: nada gravado e o motivo aparece", savedBy("Retira Vencido") === "" && /cupom[^.]*(expirou|venc)/i.test(await body(tab)), `${savedBy("Retira Vencido")} ${(await body(tab)).slice(-500)}`);
    if (SHOTS) await tab.screenshot({ path: path.join(SHOTS, "cupons-vencido.png"), fullPage: true });
    ok("cupom vencido: a tela não continua mostrando o desconto", (await shownTotal(tab)) === "25.00", await shownTotal(tab));
    sql(`update public.coupons set expires_at = null where restaurant_id = '${STORE}' and code = 'TESTE10'`);
    await tab.context().close();
  }

  // vitrine com o cupom ainda em conferência: o envio espera
  {
    const tab = await pickup("Retira Conferindo", "11970000504");
    let free;
    const answer = new Promise((resolve) => (free = resolve));
    await tab.route(/\/checkout/, async (route) => {
      if (route.request().method() === "POST") await answer;
      await route.continue();
    });
    await tab.getByPlaceholder("Código do cupom").fill("TESTE10");
    await tab.getByRole("button", { name: "Aplicar" }).click();
    await tab.waitForTimeout(800);
    sql("delete from public.rate_limits");
    const send = tab.getByRole("button", { name: /(Finalizar|Confirmar) pedido|Conferindo cupom/ });
    const waits = await send.isDisabled();
    if (!waits) await send.click();
    free();
    await tab.waitForTimeout(5000);
    ok("vitrine: com o cupom em conferência, o envio espera", waits && savedBy("Retira Conferindo") === "", `botão ${waits ? "parado" : "liberado"}; gravado ${savedBy("Retira Conferindo") || "nada"}`);
    if (waits) {
      await submit(tab);
      ok("vitrine: o pedido sai com o desconto", savedBy("Retira Conferindo") === "22.50|2.50|TESTE10", savedBy("Retira Conferindo"));
    }
    await tab.context().close();
  }

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 4).join(" / "));
  process.exit(1);
});
