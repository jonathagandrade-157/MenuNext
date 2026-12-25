/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// Rolagem lateral nas telas do painel a 360 px, com nomes longos sintéticos. Só no ambiente LOCAL.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/painel-360.e2e.cjs
//
// Cria dados na loja sintética `lanchonete-teste`.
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

const ROUTES = [
  "", "/pedidos", "/caixa", "/kds", "/mesas", "/insights", "/relatorios", "/categorias", "/produtos", "/produtos/novo",
  "/produtos/importar", "/adicionais", "/combos", "/delivery", "/horarios", "/pagamentos", "/aparencia", "/clientes",
  "/marketing", "/avaliacoes", "/configuracoes", "/usuarios", "/plano", "/ajuda",
];

/** Nomes compridos, do tamanho que uma loja de verdade usaria, para o layout não passar só por estar vazio. */
function stress() {
  sql("delete from public.rate_limits");
  const long = "Sanduíche artesanal de costela desfiada com queijo coalho e geleia de pimenta";
  const cat = sql(`insert into public.categories (restaurant_id, name, display_order) select ${STORE}, 'Porções para compartilhar entre muitos amigos', 90 returning id`).split("\n")[0];
  const product = sql(`insert into public.products (restaurant_id, category_id, name, description, price, display_order) select ${STORE}, '${cat}', '${long}', repeat('descrição longa ', 20), 1234.5, 1 returning id`).split("\n")[0];
  const group = sql(`insert into public.addon_groups (restaurant_id, name, min_selections, max_selections, display_order) select ${STORE}, 'Molhos especiais feitos na casa todos os dias', 0, 3, 90 returning id`).split("\n")[0];
  sql(`insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) select ${STORE}, '${group}', 'Maionese verde temperada com ervas frescas da horta', 3.5, 1`);
  sql(`insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee) select ${STORE}, 'Jardim das Acácias do Parque Industrial Norte', 1234.5`);
  sql(`insert into public.coupons (restaurant_id, code, discount_type, discount_value) select ${STORE}, 'PRIMEIRACOMPRADOCLIENTE', 'percent', 10`);
  sql(`insert into public.restaurant_tables (restaurant_id, label) select ${STORE}, 'Varanda dos fundos 12'`);
  sql(`select public.create_order('lanchonete-teste', 'Maria Aparecida dos Santos Albuquerque', '11987654321', 'delivery', 'pix',
    jsonb_build_array(jsonb_build_object('product_id', '${product}', 'quantity', 9, 'observation', 'Sem cebola, sem tomate e bem passado, por favor')), 'p360-' || gen_random_uuid(),
    '01001000', 'Avenida Presidente Juscelino Kubitschek de Oliveira', '12345', 'Apartamento 1204 bloco C', 'Jardim das Acácias do Parque Industrial Norte', 'São José dos Campos', 'SP', null, null, null, null, null)`);
}

/** Elementos que passam da borda direita e não estão dentro de uma área com rolagem própria. */
function offenders() {
  const width = document.documentElement.clientWidth;
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.right <= width + 1 || rect.left >= width) continue;
    let parent = el.parentElement;
    let contained = false;
    while (parent && parent !== document.body && parent !== document.documentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX !== "visible" && parent.getBoundingClientRect().right <= width + 1) contained = true;
      parent = parent.parentElement;
    }
    if (!contained) out.push({ over: Math.round(rect.right - width), tag: el.tagName.toLowerCase(), cls: String(el.className.baseVal ?? el.className).slice(0, 90), text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40) });
  }
  return out;
}

(async () => {
  stress();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(`${BASE}/cadastro?mode=login`, { waitUntil: "networkidle", timeout: 150000 });
  await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/, { timeout: 60000 });
  await page.waitForTimeout(1500);
  if (await page.getByRole("button", { name: "Aceitar e continuar" }).count()) {
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Aceitar e continuar" }).click();
    await page.waitForTimeout(2500);
  }

  let fails = 0;
  for (const route of ROUTES) {
    await page.goto(`${BASE}/painel${route}`, { waitUntil: "load", timeout: 150000 });
    await page.waitForTimeout(2500);
    const at = new URL(page.url()).pathname;
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const list = await page.evaluate(offenders);
    // o que tem a mesma causa aparece em cadeia: mostra os que mais passam
    const bad = scroll > 0 || at !== `/painel${route}`;
    if (bad) fails += 1;
    console.log(bad ? "FALHOU" : "ok    ", `/painel${route}`, bad ? `rolagem ${scroll}px${at !== `/painel${route}` ? ` (foi para ${at})` : ""}` : list.length ? `(${list.length} elementos cortados)` : "");
    for (const o of list.sort((a, b) => b.over - a.over).slice(0, bad ? 6 : 3)) console.log(`         +${o.over}px <${o.tag} class="${o.cls}"> ${o.text}`);
    if (SHOTS && (bad || list.length)) await page.screenshot({ path: path.join(SHOTS, `painel${route.replace(/\//g, "-") || "-inicio"}.png`), fullPage: true });
  }
  await browser.close();
  console.log(`RESULTADO: ${ROUTES.length - fails}/${ROUTES.length}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message);
  process.exit(1);
});
