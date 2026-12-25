/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-199: cardápio por planilha — importar, repetir, linha inválida, outra loja, STAFF e o tempo de 30 itens contra
// o cadastro um a um. Só no ambiente LOCAL, com o app (build de produção) na porta 3111.
//
//   NODE_PATH=$(npm root -g) node scripts/homologacao/importar-cardapio.e2e.cjs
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
const OTHER = "(select id from public.restaurants where slug = 'loja-z')";
const counts = (store) =>
  sql(`select concat_ws(',', (select count(*) from public.categories where restaurant_id = ${store}),
    (select count(*) from public.products where restaurant_id = ${store}),
    (select count(*) from public.addon_groups where restaurant_id = ${store}),
    (select count(*) from public.addons where restaurant_id = ${store}))`);
const clean = () => {
  const cats = `(select id from public.categories where restaurant_id = ${STORE} and name like 'Plan %')`;
  sql(`delete from public.products where category_id in ${cats}`);
  sql(`delete from public.addons where addon_group_id in (select id from public.addon_groups where restaurant_id = ${STORE} and name like 'Plan %')`);
  sql(`delete from public.addon_groups where restaurant_id = ${STORE} and name like 'Plan %'`);
  sql(`delete from public.categories where restaurant_id = ${STORE} and name like 'Plan %'`);
};

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};
let browser;
const PHONE = { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 };

async function login(email, size) {
  sql("delete from public.rate_limits");
  const context = await browser.newContext({ ...size, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const go = async (to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(800);
  };
  await go("/cadastro?mode=login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/, { timeout: 60000 });
  await page.waitForTimeout(1500);
  if (await page.getByRole("button", { name: "Aceitar e continuar" }).count()) {
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Aceitar e continuar" }).click();
    await page.waitForTimeout(2500);
  }
  const body = async () => (await page.locator("body").innerText()).replace(/\u00a0/g, " ").replace(/\s*\n\s*/g, " | ");
  const upload = async (content, name = "cardapio.csv", encoding = "utf8") => {
    await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(content, encoding) });
  };
  const sideScroll = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const shot = async (label) => {
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${label}.png`), fullPage: true });
  };
  return { context, page, go, body, upload, sideScroll, shot };
}

const HEADER = "categoria;produto;descricao;preco;grupo;adicional;preco_adicional";
// com acentos e gravado em Windows-1252, como o "CSV" do Excel
const FILE = [
  HEADER,
  "Plan Lanches;Plan Pão da casa;Pão, queijo e alface;19,90;Plan Extras;Bacon;3,50",
  "Plan Lanches;Plan Pão da casa;;;Plan Extras;Ovo;2,00",
  "Plan Lanches;Plan Frango;;R$ 18,00;Plan Extras;;",
  "Plan Bebidas;Plan Limão;;8,00;;;",
  "Plan Bebidas;Plan Sem preço certo;;doze;;;",
  ";Plan Sem categoria;;5,00;;;",
].join("\r\n");

(async () => {
  browser = await chromium.launch();
  clean();
  const otherBefore = counts(OTHER);
  const before = counts(STORE);

  // ---------- importar ----------
  const owner = await login("owner-a@homologacao.invalid", PHONE);
  await owner.go("/painel/produtos");
  ok("produtos: os dois botões cabem em 360", (await owner.sideScroll()) <= 0 && (await owner.page.getByRole("link", { name: "Novo produto" }).first().isVisible()), String(await owner.sideScroll()));
  await owner.shot("produtos-360");
  await owner.page.getByRole("link", { name: "Importar planilha" }).click();
  await owner.page.waitForURL(/\/painel\/produtos\/importar/);
  await owner.page.waitForTimeout(1000);
  const template = await owner.page.request.get(`${BASE}/modelo-cardapio.csv`);
  ok("modelo: baixa com BOM e o cabeçalho", template.status() === 200 && (await template.body()).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), String(template.status()));

  await owner.upload("PK\u0003\u0004resto", "cardapio.xlsx.csv", "latin1");
  await owner.page.getByText(/Salvar como > CSV UTF-8/).waitFor();
  ok("arquivo do Excel (.xlsx): explica como salvar em CSV", /CSV UTF-8/.test(await owner.body()), (await owner.body()).slice(-300));

  await owner.upload(FILE, "cardapio.csv", "latin1");
  await owner.page.getByRole("heading", { name: /Prévia/ }).waitFor();
  let text = await owner.body();
  ok("prévia: diz o que vai criar", /3 produtos, 2 categorias, 1 grupo de adicionais e 2 adicionais/.test(text), text.slice(-700));
  ok("prévia: erro por linha em linguagem simples", /Linha 6: O preço "doze"/.test(text) && /Linha 7: Informe a categoria/.test(text), text.slice(-700));
  ok("prévia: acentos do Windows-1252 lidos", /Plan Pão da casa/.test(text) && /Plan Limão/.test(text), text.slice(-700));
  ok("prévia: nada foi gravado", counts(STORE) === before, `${before} -> ${counts(STORE)}`);
  ok("prévia: sem rolagem lateral em 360", (await owner.sideScroll()) <= 0, String(await owner.sideScroll()));
  await owner.shot("previa-360");

  await owner.page.getByRole("button", { name: "Importar 3 produtos" }).click();
  await owner.page.getByRole("heading", { name: "Importação concluída" }).waitFor();
  const after = counts(STORE);
  const names = sql(`select string_agg(p.name || ':' || p.price, ',' order by p.name) from public.products p join public.categories c on c.id = p.category_id where c.restaurant_id = ${STORE} and c.name like 'Plan %'`);
  ok("gravação: 3 produtos com o preço certo; linhas inválidas fora", names === "Plan Frango:18.00,Plan Limão:8.00,Plan Pão da casa:19.90", names);
  await owner.shot("concluida-360");

  // ---------- repetir ----------
  await owner.upload(FILE, "cardapio.csv", "latin1");
  await owner.page.getByRole("heading", { name: /Prévia/ }).waitFor();
  text = await owner.body();
  ok("repetir: nada novo, 3 já existem", /Não há produto novo/.test(text) && /3 produtos já existem/.test(text), text.slice(-700));
  ok("repetir: nenhuma linha a mais no banco", counts(STORE) === after, `${after} -> ${counts(STORE)}`);
  sql(`update public.products set price = 33, name = 'Plan Limonada' where restaurant_id = ${STORE} and name = 'Plan Limão'`);
  await owner.upload(FILE, "cardapio.csv", "latin1");
  await owner.page.getByRole("heading", { name: /Prévia/ }).waitFor();
  text = await owner.body();
  ok("repetir: produto renomeado no painel não volta", /Não há produto novo/.test(text) && counts(STORE) === after, text.slice(-500));
  ok("outra loja: nada mudou", counts(OTHER) === otherBefore, `${otherBefore} -> ${counts(OTHER)}`);

  // ---------- erro num adicional: o produto espera o arquivo corrigido, e então entra completo ----------
  const cycle = (bacon) => [
    HEADER,
    "Plan Ciclo;Plan Duplo;;22,00;Plan Molhos;Ovo;2,00",
    `Plan Ciclo;Plan Duplo;;;Plan Molhos;Bacon;${bacon}`,
    "Plan Ciclo;Plan Citado;;9,00;Plan Molhos;;",
    "Plan Ciclo;Plan Simples;;7,00;;;",
  ].join("\n");
  const cycleState = () => sql(`select concat_ws('|',
    (select string_agg(p.name, ',' order by p.name) from public.products p join public.categories c on c.id = p.category_id where c.restaurant_id = ${STORE} and c.name = 'Plan Ciclo'),
    (select string_agg(a.name, ',' order by a.name) from public.addons a join public.addon_groups g on g.id = a.addon_group_id where g.restaurant_id = ${STORE} and g.name = 'Plan Molhos'),
    (select count(*) from public.product_addon_groups l join public.addon_groups g on g.id = l.addon_group_id where g.restaurant_id = ${STORE} and g.name = 'Plan Molhos'))`);
  const importNow = async () => {
    await owner.page.getByRole("button", { name: /^Importar \d/ }).click();
    await owner.page.getByRole("heading", { name: "Importação concluída" }).waitFor();
  };
  await owner.upload(cycle("abc"));
  await owner.page.getByText("Plan Citado").first().waitFor();
  text = await owner.body();
  ok("ciclo: erro no adicional deixa o produto e quem cita o grupo de fora, e diz o que fazer",
    /2 produtos ficaram inteiros de fora/.test(text) && /envie o mesmo arquivo de novo/.test(text) && /Plan Duplo/.test(text) && (await owner.sideScroll()) <= 0, text.slice(-800));
  await owner.shot("erro-360");
  await importNow();
  ok("ciclo: o resto entra, nada pela metade", cycleState() === "Plan Simples|0", cycleState());
  await owner.upload(cycle("3,00"));
  await owner.page.getByRole("button", { name: "Importar 2 produtos" }).click();
  await owner.page.getByRole("heading", { name: "Importação concluída" }).waitFor();
  const complete = "Plan Citado,Plan Duplo,Plan Simples|Bacon,Ovo|2";
  ok("ciclo: corrigido e reenviado, entra completo", cycleState() === complete, cycleState());
  await owner.upload(cycle("3,00"));
  await owner.page.getByText(/Não há produto novo/).waitFor();
  ok("ciclo: reenviar de novo não duplica", cycleState() === complete, cycleState());

  // ---------- vitrine: produto sem foto e com adicional ----------
  await owner.go("/loja/lanchonete-teste");
  await owner.page.getByText("Plan Pão da casa", { exact: true }).first().click();
  await owner.page.waitForTimeout(2000);
  text = await owner.body();
  ok("vitrine: produto importado aparece sem foto e com os adicionais", /Bacon/.test(text) && /Ovo/.test(text) && /19,90/.test(text), text.slice(-500));

  // ---------- cadastro inicial ----------
  await owner.go("/onboarding/passo-7");
  ok("cadastro inicial: atalho para a planilha", (await owner.page.getByRole("link", { name: "Importe tudo de uma vez" }).count()) === 1, (await owner.body()).slice(0, 300));
  await owner.context.close();

  // ---------- desktop ----------
  const wide = await login("owner-a@homologacao.invalid", DESKTOP);
  await wide.go("/painel/produtos/importar");
  await wide.upload(FILE.replaceAll("Plan Frango", "Plan Frango novo"), "cardapio.csv", "latin1");
  await wide.page.getByRole("heading", { name: /Prévia/ }).waitFor();
  ok("desktop: prévia sem rolagem lateral", (await wide.sideScroll()) <= 0, String(await wide.sideScroll()));
  await wide.shot("previa-pc");

  // ---------- STAFF ----------
  const staff = await login("staff-b@homologacao.invalid", PHONE);
  await staff.go("/painel/produtos");
  ok("STAFF: sem botão de importar", (await staff.page.getByRole("link", { name: "Importar planilha" }).count()) === 0);
  await staff.go("/painel/produtos/importar");
  ok("STAFF: a tela de importação volta para o painel", new URL(staff.page.url()).pathname === "/painel", staff.page.url());
  await staff.context.close();

  // ---------- 30 itens: planilha contra um a um (medida sintética: o robô não digita nem pensa como uma pessoa) ----------
  clean();
  sql(`insert into public.categories (restaurant_id, name, display_order) select ${STORE}, 'Plan Um a um', coalesce(max(display_order), 0) + 1 from public.categories where restaurant_id = ${STORE}`);
  const category = sql(`select id from public.categories where restaurant_id = ${STORE} and name = 'Plan Um a um'`);
  let start = Date.now();
  for (let i = 1; i <= 30; i++) {
    await wide.page.goto(`${BASE}/painel/produtos/novo`, { waitUntil: "load" });
    await wide.page.locator('input[name="name"]').fill(`Plan Item ${i}`);
    await wide.page.locator('select[name="categoryId"]').selectOption(category);
    await wide.page.locator('input[name="price"]').fill("12,50");
    await wide.page.getByRole("button", { name: "Salvar produto" }).click();
    await wide.page.waitForURL(/\/painel\/produtos$/, { timeout: 60000 });
  }
  const oneByOne = (Date.now() - start) / 1000;
  const manual = sql(`select count(*) from public.products where category_id = '${category}'`);
  clean();
  const thirty = [HEADER, ...Array.from({ length: 30 }, (_, i) => `Plan Planilha;Plan Item ${i + 1};;12,50;;;`)].join("\n");
  start = Date.now();
  await wide.go("/painel/produtos/importar");
  await wide.upload(thirty);
  await wide.page.getByRole("button", { name: "Importar 30 produtos" }).click();
  await wide.page.getByRole("heading", { name: "Importação concluída" }).waitFor();
  const bySheet = (Date.now() - start) / 1000;
  const imported = sql(`select count(*) from public.products p join public.categories c on c.id = p.category_id where c.restaurant_id = ${STORE} and c.name = 'Plan Planilha'`);
  ok("30 itens: os dois caminhos criam 30", manual === "30" && imported === "30", `${manual} / ${imported}`);
  console.log(`medida sintética (robô, máquina local): um a um ${oneByOne.toFixed(1)} s em 30 telas e 120 ações; planilha ${bySheet.toFixed(1)} s em 1 tela e 2 ações, sem contar o preenchimento da planilha`);

  clean();
  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch(async (error) => {
  console.error("ERRO", String(error.stack || error).slice(0, 1500));
  process.exit(2);
});
