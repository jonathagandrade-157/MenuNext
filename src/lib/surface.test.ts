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
