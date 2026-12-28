/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// Primeiros 10 minutos do lojista a 360 px: cadastro → loja → primeiro produto com foto → link → pedido de teste →
// Pedidos, com checagens de acessibilidade em cada tela. Só no ambiente LOCAL.
//
//   (stack local com as migrations e pendentes; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/primeiros-passos.e2e.cjs
//
// Cria um lojista e uma loja sintéticos a cada execução.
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
const sql = (q) => execFileSync("psql", [DB, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

const run = Date.now().toString().slice(-9);
const slug = `primeiros-${run}`;
const STORE = `(select id from public.restaurants where slug = '${slug}')`;

function cpf(seed) {
  const digits = seed.split("").map(Number);
  for (const size of [9, 10]) {
    const sum = digits.slice(0, size).reduce((acc, d, i) => acc + d * (size + 1 - i), 0);
    digits[size] = ((sum * 10) % 11) % 10;
  }
  return digits.join("");
}

let passed = 0;
const failures = [];
function check(name, ok) {
  if (ok) passed += 1;
  else failures.push(name);
  console.log(`${ok ? "OK    " : "FALHOU"} ${name}`);
}

/** Campo sem rótulo, botão ou link sem nome, falta de título principal e rolagem lateral. */
async function accessible(page, screen) {
  const found = await page.evaluate(() => {
    const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const problems = [];
    for (const el of document.querySelectorAll("input,select,textarea")) {
      if (el.type === "hidden" || !visible(el)) continue;
      if (!el.labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) problems.push(`campo sem rótulo: ${el.name || el.type}`);
    }
    for (const el of document.querySelectorAll("button,a[href]")) {
      if (!visible(el)) continue;
      const name = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || el.querySelector("img[alt]:not([alt=''])")?.alt || "").trim();
      if (!name) problems.push(`sem nome: ${el.tagName.toLowerCase()} ${String(el.className).slice(0, 60)}`);
    }
    if (!document.querySelector("h1")) problems.push("sem título principal");
    if (document.documentElement.scrollWidth > innerWidth) problems.push("rolagem lateral");
    return problems;
  });
  check(`acessibilidade — ${screen}${found.length ? `: ${found.join("; ")}` : ""}`, found.length === 0);
}

(async () => {
  sql("delete from public.rate_limits");
  const browser = await chromium.launch();
  // bypassCSP só para a foto: a política exige https no armazenamento e o local é http.
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo", bypassCSP: true });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const field = (name) => page.locator(`[name="${name}"]`).first();
  const button = (name) => page.getByRole("button", { name }).first();
  const text = (value) => page.getByText(value).first();
  const shown = (locator) => locator.waitFor({ state: "visible", timeout: 8000 }).then(() => true, () => false);
  const go = (url) => page.goto(BASE + url, { waitUntil: "networkidle", timeout: 150000 });
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  const step = (n) => page.waitForURL(new RegExp(`passo-${n}`), { timeout: 30000 });

  await go("/cadastro");
  await accessible(page, "cadastro");
  await field("storeName").fill(`Primeiros ${run}`);
  await field("name").fill("Pessoa Teste");
  await field("email").fill(`primeiros-${run}@homologacao.invalid`);
  await field("phone").fill("11999990000");
  await field("document").fill(cpf(run));
  await field("password").fill(`Ensaio-${run}-local`);
  await field("confirmPassword").fill(`Ensaio-${run}-local`);
  await field("terms").check();
  await button("Começar 30 dias grátis").click();

  await step(1);
  await accessible(page, "passo 1");
  await field("slug").fill(slug);
  await button("Salvar e continuar").click();

  await step(2);
  await accessible(page, "passo 2");
  check("o endereço é apresentado também como o local de retirada", await shown(text(/cliente vê para retirar/)));
  await shot("passo-2");
  await button("Pular por enquanto").click();

  await step(3);
  await accessible(page, "passo 3");
  await field("service_pickup").check();
  await button("Salvar e continuar").click();

  const counter = (value) => shown(page.getByText(value, { exact: true }));
  const back = () => page.getByRole("link", { name: /Voltar/ }).click();
  await step(5);
  check("só retirada: vai direto aos horários, na etapa 4 de 6", await counter("Etapa 4 de 6"));
  await back();
  await step(3);
  check("voltar cai no atendimento, ainda sem o passo de entrega", await counter("Etapa 3 de 6"));
  // ligar a entrega leva a configurar taxa e raio
  await field("service_delivery").check();
  await button("Salvar e continuar").click();
  await step(4);
  check("com entrega: passo de taxa e raio, etapa 4 de 7", await counter("Etapa 4 de 7"));
  check("e pede taxa e raio", (await shown(field("delivery_fee"))) && (await shown(field("delivery_radius_km"))));
  await accessible(page, "passo 4");
  await back();
  await step(3);
  await field("service_delivery").uncheck();
  await button("Salvar e continuar").click();
  await step(5);
  await go("/onboarding/passo-4");
  check("endereço do passo de entrega, sem entrega, leva aos horários", /passo-5/.test(page.url()));

  await field("is_open_0").check();
  await button(/em todos os dias/).click();
  await accessible(page, "passo 5");
  await button("Salvar e continuar").click();

  await step(6);
  await accessible(page, "passo 6");
  await field("payment_cash").check();
  await button("Salvar e continuar").click();

  await step(7);
  await accessible(page, "passo 7");
  const png = await require(path.join(ROOT, "node_modules/sharp"))({ create: { width: 600, height: 600, channels: 3, background: "#c2410c" } }).png().toBuffer();
  await field("image").setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png });
  await field("name").fill("X-Salada");
  await field("price").fill("25,00");
  await field("newCategoryName").fill("Lanches");
  await button("Cadastrar produto").click();
  await page.waitForURL(/loja-pronta/, { timeout: 60000 });
  check("o produto ficou com foto", sql(`select count(*) from public.product_images i join public.products p on p.id = i.product_id where p.restaurant_id = ${STORE}`) === "1");

  check("só retirada: sem pendência de entrega", !(await text("Taxa e raio de entrega").isVisible()));
  check("e a contagem não inclui o passo que não existe", await shown(text("5 de 6 etapas configuradas")));
  // Ligou a entrega depois, sem taxa nem raio: continua sendo levado a configurar.
  sql(`update public.restaurants set service_delivery = true where slug = '${slug}'`);
  await go("/onboarding/loja-pronta");
  check("entrega ligada depois: pendência de taxa e raio", await shown(page.getByRole("link", { name: /Taxa e raio de entrega/ })));
  await go("/painel");
  check("e o painel ainda pede para configurar a entrega", await shown(page.getByRole("link", { name: /Configurar entrega/ })));
  sql(`update public.restaurants set service_delivery = false where slug = '${slug}'`);

  // Fora do horário: janela de uma hora que começa daqui a duas, no fuso da loja.
  sql(`update public.business_hours set opens_at = (now() at time zone 'America/Sao_Paulo')::time + interval '2 hours',
         closes_at = (now() at time zone 'America/Sao_Paulo')::time + interval '3 hours' where restaurant_id = ${STORE}`);
  // um período que atravessa a meia-noite vale no dia seguinte; a janela acima nunca contém o horário atual
  await go("/onboarding/loja-pronta");
  await shot("pronta-fechada");
  check("loja pronta não diz aberta fora do horário", await shown(text("Fechada agora")));
  check("loja pronta leva a ajustar o horário", await shown(page.getByRole("link", { name: /Ajustar horários/ })));
  await go("/painel");
  await shot("painel-fechado");
  check("painel: o topo diz que a loja está fechada", await shown(text("Loja Fechada")));
  check("painel: não diz que está recebendo pedidos", !(await shown(text("Recebendo pedidos normalmente"))));
  check("painel: explica o motivo e leva aos horários", await shown(page.getByRole("link", { name: /Ajustar horários/ })));

  // Com agendamento ligado, fora do horário o cliente não pede na hora, mas agenda: o texto tem de dizer isso.
  check("sem agendamento, diz que não consegue pedir", await shown(text(/mas não consegue pedir/)));
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, min_notice_minutes, kitchen_lead_minutes) select id, true, 30, 0 from public.restaurants where slug = '${slug}'`);
  await go("/painel");
  check("painel: com agendamento, diz que só consegue agendar", await shown(text(/só consegue agendar/)));
  check("e não diz que não consegue pedir", !(await text(/mas não consegue pedir/).isVisible()));
  await go("/onboarding/loja-pronta");
  check("loja pronta: com agendamento, diz que só consegue agendar", await shown(text(/só consegue agendar/)));
  await go("/painel/configuracoes");
  check("configurações: com agendamento, diz que só consegue agendar", await shown(text(/só consegue agendar/)));
  await go(`/loja/${slug}`);
  check("e a vitrine oferece mesmo o agendamento", await shown(page.locator('a[href$="/agendar"]')));
  sql(`delete from public.scheduling_settings where restaurant_id = ${STORE}`);

  // Aberta o dia todo: segue o pedido de teste.
  sql(`update public.business_hours set opens_at = '00:00', closes_at = '00:00' where restaurant_id = ${STORE}`);
  await go("/onboarding/loja-pronta");
  await accessible(page, "loja pronta");
  await shot("pronta-aberta");
  check("loja pronta diz aberta dentro do horário", await shown(text("Loja aberta")));
  check("loja pronta explica o pedido de teste", await shown(page.getByRole("heading", { name: "Faça um pedido de teste" })));
  check("e leva para Pedidos", (await page.getByRole("link", { name: "Abrir Pedidos" }).getAttribute("href", { timeout: 3000 }).catch(() => null)) === "/painel/pedidos");

  await go(`/loja/${slug}`);
  await accessible(page, "vitrine");
  await page.locator('a[href*="/produto/"]').first().click();
  await page.waitForURL(/produto/);
  await button(/Adicionar à sacola/).click();
  await page.waitForTimeout(1000);
  await go(`/loja/${slug}/sacola`);
  await accessible(page, "sacola");
  await button(/Ir para o checkout/).click();
  await page.waitForURL(/checkout/);
  await page.getByLabel("Nome").first().fill("Cliente Teste");
  await page.getByLabel(/WhatsApp/).first().fill("11999990001");
  await button("Dinheiro").click();
  await accessible(page, "checkout");
  await button(/Finalizar pedido/).click();
  await page.waitForURL(/\/pedido\//, { timeout: 30000 });
  check("o pedido de teste foi recebido", await shown(text("Pedido recebido com sucesso!")));

  await go("/painel/pedidos");
  check("o pedido aparece em Pedidos", await shown(text("Cliente Teste")));
  check("o topo do painel diz aberta dentro do horário", await shown(text("Loja Aberta")));

  await browser.close();
  console.log(failures.length ? `FALHOU (${failures.length}) de ${passed + failures.length}` : `OK ${passed} verificações`);
  process.exit(failures.length ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 3).join(" | "));
  process.exit(1);
});
