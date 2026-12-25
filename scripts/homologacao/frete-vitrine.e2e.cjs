/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-221: "Entrega no meu endereço?" na vitrine. Só no ambiente LOCAL, com dados sintéticos.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais e mais:)
//   SENTRY_DSN=http://publica@127.0.0.1:4999/1 GOOGLE_MAPS_GEOCODING_API_KEY=chave-sintetica \
//   NODE_OPTIONS="--require $PWD/scripts/homologacao/geocodificador-falso.cjs" npx next start -p 3111 > servidor.log
//   E2E_SERVER_LOG=servidor.log NODE_PATH=$(npm root -g) node scripts/homologacao/frete-vitrine.e2e.cjs
//
// Este script sobe o geocodificador falso (4998) e um coletor de Sentry (4999) para conferir que o endereço não sai
// em evento. Altera dados da loja sintética `lanchonete-teste`.
const fs = require("fs");
const path = require("path");
const http = require("http");
const zlib = require("zlib");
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
const SLUG = "lanchonete-teste";
const STORE = `(select id from public.restaurants where slug = '${SLUG}')`;
const ORIGIN = { lat: -23.5, lng: -46.6 };
// "Sigilosa" marca o endereço digitado: não pode aparecer em evento, log, URL nem banco.
const KM = { Perto: 2, Quase: 4.99, Passou: 5.01, Longe: 30, Caida: 2 };

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};
const flat = (s) => s.replace(/\u00a0/g, " ").replace(/\s*\n\s*/g, " | ");

let geocoderDown = false;
let geocodings = 0;
const envelopes = [];
const geocoder = http.createServer((req, res) => {
  geocodings += 1;
  const address = new URL(req.url, "http://x").searchParams.get("address") || "";
  const km = KM[Object.keys(KM).find((k) => address.includes(`Rua ${k} `))];
  if (geocoderDown && address.includes("Rua Caida ")) return res.writeHead(500).end();
  res.writeHead(200, { "content-type": "application/json" });
  if (km === undefined) return res.end(JSON.stringify({ status: "ZERO_RESULTS", results: [] }));
  const lat = ORIGIN.lat + ((km / 6371) * 180) / Math.PI;
  res.end(JSON.stringify({ status: "OK", results: [{ geometry: { location: { lat, lng: ORIGIN.lng } } }] }));
});
const sink = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    envelopes.push((req.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(body) : body).toString());
    res.writeHead(200).end("{}");
  });
});

(async () => {
  await new Promise((r) => geocoder.listen(4998, "127.0.0.1", r));
  await new Promise((r) => sink.listen(4999, "127.0.0.1", r));

  const limits = () => sql("delete from public.rate_limits");
  const store = (set) => sql(`update public.restaurants set ${set} where slug = '${SLUG}'`);
  limits();
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  sql(`insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee, minimum_order_value)
       select ${STORE}, n, f, m from (values ('Bairro Caro', 12, null::numeric), ('Bairro Minimo', 8, 40::numeric)) v(n, f, m)`);
  store("status = 'active', service_delivery = true, service_pickup = true, payment_pix = true, delivery_fee = 5, minimum_order_value = 20, " +
    `free_delivery_threshold = 45, delivery_radius_km = null, delivery_fee_method = 'fixed', latitude = ${ORIGIN.lat}, longitude = ${ORIGIN.lng}`);

  const browser = await chromium.launch();
  const open = async (size) => {
    const context = await browser.newContext({
      ...(size === "360" ? { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }),
      locale: "pt-BR",
      timezoneId: "America/Sao_Paulo",
      // força a amostragem do Sentry no servidor, para o coletor ter o que conferir
      extraHTTPHeaders: { "sentry-trace": "0123456789abcdef0123456789abcdef-0123456789abcdef-1" },
    });
    await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
    await context.route(/^https:\/\/viacep\.com\.br\//, (r) =>
      r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ logradouro: "", bairro: "", localidade: "Sao Paulo", uf: "SP" }) }),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const go = async (to = "") => {
      await page.goto(`${BASE}/loja/${SLUG}${to}`, { waitUntil: "networkidle", timeout: 150000 });
      await page.waitForTimeout(1200);
    };
    const panel = page.locator("#consulta-entrega");
    const toggle = page.getByRole("button", { name: "Entrega no meu endereço?" });
    const add = async (times) => {
      for (let i = 0; i < times; i++) {
        await go();
        await page.getByText("X-Burger Teste", { exact: true }).first().click();
        await page.waitForTimeout(2000);
        await page.getByRole("button", { name: /Adicionar à sacola/ }).click();
        await page.waitForTimeout(1500);
      }
    };
    const fill = async (fields) => {
      for (const [id, value] of Object.entries(fields)) await page.locator(`#consulta-${id}`).fill(value);
    };
    const consult = async () => {
      await panel.getByRole("button", { name: "Consultar" }).click();
      await panel.getByRole("button", { name: "Consultar" }).waitFor();
      await page.waitForTimeout(600);
      return flat(await panel.getByRole("status").innerText());
    };
    const ask = async (fields) => {
      if (!(await panel.count())) await toggle.click();
      await fill(fields);
      return consult();
    };
    const checkoutFee = async (fields) => {
      await go("/checkout");
      const set = (id, value) => page.locator(`#${id}`).fill(value);
      for (const [id, value] of Object.entries(fields)) await set(id, value);
      await page.waitForTimeout(3500);
      return [...flat(await page.locator("body").innerText()).matchAll(/Taxa de entrega \| ([^|]+)/g)].pop()?.[1].trim();
    };
    const shot = async (label) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: false });
    const sideScroll = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    return { context, page, panel, toggle, go, add, fill, consult, ask, checkoutFee, shot, sideScroll };
  };

  // ---------- taxa fixa e por bairro ----------
  const c = await open("360");
  await c.go();
  ok("vitrine: a consulta é opcional e começa fechada", (await c.toggle.count()) === 1 && (await c.panel.count()) === 0);
  let text = await c.ask({ cep: "01001000", bairro: "Centro" });
  ok("sem sacola: taxa da loja, avisa e diz as condições",
    /taxa de R\$ 5,00/.test(text) && /sacola está vazia/.test(text) && /Grátis em pedidos a partir de R\$ 45,00/.test(text) && /Pedido mínimo na entrega: R\$ 20,00/.test(text), text);
  ok("taxa fixa: não pede rua nem geocodifica", (await c.page.locator("#consulta-rua").count()) === 0 && geocodings === 0);
  ok("360 px sem rolagem lateral", (await c.sideScroll()) <= 0, String(await c.sideScroll()));
  await c.page.locator("#consulta-bairro").scrollIntoViewIfNeeded();
  await c.shot("consulta-360");
  await c.fill({ bairro: "Bairro Caro" });
  ok("mudou o endereço: a resposta antiga some", !/taxa de/.test(await c.panel.getByRole("status").innerText()));
  text = await c.consult();
  ok("bairro com taxa própria", /taxa de R\$ 12,00/.test(text), text);

  // ---------- mesmo valor na vitrine e no checkout ----------
  const checkout = { zip: "01001000", street: "Rua Perto Sigilosa", number: "20", neighborhood: "Bairro Caro", city: "Sao Paulo", state: "SP" };
  await c.add(1);
  await c.go();
  text = await c.ask({ cep: "01001000", bairro: "Bairro Caro" });
  let fee = await c.checkoutFee(checkout);
  ok("com sacola (1 item): vitrine e checkout iguais", /taxa de R\$ 12,00/.test(text) && /sacola de R\$ 25,00/.test(text) && fee === "R$ 12,00", `${text} // ${fee}`);
  await c.go();
  text = await c.ask({ cep: "01001000", bairro: "Bairro Minimo" });
  ok("abaixo do mínimo: diz quanto falta", /Pedido mínimo na entrega: R\$ 40,00\. Faltam R\$ 15,00/.test(text), text);
  await c.add(1);
  await c.go();
  text = await c.ask({ cep: "01001000", bairro: "Centro" });
  fee = await c.checkoutFee({ ...checkout, neighborhood: "Centro" });
  ok("com sacola que atinge o frete grátis: grátis nos dois", /entrega grátis/.test(text) && /porque a sacola chega a R\$ 45,00/.test(text) && fee === "Grátis", `${text} // ${fee}`);
  await c.context.close();

  const used = () => Number(sql("select coalesce(sum(hits), 0) from public.rate_limits where bucket = 'consulta-entrega:dia:todas'"));
  ok("teto do dia: taxa fixa e por bairro não gastam", used() === 0, String(used()));

  // ---------- por distância ----------
  limits();
  sql(`delete from public.delivery_zones where restaurant_id = ${STORE}`);
  store("delivery_fee_method = 'per_km', delivery_fee = 2, delivery_radius_km = 5, free_delivery_threshold = null");
  const d = await open("360");
  const address = (street) => ({ cep: "01001000", rua: `Rua ${street} Sigilosa`, numero: "20", bairro: "Centro", cidade: "Sao Paulo", uf: "SP" });
  await d.add(1);
  await d.go();
  text = await d.ask(address("Perto"));
  fee = await d.checkoutFee({ ...checkout, neighborhood: "Centro" });
  ok("dentro do raio: vitrine e checkout iguais", /taxa de R\$ 4,00/.test(text) && fee === "R$ 4,00", `${text} // ${fee}`);
  ok("teto do dia: a consulta conta, o checkout não", used() === 1 && geocodings >= 2, `contador ${used()}, ${geocodings} chamadas`);
  await d.go();
  text = await d.ask(address("Quase"));
  ok("na divisa, do lado de dentro (4,99 de 5 km)", /taxa de R\$ 9,98/.test(text), text);
  text = await d.ask(address("Passou"));
  ok("na divisa, do lado de fora (5,01 km): oferece retirada", /fora da área/.test(text) && /sacola continua/.test(text), text);
  await d.page.locator('#consulta-entrega [role="status"]').scrollIntoViewIfNeeded();
  await d.shot("fora-360");
  await d.page.getByRole("link", { name: "Finalizar para retirada" }).click();
  await d.page.waitForURL(/checkout\?modo=retirada/);
  await d.page.waitForTimeout(2500);
  const pickup = flat(await d.page.locator("body").innerText());
  ok("retirada: checkout já marcado em Retirada, com a sacola",
    (await d.page.locator('input[name="fulfillment"][value="pickup"]').isChecked()) && /X-Burger Teste/.test(pickup) && /R\$ 25,00/.test(pickup), pickup.slice(-500));

  store("service_pickup = false");
  await d.go();
  text = await d.ask(address("Longe"));
  ok("retirada desligada: não a oferece", /fora da área/.test(text) && /não tem retirada/.test(text) && (await d.page.getByRole("link", { name: "Finalizar para retirada" }).count()) === 0, text);
  store("service_pickup = true");

  await d.go();
  text = await d.ask(address("Inexistente"));
  ok("endereço que o mapa não acha: explica e deixa tentar", /Não foi possível calcular a distância/.test(text) && /Tentar de novo/.test(text), text);
  geocoderDown = true;
  text = await d.ask(address("Caida"));
  ok("mapa fora do ar: explica e oferece tentar de novo", /Tentar de novo/.test(text), text);
  geocoderDown = false;
  await d.panel.getByRole("button", { name: "Tentar de novo" }).click();
  const again = await d.panel.getByText(/taxa de R\$\s4,00/).waitFor().then(() => true, () => false);
  ok("tentar de novo responde quando o mapa volta", again, `${geocodings} geocodificações; ${flat(await d.panel.getByRole("status").innerText())}`);

  await d.context.route(`${BASE}/loja/${SLUG}`, (r) => (r.request().method() === "POST" ? r.abort() : r.fallback()));
  text = await d.ask(address("Longe"));
  ok("sem conexão: explica e oferece tentar de novo", /Confira sua conexão/.test(text) && /Tentar de novo/.test(text), text);
  await d.context.unroute(`${BASE}/loja/${SLUG}`);
  // ---------- teto diário das chamadas ao mapa pela vitrine (padrão: 100) ----------
  limits();
  sql("insert into public.rate_limits (bucket, window_start, hits) values ('consulta-entrega:dia:todas', date_trunc('day', now(), 'UTC'), 99)");
  await d.go();
  text = await d.ask(address("Perto"));
  ok("teto: a centésima consulta do dia ainda calcula", /taxa de R\$ 4,00/.test(text), text);
  const before = geocodings;
  text = await d.ask(address("Quase"));
  ok("teto atingido: diz que a taxa aparece ao finalizar e não chama o mapa", /A taxa aparece ao finalizar o pedido/.test(text) && geocodings === before, `${geocodings - before} chamadas; ${text}`);
  fee = await d.checkoutFee({ ...checkout, neighborhood: "Centro" });
  ok("teto atingido: o checkout continua calculando", fee === "R$ 4,00" && geocodings > before, `${fee}, ${geocodings - before} chamadas`);
  await d.go();
  ok("o endereço não vai para a URL", !/Sigilosa|01001/.test(decodeURIComponent(d.page.url())), d.page.url());
  await d.context.close();

  // ---------- computador e loja sem entrega ----------
  limits();
  const wide = await open("pc");
  await wide.go();
  text = await wide.ask(address("Perto"));
  ok("computador: responde e não tem rolagem lateral", /taxa de R\$ 4,00/.test(text) && (await wide.sideScroll()) <= 0, text);
  await wide.shot("consulta-pc");
  store("service_delivery = false");
  await wide.go();
  ok("loja sem entrega: a consulta não aparece", (await wide.toggle.count()) === 0);
  store("service_delivery = true, delivery_fee_method = 'fixed', delivery_fee = 5, delivery_radius_km = null, free_delivery_threshold = 45");

  // ---------- o endereço não fica em lugar nenhum ----------
  await new Promise((r) => setTimeout(r, 8000)); // o SDK envia em lote
  const events = envelopes.join("\n");
  if (process.env.E2E_SENTRY_DUMP) fs.writeFileSync(process.env.E2E_SENTRY_DUMP, events);
  const transactions = events.split("\n").filter((l) => l.includes('"type":"transaction"') && l.includes("/maps/api/geocode/json"));
  ok("Sentry: a transação com a chamada ao mapa chega (a checagem vale)", transactions.length > 0, `${envelopes.length} envelopes`);
  ok("Sentry: o filtro não derruba evento", !/Cannot set property/.test(events));
  ok("Sentry: nenhum evento leva o endereço nem a chave do mapa", !/Sigilosa|chave-sintetica/.test(events), events.match(/.{0,120}(Sigilosa|chave-sintetica).{0,60}/)?.[0]);
  const log = process.env.E2E_SERVER_LOG ? fs.readFileSync(process.env.E2E_SERVER_LOG, "utf8") : null;
  ok("log do servidor sem o endereço", log !== null && !log.includes("Sigilosa"), log === null ? "E2E_SERVER_LOG não informado" : "apareceu");
  const data = execFileSync("docker", ["exec", "supabase_db_menunext-local", "pg_dump", "-U", "postgres", "--data-only", "--schema=public", "postgres"], { maxBuffer: 64 * 1024 * 1024 }).toString();
  ok("banco sem o endereço consultado", !data.includes("Sigilosa"));

  await browser.close();
  geocoder.close();
  sink.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message);
  console.log(error.stack);
  process.exit(1);
});
