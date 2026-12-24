/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// TOTAL-CHECKOUT-2 (D): contraste dos avisos, texto dentro dos botões, rolagem lateral e alvos de toque nas telas de
// envio do pedido, a 360 px e no computador. Só no ambiente LOCAL, com o app na porta 3111.
//
//   NODE_PATH=$(npm root -g) E2E_SHOTS=/tmp/x E2E_PREFIX=depois node scripts/homologacao/checkout-visual.e2e.cjs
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

/** Roda dentro da página. */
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
  const visible = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const name = (element) => (element.getAttribute("aria-label") || element.innerText || element.id || element.tagName).trim().replace(/\s+/g, " ").slice(0, 40);

  const notices = [...document.querySelectorAll('[class*="bg-amber"]')]
    .filter((e) => visible(e) && e.innerText.trim())
    .map((e) => ({ text: e.innerText.trim().slice(0, 50), contrast: contrast(e) }));
  const overflowing = [...document.querySelectorAll("button, label")]
    .filter(visible)
    .filter((e) => {
      const box = e.getBoundingClientRect();
      // Só o texto: o rádio invisível dentro do rótulo não conta.
      const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((r) => r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5))) return true;
      }
      return false;
    })
    .map(name);
  // Caixa de seleção e opção contam pelo rótulo; link no meio de uma frase fica de fora.
  const small = [...document.querySelectorAll("button, a[href], input, select, textarea, label")]
    .filter((e) => !(e.tagName === "LABEL" && !e.querySelector("input[type=radio], input[type=checkbox]")))
    .filter((e) => !(e.tagName === "INPUT" && ["radio", "checkbox", "hidden"].includes(e.type)))
    .filter((e) => !(e.tagName === "A" && e.closest("p")))
    .filter(visible)
    .map((e) => ({ name: name(e), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }))
    .filter((t) => t.w < 44 || t.h < 44)
    .map((t) => `${t.name} (${t.w}x${t.h})`);
  return { notices, overflowing, small, sideScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}

async function screen(label, size, prepare) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...VIEWPORTS[size], locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const go = async (to) => {
    await page.goto(`${BASE}/loja/lanchonete-teste${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1500);
  };
  const add = async () => {
    await go("");
    await page.getByText("X-Burger Teste", { exact: true }).first().click();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await page.waitForTimeout(1500);
  };
  await prepare({ page, go, add });
  await page.waitForTimeout(2500);
  const result = await page.evaluate(measure);
  const where = `${label} [${size}]`;
  ok(`${where}: sem rolagem lateral`, result.sideScroll <= 0, `${result.sideScroll}px`);
  ok(`${where}: texto dentro dos botões`, result.overflowing.length === 0, result.overflowing.join("; "));
  ok(`${where}: alvos de toque de 44 px ou mais`, result.small.length === 0, result.small.join("; "));
  for (const notice of result.notices) ok(`${where}: contraste ${notice.contrast}:1 em "${notice.text}"`, notice.contrast >= 4.5, "abaixo de 4,5:1");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${PREFIX}-${label}-${size}.png`, fullPage: true });
  await browser.close();
  return result;
}

(async () => {
  sql("delete from public.rate_limits");
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  sql(`insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee, minimum_order_value) select ${STORE}, 'Bairro Minimo', 8, 40`);
  sql(
    "update public.restaurants set service_delivery = true, service_pickup = true, payment_pix = true, payment_cash = true, payment_card = true, " +
      "delivery_fee = 5, minimum_order_value = 20, delivery_radius_km = null, delivery_fee_method = 'fixed' where slug = 'lanchonete-teste'",
  );
  const table = sql(`insert into public.restaurant_tables (restaurant_id, label) values (${STORE}, 'V' || floor(random() * 100000)::int) returning code`).split("\n")[0];
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values (${STORE}, true, 30, 20, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 20`);

  for (const size of ["360", "pc"]) {
    const checkout = await screen("checkout", size, async ({ page, go, add }) => {
      await add();
      await go("/checkout");
      await page.locator("#neighborhood, input[placeholder='Bairro']").first().fill("Bairro Minimo");
    });
    ok(`checkout [${size}]: o aviso de pedido mínimo foi medido`, checkout.notices.some((n) => /Pedido mínimo/.test(n.text)), JSON.stringify(checkout.notices));
    await screen("retirada", size, async ({ page, go, add }) => {
      await add();
      await go("/checkout");
      await page.locator("fieldset label").filter({ hasText: "Retirar no local" }).click();
    });
    await screen("agendar", size, async ({ go, add }) => {
      await add();
      await go("/agendar");
    });
    await screen("mesa", size, async ({ page, go, add }) => {
      await go(`/mesa/${table}`);
      await page.waitForTimeout(2000);
      await add();
      await go("/checkout");
    });
    sql("update public.restaurants set payment_pix = false, payment_cash = false, payment_card = false where slug = 'lanchonete-teste'");
    await screen("sem-pagamento", size, async ({ go, add }) => {
      await add();
      await go("/checkout");
    });
    sql("update public.restaurants set payment_pix = true, payment_cash = true, payment_card = true where slug = 'lanchonete-teste'");
    sql("delete from public.rate_limits");
  }

  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1200));
  process.exit(2);
});
