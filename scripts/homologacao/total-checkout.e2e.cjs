/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// TOTAL-CHECKOUT: o total mostrado ao cliente tem de ser igual ao total gravado. Só no ambiente LOCAL.
//
//   node scripts/homologacao/local-supabase.mjs reset --confirm-reset && ... pending, users, seed
//   (subir o app local na porta 3111 com as chaves do stack local)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/total-checkout.e2e.cjs
//
// Precisa do Playwright instalado na máquina. Altera dados da loja sintética `lanchonete-teste`.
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
const STORE = "(select id from public.restaurants where slug = 'lanchonete-teste')";
const flat = (s) => s.replace(/\s*\n\s*/g, " | ").replace(/\u00a0/g, " ");
const brl = (n) => `R$ ${Number(n).toFixed(2).replace(".", ",")}`;
let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

const VIEWPORTS = {
  "360": { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  pc: { viewport: { width: 1366, height: 900 } },
};

async function customer(size = "360") {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...VIEWPORTS[size], locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const go = async (to) => {
    await page.goto(`${BASE}/loja/lanchonete-teste${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1500);
  };
  const add = async (times) => {
    for (let i = 0; i < times; i++) {
      await go("");
      await page.getByText("X-Burger Teste", { exact: true }).first().click();
      await page.waitForTimeout(2000);
      await page.getByRole("button", { name: /Adicionar à sacola/ }).click();
      await page.waitForTimeout(1500);
    }
  };
  const fill = (label, value) => page.locator(`input[id="${label}"], input[placeholder="${label}"]`).first().fill(value);
  const address = async (name, phone, neighborhood) => {
    await fill("customerName", name);
    await fill("customerPhone", phone);
    await fill("zip", "01001000");
    await page.waitForTimeout(1500);
    await fill("street", "Rua Sintetica");
    await fill("number", "20");
    await fill("neighborhood", neighborhood);
    await fill("city", "Sao Paulo");
    await fill("state", "SP");
    await page.waitForTimeout(3000);
  };
  const body = async () => flat(await page.locator("body").innerText());
  const submit = () => page.getByRole("button", { name: /(Finalizar|Confirmar) pedido/ });
  const screenTotal = async () => (await submit().innerText()).replace(/\u00a0/g, " ").match(/R\$ [\d.,]+/)?.[0];
  return { browser, page, go, add, fill, address, body, submit, screenTotal };
}

function setup() {
  sql("delete from public.rate_limits");
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}; delete from public.coupons where restaurant_id = ${STORE}`);
  sql(
    `insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee, minimum_order_value)
     select ${STORE}, n, f, m from (values ('Bairro Caro', 12, null::numeric), ('Bairro Minimo', 8, 40::numeric)) v(n, f, m)`,
  );
  sql(`insert into public.coupons (restaurant_id, code, discount_type, discount_value) select ${STORE}, 'DEZ', 'percent', 10`);
  sql(
    "update public.restaurants set service_delivery = true, service_pickup = true, delivery_fee = 5, minimum_order_value = 20, " +
      "free_delivery_threshold = 45, delivery_radius_km = null, delivery_fee_method = 'fixed', payment_pix = true where slug = 'lanchonete-teste'",
  );
}

// nome, itens (R$ 25 cada), bairro, cupom, total que o create_order grava
const CASES = [
  { id: "a", name: "bairro com taxa própria", items: 1, neighborhood: "Bairro Caro", expected: 37 },
  { id: "a2", name: "mesmo bairro em maiúsculas e com espaços", items: 1, neighborhood: "  BAIRRO CARO ", expected: 37 },
  { id: "b", name: "bairro com pedido mínimo próprio, acima dele", items: 2, neighborhood: "Bairro Minimo", expected: 58, threshold: 1000 },
  { id: "c", name: "subtotal que atinge o frete grátis", items: 2, neighborhood: "Centro", expected: 50 },
  { id: "d", name: "bairro com taxa e frete grátis juntos", items: 2, neighborhood: "Bairro Caro", expected: 50 },
  { id: "e", name: "bairro sem zona", items: 1, neighborhood: "Centro", expected: 30 },
  { id: "f", name: "cupom com frete grátis", items: 2, neighborhood: "Centro", coupon: "DEZ", expected: 45 },
];

(async () => {
  setup();
  const placed = [];
  let phone = 11970000000;

  for (const size of ["360", "pc"]) {
    const c = await customer(size);
    await c.go("");
    const text = await c.body();
    ok(`vitrine com retirada: o mínimo é dito para a entrega [${size}]`, /Pedido mínimo na entrega/i.test(text), text.match(/Pedido mínimo[^$]*/i)?.[0].slice(0, 80) ?? "sem mínimo");
    const fee = () => c.body().then((t) => t.match(/Taxa de entrega \| [^|]*/i)?.[0] ?? "sem taxa");
    ok(`vitrine com bairros próprios: a taxa padrão não vale para todos [${size}]`, /Conforme o bairro/.test(await fee()), await fee());
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/vitrine-${size}.png` });
    sql(`update public.delivery_zones set is_active = false where restaurant_id = ${STORE}`);
    await c.go("");
    ok(`vitrine sem bairros: continua com a taxa da loja [${size}]`, (await fee()).includes("R$ 5,00"), await fee());
    sql(`update public.delivery_zones set is_active = true where restaurant_id = ${STORE}`);
    await c.browser.close();
  }

  for (const [index, scenario] of CASES.entries()) {
    const size = index % 2 === 0 ? "360" : "pc";
    sql(`update public.restaurants set free_delivery_threshold = ${scenario.threshold ?? 45} where slug = 'lanchonete-teste'`);
    const c = await customer(size);
    const who = `Cliente ${scenario.id}`;
    await c.add(scenario.items);
    await c.go("/checkout");
    await c.address(who, String(phone++), scenario.neighborhood);
    if (scenario.coupon) {
      await c.page.getByPlaceholder("Código do cupom").fill(scenario.coupon);
      await c.page.getByRole("button", { name: "Aplicar" }).click();
      await c.page.waitForTimeout(3000);
    }
    const shown = await c.screenTotal();
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/total-${scenario.id}-${size}.png`, fullPage: true });
    await c.submit().click();
    await c.page.waitForURL(/\/pedido\//, { timeout: 30000 }).catch(() => {});
    await c.page.waitForTimeout(2000);
    const row = sql(`select public_id || '|' || order_number || '|' || total from public.orders where customer_name = '${who}'`);
    const [publicId, number, saved] = row.split("|");
    ok(`(${scenario.id}) ${scenario.name}: tela = gravado [${size}]`, saved !== undefined && shown === brl(saved) && Number(saved) === scenario.expected,
      `tela ${shown}, gravado ${saved ?? "nada"}, esperado ${brl(scenario.expected)}`);
    if (publicId) {
      // Página do pedido (acompanhamento do cliente): mostra o total. O rastreamento e a cozinha não mostram valores.
      await c.go(`/pedido/${publicId}`);
      const receipt = await c.body();
      ok(`(${scenario.id}) página do pedido: ${brl(saved)}`, receipt.includes(`Total | ${brl(saved)}`), receipt.match(/Total[^A-Z]{0,30}/g)?.join(" ") ?? "sem total");
      await c.go(`/pedido/${publicId}/rastreamento`);
      const tracking = await c.body();
      placed.push({ id: scenario.id, number, saved: Number(saved), tracking: tracking.includes(`#${number}`) });
    }
    await c.browser.close();
  }

  // (b) abaixo do mínimo do bairro: a tela avisa o mínimo certo antes do envio e nada é gravado
  {
    sql("update public.restaurants set free_delivery_threshold = 45 where slug = 'lanchonete-teste'");
    const c = await customer();
    await c.add(1);
    await c.go("/checkout");
    await c.address("Cliente Minimo", String(phone++), "Bairro Minimo");
    const text = await c.body();
    ok("(b) abaixo do mínimo do bairro: a tela mostra R$ 40,00", text.includes("Pedido mínimo de R$ 40,00"), text.match(/Pedido mínimo[^|]*/)?.[0] ?? "sem aviso");
    await c.submit().click({ force: true }).catch(() => {});
    await c.page.waitForTimeout(3000);
    ok("(b) nada gravado abaixo do mínimo", sql("select count(*) from public.orders where customer_name = 'Cliente Minimo'") === "0");
    await c.browser.close();
  }

  // Preço muda entre a tela e o envio: o cliente vê o novo valor e confirma antes de o pedido existir
  {
    const c = await customer();
    await c.add(1);
    await c.go("/checkout");
    await c.address("Cliente Preco", String(phone++), "Centro");
    sql(`update public.products set price = 27 where restaurant_id = ${STORE} and name = 'X-Burger Teste'`);
    await c.submit().click();
    await c.page.waitForTimeout(6000);
    const count = () => sql("select count(*) from public.orders where customer_name = 'Cliente Preco'");
    const text = await c.body();
    ok("total mudou: nada gravado sem confirmação", count() === "0", `${count()} pedido(s)`);
    ok("total mudou: a tela mostra o novo valor e pede confirmação", text.includes("R$ 32,00") && /total mudou/i.test(text), text.slice(-200));
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/total-mudou-360.png` });
    if (count() === "0") {
      await c.submit().click();
      await c.page.waitForURL(/\/pedido\//, { timeout: 30000 }).catch(() => {});
      await c.page.waitForTimeout(2000);
      ok("total mudou: depois de confirmar, grava o valor mostrado", sql("select total from public.orders where customer_name = 'Cliente Preco'") === "32.00");
    }
    sql(`update public.products set price = 25 where restaurant_id = ${STORE} and name = 'X-Burger Teste'`);
    await c.browser.close();
  }

  // Resposta perdida: o pedido de entrega é gravado, o cliente não sabe, troca para retirada e envia de novo
  {
    const c = await customer();
    await c.add(1);
    await c.go("/checkout");
    await c.address("Cliente Perdido", String(phone++), "Centro");
    let dropped = false;
    await c.page.route("**/checkout", async (route) => {
      const request = route.request();
      if (!dropped && request.method() === "POST" && /"fulfillmentType"/.test(request.postData() || "")) {
        dropped = true;
        await route.fetch(); // o servidor recebe e grava
        return route.abort("connectionreset"); // a resposta não chega
      }
      return route.continue();
    });
    await c.submit().click();
    await c.page.waitForTimeout(6000);
    const orders = () => sql("select coalesce(string_agg(fulfillment_type, ','), '') from public.orders where customer_name = 'Cliente Perdido'");
    ok("resposta perdida: o primeiro envio gravou a entrega", dropped && orders() === "delivery", orders());
    const free = (await c.submit().count()) === 1;
    ok("resposta perdida: a tela volta a permitir o envio", free, "botão preso em Enviando pedido");
    if (!free) {
      await c.go("/checkout");
      await c.fill("customerName", "Cliente Perdido");
      await c.fill("customerPhone", "11960000000");
    }
    const retry = c.page.locator("fieldset label").filter({ hasText: "Retirar no local" });
    if (!(await retry.count())) {
      ok("resposta perdida: o checkout continua utilizável", false, (await c.body()).slice(0, 300));
    } else {
      await retry.click();
      await c.page.waitForTimeout(3000);
      await c.submit().click();
      await c.page.waitForTimeout(6000);
      const text = await c.body();
      ok("resposta perdida: não cria um segundo pedido sozinho", orders() === "delivery", orders());
      ok("resposta perdida: avisa que o pedido gravado é de entrega", /já foi registrado/i.test(text) && /entrega/i.test(text.match(/já foi registrado[^|]*/i)?.[0] ?? ""), text.slice(0, 300));
      if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/total-resposta-perdida-360.png` });
    }
    await c.browser.close();
  }

  // Mesa e retirada agendada: preço muda entre a tela e o envio; só o valor confirmado é gravado
  const table = sql(`insert into public.restaurant_tables (restaurant_id, label) values (${STORE}, 'T' || floor(random() * 100000)::int) returning code`).split("\n")[0];
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values (${STORE}, true, 30, 20, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 20`);
  const price = (value) => sql(`update public.products set price = ${value} where restaurant_id = ${STORE} and name = 'X-Burger Teste'`);

  for (const kind of ["mesa", "agendado"]) {
    for (const size of ["360", "pc"]) {
      const c = await customer(size);
      const who = `${kind} ${size}`;
      const saved = () => sql(`select coalesce(string_agg(total::text, ','), '') from public.orders where customer_name = '${who}'`);
      price(25);
      sql("delete from public.rate_limits"); // muitos envios sintéticos do mesmo IP
      if (kind === "mesa") {
        await c.go(`/mesa/${table}`);
        await c.page.waitForTimeout(2000);
      }
      await c.add(1);
      await c.go(kind === "mesa" ? "/checkout" : "/agendar");
      if (kind === "mesa") await c.fill("tableName", who);
      else {
        await c.page.getByRole("group", { name: "Horários disponíveis" }).getByRole("button").first().click();
        await c.fill("scheduleName", who);
        await c.fill("schedulePhone", String(phone++));
      }
      await c.page.waitForTimeout(3000);
      const send = c.page.getByRole("button", { name: /Enviar para a cozinha|Confirmar retirada agendada|Confirmar pedido/ });
      const label = kind === "mesa" ? /Total deste pedido \| R\$ [\d.,]+/ : /Total \| R\$ [\d.,]+/;
      const shown = async () => (await c.body()).match(label)?.[0].match(/R\$ [\d.,]+/)[0];
      ok(`${who}: total na tela antes do envio`, (await shown()) === "R$ 25,00", await shown());

      price(27);
      await send.click();
      await c.page.waitForTimeout(6000);
      const text = await c.body();
      ok(`${who}: total mudou, nada gravado`, saved() === "", saved());
      ok(`${who}: a tela mostra o novo valor e pede confirmação`, (await shown()) === "R$ 27,00" && /total mudou de R\$ 25,00 para R\$ 27,00/i.test(text), text.slice(-220));
      if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/${kind}-mudou-${size}.png` });
      if (saved() === "") {
        await send.click();
        await c.page.waitForURL(/\/pedido\//, { timeout: 30000 }).catch(() => {});
        await c.page.waitForTimeout(2000);
      }
      ok(`${who}: gravado = confirmado`, saved() === "27.00", saved());
      const receipt = await c.body();
      ok(`${who}: página do pedido com R$ 27,00`, receipt.includes("Total | R$ 27,00"), receipt.match(/Total[^A-Z]{0,30}/g)?.join(" ") ?? "sem total");
      await c.browser.close();
    }
  }

  // Agendado com resposta perdida: o cliente troca o horário e envia de novo
  {
    price(25);
    sql("delete from public.rate_limits");
    const c = await customer();
    const who = "agendado perdido";
    const count = () => sql(`select count(*) from public.orders where customer_name = '${who}'`);
    await c.add(1);
    await c.go("/agendar");
    const slots = c.page.getByRole("group", { name: "Horários disponíveis" }).getByRole("button");
    await slots.first().click();
    await c.fill("scheduleName", who);
    await c.fill("schedulePhone", String(phone++));
    await c.page.waitForTimeout(3000);
    let dropped = false;
    await c.page.route("**/agendar", async (route) => {
      const request = route.request();
      if (!dropped && request.method() === "POST" && /"scheduledFor"/.test(request.postData() || "")) {
        dropped = true;
        await route.fetch();
        return route.abort("connectionreset");
      }
      return route.continue();
    });
    const send = c.page.getByRole("button", { name: /Confirmar retirada agendada/ });
    await send.click();
    await c.page.waitForTimeout(6000);
    ok("agendado, resposta perdida: gravou e a tela volta a permitir o envio", count() === "1" && (await send.isEnabled().catch(() => false)), `${count()} pedido(s)`);
    await slots.nth(1).click();
    await send.click();
    await c.page.waitForTimeout(6000);
    const text = await c.body();
    ok("agendado, resposta perdida: não diz que o novo horário valeu", count() === "1" && /já foi registrado para retirada/i.test(text), text.slice(-300));
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/agendado-resposta-perdida-360.png` });
    await c.browser.close();
  }

  // Cozinha/pedidos: os mesmos totais
  {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "pt-BR" });
    await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    await page.goto(`${BASE}/cadastro?modo=entrar`, { waitUntil: "networkidle", timeout: 150000 });
    if (!(await page.locator('input[autocomplete="current-password"]').count())) {
      await page.getByRole("button", { name: /entrar/i }).or(page.getByRole("link", { name: /entrar/i })).first().click();
    }
    await page.waitForTimeout(3000);
    await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('input[name="password"]').press("Enter");
    await page.waitForURL(/painel|onboarding/, { timeout: 60000 });
    await page.waitForLoadState("networkidle");
    const terms = page.getByRole("button", { name: "Aceitar e continuar" });
    if (await terms.count()) {
      await page.getByRole("checkbox").check();
      await terms.click();
      await page.waitForTimeout(3000);
    }
    for (const [where, url] of [["cozinha", "/painel/kds"], ["pedidos", "/painel/pedidos"]]) {
      await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 150000 });
      await page.waitForTimeout(4000);
      const main = flat(await page.locator("main").first().innerText());
      const block = (number) => main.split("| #").find((part) => part.startsWith(`${number} |`)) ?? "";
      for (const order of placed) {
        const card = block(order.number);
        // A cozinha não mostra valores: confere o número; a lista de pedidos confere número e total.
        const good = where === "cozinha" ? card !== "" : card.includes(brl(order.saved));
        ok(`(${order.id}) ${where}: pedido #${order.number}${where === "pedidos" ? ` com ${brl(order.saved)}` : ""}`, good, card.slice(0, 200) || "não encontrado");
      }
    }
    for (const order of placed) ok(`(${order.id}) rastreamento: pedido #${order.number}`, order.tracking);
    await browser.close();
  }

  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1200));
  process.exit(2);
});
