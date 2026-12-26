// Constantes e tipos compartilhados por Server Actions e os formulários
// client-side que as chamam. Não pode viver dentro de um arquivo "use server"
// (esses só podem exportar funções async), por isso fica separado.

export type StepActionState = {
  status: "idle" | "error";
  message?: string;
  /** Passo 1 sem CPF/CNPJ numa conta que ainda não tem: a tela passa a mostrar o campo. */
  askDocument?: boolean;
};
export const initialStepState: StepActionState = { status: "idle" };

export type AuthActionState = {
  status: "idle" | "error";
  message?: string;
  /** Cadastro por convite num banco que ainda exige CPF/CNPJ: a tela passa a mostrar o campo. */
  askDocument?: boolean;
};
export const initialAuthState: AuthActionState = { status: "idle" };

// Recuperação de senha: o pedido do link termina em "success" (a tela troca o formulário por um aviso).
export type PasswordResetActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialPasswordResetState: PasswordResetActionState = { status: "idle" };

// Diferente de StepActionState: aqui precisamos distinguir "sucesso" do
// estado inicial "idle" (o formulário fica na mesma página, num modal, em
// vez de navegar para o próximo passo — não dá pra usar "voltou pra idle"
// como sinal de sucesso).
export type CategoryActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialCategoryState: CategoryActionState = { status: "idle" };

// Mesmo formato de CategoryActionState — mantido separado (não compartilhado)
// porque produto e categoria evoluem por sprints diferentes e podem divergir.
export type ProductActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialProductState: ProductActionState = { status: "idle" };

// Mesmo formato de CategoryActionState/ProductActionState — grupos e itens
// de adicionais evoluem juntos (mesma tela), então compartilham um único
// tipo de estado de formulário.
export type AddonActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialAddonState: AddonActionState = { status: "idle" };

// Mesmo formato de CategoryActionState/ProductActionState/AddonActionState.
export type ComboActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialComboState: ComboActionState = { status: "idle" };

// Mesmo motivo dos tipos acima — movidos de src/lib/actions/{delivery,
// horarios,pagamentos,informacoes,aparencia}.ts (JON-20): um arquivo
// "use server" só pode exportar funções async, então essas constantes
// nunca podiam viver ali. Cada tela tinha o objeto declarado localmente
// (aparentemente antes de este arquivo existir/ser seguido) — o Next.js
// passou a validar isso estritamente e as 3 rotas em produção quebravam
// com "A 'use server' file can only export async functions, found object.".
export type DeliveryConfigActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialDeliveryConfigState: DeliveryConfigActionState = { status: "idle" };

export type HorariosActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialHorariosState: HorariosActionState = { status: "idle" };

export type PagamentosActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialPagamentosState: PagamentosActionState = { status: "idle" };

export type InformacoesActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialInformacoesState: InformacoesActionState = { status: "idle" };

export type AparenciaActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialAparenciaState: AparenciaActionState = { status: "idle" };

// Convites de equipe (JON-27) — diferente dos tipos acima porque, no
// sucesso, a tela precisa do link do convite recém-criado (inviteUrl) para
// mostrar o botão "Copiar link" — não dá pra enviar e-mail de verdade ainda
// (Resend sem domínio verificado), então o link é a única forma de
// compartilhar o convite.
/** "sent" = e-mail aceito pelo provedor; "failed" = provedor recusou/indisponível; "off" = envio não configurado. */
export type InviteEmailStatus = "sent" | "failed" | "off";
export type InviteActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  inviteUrl?: string;
  emailStatus?: InviteEmailStatus;
};
export const initialInviteState: InviteActionState = { status: "idle" };

// Configurações da plataforma (/master/configuracoes) — mesmo formato de
// CategoryActionState/ProductActionState.
export type PlatformSettingsActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialPlatformSettingsState: PlatformSettingsActionState = { status: "idle" };

export type TrialExtensionActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialTrialExtensionState: TrialExtensionActionState = { status: "idle" };

export type RestaurantFeatureActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialRestaurantFeatureState: RestaurantFeatureActionState = { status: "idle" };

// Contato e bio do restaurante (/painel/configuracoes) — mesmo formato de
// CategoryActionState/ProductActionState.
export type ContactInfoActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialContactInfoState: ContactInfoActionState = { status: "idle" };

// Zonas de entrega por bairro (/painel/delivery) — mesmo formato de
// CategoryActionState/ProductActionState.
export type DeliveryZoneActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialDeliveryZoneState: DeliveryZoneActionState = { status: "idle" };

// Cor primária do tema da loja (/painel/aparencia) — mesmo formato de
// CategoryActionState/ProductActionState.
export type ThemeColorActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialThemeColorState: ThemeColorActionState = { status: "idle" };

// Banner promocional da loja (/painel/aparencia).
export type BannerActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialBannerState: BannerActionState = { status: "idle" };

// Cupons de desconto (/painel/marketing) — mesmo formato de
// CategoryActionState/ProductActionState.
export type CouponActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialCouponState: CouponActionState = { status: "idle" };

// Promoções automáticas (/painel/marketing).
export type PromotionActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialPromotionState: PromotionActionState = { status: "idle" };

// Planos de assinatura (/master/assinaturas) e configurações de billing —
// mesmo formato de CategoryActionState/ProductActionState.
export type PlanActionState = { status: "idle" | "success" | "error"; message?: string };
export const initialPlanState: PlanActionState = { status: "idle" };

export const WEEK_DAYS = [
  { value: 0, label: "Domingo" },
  { value: 1, label: "Segunda" },
  { value: 2, label: "Terça" },
  { value: 3, label: "Quarta" },
  { value: 4, label: "Quinta" },
  { value: 5, label: "Sexta" },
  { value: 6, label: "Sábado" },
] as const;
