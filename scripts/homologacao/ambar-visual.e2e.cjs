/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// PEDIDO-UNICO (D): contraste dos textos sobre âmbar (vitrine e painel) e campos do endereço com rótulo visível e texto
// de exemplo sem corte, a 360 px e no computador. Só no ambiente LOCAL, com o app na porta 3111.
//
//   NODE_PATH=$(npm root -g) E2E_SHOTS=/tmp/x E2E_PREFIX=depois node scripts/homologacao/ambar-visual.e2e.cjs
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const BASE = process.env.E2E_BASE_URL || "http://localhost:3111";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE)) throw new Error("este ensaio só roda contra o app local");
const SHOTS = process.env.E2E_SHOTS || "";
const PREFIX = process.env.E2E_PREFIX || "visual";
const DB = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] })
  .toString()
  .match(/^DB_URL="([^"]+)"/m)[1];
if (!/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("este ensaio só roda contra o banco local");
const PASSWORD = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"))).password;

const sql = (q) => execFileSync("psql", [DB, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const STORE = "(select id from public.restaurants where slug = 'lanchonete-teste')";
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

/** Roda dentro da página: contraste de cada texto dentro de um elemento com cor âmbar. */
function measure() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const paint = (color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = (rgb) =>
    rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (element) => {
    paint("#ffffff");
    const chain = [];
    for (let node = element; node; node = node.parentElement) chain.unshift(getComputedStyle(node).backgroundColor);
    let background;
    for (const color of chain) background = paint(color);
    const text = paint(getComputedStyle(element).color);
    const [a, b] = [luminance(text), luminance(background)].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  };
  const found = new Map();
  for (const root of document.querySelectorAll('[class*="amber"]')) {
    for (const element of [root, ...root.querySelectorAll("*")]) {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const own = [...element.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").trim();
      if (own) found.set(element, own.replace(/\s+/g, " ").slice(0, 40));
    }
  }
  return [...found].map(([element, text]) => ({ text, contrast: contrast(element) }));
}

/** Roda dentro da página: campos visíveis sem rótulo à vista, ou com o texto de exemplo cortado. */
function fields() {
  const canvas = document.createElement("canvas").getContext("2d");
  return [...document.querySelectorAll("section input:not([type=radio]):not([type=checkbox]), section textarea")]
    .filter((e) => e.getBoundingClientRect().width > 0)
    .map((e) => {
      const style = getComputedStyle(e);
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = e.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const label = e.labels && [...e.labels].find((l) => l.getBoundingClientRect().height > 1 && l.innerText.trim());
      return {
        id: e.id || e.placeholder,
        labelled: Boolean(label),
        cut: e.tagName === "INPUT" && canvas.measureText(e.placeholder).width > room + 0.5,
      };
    });
}

async function open(size) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...VIEWPORTS[size], locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const go = async (to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(2000);
  };
  return { browser, page, go };
}

const seen = [];
async function check(label, size, page, { shot = true, required } = {}) {
  const texts = await page.evaluate(measure);
  for (const t of texts) seen.push(t);
  const low = texts.filter((t) => t.contrast < 4.5);
  ok(`${label} [${size}]: ${texts.length} texto(s) âmbar com 4,5:1 ou mais`, low.length === 0, low.map((t) => `"${t.text}" ${t.contrast}:1`).join("; "));
  if (required) ok(`${label} [${size}]: "${required}" foi medido`, texts.some((t) => t.text.includes(required)), JSON.stringify(texts));
  const side = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  // No painel a rolagem lateral só é anotada: não faz parte desta correção.
  if (!label.startsWith("painel")) ok(`${label} [${size}]: sem rolagem lateral`, side <= 0, `${side}px`);
  else if (side > 0) console.log("nota  ", `${label} [${size}]: rolagem lateral de ${side}px`);
  if (SHOTS && shot) await page.screenshot({ path: `${SHOTS}/${PREFIX}-${label}-${size}.png`, fullPage: true });
}

(async () => {
  sql("delete from public.rate_limits");
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  sql(
    "update public.restaurants set status = 'active', service_delivery = true, service_pickup = true, payment_pix = true, payment_cash = true, " +
      "delivery_fee = 5, minimum_order_value = 20, delivery_radius_km = null, delivery_fee_method = 'fixed' where slug = 'lanchonete-teste'",
  );
  // Combo com um produto indisponível, um pedido em preparo e uma promoção agendada: os estados âmbar.
  sql(`delete from public.combos where restaurant_id = ${STORE}`);
  sql(`insert into public.products (restaurant_id, category_id, name, price, is_available, display_order)
       select restaurant_id, category_id, 'Item Pausado', 5, false, 99 from public.products where restaurant_id = ${STORE} and name = 'X-Burger Teste'
       and not exists (select 1 from public.products p2 where p2.restaurant_id = ${STORE} and p2.name = 'Item Pausado')`);
  sql(`insert into public.combos (restaurant_id, name, price, display_order) values (${STORE}, 'Combo Teste', 30, 1)`);
  sql(`insert into public.combo_items (restaurant_id, combo_id, product_id, display_order)
       select ${STORE}, (select id from public.combos where restaurant_id = ${STORE} limit 1), id, 1 from public.products where restaurant_id = ${STORE} and name = 'Item Pausado'`);
  sql(`select public.create_order('lanchonete-teste', 'Cliente Preparo', '11977770000', 'pickup', 'cash',
       jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where restaurant_id = ${STORE} and name = 'X-Burger Teste'), 'quantity', 1)), 'ambar-' || gen_random_uuid())`);
  sql(`update public.orders set status = 'confirmed' where restaurant_id = ${STORE} and customer_name = 'Cliente Preparo' and status = 'received'`);
  sql(`update public.orders set status = 'preparing' where restaurant_id = ${STORE} and customer_name = 'Cliente Preparo' and status = 'confirmed'`);

  for (const size of ["360", "pc"]) {
    const store = await open(size);
    await store.go("/loja/lanchonete-teste");
    await check("vitrine", size, store.page, { required: "Produto indisponível" });
    // Endereço
    await store.page.getByText("X-Burger Teste", { exact: true }).first().click();
    await store.page.waitForTimeout(2000);
    await store.page.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await store.page.waitForTimeout(1500);
    await store.go("/loja/lanchonete-teste/checkout");
    const inputs = await store.page.evaluate(fields);
    const ADDRESS = ["zip", "street", "number", "complement", "neighborhood", "city", "state", "reference"];
    const address = inputs.filter((f) => ADDRESS.includes(f.id));
    ok(`endereço [${size}]: todo campo tem rótulo visível`, address.length === ADDRESS.length && address.every((f) => f.labelled), address.filter((f) => !f.labelled).map((f) => f.id).join(", ") || `${address.length} campos`);
    ok(`endereço [${size}]: nenhum texto de exemplo cortado`, inputs.every((f) => !f.cut), inputs.filter((f) => f.cut).map((f) => f.id).join(", "));
    await check("endereco", size, store.page);
    sql("update public.restaurants set status = 'paused' where slug = 'lanchonete-teste'");
    await store.go("/loja/lanchonete-teste");
    await check("pausada", size, store.page, { required: "Pausada" });
    sql("update public.restaurants set status = 'active' where slug = 'lanchonete-teste'");
    await store.browser.close();

    sql("delete from public.rate_limits");
    const panel = await open(size);
    await panel.go("/cadastro?mode=login");
    await panel.page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
    await panel.page.locator('input[name="password"]').fill(PASSWORD);
    await panel.page.locator('input[name="password"]').press("Enter");
    await panel.page.waitForURL(/\/painel/, { timeout: 60000 });
    await panel.page.waitForTimeout(2000);
    if (await panel.page.getByRole("button", { name: "Aceitar e continuar" }).count()) {
      await panel.page.getByRole("checkbox").check();
      await panel.page.getByRole("button", { name: "Aceitar e continuar" }).click();
      await panel.page.waitForTimeout(3000);
    }
    for (const screen of ["", "/pedidos", "/plano", "/horarios", "/mesas", "/usuarios", "/clientes", "/caixa", "/marketing", "/aparencia", "/pagamentos", "/produtos"]) {
      await panel.go(`/painel${screen}`);
      ok(`painel${screen} [${size}]: a tela abriu`, !/Atualizamos nossos termos/.test(await panel.page.locator("body").innerText()), panel.page.url());
      const required = { "": "Faltam algumas", "/plano": "cobrança de assinaturas" }[screen];
      await check(`painel${screen.replace("/", "-")}`, size, panel.page, { shot: screen === "/pedidos" || screen === "/plano", required });
    }
    await panel.browser.close();
  }
  sql(`delete from public.combos where restaurant_id = ${STORE}`);
  const low = [...new Set(seen.filter((t) => t.contrast < 4.5).map((t) => `${t.text} ${t.contrast}`))];
  console.log(`textos medidos: ${seen.length}; abaixo de 4,5:1: ${low.length}; menor: ${Math.min(...seen.map((t) => t.contrast))}`);
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1500));
  process.exit(2);
});
