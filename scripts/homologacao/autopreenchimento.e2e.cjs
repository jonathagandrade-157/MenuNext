/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// PEDIDO-UNICO: preenchimento automático do celular no checkout. Usa o autofill do próprio Chromium (protocolo de
// depuração), com o ViaCEP simulado. No totem, aparelho compartilhado, nada é sugerido. Só no ambiente LOCAL.
//
//   NODE_PATH=$(npm root -g) node scripts/homologacao/autopreenchimento.e2e.cjs
const path = require("path");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const BASE = process.env.E2E_BASE_URL || "http://localhost:3111";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE)) throw new Error("este ensaio só roda contra o app local");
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

const EXPECTED = {
  customerName: "name", customerPhone: "tel", zip: "postal-code", street: "address-line1", number: "off",
  complement: "address-line2", neighborhood: "address-level3", city: "address-level2", state: "address-level1", reference: "off",
};
const PROFILE = [
  { name: "NAME_FULL", value: "Pessoa Sintetica" },
  { name: "PHONE_HOME_WHOLE_NUMBER", value: "+5511912345678" }, // como o aparelho costuma guardar
  { name: "ADDRESS_HOME_ZIP", value: "01001000" },
  { name: "ADDRESS_HOME_LINE1", value: "Rua do Celular" },
  { name: "ADDRESS_HOME_LINE2", value: "Sala 2" },
  // Com campo de número separado, o Chromium só preenche a rua se o endereço salvo tiver o nome dela à parte.
  { name: "ADDRESS_HOME_STREET_NAME", value: "Rua do Celular" },
  { name: "ADDRESS_HOME_HOUSE_NUMBER", value: "77" },
  { name: "ADDRESS_HOME_DEPENDENT_LOCALITY", value: "Bairro do Celular" },
  { name: "ADDRESS_HOME_CITY", value: "Sao Paulo" },
  { name: "ADDRESS_HOME_STATE", value: "SP" },
  { name: "ADDRESS_HOME_COUNTRY", value: "BR" },
];

(async () => {
  sql("delete from public.rate_limits");
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  sql(
    "update public.restaurants set status = 'active', service_delivery = true, service_pickup = true, payment_pix = true, delivery_fee = 5, " +
      "minimum_order_value = 20, delivery_radius_km = null, delivery_fee_method = 'fixed' where slug = 'lanchonete-teste'",
  );
  const kiosk = sql(`insert into public.restaurant_tables (restaurant_id, label, is_kiosk) values (${STORE}, 'AP' || floor(random() * 100000)::int, true) returning code`).split("\n")[0];
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values (${STORE}, true, 30, 20, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 20`);

  // Chromium completo: o modo headless reduzido não tem o domínio Autofill.
  const browser = await chromium.launch({ channel: "chromium" });
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: "pt-BR" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  // CEP geral de cidade: o ViaCEP devolve só cidade e UF.
  let lookups = 0;
  await context.route(/^https:\/\/viacep\.com\.br\//, (r) => {
    lookups += 1;
    return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ logradouro: "", bairro: "", localidade: "Sao Paulo", uf: "SP" }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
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
  const attributes = (ids) => page.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id)?.getAttribute("autocomplete") ?? null])), ids);

  await add();
  await go("/checkout");
  const got = await attributes(Object.keys(EXPECTED));
  ok("entrega: cada campo declara o que o celular pode preencher", Object.entries(EXPECTED).every(([id, value]) => got[id] === value), JSON.stringify(got));

  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#zip" });
  const { node } = await cdp.send("DOM.describeNode", { nodeId });
  await page.locator("#zip").click();
  await cdp.send("Autofill.trigger", { fieldId: node.backendNodeId, address: { fields: PROFILE } });
  await page.waitForTimeout(3000);
  const values = await page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, document.getElementById(id)?.value])), Object.keys(EXPECTED));
  ok("autofill: preenche CEP, nome e telefone", values.zip === "01001-000" && values.customerName === "Pessoa Sintetica" && values.customerPhone !== "", JSON.stringify(values));
  ok("autofill: telefone guardado com +55 fica só com DDD e número", values.customerPhone === "11912345678", values.customerPhone);
  ok("autofill: o CEP preenchido dispara a busca do endereço", lookups >= 1 && /Endereço encontrado/.test(await page.locator("body").innerText()), `${lookups} busca(s)`);
  ok("autofill: busca sem rua e sem bairro não apaga o que o celular preencheu", values.street === "Rua do Celular" && values.neighborhood === "Bairro do Celular", JSON.stringify(values));
  ok("autofill: a referência fica para a pessoa", values.reference === "", JSON.stringify(values));
  // O Chromium ignora autocomplete="off" em endereço: o número salvo no aparelho pode vir junto.
  console.log("nota  ", `autofill: o navegador preencheu o número com "${values.number}"`);

  // o pedido preenchido pelo aparelho vai até o fim
  const orders = () => Number(sql(`select count(*) from public.orders where restaurant_id = ${STORE} and customer_name = 'Pessoa Sintetica' and customer_phone = '11912345678'`));
  const ordersBefore = orders();
  if (!values.number) await page.locator("#number").fill("10");
  await page.getByRole("button", { name: /(Finalizar|Confirmar) pedido/ }).click();
  await page.waitForTimeout(6000);
  ok("autofill: o pedido é enviado", orders() === ordersBefore + 1 && /\/pedido\//.test(page.url()), `${orders() - ordersBefore} pedido(s): ${(await page.locator("body").innerText()).slice(-200)}`);

  await add(); // o pedido enviado esvaziou a sacola
  await go("/agendar");
  const scheduled = await attributes(["scheduleName", "schedulePhone"]);
  ok("agendado: nome e telefone", scheduled.scheduleName === "name" && scheduled.schedulePhone === "tel", JSON.stringify(scheduled));

  await go(`/totem/${kiosk}`);
  await page.getByRole("button", { name: "Ligar o totem" }).click();
  await page.waitForURL(/\/loja\/lanchonete-teste$/);
  await page.waitForTimeout(2000);
  await add();
  await go("/checkout");
  const suggested = await page.evaluate(() => [...document.querySelectorAll("input, textarea")].filter((e) => e.type !== "hidden" && e.getBoundingClientRect().width > 0 && e.id === "tableName").map((e) => `${e.id}:${e.getAttribute("autocomplete")}`));
  ok("totem: nada de sugerir dados de outro cliente", suggested.length === 1 && suggested[0] === "tableName:off" && (await page.locator('input[autocomplete="name"], input[autocomplete="tel"]').count()) === 0, JSON.stringify(suggested));

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1500));
  process.exit(2);
});
