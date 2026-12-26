/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-204: meio a meio por mesa, totem, retirada agendada, fidelidade com resgate e "repetir pedido", em 360 px.
// Só no ambiente LOCAL, com dados sintéticos.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/meio-a-meio-canais.e2e.cjs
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
const SLUG = "lanchonete-teste";
const STORE = sql(`select id from public.restaurants where slug = '${SLUG}'`);
const HALF = "Meio a meio: Calabresa / Mussarela";

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

(async () => {
  sql("delete from public.rate_limits");
  sql(`update public.restaurants set service_delivery = true, service_pickup = true, payment_pix = true, payment_cash = true where id = '${STORE}'`);
  const category = sql(`insert into public.categories (restaurant_id, name, display_order) values ('${STORE}', 'Pizzas canais', 91) returning id`);
  sql(`insert into public.category_half_rules (category_id, restaurant_id, max_flavors, price_rule) values ('${category}', '${STORE}', 2, 'average')`);
  const product = (name, price, order) =>
    sql(`insert into public.products (restaurant_id, category_id, name, price, display_order) values ('${STORE}', '${category}', '${name}', ${price}, ${order}) returning id`);
  const calabresa = product("Calabresa", 40, 1);
  const mussarela = product("Mussarela", 45.01, 2);
  const table = (label) => sql(`insert into public.restaurant_tables (restaurant_id, label) values ('${STORE}', '${label}' || floor(random() * 100000)::int) returning code`);
  const mesa = table("M");
  const totem = table("T");
  sql(`update public.restaurant_tables set is_kiosk = true where code = '${totem}'`);
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values ('${STORE}', true, 30, 50, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 50`);
  sql(`insert into public.loyalty_settings (restaurant_id, enabled, orders_required, reward_value, min_order_value)
       values ('${STORE}', true, 2, 10, 0) on conflict (restaurant_id) do update set enabled = true, orders_required = 2, reward_value = 10, min_order_value = 0`);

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
    await page.waitForTimeout(1500);
  };
  const store = (page, to) => go(page, `/loja/${SLUG}${to}`);
  const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const text = async (page) => (await page.locator("body").innerText()).replace(/\u00a0/g, " ");
  const fill = (page, id, value) => page.locator(`input[id="${id}"], input[placeholder="${id}"]`).first().fill(value);
  const choose = async (page) => {
    for (const value of ["pickup", "pix"]) {
      const radio = page.locator(`input[value="${value}"][type="radio"]`);
      if (await radio.count()) await radio.first().check({ force: true });
    }
  };
  const addHalf = async (page) => {
    await store(page, `/produto/${calabresa}`);
    await page.getByText("Dividir com outro sabor (até 2)").click();
    await page.getByRole("checkbox", { name: /Mussarela/ }).check();
    await page.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await page.waitForTimeout(1500);
  };
  /** Último "Total R$ x" da tela (na mesa o rótulo é "Total deste pedido"). */
  const screenTotal = async (page) => {
    const found = [...(await text(page)).matchAll(/(?:^|\n)\s*Total(?: deste pedido)?\s*R\$ ([0-9.,]+)/g)];
    return found.length ? found[found.length - 1][1].replace(".", "").replace(",", ".") : "";
  };
  const send = async (page) => {
    sql("delete from public.rate_limits");
    await page.getByRole("button", { name: /Enviar para a cozinha|Confirmar retirada agendada|(Finalizar|Confirmar) pedido/ }).click();
    await page.waitForTimeout(6000);
  };
  /** Total e itens do pedido gravado para este nome. */
  const saved = (who) =>
    sql(`select o.total || '|' || o.discount_amount || '|' || string_agg(i.product_name || ':' || i.unit_price || ':' || coalesce((i.flavor_ids = array['${mussarela}'::uuid])::text, 'sem sabor'), ';' order by i.product_name)
         from public.orders o join public.order_items i on i.order_id = o.id where o.restaurant_id = '${STORE}' and o.customer_name = '${who}' group by o.id order by o.created_at desc limit 1`);
  const expected = (totalValue, discount = "0.00") => `${totalValue}|${discount}|${HALF}:42.51:true`;
  const check = async (channel, who, shown) => {
    ok(`${channel}: total da tela`, shown === "42.51", `tela ${shown}`);
    ok(`${channel}: grava o mesmo total e os dois sabores`, saved(who) === expected("42.51"), saved(who));
  };

  // Mesa
  {
    const page = await open();
    await store(page, `/mesa/${mesa}`);
    await page.waitForTimeout(2000); // a mesa é guardada no aparelho depois da tela abrir
    await addHalf(page);
    await store(page, "/checkout");
    await fill(page, "tableName", "Mesa Meio");
    await page.waitForTimeout(2500);
    const shown = await screenTotal(page);
    await shot(page, "canal-mesa");
    await send(page);
    await check("mesa", "Mesa Meio", shown);
    await page.context().close();
  }

  // Totem (autoatendimento)
  {
    const page = await open();
    await store(page, `/totem/${totem}`);
    await page.getByRole("button", { name: "Ligar o totem" }).click();
    await page.waitForURL(/\/loja\/lanchonete-teste$/);
    await page.waitForTimeout(2000);
    await addHalf(page);
    await store(page, "/checkout");
    await fill(page, "tableName", "Totem Meio");
    await page.waitForTimeout(2500);
    const shown = await screenTotal(page);
    await shot(page, "canal-totem");
    await send(page);
    await check("totem", "Totem Meio", shown);
    await page.context().close();
  }

  // Retirada agendada
  {
    const page = await open();
    await addHalf(page);
    await store(page, "/agendar");
    await page.getByRole("group", { name: "Horários disponíveis" }).getByRole("button").first().click();
    await fill(page, "scheduleName", "Agenda Meio");
    await fill(page, "schedulePhone", "11970000405");
    await page.waitForTimeout(2500);
    const shown = await screenTotal(page);
    await shot(page, "canal-agendado");
    await send(page);
    await check("retirada agendada", "Agenda Meio", shown);
    await page.context().close();
  }

  // Fidelidade: dois pedidos concluídos e o terceiro com resgate, no mesmo aparelho
  const loyal = await open();
  {
    const order = async (who, redeem) => {
      await addHalf(loyal);
      await store(loyal, "/checkout");
      await fill(loyal, "customerName", who);
      await fill(loyal, "customerPhone", "11970000406");
      await choose(loyal);
      const join = loyal.getByRole("checkbox", { name: "Contar meus pedidos neste aparelho" });
      if (!(await join.isChecked())) await join.check();
      await loyal.waitForTimeout(3000);
      if (redeem) {
        await loyal.getByRole("checkbox", { name: /Usar meu desconto/ }).check();
        await loyal.waitForTimeout(3000);
      }
      const shown = await screenTotal(loyal);
      if (redeem) await shot(loyal, "canal-fidelidade");
      await send(loyal);
      return shown;
    };
    for (const who of ["Fiel Um", "Fiel Dois"]) {
      await check(`fidelidade (${who})`, who, await order(who, false));
      for (const status of ["confirmed", "preparing", "ready", "picked_up"]) {
        sql(`update public.orders set status = '${status}' where restaurant_id = '${STORE}' and customer_name = '${who}'`);
      }
    }
    const shown = await order("Fiel Resgate", true);
    ok("resgate: a tela mostra o total com R$ 10,00 de desconto", shown === "32.51", `tela ${shown}`);
    ok("resgate: grava o mesmo total, o desconto e os dois sabores", saved("Fiel Resgate") === expected("32.51", "10.00"), saved("Fiel Resgate"));
  }

  // Repetir pedido: a linha meio a meio fica de fora, com aviso, e nunca vira pizza de um sabor só
  {
    await loyal.getByRole("button", { name: "Repetir pedido" }).click();
    await loyal.waitForTimeout(3000);
    const body = await text(loyal);
    ok("repetir pedido: avisa que o meio a meio ficou de fora", body.includes(`${HALF} ficou de fora: monte os sabores de novo no cardápio.`), body.slice(0, 500));
    const bag = await loyal.evaluate(() => window.localStorage.getItem("menunext-bag-lanchonete-teste"));
    const items = bag ? JSON.parse(bag) : [];
    ok("repetir pedido: nada entra na sacola no lugar", (items.items ?? items).length === 0, bag);
    await shot(loyal, "canal-repetir");
  }

  // Os dois sabores chegam à cozinha e ao painel
  {
    const owner = await open();
    await go(owner, "/cadastro?mode=login");
    await owner.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
    await owner.locator('input[name="password"]').fill(PASSWORD);
    await owner.locator('input[name="password"]').press("Enter");
    await owner.waitForURL(/\/painel/);
    await owner.waitForTimeout(1500);
    await go(owner, "/painel/pedidos");
    const terms = owner.getByRole("button", { name: "Aceitar e continuar" });
    if (await terms.count()) {
      await owner.getByRole("checkbox").first().check();
      await terms.click();
      await owner.waitForTimeout(2500);
    }
    sql(`update public.orders set status = 'confirmed' where restaurant_id = '${STORE}' and status = 'received'`);
    await go(owner, "/painel/kds");
    const kitchen = await text(owner);
    const halves = kitchen.split(HALF).length - 1;
    ok("cozinha: mesa, totem e resgate com os dois sabores", halves >= 3, `${halves} vezes: ${kitchen.slice(0, 500)}`);
    await shot(owner, "canal-cozinha");
    // o agendado só vai para a cozinha perto da hora; no painel ele já aparece com os itens
    await go(owner, "/painel/pedidos");
    await owner.getByText("Agenda Meio").first().click();
    await owner.getByRole("dialog").waitFor();
    ok("painel: o agendado mostra os dois sabores", (await owner.getByRole("dialog").innerText()).includes(HALF), await owner.getByRole("dialog").innerText());
  }

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 4).join(" / "));
  process.exit(1);
});
