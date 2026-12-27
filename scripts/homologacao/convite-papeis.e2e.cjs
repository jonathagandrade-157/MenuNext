/* eslint-disable @typescript-eslint/no-require-imports -- script de navegador, roda com o Playwright global */
// JON-31 / JON-27: convite de equipe e papéis, em 360 px. Só no ambiente LOCAL, com dados sintéticos.
// Nenhum e-mail é enviado (provedor desligado): o link sai do banco, como o dono copiaria da tela.
//
//   (stack local com pendentes e seed; app na porta 3111 com as chaves locais)
//   NODE_PATH=$(npm root -g) node scripts/homologacao/convite-papeis.e2e.cjs
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "../..");
const BASE = process.env.E2E_BASE_URL || "http://localhost:3111";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE)) throw new Error("este ensaio só roda contra o app local");
const SHOTS = process.env.E2E_SHOTS || "";
const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString();
const env = (name) => status.match(new RegExp(`^${name}="([^"]+)"`, "m"))[1];
const DB = env("DB_URL");
if (!/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("este ensaio só roda contra o banco local");
const API = env("API_URL");
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(API)) throw new Error("este ensaio só roda contra a API local");
const PASSWORD = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"))).password;
const sql = (q) => execFileSync("psql", [DB, "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const STORE = sql("select id from public.restaurants where slug = 'lanchonete-teste'");
const STORE_NAME = sql(`select name from public.restaurants where id = '${STORE}'`);
const NEW = "convite-nova@homologacao.invalid";
const OLD = "convite-antiga@homologacao.invalid";
const OWNER = "convite-dona@homologacao.invalid";

let fails = 0;
let total = 0;
const ok = (name, cond, extra = "") => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, cond ? "" : `-> ${extra}`);
};

(async () => {
  sql("delete from public.rate_limits");
  sql(`delete from public.restaurant_invites where email like 'convite-%@homologacao.invalid'`);
  sql(`delete from auth.users where email like 'convite-%@homologacao.invalid'`);
  const browser = await chromium.launch();
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    await context.route(/^https:\/\/[^/]*(posthog|sentry)/, (r) => r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    return page;
  };
  const go = async (page, to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 150000 });
    await page.waitForTimeout(1500);
  };
  const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const text = async (page) => (await page.locator("body").innerText()).replace(/\u00a0/g, " ");
  const where = (page) => new URL(page.url()).pathname;
  const noSideScroll = async (page, name) => {
    const side = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(`${name} em 360 px: sem rolagem lateral`, side <= 0, `${side}px`);
  };
  const terms = async (page) => {
    const button = page.getByRole("button", { name: "Aceitar e continuar" });
    if (await button.count()) {
      await page.getByRole("checkbox").first().check();
      await button.click();
      await page.waitForTimeout(2500);
    }
  };
  const login = async (page, email) => {
    sql("delete from public.rate_limits");
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('input[name="password"]').press("Enter");
    await page.waitForTimeout(5000);
  };
  const invite = (email) => sql(`select token from public.restaurant_invites where email = '${email}' order by created_at desc limit 1`);
  const role = (email) => sql(`select coalesce(string_agg(r.slug || ':' || m.role, ','), '') from public.restaurant_members m join auth.users u on u.id = m.user_id join public.restaurants r on r.id = m.restaurant_id where u.email = '${email}'`);

  // conta que já existe, sem loja
  {
    const reply = await fetch(`${API}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: env("SERVICE_ROLE_KEY"), authorization: `Bearer ${env("SERVICE_ROLE_KEY")}`, "content-type": "application/json" },
      body: JSON.stringify({ email: OLD, password: PASSWORD, email_confirm: true, user_metadata: { name: "Conta Antiga", phone: "11999990077", document: "86419753228" } }),
    });
    if (!reply.ok) throw new Error(`conta antiga: ${reply.status}`);
  }

  // o dono convida pela tela
  const owner = await open();
  await go(owner, "/cadastro?mode=login");
  await login(owner, "owner-a@homologacao.invalid");
  await go(owner, "/painel/usuarios");
  await terms(owner);
  await go(owner, "/painel/usuarios");
  for (const email of [NEW, OLD]) {
    await owner.getByRole("button", { name: /Convidar membro/ }).click();
    const dialog = owner.getByRole("dialog");
    await dialog.getByLabel(/E-mail do convidado/).fill(email);
    await dialog.getByRole("button", { name: "Gerar convite" }).click();
    await owner.waitForTimeout(3000);
    ok(`dono: convite gerado para ${email === NEW ? "conta nova" : "conta existente"}`, invite(email) !== "" && (await dialog.innerText()).includes(invite(email)), await dialog.innerText());
    await go(owner, "/painel/usuarios");
  }

  // o mesmo na tela do painel que troca o endereço (sem salvar)
  await go(owner, "/painel/informacoes");
  const current = owner.locator('input[name="slug"]');
  await current.fill("");
  await current.pressSequentially("minha-loja-31", { delay: 60 });
  ok("painel: dá para digitar o endereço com hífen, tecla a tecla", (await current.inputValue()) === "minha-loja-31", await current.inputValue());
  await current.pressSequentially("-", { delay: 60 });
  await current.blur();
  ok("painel: ao sair do campo, o hífen do fim é aparado", (await current.inputValue()) === "minha-loja-31", await current.inputValue());
  await go(owner, "/painel/usuarios");

  // conta nova: sem nome de loja e sem CPF/CNPJ
  const staff = await open();
  await go(staff, `/convite/${invite(NEW)}`);
  await staff.getByRole("link", { name: "Criar conta e entrar" }).click();
  await staff.waitForTimeout(2000);
  ok("cadastro por convite: não pede loja nem CPF/CNPJ", (await staff.locator('input[name="storeName"], input[name="document"]').count()) === 0 && (await text(staff)).includes("Entre para a equipe"), await text(staff));
  await noSideScroll(staff, "cadastro por convite");
  await shot(staff, "convite-cadastro");
  sql("delete from public.rate_limits");
  await staff.locator('input[name="name"]').fill("Pessoa Nova");
  await staff.locator('input[name="phone"]').fill("11999990078");
  await staff.locator('input[name="password"]').fill(PASSWORD);
  await staff.locator('input[name="confirmPassword"]').fill(PASSWORD);
  await staff.locator('input[name="terms"]').check();
  await staff.getByRole("button", { name: "Criar conta e entrar" }).click();
  await staff.waitForURL(/\/convite\//, { timeout: 60000 }).catch(() => {});
  await staff.waitForTimeout(2000);
  ok("volta para o convite depois do cadastro", where(staff) === `/convite/${invite(NEW)}`, `${where(staff)} ${await text(staff)}`);
  await staff.getByRole("button", { name: `Entrar na equipe de ${STORE_NAME}` }).click();
  await staff.waitForURL(/\/painel/, { timeout: 60000 });
  await staff.waitForTimeout(2500);
  await terms(staff);
  ok("entrou como equipe da loja certa", role(NEW) === "lanchonete-teste:STAFF", role(NEW));
  ok("sem documento e sem teste grátis", sql(`select count(*) from public.profiles p join auth.users u on u.id = p.user_id where u.email = '${NEW}' and p.document is null and p.trial_ends_at is null`) === "1");

  // conta existente: "Já tenho conta"
  const old = await open();
  await go(old, `/convite/${invite(OLD)}`);
  await old.getByRole("link", { name: "Já tenho conta" }).click();
  await old.waitForTimeout(2000);
  await login(old, OLD);
  ok("conta existente volta para o convite depois de entrar", where(old) === `/convite/${invite(OLD)}`, where(old));
  await old.getByRole("button", { name: `Entrar na equipe de ${STORE_NAME}` }).click();
  await old.waitForURL(/\/painel/, { timeout: 60000 });
  ok("conta existente entrou como equipe", role(OLD) === "lanchonete-teste:STAFF", role(OLD));

  // links que não valem
  const visitor = await open();
  const seen = async (name, setup, expected) => {
    sql(`delete from public.restaurant_invites where email = 'convite-morto@homologacao.invalid'`);
    sql(`insert into public.restaurant_invites (restaurant_id, email, invited_by) select '${STORE}', 'convite-morto@homologacao.invalid', id from auth.users where email = 'owner-a@homologacao.invalid'`);
    if (setup) sql(`update public.restaurant_invites set ${setup} where email = 'convite-morto@homologacao.invalid'`);
    await go(visitor, `/convite/${invite("convite-morto@homologacao.invalid")}`);
    ok(`link ${name}: mensagem clara e sem botão de entrar`, (await text(visitor)).includes(expected) && (await visitor.getByRole("button", { name: /Entrar na equipe/ }).count()) === 0, await text(visitor));
  };
  await seen("vencido", "expires_at = now() - interval '1 minute'", "Convite expirado");
  await seen("revogado", "status = 'revoked'", "Convite revogado");
  await seen("já usado", "status = 'accepted'", "Convite já utilizado");
  await go(visitor, "/convite/00000000-0000-4000-8000-000000000000");
  ok("link inexistente: mensagem clara", (await text(visitor)).includes("Convite não encontrado"), await text(visitor));
  await go(visitor, "/convite/abc");
  ok("link quebrado: mensagem clara", (await text(visitor)).includes("Convite não encontrado"), await text(visitor));

  // aberto por outra conta (já logada)
  await seen("aberto sem conta (controle)", "", "Você foi convidado!");
  const other = await open();
  await go(other, "/cadastro?mode=login");
  await login(other, "owner-z@homologacao.invalid");
  await go(other, `/convite/${invite("convite-morto@homologacao.invalid")}`);
  await other.getByRole("button", { name: /Entrar na equipe/ }).click();
  await other.waitForTimeout(3000);
  ok("outro e-mail: recusa com mensagem e continua na própria loja", (await text(other)).includes("enviado para outro e-mail") && !role("owner-z@homologacao.invalid").includes("lanchonete-teste"), await text(other));
  await shot(other, "convite-outro-email");

  // uma conta fica em uma loja só: quem já é dono de outra é recusado com explicação
  sql(`update public.restaurant_invites set email = 'owner-z@homologacao.invalid' where email = 'convite-morto@homologacao.invalid'`);
  await go(other, `/convite/${invite("owner-z@homologacao.invalid")}`);
  await other.getByRole("button", { name: /Entrar na equipe/ }).click();
  await other.waitForTimeout(3000);
  ok("dono de outra loja: recusa com mensagem e não vira equipe", (await text(other)).includes("já está associada a um restaurante") && !role("owner-z@homologacao.invalid").includes("lanchonete-teste"), await text(other));
  sql(`delete from public.restaurant_invites where email = 'owner-z@homologacao.invalid'`);

  // equipe pelo endereço direto
  const OWNER_PAGES = ["aparencia", "avaliacoes", "categorias", "clientes", "combos", "configuracoes", "delivery", "horarios", "insights", "marketing", "pagamentos", "plano", "produtos/importar", "produtos/novo", "relatorios", "usuarios", "informacoes"];
  const open200 = [];
  for (const page of OWNER_PAGES) {
    await go(staff, `/painel/${page}`);
    if (where(staff) !== "/painel") open200.push(`${page} -> ${where(staff)}`);
  }
  ok(`equipe: as ${OWNER_PAGES.length} telas do dono voltam para o início do painel`, open200.length === 0, open200.join("; "));
  for (const page of ["pedidos", "kds", "caixa", "produtos", "adicionais", "mesas"]) {
    await go(staff, `/painel/${page}`);
    ok(`equipe: abre ${page}`, where(staff) === `/painel/${page}`, where(staff));
    await noSideScroll(staff, `equipe em ${page}`);
  }
  await go(staff, "/painel/produtos");
  ok("equipe: sem botão de criar ou importar produto", (await staff.getByRole("link", { name: /Novo produto|Importar/ }).count()) + (await staff.getByRole("button", { name: /Novo produto|Importar/ }).count()) === 0, await text(staff));
  await shot(staff, "convite-equipe-produtos");
  for (let step = 1; step <= 6; step += 1) {
    await go(staff, `/onboarding/passo-${step}`);
    if (!where(staff).startsWith("/painel")) console.log("      onboarding", step, "aberto pela equipe em", where(staff));
  }
  ok("equipe: a loja não mudou passando pelo onboarding", sql(`select name from public.restaurants where id = '${STORE}'`) === STORE_NAME);

  // removida com a sessão aberta
  await go(staff, "/painel/pedidos");
  await go(owner, "/painel/usuarios");
  await owner.getByText("Pessoa Nova").first().scrollIntoViewIfNeeded();
  const card = owner.locator("li, tr, div").filter({ hasText: NEW }).filter({ has: owner.getByRole("button", { name: "Remover" }) }).last();
  await card.getByRole("button", { name: "Remover" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Remover" }).click();
  await owner.waitForTimeout(3000);
  ok("dono: removeu pela tela", role(NEW) === "" && role(OLD) === "lanchonete-teste:STAFF", `${role(NEW)} | ${role(OLD)}`);
  const before = await text(staff);
  await go(staff, "/painel/caixa");
  ok("removida: a sessão aberta perde o painel", !where(staff).startsWith("/painel"), `${where(staff)} ${before.slice(0, 80)}`);
  await shot(staff, "convite-removida");

  // quem saiu da equipe pode abrir a própria loja: o passo 1 pede o documento que o convite não pediu
  // tela desatualizada: aberta quando a conta ainda tinha documento, enviada depois que não tem mais
  sql(`update public.profiles p set document = '64209876526' from auth.users u where u.id = p.user_id and u.email = '${NEW}'`);
  await go(staff, "/onboarding/passo-1");
  ok("passo 1 não pede CPF/CNPJ a quem já informou", (await staff.locator('input[name="document"]').count()) === 0, await text(staff));
  // sem nome sugerido, o endereço acompanha o nome até a pessoa mexer no endereço
  const address = staff.locator('input[name="slug"]');
  await staff.locator('input[name="name"]').pressSequentially("Loja da Nova", { delay: 60 });
  ok("passo 1: o endereço acompanha o nome digitado", (await address.inputValue()) === "loja-da-nova", await address.inputValue());
  // o hífen no fim não some enquanto se digita; ao sair do campo, é aparado
  await address.fill("");
  await address.pressSequentially("meu-endereco-31", { delay: 60 });
  ok("passo 1: dá para digitar o endereço com hífen, tecla a tecla", (await address.inputValue()) === "meu-endereco-31", await address.inputValue());
  await address.pressSequentially("-", { delay: 60 });
  await address.blur();
  ok("passo 1: ao sair do campo, o hífen do fim é aparado", (await address.inputValue()) === "meu-endereco-31", await address.inputValue());
  await staff.locator('input[name="name"]').pressSequentially(" Centro", { delay: 60 });
  ok("passo 1: endereço editado à mão não é sobrescrito", (await address.inputValue()) === "meu-endereco-31", await address.inputValue());
  sql(`update public.profiles p set document = null from auth.users u where u.id = p.user_id and u.email = '${NEW}'`);
  await staff.locator('input[name="name"]').fill("Loja da Nova");
  await staff.locator('input[name="slug"]').fill("loja-da-nova-31");
  await staff.locator('form button[type="submit"]').click();
  await staff.waitForTimeout(3000);
  ok("envio sem o campo: nenhuma loja criada, o campo aparece e o nome continua", role(NEW) === "" && (await staff.locator('input[name="document"]').count()) === 1 && (await staff.locator('input[name="name"]').inputValue()) === "Loja da Nova", `${role(NEW)} ${await text(staff)}`);
  await go(staff, "/onboarding/passo-1");
  ok("passo 1 pede CPF/CNPJ a quem não informou", (await staff.locator('input[name="document"]').count()) === 1, await text(staff));
  await noSideScroll(staff, "passo 1 com documento");
  sql("delete from public.rate_limits");
  await staff.locator('input[name="name"]').fill("Loja da Nova");
  await staff.locator('input[name="slug"]').fill("loja-da-nova-31");
  await staff.locator('input[name="document"]').fill("75318642900");
  await staff.waitForTimeout(1500);
  await shot(staff, "convite-passo1-documento");
  await staff.locator('form button[type="submit"]').click();
  await staff.waitForURL(/\/onboarding\/passo-2/, { timeout: 60000 }).catch(() => {});
  const own = sql(`select coalesce((select p.trial_ends_at > now() from public.profiles p join auth.users u on u.id = p.user_id where u.email = '${NEW}'), false) || '|' || (select count(*) from public.restaurant_members m join auth.users u on u.id = m.user_id where u.email = '${NEW}' and m.role = 'OWNER')`);
  ok("a própria loja nasce com o teste grátis", where(staff) === "/onboarding/passo-2" && own === "true|1", `${where(staff)} ${own}`);

  // cadastro comum de dono: nada muda (pede loja e CPF/CNPJ; o passo 1 não repete o documento)
  sql("delete from public.rate_limits");
  const fresh = await open();
  await go(fresh, "/cadastro");
  await fresh.locator('input[name="name"]').fill("Pessoa Dona");
  await fresh.locator('input[name="storeName"]').fill("Loja Comum 31");
  await fresh.locator('input[name="email"]').fill(OWNER);
  await fresh.locator('input[name="phone"]').fill("11999990079");
  await fresh.locator('input[name="document"]').fill("13579246828");
  await fresh.locator('input[name="password"]').fill(PASSWORD);
  await fresh.locator('input[name="confirmPassword"]').fill(PASSWORD);
  await fresh.locator('input[name="terms"]').check();
  await fresh.locator('input[name="password"]').press("Enter");
  await fresh.waitForURL(/\/onboarding\/passo-1/, { timeout: 60000 }).catch(() => {});
  await fresh.waitForTimeout(2000);
  ok("dono comum: cadastro leva ao passo 1, sem pedir o documento de novo", where(fresh) === "/onboarding/passo-1" && (await fresh.locator('input[name="document"]').count()) === 0, `${where(fresh)} ${await text(fresh)}`);
  // enviado com Enter e um hífen no fim, sem sair do campo: o servidor apara
  await fresh.locator('input[name="slug"]').fill("");
  await fresh.locator('input[name="slug"]').pressSequentially("loja-comum-31-", { delay: 60 });
  await fresh.waitForTimeout(1500);
  await fresh.locator('input[name="slug"]').press("Enter");
  await fresh.waitForURL(/\/onboarding\/passo-2/, { timeout: 60000 }).catch(() => {});
  ok("dono comum: cria a loja e segue para o passo 2, com teste grátis", where(fresh) === "/onboarding/passo-2" && role(OWNER) === "loja-comum-31:OWNER" && sql(`select count(*) from public.profiles p join auth.users u on u.id = p.user_id where u.email = '${OWNER}' and p.trial_ends_at > now()`) === "1", `${where(fresh)} ${role(OWNER)}`);

  await browser.close();
  console.log(`RESULTADO: ${total - fails}/${total}`);
  process.exit(fails ? 1 : 0);
})().catch((error) => {
  console.log("ERRO", error.message.split("\n").slice(0, 4).join(" / "));
  process.exit(1);
});
