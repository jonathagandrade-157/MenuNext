"use server";

import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isValidDocument, normalizeDocument } from "@/lib/document";
import type { AuthActionState } from "@/lib/form-state";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";
import { PASSWORD_MIN_LENGTH, validatePassword } from "@/lib/password";
import { inviteTokenFromPath, safeNextPath } from "@/lib/safeRedirect";
import { checkIpRateLimit, checkRateLimit, hashIdentifier, tooManyAttemptsMessage } from "@/lib/rateLimit";
import { callPublicRpc } from "@/lib/publicRpc";
import { humanCheckError } from "@/lib/humanCheck";
import { requireInput } from "@/lib/actionInput";

/** Mesma resposta para e-mail e CPF/CNPJ já usados: o cadastro não diz quem tem conta (JON-118, controle 15). */
const SIGNUP_REFUSED = "Não foi possível criar a conta com esses dados. Se você já tem conta, entre ou recupere a senha.";

function friendlyAuthError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("already registered") || normalized.includes("already exists")) return SIGNUP_REFUSED;
  // A violação do índice único de documento acontece dentro do trigger que
  // cria o profile, disparado durante o próprio signUp() — é o desempate
  // final para corrida entre dois cadastros simultâneos com o mesmo
  // CPF/CNPJ (a pré-checagem via is_document_eligible reduz a chance, mas
  // não fecha a corrida sozinha).
  if (normalized.includes("profiles_document_unique") || normalized.includes("duplicate key")) return SIGNUP_REFUSED;
  // O trigger recusa qualquer cadastro sem CPF/CNPJ válido (ou sem
  // documento nenhum) — inclusive uma chamada direta à API de auth que
  // não passe pelo formulário. Na UI normal isso nunca deveria acontecer,
  // porque o document já é validado antes de chamar signUp().
  if (normalized.includes("document_required")) {
    return "É obrigatório informar um CPF ou CNPJ válido para criar sua conta.";
  }
  if (normalized.includes("password should be at least") || normalized.includes("password")) {
    return `A senha não foi aceita. Use pelo menos ${PASSWORD_MIN_LENGTH} caracteres, misturando letras e números.`;
  }
  if (normalized.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos.";
  }
  if (normalized.includes("email not confirmed")) {
    return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
  }
  if (normalized.includes("rate limit")) {
    return "Muitas tentativas seguidas. Aguarde um instante e tente novamente.";
  }
  return "Não foi possível concluir a operação. Tente novamente em instantes.";
}

/** Só redireciona para um "next" vindo de formData se for um destino conhecido e interno (ver
 * lib/safeRedirect.ts) — nunca para uma URL arbitrária vinda de input do usuário (open redirect).
 * No login vale o convite OU a página protegida que o usuário tentou abrir; no cadastro novo só o convite. */
function safeNext(formData: FormData, allowPanel: boolean): string | null {
  return safeNextPath(formData.get("next"), { allowPanel });
}

export async function signUpAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  requireInput([formData, "form"]);
  const storeName = String(formData.get("storeName") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const document = normalizeDocument(String(formData.get("document") ?? ""));
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");
  const termsAccepted = formData.get("terms") === "on";
  // Quem veio de um convite entra numa loja que já existe: não informa loja nem documento (JON-31).
  const inviteToken = inviteTokenFromPath(safeNext(formData, false));

  // Freia criação de contas em massa (cada conta ganha um teste grátis de 30 dias).
  const signupLimit = await checkIpRateLimit("cadastro:ip", { limit: 5, windowSeconds: 600 });
  if (!signupLimit.allowed) return { status: "error", message: tooManyAttemptsMessage(signupLimit.retryAfterSeconds) };
  const signupHuman = await humanCheckError(formData, "cadastro");
  if (signupHuman) return { status: "error", message: signupHuman };

  if (!inviteToken && !storeName) return { status: "error", message: "Informe o nome da sua loja." };
  if (!name) return { status: "error", message: "Informe seu nome." };
  if (!email) return { status: "error", message: "Informe um e-mail válido." };
  if (!phone) return { status: "error", message: "Informe um telefone para contato." };
  if ((!inviteToken || document) && !isValidDocument(document)) {
    return { status: "error", message: "Informe um CPF ou CNPJ válido." };
  }
  const passwordCheck = validatePassword(password, { email, name });
  if (!passwordCheck.ok) {
    return { status: "error", message: passwordCheck.error };
  }
  if (password !== confirmPassword) {
    return { status: "error", message: "As senhas não coincidem." };
  }
  if (!termsAccepted) {
    return { status: "error", message: "Você precisa aceitar os Termos de Uso para continuar." };
  }

  const supabase = await createClient();

  if (inviteToken) {
    // Avisa antes de criar a conta. Quem garante é o banco: o gatilho só dispensa o documento com convite válido.
    const { data: rows, error: lookupError } = await supabase.rpc("get_restaurant_invite_by_token", { p_token: inviteToken });
    if (lookupError) return { status: "error", message: "Não foi possível conferir o convite. Tente novamente em instantes." };
    const invite = (Array.isArray(rows) ? rows[0] : rows) as { email: string; status: string } | undefined;
    if (invite?.status !== "pending") {
      return { status: "error", message: "Este convite não vale mais. Peça um novo link ao dono da loja." };
    }
    if (invite.email !== email.toLowerCase()) {
      return { status: "error", message: "Use o e-mail que recebeu o convite." };
    }
  } else {
    // Pré-checagem de elegibilidade (UX): dá um erro claro antes de tentar
    // criar a conta. Não é a garantia de concorrência — essa é o UNIQUE
    // constraint em profiles.document, verificado de novo dentro do trigger
    // que roda durante o signUp() logo abaixo.
    // is_document_eligible só é executável pelo servidor (migration 20261027020000): o visitante não consulta
    // CPF/CNPJ direto pela API. Se a consulta falhar, o cadastro segue e o gatilho do banco decide.
    const { data: eligible, error: eligibilityError } = await callPublicRpc<boolean>("is_document_eligible", {
      p_document: document,
    });
    if (!eligibilityError && eligible === false) return { status: "error", message: SIGNUP_REFUSED };
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // Prova do aceite (LGPD/contrato): quando e qual versão dos textos legais a
    // pessoa aceitou, guardado nos metadados do usuário (sem migration).
    options: {
      data: {
        name,
        phone,
        // vai só o hash: os metadados ficam gravados na conta, e o código do convite não precisa ficar lá
        ...(inviteToken
          ? { invite_hash: createHash("sha256").update(inviteToken).digest("hex"), ...(document && { document }) }
          : { document, store_name: storeName }),
        terms_accepted_at: new Date().toISOString(),
        terms_version: LEGAL_LAST_UPDATED,
      },
    },
  });

  if (error) {
    if (inviteToken && !document && /database error|document_required/i.test(error.message)) {
      return { status: "error", askDocument: true, message: "Informe um CPF ou CNPJ para concluir o cadastro." };
    }
    return { status: "error", message: friendlyAuthError(error.message) };
  }

  // Confirmação de e-mail está desativada no projeto Supabase, então signUp()
  // já retorna uma sessão ativa. O restaurante é criado no Passo 1 do
  // onboarding (usuário já autenticado), não aqui.
  if (!data.session) {
    return {
      status: "error",
      message: "Não foi possível concluir o cadastro. Tente novamente.",
    };
  }

  redirect(safeNext(formData, false) ?? "/onboarding/passo-1?welcome=1");
}

export async function signInAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  requireInput([formData, "form"]);
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { status: "error", message: "Informe e-mail e senha." };
  }

  // Freia adivinhação de senha: por IP (1 pessoa tentando muitas contas) e por conta (muitos IPs numa conta).
  const byIp = await checkIpRateLimit("login:ip", { limit: 10, windowSeconds: 60 });
  if (!byIp.allowed) return { status: "error", message: tooManyAttemptsMessage(byIp.retryAfterSeconds) };
  const loginHuman = await humanCheckError(formData, "login");
  if (loginHuman) return { status: "error", message: loginHuman };
  const byAccount = await checkRateLimit("login:conta", hashIdentifier(email), { limit: 10, windowSeconds: 600 });
  if (!byAccount.allowed) return { status: "error", message: tooManyAttemptsMessage(byAccount.retryAfterSeconds) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { status: "error", message: friendlyAuthError(error.message) };
  }

  redirect(safeNext(formData, true) ?? "/painel");
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
