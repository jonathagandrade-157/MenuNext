import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// JON-118, controles 7 e 8 — inventário do que o app expõe.
//
// Toda Server Action, toda rota e toda página é lida do código e precisa estar classificada aqui. Surgindo uma nova sem
// classificação, o teste falha. Cada classe exige, no próprio corpo, a marca do guarda correspondente.
// O que o banco decide (RPC e tabelas) é exercido por papel e por loja em supabase/pending/tests/controle_acesso.sql.
// ---------------------------------------------------------------------------

const SRC = path.resolve(__dirname, "..");
const APP = path.join(SRC, "app");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

const rel = (from: string, file: string) => path.relative(from, file).split(path.sep).join("/");
const sources = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
const read = (f: string) => fs.readFileSync(f, "utf8");
const hasFileDirective = (source: string) => /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use server["']/.test(source);

type Class = "dono" | "master" | "membro" | "banco" | "limitado";

/** Marca exigida no corpo da ação. */
const EVIDENCE: Record<Class, RegExp> = {
  dono: /\b(requireOwnerAction|requireOwnerPage|requireOwner)\(/,
  master: /\brequireMasterPage\(/, // rede do Master + is_platform_admin + segundo fator
  membro: /\b(requireMember|requireRestaurant)\(|\.auth\.getUser\(/, // exige sessão; o que grava passa por RLS/RPC
  banco: /\.rpc\("(cash_open|cash_close|cash_record_movement|advance_order_status|cancel_order|assign_courier|mark_station_ready|is_slug_available)"/,
  limitado: /\bcheckIpRateLimit\(/, // pública, com limite por IP
};

const ACTIONS: Record<string, Partial<Record<Class, string[]>>> = {
  "addons": {
    dono: ["createAddonGroupAction", "updateAddonGroupAction", "toggleAddonGroupActiveAction", "deleteAddonGroupAction", "moveAddonGroupAction", "createAddonAction", "updateAddonAction", "deleteAddonAction", "moveAddonAction", "addProductAddonGroupAction", "removeProductAddonGroupAction", "moveProductAddonGroupAction"],
    membro: ["toggleAddonAvailableAction"],
  },
  "aparencia": { dono: ["uploadLogoAction", "uploadCoverAction", "saveThemeColorAction", "saveBannerAction"] },
  "auth": { limitado: ["signUpAction", "signInAction"] },
  "bagAvailability": { limitado: ["getBagAvailabilityAction"] },
  "cartReminder": { limitado: ["setCartReminderAction", "optOutCartReminderAction"] },
  "cashSession": { banco: ["openCashAction", "closeCashAction", "recordCashMovementAction"] },
  "categories": { dono: ["createCategoryAction", "updateCategoryAction", "toggleCategoryActiveAction", "deleteCategoryAction", "moveCategoryAction"] },
  "checkoutQuote": { limitado: ["getCheckoutQuoteAction"] },
  "combos": { dono: ["createComboAction", "updateComboAction", "toggleComboAvailableAction", "deleteComboAction", "moveComboAction", "addComboItemAction", "updateComboItemAction", "removeComboItemAction", "moveComboItemAction", "uploadComboImageAction", "removeComboImageAction"] },
  "configuracoes": { dono: ["toggleRestaurantStatusAction", "saveContactInfoAction"] },
  "counterOrders": { membro: ["createCounterOrderAction", "getCounterProductDetailAction", "getCounterQuoteAction", "previewCounterPromotionAction", "validateCounterCouponAction"] },
  "couponValidate": { limitado: ["validateCouponAction"] },
  "coupons": { dono: ["createCouponAction", "updateCouponAction", "toggleCouponActiveAction", "deleteCouponAction"] },
  "courier": { banco: ["assignCourierAction"] },
  "courierLink": { limitado: ["courierAdvanceAction"] },
  "customerNotes": { dono: ["addCustomerNoteAction"] },
  "delivery": { dono: ["saveDeliveryConfigAction"] },
  "deliveryDelay": { membro: ["setShiftDelayAction"], limitado: ["getCheckoutDelayAction"] },
  "deliveryLookup": { limitado: ["lookupDeliveryAction"] },
  "deliveryZones": { dono: ["createDeliveryZoneAction", "updateDeliveryZoneAction", "toggleDeliveryZoneActiveAction", "deleteDeliveryZoneAction"] },
  "horarios": { dono: ["saveHorariosConfigAction"] },
  "informacoes": { dono: ["saveInformacoesAction"] },
  "invites": { dono: ["createInviteAction", "revokeInviteAction", "resendInviteAction", "removeMemberAction"], membro: ["acceptInviteAction"] },
  "legalAcceptance": { membro: ["acceptTermsAction"] },
  "loyalty": { dono: ["saveLoyaltyAction"] },
  "loyaltyStatus": { limitado: ["loyaltyStatusAction"] },
  "master": { master: ["updatePlatformSettingsAction", "extendTrialAction", "setRestaurantFeatureAction"] },
  "menuImport": { dono: ["importMenuAction"] },
  "onboarding": {
    dono: ["skipOnboardingStepAction", "savePasso2Action", "savePasso3Action", "savePasso4Action", "savePasso5Action", "savePasso6Action", "savePasso7Action"],
    membro: ["savePasso1Action"],
    banco: ["checkSlugAvailability"],
  },
  "orders": { banco: ["advanceOrderStatusAction", "cancelOrderAction"], limitado: ["submitOrderAction"] },
  "pagamentos": { dono: ["savePagamentosConfigAction"] },
  "passwordReset": { limitado: ["requestPasswordResetAction", "updatePasswordAction"] },
  "pendingPayment": { membro: ["getPendingPaymentLinkAction"] },
  "plans": { master: ["createPlanAction", "updatePlanAction", "togglePlanActiveAction", "deletePlanAction", "updateBillingSettingsAction", "updateSubscriptionProviderAction"] },
  "products": {
    dono: ["createProductAction", "updateProductAction", "toggleProductFeaturedAction", "moveProductAction", "deleteProductAction", "addProductImageAction", "removeProductImageAction", "moveProductImageAction", "setPrimaryProductImageAction"],
    membro: ["toggleProductAvailableAction"],
  },
  "promotionPreview": { limitado: ["previewPromotionAction"] },
  "promotions": { dono: ["createPromotionAction", "updatePromotionAction", "togglePromotionActiveAction", "deletePromotionAction"] },
  "repeatOrder": { limitado: ["repeatOrderAction"] },
  "review": { limitado: ["submitReviewAction"] },
  "scheduleOrder": { limitado: ["submitScheduledOrderAction"] },
  "scheduling": { dono: ["saveSchedulingAction"] },
  "soldOut": { membro: ["listShiftItemsAction"] },
  "stations": { banco: ["markStationReadyAction"] },
  "subscription": { membro: ["subscribeToPlanAction"] },
  "tableOrder": { limitado: ["submitTableOrderAction"] },
  "tables": { dono: ["createTableAction", "setTableActiveAction", "setTableKioskAction", "newTableCodeAction"], membro: ["closeTableBillAction"] },
};

/** Ações cujo guarda não tem a marca da classe: cada uma com a marca própria. */
const OWN_EVIDENCE: Record<string, RegExp> = {
  "auth:signOutAction": /\.auth\.signOut\(/, // encerra a própria sessão
  "deliveryDelay:getShiftDelayAction": /\breadState\(/, // readState começa por requireMember (conferido abaixo)
};

function actionBodies(source: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of source.split(/^(?=export )/m)) {
    const name = /^export\s+(?:async\s+function|function|const)\s+(\w+)/.exec(block)?.[1];
    // o corpo termina na primeira linha que é só "}" (fim da função de topo); o resto é código de fora dela
    if (name) out.set(name, block.slice(0, block.search(/^\}/m) + 1 || block.length));
    else if (/^export\s+(?!type\b|interface\b)/.test(block)) out.set(block.split("\n")[0], block);
  }
  return out;
}

describe("Server Actions: inventário do código", () => {
  const files = sources.filter((f) => hasFileDirective(read(f)));

  it("só existem em src/lib/actions e nenhuma é declarada dentro de outra função", () => {
    expect(files.filter((f) => !rel(SRC, f).startsWith("lib/actions/")).map((f) => rel(SRC, f))).toEqual([]);
    const inline = sources.filter((f) => !hasFileDirective(read(f)) && /^\s+["']use server["'];?\s*$/m.test(read(f)));
    expect(inline.map((f) => rel(SRC, f))).toEqual([]);
  });

  it("toda ação exportada está classificada, e não sobra classificação", () => {
    const found = files.flatMap((f) => [...actionBodies(read(f)).keys()].map((n) => `${path.basename(f, ".ts")}:${n}`)).sort();
    const listed = [
      ...Object.entries(ACTIONS).flatMap(([file, classes]) => Object.values(classes).flat().map((n) => `${file}:${n}`)),
      ...Object.keys(OWN_EVIDENCE),
    ].sort();
    expect(found).toEqual(listed);
  });

  it("cada ação tem no corpo o guarda da sua classe", () => {
    const missing: string[] = [];
    for (const file of files) {
      const name = path.basename(file, ".ts");
      for (const [action, body] of actionBodies(read(file))) {
        const own = OWN_EVIDENCE[`${name}:${action}`];
        const cls = (Object.entries(ACTIONS[name] ?? {}) as [Class, string[]][]).find(([, list]) => list.includes(action))?.[0];
        const evidence = own ?? (cls && EVIDENCE[cls]);
        if (evidence && !evidence.test(body)) missing.push(`${name}:${action} (${cls ?? "própria"})`);
      }
    }
    expect(missing).toEqual([]);
    const delay = read(path.join(SRC, "lib/actions/deliveryDelay.ts"));
    expect(delay).toMatch(/async function readState\(\)[^\n]*\{\s*\n\s*const \{[^}]*\} = await requireMember\(\);/);
  });
});

// ---------------------------------------------------------------------------
// Controles 1 e 3 — nada do navegador alcança o que usa a chave de servidor.
// Segue as importações a partir de todo arquivo "use client"; a fronteira é o arquivo "use server" (o navegador recebe
// dele só a referência da ação, não o código).
// ---------------------------------------------------------------------------
function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  const found = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  return found ?? null;
}

/** Importações que chegam ao navegador: `import type` e `export type` somem na compilação. */
function runtimeImports(source: string): string[] {
  const statements = source.match(/^(?:import|export)\s(?!type\s)[^;]*?from\s*["'][^"']+["']|^import\s*["'][^"']+["']|\bimport\(\s*["'][^"']+["']\s*\)/gm) ?? [];
  return statements.map((s) => /["']([^"']+)["']\s*\)?$/.exec(s)![1]);
}

describe("navegador: o que os componentes cliente alcançam", () => {
  const clientRoots = sources.filter((f) => /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(read(f)));
  const reached = new Map<string, string>(); // arquivo -> quem o importou
  const queue = [...clientRoots];
  for (const f of clientRoots) reached.set(f, "use client");
  while (queue.length) {
    const file = queue.pop()!;
    for (const spec of runtimeImports(read(file))) {
      const target = resolveImport(file, spec);
      if (!target || reached.has(target) || hasFileDirective(read(target))) continue;
      reached.set(target, rel(SRC, file));
      queue.push(target);
    }
  }

  it("encontra componentes cliente e segue as importações deles", () => {
    expect(clientRoots.length).toBeGreaterThan(30);
    expect([...reached.keys()].map((f) => rel(SRC, f))).toContain("lib/supabase/client.ts");
  });

  it("nenhum deles chega à chave de servidor", () => {
    const forbidden = /createAdminClient|SUPABASE_SERVICE_ROLE_KEY|process\.env\.(?!NEXT_PUBLIC_|NODE_ENV\b)[A-Z_]+/;
    const leaks = [...reached].filter(([f]) => forbidden.test(read(f))).map(([f, by]) => `${rel(SRC, f)} (importado por ${by})`);
    expect(leaks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Controle 8 — o que cada ação aceita do formulário. Campo novo tem de entrar aqui depois de revisado; dono, papel,
// plano e valores internos não vêm do cliente (no banco, controle_acesso.sql confere as colunas concedidas).
// ---------------------------------------------------------------------------
const ADDRESS = "zip street number complement neighborhood city state";
const acceptedFields: Record<string, string> = {
  addons: "name description isRequired isActive groupId addonGroupId isAvailable price addonId minSelections maxSelections",
  aparencia: "logo cover theme_primary_color banner_enabled banner_message",
  auth: "next storeName name email phone document password confirmPassword terms",
  categories: "name description station categoryId halfMax halfRule previousStation previousHalf",
  combos: "name description isAvailable itemsJson image price comboId",
  configuracoes: "contact_whatsapp contact_email bio",
  coupons: "code discount_type discount_value min_order_value max_uses expires_at couponId",
  delivery:
    "service_delivery service_pickup delivery_fee_method delivery_fee delivery_radius_km minimum_order_value free_delivery_threshold estimated_delivery_min_minutes estimated_delivery_max_minutes",
  deliveryZones: "neighborhood delivery_fee minimum_order_value estimated_time_min_minutes estimated_time_max_minutes zoneId",
  informacoes: `name slug ${ADDRESS}`,
  invites: "email",
  legalAcceptance: "terms",
  master: "supportEmail supportWhatsapp restaurantId days feature enabled", // só o Master, que escolhe a loja
  menuImport: "file intent",
  onboarding: `name slug document ${ADDRESS} service_delivery service_pickup delivery_fee delivery_radius_km payment_pix payment_cash payment_card payment_pix_key description price categoryId newCategoryName image`,
  pagamentos: "payment_pix payment_cash payment_card payment_pix_key payment_pix_key_type payment_pix_holder_name payment_pix_city",
  passwordReset: "email password confirmPassword",
  plans: "name description price planId asaasWebhookToken", // só o Master
  products: "name description categoryId isAvailable price cost productId images",
  promotions: "promotionId",
};
/** Nomes montados em tempo de execução: a lista é do que aparece no código. */
const dynamicFields: Record<string, string[]> = {
  addons: ["field"],
  horarios: ["`is_open_${value}`", "`period_count_${value}`", "`opens_at_${value}_${period}`", "`closes_at_${value}_${period}`"],
  onboarding: ["`is_open_${value}`", "`opens_at_${value}`", "`closes_at_${value}`"],
  products: ["field"],
};

describe("ações de servidor: campos aceitos do formulário", () => {
  const dir = path.join(SRC, "lib/actions");
  const actions = sources.filter((f) => f.startsWith(dir + path.sep) && hasFileDirective(read(f)));
  // inclui os ajudantes do tipo parseIntField(formData, "nome"); o segundo argumento de humanCheckError é o nome da ação
  const literal = /(?:(?:formData|fd|data)\.(?:get|getAll)\(|\b(?!humanCheckError\b)\w+\(\s*formData\s*,)\s*["']([^"']+)["']/g;
  const dynamic = /(?:formData|fd)\.(?:get|getAll)\(\s*(?!["'])([^)]+?)\s*\)/g;
  const collect = (re: RegExp) =>
    Object.fromEntries(
      actions
        .map((f) => [path.basename(f, ".ts"), [...new Set([...read(f).matchAll(re)].map((m) => m[1]))].sort()] as const)
        .filter(([, names]) => names.length > 0),
    );

  it("cada campo lido está na lista revisada", () => {
    expect(collect(literal)).toEqual(Object.fromEntries(Object.entries(acceptedFields).map(([k, v]) => [k, v.split(" ").sort()])));
    expect(collect(dynamic)).toEqual(Object.fromEntries(Object.entries(dynamicFields).map(([k, v]) => [k, [...v].sort()])));
  });

  it("nenhuma ação recebe o formulário inteiro", () => {
    const whole = actions.filter((f) => /Object\.fromEntries\(\s*formData|formData\.(?:entries|keys|forEach)\b|of\s+formData\b|\.\.\.formData/.test(read(f)));
    expect(whole.map((f) => rel(SRC, f))).toEqual([]);
  });

  it("dono, papel, plano e loja não são campos de formulário fora do Master", () => {
    const sensitive = /^(owner|owner_id|user_id|userId|role|plan|plan_id|is_master|restaurant_id|restaurantId|subscription_status|trial_status)$/;
    const found = Object.entries(acceptedFields)
      .filter(([file]) => file !== "master" && file !== "plans")
      .flatMap(([file, fields]) => fields.split(" ").filter((f) => sensitive.test(f)).map((f) => `${file}: ${f}`));
    expect(found).toEqual([]);
  });
});

/** Rotas e arquivos especiais: a marca do guarda (ou, nas públicas, do que limita o que respondem). */
const ROUTES: Record<string, RegExp> = {
  "api/cron/billing-reconcile/route.ts": /safeEqual\(request\.headers\.get\("authorization"\), `Bearer \$\{secret\}`\)/,
  "api/cron/purge-expired/route.ts": /safeEqual\(request\.headers\.get\("authorization"\), `Bearer \$\{secret\}`\)/,
  "api/csp-report/route.ts": /readBodyLimited\(request, MAX_BODY_BYTES\)/, // pública: corpo limitado, só registra resumo
  "api/funil/route.ts": /checkIpRateLimit\(/,
  "api/webhooks/asaas/route.ts": /request\.headers\.get\("asaas-access-token"\)/,
  "api/webhooks/ifood/route.ts": /request\.headers\.get\("x-ifood-signature"\)/,
  "api/webhooks/mercadopago/route.ts": /request\.headers\.get\("x-signature"\)/,
  "auth/confirmar/route.ts": /exchangeCodeForSession\(code\)/,
  "loja/[slug]/icone/[size]/route.tsx": /getCachedPublicRestaurant\(slug\)/, // pública: só a loja publicada
  "loja/[slug]/manifest.webmanifest/route.ts": /getCachedPublicRestaurant\(slug\)/, // pública: só a loja publicada
  "painel.webmanifest/route.ts": /Response\.json\(PANEL_MANIFEST/, // constante
  "painel/relatorios/exportar/route.ts": /membership\?\.role !== "OWNER"/,
  "robots.ts": /MetadataRoute\.Robots/,
  "sitemap.ts": /MetadataRoute\.Sitemap/,
};

type PageClass = "dono" | "master" | "sessao" | "onboarding" | "publica" | "semDados";

const PAGE_EVIDENCE: Record<Exclude<PageClass, "publica" | "semDados">, RegExp> = {
  dono: /await requireOwnerPage\(\)/,
  master: /await requireMasterPage\(\)/,
  sessao: /await getAuthedUser\(\)[\s\S]*redirect\("\/cadastro"\)/,
  onboarding: /await require(OnboardingStep\(\d\)|OnboardingCompleted\(\))/,
};

const PAGES: Record<PageClass, string[]> = {
  dono: [
    ...["aparencia", "avaliacoes", "categorias", "clientes", "combos", "configuracoes", "delivery", "horarios", "insights", "marketing", "pagamentos", "plano", "produtos/importar", "produtos/novo", "relatorios", "usuarios"].map((p) => `painel/${p}/page.tsx`),
  ],
  sessao: [
    ...["", "adicionais/", "ajuda/", "caixa/", "kds/", "mesas/", "pedidos/", "produtos/"].map((p) => `painel/${p}page.tsx`),
    "painel/layout.tsx",
  ],
  master: ["master/page.tsx", "master/assinaturas/page.tsx", "master/auditoria/page.tsx", "master/configuracoes/page.tsx", "master/metricas/page.tsx", "master/restaurantes/page.tsx", "master/restaurantes/[id]/page.tsx"],
  onboarding: [...[1, 2, 3, 4, 5, 6, 7].map((n) => `onboarding/passo-${n}/page.tsx`), "onboarding/loja-pronta/page.tsx"],
  // não leem dado nenhum: tela ainda sem função ou só redirecionamento
  semDados: ["master/suporte/page.tsx", "master/usuarios/page.tsx", "painel/informacoes/page.tsx"],
  publica: [
    "layout.tsx", "page.tsx", "cadastro/page.tsx", "privacidade/page.tsx", "termos/page.tsx", "recuperar-senha/page.tsx", "redefinir-senha/page.tsx", "master-mfa/page.tsx",
    "convite/[token]/page.tsx", "entregas/[token]/page.tsx",
    ...["layout.tsx", "page.tsx", "agendar/page.tsx", "checkout/page.tsx", "lembrete/[token]/page.tsx", "mesa/[code]/page.tsx", "pedido/[orderId]/page.tsx", "pedido/[orderId]/rastreamento/page.tsx", "produto/[productId]/page.tsx", "sacola/page.tsx", "totem/[code]/page.tsx"].map((p) => `loja/[slug]/${p}`),
  ],
};

const appFiles = walk(APP).filter((f) => !/\.test\.tsx?$/.test(f));

describe("rotas e páginas: inventário do código", () => {
  it("toda rota está classificada e tem a marca do guarda", () => {
    const found = appFiles.filter((f) => /(^|\/)(route\.tsx?|sitemap\.tsx?|robots\.tsx?|manifest\.ts|opengraph-image\.\w+|icon\.tsx)$/.test(rel(APP, f))).map((f) => rel(APP, f)).sort();
    expect(found).toEqual(Object.keys(ROUTES).sort());
    for (const [file, evidence] of Object.entries(ROUTES)) expect(read(path.join(APP, file)), file).toMatch(evidence);
  });

  it("toda página está classificada", () => {
    const found = appFiles.map((f) => rel(APP, f)).filter((f) => /(^|\/)(page|layout)\.tsx$/.test(f) && f !== "master/layout.tsx").sort();
    expect(found).toEqual(Object.values(PAGES).flat().sort());
  });

  it("página protegida chama o guarda da sua classe", () => {
    for (const [cls, evidence] of Object.entries(PAGE_EVIDENCE)) {
      for (const file of PAGES[cls as PageClass]) expect(read(path.join(APP, file)), `${file} (${cls})`).toMatch(evidence);
    }
    for (const file of PAGES.semDados) expect(read(path.join(APP, file)), file).not.toMatch(/@\/lib\/(tenant|supabase|actions)/);
  });

  it("o layout do Master confere rede, papel e segundo fator", () => {
    const layout = read(path.join(APP, "master/layout.tsx"));
    for (const mark of [/await assertMasterNetwork\(\)/, /await isPlatformAdmin\(supabase\)/, /if \(!isAdmin\) redirect\(/, /await assertMasterMfa\(supabase\)/]) expect(layout).toMatch(mark);
  });
});
