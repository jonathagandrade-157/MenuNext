/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// PEDIDO-UNICO: resposta perdida não vira pedido duplicado, venda nova não fica bloqueada, e o totem não passa nada
// de um cliente para o outro. Só no ambiente LOCAL, com o app (build de produção) na porta 3111.
//
//   NODE_PATH=$(npm root -g) node scripts/homologacao/pedido-unico.e2e.cjs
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
const STORE = "(select id from public.restaurants where slug = 'lanchonete-teste')";
const flat = (s) => s.replace(/\s*\n\s*/g, " | ").replace(/\u00a0/g, " ");
const price = (value) => sql(`update public.products set price = ${value} where restaurant_id = ${STORE} and name = 'X-Burger Teste'`);
/** Zera contadores de envio (muitos pedidos sintéticos do mesmo IP) e o teto de pendentes por mesa. */
const calm = () => {
  sql("delete from public.rate_limits");
  sql(`update public.orders set status = 'confirmed' where restaurant_id = ${STORE} and status = 'received'`);
};
let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};
let browser;

async function customer({ clock = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: "pt-BR", timezoneId: "America/Sao_Paulo",
  });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  if (clock) await page.clock.install();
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
  const fill = (label, value) => page.locator(`input[id="${label}"], input[placeholder="${label}"]`).first().fill(value);
  const body = async () => flat(await page.locator("body").innerText());
  const send = () => page.getByRole("button", { name: /Enviar para a cozinha|Confirmar retirada agendada|(Finalizar|Confirmar) pedido/ });
  const submit = async () => {
    await send().click();
    await page.waitForTimeout(5000);
  };
  /** O servidor recebe e grava; a resposta não chega ao aparelho. */
  const dropNextResponse = async (marker) => {
    let dropped = false;
    await page.route("**/loja/lanchonete-teste/**", async (route) => {
      const request = route.request();
      if (!dropped && request.method() === "POST" && (request.postData() || "").includes(marker)) {
        dropped = true;
        await route.fetch();
        return route.abort("connectionreset");
      }
      return route.continue();
    });
  };
  const storage = () => page.evaluate(() => ({ ...window.sessionStorage }));
  return { context, page, go, add, fill, body, send, submit, dropNextResponse, storage };
}

const newTable = (label) =>
  sql(`insert into public.restaurant_tables (restaurant_id, label) values (${STORE}, '${label}' || floor(random() * 100000)::int) returning code`).split("\n")[0];
const count = (name) => Number(sql(`select count(*) from public.orders where customer_name = '${name}'`));

async function sitAt(c, table) {
  await c.go(`/mesa/${table}`);
  await c.page.waitForTimeout(2000);
}

const FLOWS = {
  mesa: {
    marker: "tableCode",
    async open(c, who) {
      await c.go("/checkout");
      await c.fill("tableName", who);
      await c.page.waitForTimeout(2500);
    },
  },
  agendado: {
    marker: "scheduledFor",
    async open(c, who) {
      await c.go("/agendar");
      await c.page.getByRole("group", { name: "Horários disponíveis" }).getByRole("button").first().click();
      await c.fill("scheduleName", who);
      await c.fill("schedulePhone", "11944440000");
      await c.page.waitForTimeout(2500);
    },
  },
};

/** Item A: mesa e agendamento. */
async function duplicates(tableA, tableB) {
  for (const [kind, flow] of Object.entries(FLOWS)) {
    calm();
    const c = await customer();
    const who = `Perdido ${kind}`;
    if (kind === "mesa") await sitAt(c, tableA);
    await c.add();
    await flow.open(c, who);
    await c.dropNextResponse(flow.marker);
    await c.submit();
    ok(`${kind}: o primeiro envio gravou, mas a resposta se perdeu`, count(who) === 1, `${count(who)} pedido(s)`);
    await c.go(""); // sai da tela
    await flow.open(c, who);
    await c.submit();
    ok(`${kind}: sair, voltar e enviar de novo não duplica`, count(who) === 1, `${count(who)} pedido(s)`);
    ok(`${kind}: o reenvio leva ao pedido que já existia`, /\/pedido\//.test(c.page.url()), c.page.url());

    // Depois de um envio confirmado, a compra seguinte é outra
    calm();
    await c.add();
    await flow.open(c, who);
    await c.submit();
    ok(`${kind}: depois de confirmado, a rodada seguinte cria pedido novo`, count(who) === 2, `${count(who)} pedido(s)`);
    await c.context.close();
  }

  // "Já registrado": a chave antiga não pode ficar presa para a compra seguinte
  for (const [kind, flow] of Object.entries(FLOWS)) {
    calm();
    price(25);
    const c = await customer();
    const who = `Registrado ${kind}`;
    if (kind === "mesa") await sitAt(c, tableA);
    await c.add();
    await flow.open(c, who);
    await c.dropNextResponse(flow.marker);
    await c.submit();
    await c.go("");
    await c.add(); // a sacola mudou: agora são dois itens
    await flow.open(c, who);
    await c.submit();
    const warned = count(who) === 1 && /já foi registrado/i.test(await c.body());
    ok(`${kind}: sacola mudada depois da resposta perdida avisa "já registrado"`, warned, `${count(who)} pedido(s): ${(await c.body()).slice(-200)}`);
    if (!warned) {
      await c.context.close();
      continue;
    }
    await flow.open(c, who); // sai sem tocar em "Ver meu pedido" e tenta de novo
    await c.submit();
    ok(`${kind}: depois do aviso, a compra seguinte é criada`, count(who) === 2 && /\/pedido\//.test(c.page.url()), `${count(who)} pedido(s): ${(await c.body()).slice(-200)}`);
    await c.context.close();
  }

  // Mudar de mesa usa outra chave
  {
    calm();
    const c = await customer();
    const who = "Trocou mesa";
    await sitAt(c, tableA);
    await c.add();
    await FLOWS.mesa.open(c, who);
    await c.dropNextResponse("tableCode");
    await c.submit();
    await sitAt(c, tableB);
    await FLOWS.mesa.open(c, who);
    await c.submit();
    const tables = sql(`select count(distinct table_id) || '/' || count(*) from public.orders where customer_name = '${who}'`);
    ok("outra mesa: cria o pedido da mesa nova, sem 'já registrado'", tables === "2/2" && /\/pedido\//.test(c.page.url()), tables);
    await c.context.close();
  }

  // Checkout normal: "já registrado" sem deixar a chave presa
  {
    calm();
    price(25);
    const c = await customer();
    const who = "Registrado entrega";
    const open = async () => {
      await c.go("/checkout");
      await c.fill("customerName", who);
      await c.fill("customerPhone", "11933330000");
      await c.page.locator("fieldset label").filter({ hasText: "Retirar no local" }).click();
      await c.page.waitForTimeout(2500);
    };
    await c.add();
    await open();
    await c.dropNextResponse("fulfillmentType");
    await c.submit();
    await c.go("");
    await c.add();
    await open();
    await c.submit();
    ok("checkout: sacola mudada avisa 'já registrado'", count(who) === 1 && /já foi registrado/i.test(await c.body()), `${count(who)} pedido(s)`);
    await open();
    await c.submit();
    ok("checkout: depois do aviso, a compra seguinte é criada", count(who) === 2 && /\/pedido\//.test(c.page.url()), `${count(who)} pedido(s): ${(await c.body()).slice(-200)}`);
    await c.context.close();
  }
}

/** Item B (e A-ii): totem. */
async function kiosk(code) {
  const clean = async (c, previous) => {
    const text = await c.body();
    const stored = await c.storage();
    const bag = await c.page.evaluate(() => window.localStorage.getItem("menunext-bag-lanchonete-teste"));
    const inBag = bag ? JSON.parse(bag) : [];
    return {
      good: !text.includes(previous) && !/já foi registrado/i.test(text) && !Object.keys(stored).some((k) => k.includes("idem")) && (inBag.items ?? inBag).length === 0,
      detail: JSON.stringify({ stored, bag, text: text.slice(0, 150) }),
    };
  };
  const activate = async (c) => {
    await c.go(`/totem/${code}`);
    await c.page.getByRole("button", { name: "Ligar o totem" }).click();
    await c.page.waitForURL(/\/loja\/lanchonete-teste$/);
    await c.page.waitForTimeout(2000);
  };
  const order = async (c, who) => {
    await c.add();
    await c.go("/checkout");
    await c.fill("tableName", who);
    await c.page.waitForTimeout(2500);
  };

  // Enviar, número na tela, volta ao início sozinho
  {
    calm();
    price(25);
    const c = await customer({ clock: true });
    await activate(c);
    await order(c, "Totem Um");
    await c.submit();
    const number = sql("select order_number from public.orders where customer_name = 'Totem Um'");
    const text = await c.body();
    ok("totem: enviar mostra o número do pedido", text.includes("Pedido enviado!") && text.includes(`#${number}`), text.slice(0, 200));
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/totem-numero-360.png` });
    await c.page.clock.fastForward(21000);
    await c.page.waitForURL(/\/loja\/lanchonete-teste$/).catch(() => {});
    await c.page.waitForTimeout(2500);
    const after = await clean(c, "Totem Um");
    ok("totem: volta ao início sem deixar nada do cliente", after.good, after.detail);

    // Total mudou
    await order(c, "Totem Dois");
    price(27);
    await c.submit();
    ok("totem: total mudou, nada gravado e pede confirmação", count("Totem Dois") === 0 && /total mudou de R\$ 25,00 para R\$ 27,00/i.test(await c.body()), (await c.body()).slice(-200));
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/totem-total-mudou-360.png` });
    await c.submit();
    ok("totem: confirmado, grava o valor mostrado", sql("select total from public.orders where customer_name = 'Totem Dois'") === "27.00", `${count("Totem Dois")} pedido(s)`);
    await c.page.getByRole("button", { name: "Novo pedido" }).click();
    await c.page.waitForTimeout(3000);
    price(25);
    await c.context.close();
  }

  // Resposta perdida e inatividade: o cliente seguinte não vê nem herda o pedido
  {
    calm();
    const c = await customer({ clock: true });
    await activate(c);
    await order(c, "Totem Perdido");
    await c.dropNextResponse("tableCode");
    await c.submit();
    ok("totem: resposta perdida, pedido gravado uma vez", count("Totem Perdido") === 1, `${count("Totem Perdido")}`);
    await c.page.clock.fastForward(95000);
    await c.page.waitForURL(/\/loja\/lanchonete-teste$/, { timeout: 30000 }).catch(() => {});
    await c.page.waitForTimeout(3000);
    const after = await clean(c, "Totem Perdido");
    ok("totem: a inatividade apaga sacola, nome e chave", after.good, `${c.page.url()} ${after.detail}`);
    await order(c, "Totem Seguinte");
    await c.submit();
    const text = await c.body();
    ok("totem: o cliente seguinte cria o próprio pedido", count("Totem Seguinte") === 1 && text.includes("Pedido enviado!") && !/já foi registrado/i.test(text), text.slice(0, 200));
    await c.context.close();
  }

  // Resposta perdida, sacola esvaziada (a tela parece limpa) e o cliente vai embora
  {
    calm();
    const c = await customer({ clock: true });
    await activate(c);
    const sent = () => Number(sql(`select count(*) from public.orders o join public.restaurant_tables t on t.id = o.table_id where t.code = '${code}'`));
    const before = sent();
    await order(c, "Joao");
    await c.dropNextResponse("tableCode");
    await c.submit();
    await c.go("/sacola");
    await c.page.getByRole("button", { name: /^Remover / }).first().click();
    await c.page.waitForTimeout(1000);
    await c.go("");
    await c.page.clock.fastForward(95000);
    await c.page.waitForTimeout(3000);
    const stored = await c.storage();
    ok("totem: sacola esvaziada não deixa a chave para o próximo", !Object.keys(stored).some((k) => k.includes("idem")), JSON.stringify(stored));
    await order(c, "Joao"); // outro cliente: mesmo primeiro nome, mesmo item
    await c.submit();
    ok("totem: o pedido igual do cliente seguinte é um pedido novo", sent() === before + 2, `${sent() - before} pedido(s)`);
    await c.context.close();
  }

  // Já registrado no totem
  {
    calm();
    price(25);
    const c = await customer({ clock: true });
    await activate(c);
    await order(c, "Totem Repetido");
    await c.dropNextResponse("tableCode");
    await c.submit();
    await order(c, "Totem Repetido"); // a sacola mudou antes do reenvio
    await c.submit();
    const text = await c.body();
    ok("totem: avisa 'já registrado', sem criar outro", count("Totem Repetido") === 1 && /já foi registrado para retirada|já foi registrado na mesa/i.test(text), `${count("Totem Repetido")}: ${text.slice(-250)}`);
    if (SHOTS) await c.page.screenshot({ path: `${SHOTS}/totem-ja-registrado-360.png` });
    await c.page.getByRole("button", { name: "Novo pedido" }).click();
    await c.page.waitForTimeout(3000);
    const after = await clean(c, "Totem Repetido");
    ok("totem: 'Novo pedido' não deixa nada para o próximo", after.good, after.detail);
    await order(c, "Totem Depois");
    await c.submit();
    ok("totem: a venda seguinte é criada", count("Totem Depois") === 1 && (await c.body()).includes("Pedido enviado!"), `${count("Totem Depois")}`);
    price(25);
    await c.context.close();
  }
}

(async () => {
  calm();
  price(25);
  sql("update public.restaurants set service_delivery = true, service_pickup = true, payment_pix = true, payment_cash = true where slug = 'lanchonete-teste'");
  const tableA = newTable("A");
  const tableB = newTable("B");
  const totem = newTable("T");
  sql(`update public.restaurant_tables set is_kiosk = true where code = '${totem}'`);
  sql(`insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
       values (${STORE}, true, 30, 50, 60, 2, 30) on conflict (restaurant_id) do update set enabled = true, capacity = 50`);
  browser = await chromium.launch();
  const only = process.env.E2E_ONLY || "";
  if (only !== "totem") await duplicates(tableA, tableB);
  if (only !== "duplicados") await kiosk(totem);
  await browser.close();
  price(25);
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1500));
  process.exit(2);
});
