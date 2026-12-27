// Janela de publicação (JON-131): fluxos vitais com app e banco de versões diferentes. Só no ambiente LOCAL.
//
//   APAGA o banco local. Precisa dos dois apps já compilados (`npm run build` aqui e numa cópia da main) com as
//   variáveis do Supabase local no ambiente, e do Playwright global.
//   NODE_PATH=$(npm root -g) node scripts/homologacao/ensaio-integracao/versoes.mjs --confirm-reset --main-dir <cópia da main> [--so app:banco,...]
//
// Bancos: main (só as migrations da main), janela (tudo menos as que só podem entrar depois do app novo), final,
// e janela+<rótulo> (janela com só uma delas, para saber qual quebra o quê): 090000, 095000, 20270104, 20270105, 20270108.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const MAIN_DIR = arg("--main-dir");
if (!process.argv.includes("--confirm-reset") || !MAIN_DIR) {
  console.error("uso: versoes.mjs --confirm-reset --main-dir <cópia da main compilada> (apaga o banco LOCAL)");
  process.exit(1);
}
const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "1" };
const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] });
const valor = (nome) => new RegExp(`^${nome}="(.*)"$`, "m").exec(status)?.[1];
const DB = valor("DB_URL");
if (!DB || !["127.0.0.1", "localhost"].includes(new URL(DB).hostname)) throw new Error("só roda no Supabase local");
Object.assign(env, { NEXT_PUBLIC_SUPABASE_URL: valor("API_URL"), NEXT_PUBLIC_SUPABASE_ANON_KEY: valor("ANON_KEY"), SUPABASE_SERVICE_ROLE_KEY: valor("SERVICE_ROLE_KEY") });
const PORTA = 3111;
const BASE = `http://localhost:${PORTA}`;

const sql = (q) => execFileSync("psql", [DB, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const aplicar = (file) => execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", file], { stdio: ["ignore", "ignore", "pipe"] });
const homolog = (...args) => {
  const r = spawnSync("node", [path.join(ROOT, "scripts/homologacao/local-supabase.mjs"), ...args], { cwd: ROOT, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`local-supabase ${args[0]}: ${(r.stderr || r.stdout).split("\n").filter((l) => /ERROR|Error/.test(l))[0] ?? "falhou"}`);
};
const DEPOIS_DO_APP = [
  "20261212090000_revoke_public_checkout_rpcs.sql",
  "20261212095000_drop_advance_order_status_v1.sql",
  "20270104000000_billing_webhook_server_only.sql",
  "20270105000000_images_server_upload.sql",
  "20270108000000_restaurants_select_owner.sql",
];
/** Rótulo de uma pendente sozinha: a hora quando há, senão a data. */
const rotulo = (f) => (f.slice(8, 14) === "000000" ? f.slice(0, 8) : f.slice(8, 14));

function prepararBanco(banco) {
  if (banco === "main" || banco === "main+primeiro") {
    execFileSync("supabase", ["db", "reset", "--local"], { cwd: MAIN_DIR, env, stdio: "ignore" });
    // só a pendente que o roteiro aplica antes das demais (migrar-pilha.sh primeiro)
    if (banco === "main+primeiro") aplicar(path.join(ROOT, "supabase/pending/20270103000000_profiles_server_insert.sql"));
  } else {
    homolog("reset", "--confirm-reset");
    const dir = path.join(ROOT, "supabase/pending");
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (banco === "final" || !DEPOIS_DO_APP.includes(f) || banco === `janela+${rotulo(f)}`) aplicar(path.join(dir, f));
    }
  }
  homolog("users");
  homolog("seed");
  sql(`update public.restaurants set payment_pix = true, service_pickup = true where slug = 'lanchonete-teste';
       delete from public.business_hours where restaurant_id = (select id from public.restaurants where slug = 'lanchonete-teste');
       insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) select r.id, d, '00:00', '00:00', 1 from public.restaurants r, generate_series(0, 6) d where r.slug = 'lanchonete-teste';
       notify pgrst, 'reload schema';`);
}

async function subirApp(app) {
  const cwd = app === "main" ? MAIN_DIR : ROOT;
  if ((await fetch(BASE).catch(() => null)) !== null) throw new Error(`porta ${PORTA} ocupada`);
  const server = spawn("npx", ["next", "start", "-p", String(PORTA)], { cwd, env, detached: true, stdio: "ignore" });
  for (let i = 0; i < 60; i += 1) {
    if ((await fetch(BASE).catch(() => null)) !== null) return () => process.kill(-server.pid);
    await new Promise((r) => setTimeout(r, 500));
  }
  process.kill(-server.pid);
  throw new Error("o app não subiu");
}

// ---------------------------------------------------------------- fluxos
const STORE = "(select id from public.restaurants where slug = 'lanchonete-teste')";
const contar = (where) => Number(sql(`select count(*) from public.orders where restaurant_id = ${STORE} and ${where}`));

async function fluxos() {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const resultado = {};
  const senha = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"), "utf8")).password;
  const nova = async (celular) => {
    const context = await browser.newContext({ viewport: celular ? { width: 360, height: 780 } : { width: 1280, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    await context.route(/^https:\/\/[^/]*(posthog|sentry|viacep)/, (r) => r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    return page;
  };
  const go = async (page, to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1200);
  };
  const texto = async (page) => (await page.locator("body").innerText()).replace(/\u00a0/g, " ").replace(/\s*\n\s*/g, " | ");
  let tela = null;
  const fluxo = async (nome, fn) => {
    sql("delete from public.rate_limits");
    tela = null;
    try {
      await fn();
      resultado[nome] = "ok";
    } catch (error) {
      const avisos = tela ? await tela.locator('[role="alert"], [class*="danger"]').allInnerTexts().catch(() => []) : [];
      const visivel = tela ? `${avisos.join(" / ").replace(/\s+/g, " ").slice(0, 160)} … ${(await texto(tela).catch(() => "")).slice(-220)}` : "";
      resultado[nome] = `FALHOU: ${String(error.message).split("\n")[0].slice(0, 100)}${visivel ? ` | tela: ${visivel}` : ""}`;
    }
  };
  const exigir = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  await fluxo("cardápio", async () => {
    tela = await nova(true);
    await go(tela, "/loja/lanchonete-teste");
    const t = await texto(tela);
    exigir(t.includes("X-Burger Teste") && t.includes("25,00"), "o produto não aparece");
  });

  // Entrega: é o que a tela do cliente da main oferece. Chega ao checkout pela sacola, como o cliente.
  await fluxo("pedido do cliente (entrega)", async () => {
    tela = await nova(true);
    await go(tela, "/loja/lanchonete-teste");
    await tela.getByText("X-Burger Teste", { exact: true }).first().click();
    await tela.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await tela.waitForTimeout(1500);
    await go(tela, "/loja/lanchonete-teste/sacola");
    await tela.getByRole("button", { name: /Ir para o checkout/ }).click();
    await tela.waitForURL(/\/checkout/);
    const campo = (id, rotulo) => tela.locator(`input[id="${id}"], input[placeholder="${rotulo}"]`).first();
    await tela.locator("#customerName").fill("Cliente Versões");
    await tela.locator("#customerPhone").fill("11955550000");
    await campo("zip", "CEP").fill("01310-100");
    await tela.waitForTimeout(1500);
    await campo("street", "Rua").fill("Rua Sintética");
    await campo("number", "Número").fill("10");
    await campo("neighborhood", "Bairro").fill("Centro");
    await campo("city", "Cidade").fill("São Paulo");
    const uf = campo("state", "UF");
    if (await uf.count()) await uf.fill("SP");
    const pix = tela.getByText("Pix", { exact: true }).first();
    if (await pix.count()) await pix.click();
    await tela.waitForTimeout(2500);
    await tela.getByRole("button", { name: /(Finalizar|Confirmar) pedido/ }).click();
    await tela.waitForURL(/\/pedido\//, { timeout: 30000 });
    exigir(contar("customer_name = 'Cliente Versões'") === 1, "o pedido não foi gravado uma única vez");
  });

  const dono = await nova(false);
  await fluxo("login", async () => {
    tela = dono;
    await go(dono, "/cadastro?mode=login");
    await dono.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
    await dono.locator('input[name="password"]').fill(senha);
    await dono.locator('input[name="password"]').press("Enter");
    await dono.waitForURL(/\/painel/, { timeout: 30000 });
  });

  await fluxo("painel: ver e avançar pedido", async () => {
    tela = dono;
    await go(dono, "/painel/pedidos");
    const termos = dono.getByRole("button", { name: "Aceitar e continuar" });
    if (await termos.count()) {
      await dono.getByRole("checkbox").first().check();
      await termos.click();
      await dono.waitForTimeout(2500);
      await go(dono, "/painel/pedidos");
    }
    // o painel é conferido mesmo que o pedido pela tela tenha falhado: há sempre um pedido recebido gravado direto
    sql(`select public.create_order('lanchonete-teste', 'Pedido Semente', '11955550001', 'pickup', 'pix', jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 1, 'addon_ids', '[]'::jsonb)), 'versoes-semente') from public.products p where p.restaurant_id = ${STORE} and p.name = 'X-Burger Teste'`);
    await go(dono, "/painel/pedidos");
    const antes = contar("status = 'received'");
    exigir(antes > 0, "não há pedido recebido");
    await dono.getByRole("button", { name: /Confirmar pedido|Aceitar/ }).first().click();
    await dono.waitForTimeout(4000);
    exigir(contar("status = 'received'") === antes - 1, "o status não avançou");
  });

  await fluxo("balcão: abrir caixa e vender", async () => {
    tela = dono;
    await go(dono, "/painel/caixa");
    const abrir = dono.getByRole("button", { name: "Abrir caixa" });
    if (await abrir.count()) {
      await abrir.first().click();
      const caixa = dono.getByRole("dialog");
      await caixa.locator("input").first().fill("100");
      await caixa.getByRole("button", { name: "Abrir caixa" }).click();
      await caixa.waitFor({ state: "hidden" });
      await dono.waitForTimeout(1500);
    }
    const antes = contar("fulfillment_type = 'counter'");
    await dono.getByRole("button", { name: /X-Burger Teste/ }).first().click();
    await dono.getByRole("dialog").getByRole("button", { name: /Adicionar ·/ }).click();
    await dono.waitForTimeout(1500);
    await dono.getByRole("button", { name: /Dinheiro/ }).first().click();
    await dono.getByRole("button", { name: /Finalizar venda/ }).click();
    await dono.waitForTimeout(4000);
    exigir(contar("fulfillment_type = 'counter'") === antes + 1, "a venda não foi gravada");
  });

  await fluxo("equipe: abrir o painel", async () => {
    tela = await nova(false);
    // STAFF_B é da equipe da loja de teste (semente da homologação)
    await go(tela, "/cadastro?mode=login");
    await tela.locator('input[name="email"]').fill("staff-b@homologacao.invalid");
    await tela.locator('input[name="password"]').fill(senha);
    await tela.locator('input[name="password"]').press("Enter");
    await tela.waitForURL(/\/(painel|onboarding)/, { timeout: 30000 });
    exigir(!tela.url().includes("/onboarding"), "a equipe caiu na criação de loja");
    const termos = tela.getByRole("button", { name: "Aceitar e continuar" });
    await go(tela, "/painel/pedidos");
    if (await termos.count()) {
      await tela.getByRole("checkbox").first().check();
      await termos.click();
      await tela.waitForTimeout(2500);
      await go(tela, "/painel/pedidos");
    }
    exigir(tela.url().includes("/painel/pedidos"), "o painel da equipe não abriu");
  });

  await fluxo("cadastro de loja nova", async () => {
    tela = await nova(false);
    const email = "nova-versoes@homologacao.invalid";
    await go(tela, "/cadastro");
    await tela.locator('input[name="name"]').fill("Pessoa Nova");
    await tela.locator('input[name="storeName"]').fill("Loja Versoes");
    await tela.locator('input[name="email"]').fill(email);
    await tela.locator('input[name="phone"]').fill("11999990088");
    await tela.locator('input[name="document"]').fill("71428793860");
    await tela.locator('input[name="password"]').fill(senha);
    await tela.locator('input[name="confirmPassword"]').fill(senha);
    await tela.locator('input[name="terms"]').check();
    await tela.locator('input[name="password"]').press("Enter");
    await tela.waitForURL(/\/onboarding\/passo-1/, { timeout: 40000 });
    await tela.waitForTimeout(2000);
    await tela.locator('input[name="name"]').press("Enter");
    await tela.waitForURL(/\/onboarding\/passo-2/, { timeout: 30000 });
    exigir(sql(`select count(*) from public.restaurant_members m join auth.users u on u.id = m.user_id where u.email = '${email}' and m.role = 'OWNER'`) === "1", "a loja não foi criada");
  });

  await fluxo("envio do logo", async () => {
    tela = dono;
    await go(dono, "/painel/aparencia");
    const campo = dono.locator('input[type="file"][name="logo"]');
    // imagem de verdade (o servidor reprocessa e recusa arquivo corrompido)
    const png = await require("sharp")({ create: { width: 64, height: 64, channels: 3, background: "#c2410c" } }).png().toBuffer();
    await campo.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
    await dono.locator("form", { has: campo }).getByRole("button", { name: "Salvar" }).click();
    await dono.waitForTimeout(5000);
    exigir(sql(`select count(*) from public.restaurants r join storage.objects o on o.name = r.logo_path and o.bucket_id = 'restaurant-assets' where r.slug = 'lanchonete-teste'`) === "1", "o logo não foi gravado");
  });

  await fluxo("webhook de cobrança", async () => {
    const token = "t".repeat(40);
    sql(`update public.billing_settings set asaas_webhook_token = '${token}' where id = true`);
    const resposta = await fetch(`${BASE}/api/webhooks/asaas`, {
      method: "POST",
      headers: { "asaas-access-token": token, "content-type": "application/json" },
      body: JSON.stringify({ id: "evt-versoes", event: "PAYMENT_OVERDUE", payment: { id: "pay_versoes", subscription: "sub_versoes" } }),
    });
    exigir(resposta.status === 200, `respondeu ${resposta.status}`);
    exigir(sql("select count(*) from public.asaas_webhook_events where asaas_event_id = 'evt-versoes'") === "1", "o evento não foi gravado");
  });

  await browser.close();
  return resultado;
}

// ---------------------------------------------------------------- combinações
const COMBINACOES = (arg("--so") ?? "novo:final,main:main,main:janela,novo:janela,main:final,novo:main").split(",").map((c) => c.split(":"));
const tabela = [];
for (const [app, banco] of COMBINACOES) {
  console.log(`\n=== app ${app} com banco ${banco}`);
  prepararBanco(banco);
  const parar = await subirApp(app);
  try {
    const r = await fluxos();
    for (const [nome, v] of Object.entries(r)) console.log(`${v === "ok" ? "ok    " : "FALHOU"} ${nome}${v === "ok" ? "" : ` -> ${v.slice(8)}`}`);
    tabela.push({ app, banco, r });
  } finally {
    parar();
    await new Promise((r) => setTimeout(r, 1500));
  }
}
const nomes = Object.keys(tabela[0].r);
console.log(`\n| App | Banco | ${nomes.join(" | ")} |\n|---|---|${nomes.map(() => "---").join("|")}|`);
for (const { app, banco, r } of tabela) console.log(`| ${app} | ${banco} | ${nomes.map((n) => (r[n] === "ok" ? "ok" : "**falha**")).join(" | ")} |`);
