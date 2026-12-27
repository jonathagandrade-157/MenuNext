/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// ANTI-ROBÔ NO CHECKOUT (JON-123): token ausente, repetido, vencido, de outra origem e serviço fora do ar.
// Só no ambiente LOCAL, sem chave real: o widget é substituído no navegador e o siteverify no servidor.
//
//   node scripts/homologacao/local-supabase.mjs reset --confirm-reset && ... pending, users, seed
//   NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build   (com as chaves do stack local)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/anti-robo.e2e.cjs      (este script sobe o app)
//
// Altera dados da loja sintética `lanchonete-teste`.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const PORT = 3111;
const BASE = `http://localhost:${PORT}`;
const SITE_KEY = "1x00000000000000000000AA"; // chave pública de TESTE oficial da Cloudflare
const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString();
const value = (name) => status.match(new RegExp(`^${name}="(.*)"$`, "m"))?.[1];
const DB = value("DB_URL");
const API = value("API_URL");
if (!/@(127\.0\.0\.1|localhost):/.test(DB ?? "") || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API ?? "")) {
  throw new Error("este ensaio só roda contra o Supabase local");
}

const sql = (q) => execFileSync("psql", [DB, "-X", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const STORE = "(select id from public.restaurants where slug = 'lanchonete-teste')";
let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), "anti-robo-"));
const MODE = path.join(work, "modo");
const LOG = path.join(work, "siteverify.log");
const setMode = (mode) => fs.writeFileSync(MODE, mode);
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).length : 0);

/** Widget falso: entrega o token pelo mesmo contrato do api.js. O que ele entrega sai de localStorage["widget-falso"]. */
const FAKE_WIDGET = `
(() => {
  const widgets = {};
  let next = 0;
  const issue = (id) => {
    const mode = localStorage.getItem("widget-falso") || "novo";
    if (mode === "nenhum") return;
    const token = mode === "repetido" ? "token-repetido" : "token-" + Date.now() + "-" + Math.random().toString(36).slice(2);
    setTimeout(() => widgets[id] && widgets[id].callback && widgets[id].callback(token), 50);
  };
  window.turnstile = {
    render(el, options) { const id = "w" + ++next; widgets[id] = options; el.textContent = "desafio falso"; issue(id); return id; },
    reset(id) { issue(id); },
    remove(id) { delete widgets[id]; },
  };
  window.__menunextTurnstileReady && window.__menunextTurnstileReady();
})();
`;

async function startApp(extra) {
  if ((await fetch(BASE).catch(() => null)) !== null) throw new Error(`porta ${PORT} ocupada`);
  const env = {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: API,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: value("ANON_KEY"),
    SUPABASE_SERVICE_ROLE_KEY: value("SERVICE_ROLE_KEY"),
    NODE_OPTIONS: `--require ${path.join(__dirname, "siteverify-falso.cjs")}`,
    FAKE_SITEVERIFY_MODE: MODE,
    FAKE_SITEVERIFY_LOG: LOG,
    ...extra,
  };
  const server = spawn("npx", ["next", "start", "-p", String(PORT)], { cwd: ROOT, env, detached: true, stdio: "ignore" });
  const stop = async () => {
    process.kill(-server.pid);
    for (let i = 0; i < 40 && (await fetch(BASE).catch(() => null)) !== null; i += 1) await new Promise((r) => setTimeout(r, 250));
  };
  for (let i = 0; i < 60; i += 1) {
    if ((await fetch(BASE).catch(() => null)) !== null) return stop;
    await new Promise((r) => setTimeout(r, 500));
  }
  await stop();
  throw new Error("o app não subiu");
}

function setup() {
  sql("delete from public.rate_limits");
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  sql(
    "update public.restaurants set service_delivery = true, service_pickup = true, delivery_fee = 5, minimum_order_value = 0, " +
      "free_delivery_threshold = null, delivery_radius_km = null, delivery_fee_method = 'fixed', payment_pix = true where slug = 'lanchonete-teste'",
  );
}

async function customer(browser, widgetMode = "novo") {
  const context = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  await context.route(/^https:\/\/challenges\.cloudflare\.com\//, (r) => r.fulfill({ contentType: "application/javascript", body: FAKE_WIDGET }));
  await context.addInitScript((mode) => localStorage.getItem("widget-falso") ?? localStorage.setItem("widget-falso", mode), widgetMode);
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const go = async (to) => {
    await page.goto(`${BASE}/loja/lanchonete-teste${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1500);
  };
  const fill = (id, text) => page.locator(`input[id="${id}"], input[placeholder="${id}"]`).first().fill(text);
  const checkout = async (name, phone) => {
    await go("");
    await page.getByText("X-Burger Teste", { exact: true }).first().click();
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: /Adicionar à sacola/ }).click();
    await page.waitForTimeout(1500);
    await go("/checkout");
    await fill("customerName", name);
    await fill("customerPhone", phone);
    await fill("zip", "01001000");
    await page.waitForTimeout(1500);
    await fill("street", "Rua Sintetica");
    await fill("number", "20");
    await fill("neighborhood", "Centro");
    await fill("city", "Sao Paulo");
    await fill("state", "SP");
    await page.waitForTimeout(3000);
  };
  const submit = () => page.getByRole("button", { name: /(Finalizar|Confirmar) pedido|Verificando segurança/ });
  const text = async () => (await page.locator("body").innerText()).replace(/\s+/g, " ");
  return { context, page, go, checkout, submit, text };
}

const orders = (name) => Number(sql(`select count(*) from public.orders where customer_name = '${name}'`));
const allOrders = () => Number(sql(`select count(*) from public.orders where restaurant_id = ${STORE}`));
const buckets = () => sql("select coalesce(string_agg(distinct split_part(bucket, ':', 2), ',' order by split_part(bucket, ':', 2)), '') from public.rate_limits where bucket like 'pedido:%'");

const RECUSA = {
  indisponivel: "Não foi possível confirmar que você não é um robô agora",
  vencido: "A verificação expirou ou já foi usada",
  invalido: "Confirme que você não é um robô",
};

/** Guarda o envio do pedido (Server Action) para repeti-lo depois, alterado, sem passar pela tela. */
function captureAction(page) {
  const box = {};
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"] && (request.postData() ?? "").includes("captchaToken")) {
      box.url = request.url();
      box.headers = request.headers();
      box.body = request.postData();
    }
  });
  return box;
}

const replay = async (context, captured, change = {}) => {
  let body = captured.body.replace(/"idempotencyKey":"[^"]*"/, `"idempotencyKey":"${crypto.randomUUID()}"`);
  if ("token" in change) body = body.replace(/"captchaToken":("[^"]*"|null)/, `"captchaToken":${JSON.stringify(change.token)}`);
  const headers = { ...captured.headers, ...(change.origin ? { origin: change.origin } : {}) };
  const response = await context.request.post(captured.url, { headers, data: body });
  return { status: response.status(), body: await response.text() };
};

(async () => {
  setup();
  setMode("ok");
  let stop = await startApp({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: SITE_KEY, TURNSTILE_SECRET_KEY: "segredo-falso-local" });
  const browser = await chromium.launch();
  try {
    // ---------- caminho feliz (controle: prova que o widget e o siteverify falsos estão no lugar)
    const a = await customer(browser);
    const captured = captureAction(a.page);
    await a.checkout("Robo Feliz", "11960000001");
    ok("o app foi compilado com a chave pública de teste (o desafio aparece)", (await a.text()).includes("desafio falso"), "recompile com NEXT_PUBLIC_TURNSTILE_SITE_KEY");
    await a.submit().click();
    await a.page.waitForURL(/\/pedido\//, { timeout: 30000 }).catch(() => {});
    ok("token válido: o pedido é criado", orders("Robo Feliz") === 1, `${orders("Robo Feliz")} pedido(s)`);
    ok("o servidor consultou o siteverify", calls() === 1, `${calls()} chamada(s)`);

    // ---------- ausente
    const before = allOrders();
    sql("delete from public.rate_limits");
    for (const [label, token] of [["nulo", null], ["vazio", ""]]) {
      const r = await replay(a.context, captured, { token });
      ok(`ausente (${label}), direto na ação: recusado e nada gravado`, r.body.includes(RECUSA.invalido) && allOrders() === before, `HTTP ${r.status} ${r.body.slice(-200)}`);
    }
    ok("ausente: o siteverify nem é chamado", calls() === 1, `${calls()} chamada(s)`);
    ok("recusado no desafio não gasta limite de loja nem de telefone", buckets() === "ip", buckets());

    // ---------- repetido
    const used = await replay(a.context, captured);
    ok("repetido (mesmo envio de novo): recusado e nada gravado", used.body.includes(RECUSA.vencido) && allOrders() === before, `HTTP ${used.status} ${used.body.slice(-200)}`);

    // ---------- outra origem
    for (const [mode, label] of [["outro-site", "token resolvido em outro domínio"], ["outra-acao", "token de outro formulário"]]) {
      setMode(mode);
      const r = await replay(a.context, captured, { token: `novo-${mode}` });
      ok(`outra origem, ${label}: recusado e nada gravado`, r.body.includes(RECUSA.invalido) && allOrders() === before, `HTTP ${r.status} ${r.body.slice(-200)}`);
    }
    setMode("ok");
    const foreign = await replay(a.context, captured, { token: "novo-origem", origin: "https://outro-site.example" });
    ok("outra origem, envio vindo de outro site (cabeçalho Origin): o Next recusa", foreign.status >= 400 && allOrders() === before, `HTTP ${foreign.status}`);
    const same = await replay(a.context, captured, { token: "novo-mesma-origem" });
    ok("controle: o mesmo envio, da própria origem e com token novo, cria o pedido", allOrders() === before + 1, `HTTP ${same.status} ${same.body.slice(-200)}`);
    await a.context.close();

    // ---------- vencido e serviço fora do ar, pela tela
    const cases = [
      ["vencido", "token vencido", RECUSA.vencido],
      ["fora", "serviço fora do ar (erro de rede)", RECUSA.indisponivel],
      ["erro500", "serviço com erro 500", RECUSA.indisponivel],
      ["lixo", "serviço respondendo algo que não é JSON", RECUSA.indisponivel],
      ["lento", "serviço sem resposta (limite de 5 s)", RECUSA.indisponivel],
    ];
    sql("delete from public.rate_limits");
    const b = await customer(browser);
    await b.checkout("Robo Fora", "11960000002");
    for (const [mode, label, message] of cases) {
      setMode(mode);
      const started = Date.now();
      await b.submit().click();
      await b.page.getByText(message).waitFor({ timeout: 20000 }).catch(() => {});
      const seen = (await b.text()).includes(message);
      ok(`${label}: mensagem clara, nada gravado, sacola mantida`, seen && orders("Robo Fora") === 0 && /\/checkout$/.test(b.page.url()), (await b.text()).slice(-200));
      if (mode === "lento") ok("sem resposta: a recusa chega perto do limite de 5 s", Date.now() - started < 12000, `${Date.now() - started} ms`);
      await b.page.waitForTimeout(800); // o widget entrega o próximo token
    }
    setMode("ok");
    await b.submit().click();
    await b.page.waitForURL(/\/pedido\//, { timeout: 30000 }).catch(() => {});
    ok("serviço de volta: a mesma sacola vira pedido, uma vez", orders("Robo Fora") === 1, `${orders("Robo Fora")} pedido(s)`);
    await b.context.close();

    // ---------- widget que não entrega token (bloqueador, falha de carga)
    const c = await customer(browser, "nenhum");
    await c.checkout("Robo Sem Widget", "11960000003");
    ok("sem token na tela: o botão fica parado em 'Verificando segurança'", (await c.submit().isDisabled()) && /Verificando segurança/.test(await c.submit().innerText()));
    await c.context.close();

    // ---------- contorno pela API do banco
    for (const name of ["create_order", "create_checkout_order", "create_table_order", "create_scheduled_order"]) {
      const r = await fetch(`${API}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { apikey: value("ANON_KEY"), authorization: `Bearer ${value("ANON_KEY")}`, "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const executable = sql(`select coalesce(bool_or(has_function_privilege('anon', p.oid, 'execute')), false) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${name}'`);
      ok(`visitante não chama ${name} direto`, executable === "f" && r.status >= 400, `execute=${executable} HTTP ${r.status}`);
    }

    // ---------- obrigatória sem as duas chaves (como em produção mal configurada)
    await stop();
    sql("delete from public.rate_limits");
    stop = await startApp({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: SITE_KEY, TURNSTILE_SECRET_KEY: "", TURNSTILE_REQUIRED: "true" });
    const d = await customer(browser);
    await d.checkout("Robo Sem Chave", "11960000004");
    await d.submit().click();
    await d.page.getByText(RECUSA.indisponivel).waitFor({ timeout: 20000 }).catch(() => {});
    ok("exigida e sem o segredo: o pedido é recusado, não liberado", (await d.text()).includes(RECUSA.indisponivel) && orders("Robo Sem Chave") === 0, (await d.text()).slice(-200));
    await d.context.close();
  } finally {
    await browser.close();
    await stop();
    fs.rmSync(work, { recursive: true, force: true });
  }
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error("ERRO", e.message);
  process.exit(1);
});
