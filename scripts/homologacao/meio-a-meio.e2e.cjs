/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-204: pizza meio a meio em 360 px. Só no ambiente LOCAL, com dados sintéticos.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/meio-a-meio.e2e.cjs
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
const LONG = "Portuguesa especial da casa com calabresa artesanal";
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
  const category = sql(`insert into public.categories (restaurant_id, name, display_order) values ('${STORE}', 'Pizzas grandes', 90) returning id`);
  const product = (name, price, order, available = true) =>
    sql(`insert into public.products (restaurant_id, category_id, name, price, display_order, is_available) values ('${STORE}', '${category}', '${name}', ${price}, ${order}, ${available}) returning id`);
  const calabresa = product("Calabresa", 40, 1);
  const mussarela = product("Mussarela", 45.01, 2);
  product(LONG, 50, 3);
  product("Sabor pausado", 60, 4, false);
  const borda = sql(`insert into public.addon_groups (restaurant_id, name, display_order) values ('${STORE}', 'Borda', 90) returning id`);
  sql(`insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values ('${STORE}', '${borda}', 'Catupiry', 8, 1)`);
  sql(`insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order) values ('${STORE}', '${calabresa}', '${borda}', 1)`);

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
  const noSideScroll = async (page, name) => {
    const side = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(`${name} em 360 px: sem rolagem lateral`, side <= 0, `${side}px`);
  };
  const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const text = async (page) => (await page.locator("body").innerText()).replace(/\u00a0/g, " ");

  const customer = await open();
  await go(customer, `/loja/${SLUG}/produto/${calabresa}`);
  ok("sem o lojista ligar, a vitrine não oferece dividir", (await customer.getByText(/Dividir com outro sabor/).count()) === 0);

  const owner = await open();
  await go(owner, "/cadastro?mode=login");
  await owner.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await owner.locator('input[name="password"]').fill(PASSWORD);
  await owner.locator('input[name="password"]').press("Enter");
  await owner.waitForURL(/\/painel/);
  await owner.waitForTimeout(1500);
  await go(owner, "/painel/categorias");
  const terms = owner.getByRole("button", { name: "Aceitar e continuar" });
  if (await terms.count()) {
    await owner.getByRole("checkbox").first().check();
    await terms.click();
    await owner.waitForTimeout(2500);
    await go(owner, "/painel/categorias");
  }
  const edit = async () => {
    await owner.getByPlaceholder("Buscar categoria...").fill("Pizzas grandes");
    await owner.getByRole("button", { name: "Editar", exact: true }).first().click();
    await owner.getByRole("dialog").waitFor();
  };
  await edit();
  const dialog = owner.getByRole("dialog");
  ok("painel: começa desligado", (await dialog.getByLabel("Sabores por item").inputValue()) === "");
  await dialog.getByLabel("Sabores por item").selectOption("3");
  ok("painel: nenhuma regra de preço vem escolhida", (await dialog.getByLabel("Preço do meio a meio").inputValue()) === "");
  await dialog.getByLabel("Preço do meio a meio").selectOption("average");
  await noSideScroll(owner, "painel");
  await dialog.getByLabel("Preço do meio a meio").scrollIntoViewIfNeeded();
  await shot(owner, "meio-painel");
  await dialog.getByRole("button", { name: "Salvar alterações" }).click();
  await dialog.waitFor({ state: "hidden" });
  const rule = () => sql(`select max_flavors || ':' || price_rule from public.category_half_rules where category_id = '${category}'`);
  ok("painel: a regra foi gravada", rule() === "3:average", rule());

  await go(customer, `/loja/${SLUG}/produto/${calabresa}`);
  ok("vitrine: a regra de preço aparece antes de abrir a lista", (await text(customer)).includes("O preço é a média dos sabores."));
  await customer.getByText("Dividir com outro sabor (até 3)").click();
  ok("vitrine: diz que a borda vale para a pizza inteira", (await text(customer)).includes("Os adicionais valem para a pizza inteira"));
  ok("vitrine: sabor pausado não aparece", (await customer.getByText("Sabor pausado").count()) === 0);
  await customer.getByRole("checkbox", { name: /Mussarela/ }).check();
  const button = customer.getByRole("button", { name: /Adicionar à sacola/ });
  ok("vitrine: média com centavo ímpar (40,00 e 45,01)", (await button.innerText()).replace(/\u00a0/g, " ").includes("R$ 42,51"), await button.innerText());
  await noSideScroll(customer, "vitrine com nome comprido");
  await customer.getByRole("checkbox", { name: /Mussarela/ }).scrollIntoViewIfNeeded();
  await shot(customer, "meio-vitrine");
  await button.click();
  await customer.waitForTimeout(1500);

  await go(customer, `/loja/${SLUG}/sacola`);
  ok("sacola mostra os dois sabores e o preço", (await text(customer)).includes(HALF) && (await text(customer)).includes("R$ 42,51"));
  await noSideScroll(customer, "sacola");
  await shot(customer, "meio-sacola");

  await go(customer, `/loja/${SLUG}/checkout`);
  const fill = (id, value) => customer.locator(`input[id="${id}"], input[placeholder="${id}"]`).first().fill(value);
  // loja com uma só modalidade não mostra a escolha
  const choose = async () => {
    for (const value of ["pickup", "pix"]) {
      const radio = customer.locator(`input[value="${value}"][type="radio"]`);
      if (await radio.count()) await radio.first().check({ force: true });
    }
  };
  await fill("customerName", "Cliente Meio");
  await fill("customerPhone", "11970000404");
  await choose();
  await customer.waitForTimeout(2500);
  ok("sacola e checkout mostram os dois sabores", (await text(customer)).includes(HALF));
  await noSideScroll(customer, "checkout");
  await customer.getByText("Resumo do pedido").first().evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(customer, "meio-checkout");
  const submit = customer.getByRole("button", { name: /(Finalizar|Confirmar) pedido/ });

  // o preço muda entre a tela e o envio: não grava com o valor antigo
  const orders = () => sql(`select count(*) from public.orders where restaurant_id = '${STORE}' and customer_name = 'Cliente Meio'`);
  sql(`update public.products set price = 47.01 where id = '${mussarela}'`);
  await submit.click();
  await customer.waitForTimeout(4000);
  ok("preço mudado: não grava o pedido e avisa", orders() === "0" && /total mudou/i.test(await text(customer)), `${orders()} pedidos`);
  sql(`update public.products set price = 45.01 where id = '${mussarela}'`);
  await go(customer, `/loja/${SLUG}/checkout`);
  await fill("customerName", "Cliente Meio");
  await fill("customerPhone", "11970000404");
  await choose();
  await customer.waitForTimeout(2500);
  await submit.click();
  await customer.waitForURL(/\/pedido\//, { timeout: 60000 });
  await customer.waitForTimeout(2000);
  const item = sql(`select i.product_name || ' | ' || i.unit_price || ' | ' || (i.flavor_ids = array['${mussarela}'::uuid]) from public.order_items i join public.orders o on o.id = i.order_id where o.customer_name = 'Cliente Meio'`);
  ok("pedido gravado com nome, preço do banco e sabor", item === `${HALF} | 42.51 | true`, item);
  ok("acompanhamento mostra os dois sabores", (await text(customer)).includes(HALF));
  await noSideScroll(customer, "acompanhamento");

  await go(owner, "/painel/pedidos");
  ok("painel de pedidos mostra os dois sabores", (await text(owner)).includes(HALF), (await text(owner)).slice(0, 400));
  await go(owner, "/painel/kds");
  ok("cozinha mostra os dois sabores", (await text(owner)).includes(HALF), (await text(owner)).slice(0, 400));
  await shot(owner, "meio-cozinha");

  await go(owner, "/painel/caixa");
  // com o caixa fechado os produtos ficam desabilitados
  const openCash = owner.getByRole("button", { name: "Abrir caixa" });
  if (await openCash.count()) {
    await openCash.first().click();
    const cash = owner.getByRole("dialog");
    await cash.locator("input").first().fill("100");
    await cash.getByRole("button", { name: "Abrir caixa" }).click();
    await cash.waitFor({ state: "hidden" });
    await owner.waitForTimeout(1500);
  }
  await owner.getByRole("button", { name: /Calabresa/ }).first().click();
  const picker = owner.getByRole("dialog");
  await picker.getByText("Dividir com outro sabor (até 3)").click();
  await picker.getByRole("checkbox", { name: /Mussarela/ }).check();
  const add = picker.getByRole("button", { name: /Adicionar/ });
  ok("balcão: mesmo cálculo", (await add.innerText()).replace(/\u00a0/g, " ").includes("R$ 42,51"), await add.innerText());
  await noSideScroll(owner, "balcão");
  await shot(owner, "meio-balcao");
  await add.click();
  ok("balcão: entra na venda com os dois sabores", (await text(owner)).includes(HALF));

  // sabor pausado depois de ir para a sacola
  await go(customer, `/loja/${SLUG}/produto/${calabresa}`);
  await customer.getByText("Dividir com outro sabor (até 3)").click();
  await customer.getByRole("checkbox", { name: /Mussarela/ }).check();
  await customer.getByRole("button", { name: /Adicionar à sacola/ }).click();
  await customer.waitForTimeout(1500);
  sql(`update public.products set is_available = false where id = '${mussarela}'`);
  await go(customer, `/loja/${SLUG}/checkout`);
  await customer.waitForTimeout(2500);
  ok("sabor pausado com a pizza na sacola: o checkout avisa", /indispon|esgot|acabou|não está mais/i.test(await text(customer)));
  await shot(customer, "meio-sabor-pausado");

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 4).join(" / "));
  process.exit(1);
});
