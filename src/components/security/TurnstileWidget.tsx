"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

type TurnstileApi = {
  render: (el: HTMLElement, options: { sitekey: string; theme?: string; action?: string; callback?: (token: string) => void; "expired-callback"?: () => void; "error-callback"?: (code?: string) => boolean; "timeout-callback"?: () => void; "unsupported-callback"?: () => void }) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
    __menunextTurnstileReady?: () => void;
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__menunextTurnstileReady";
/** Sem token neste prazo, o cliente vê o aviso. O desafio continua na tela: token que chega depois apaga o aviso. */
const DEADLINE_MS = 15_000;

// O script é carregado aqui (e não por next/script) para "Tentar de novo" conseguir pedir o arquivo outra vez.
let loading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    window.__menunextTurnstileReady = () => resolve();
    const script = document.createElement("script");
    script.src = SRC;
    script.async = true;
    script.dataset.turnstile = "";
    script.onerror = () => {
      dropScript();
      reject(new Error("turnstile"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

function dropScript() {
  document.querySelector("script[data-turnstile]")?.remove();
  loading = null;
}

/**
 * Widget Turnstile para formulários com Server Action. O próprio widget grava o token no campo oculto
 * `cf-turnstile-response` do formulário que o contém. Token é de uso único: a cada resposta da ação
 * (`resetKey` muda) o widget é reiniciado. `onToken` entrega o token (ou null) a quem não usa <form action>.
 * Não renderiza nada se a chave pública não estiver configurada.
 *
 * Se o desafio não carrega, erra ou demora, o cliente vê o motivo e pode tentar de novo. `whatsapp` é o contato da
 * loja, oferecido como alternativa; `attendant` é o totem, que não pode abrir link externo. Nada é liberado sem token.
 */
export function TurnstileWidget({
  action,
  resetKey,
  onToken,
  whatsapp,
  attendant,
}: {
  action: string;
  resetKey?: unknown;
  onToken?: (token: string | null) => void;
  whatsapp?: string | null;
  attendant?: boolean;
}) {
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const restartDeadline = useRef<() => void>(() => {});
  const [problem, setProblem] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!SITE_KEY) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = () => {
      if (!active) return;
      clearTimeout(timer);
      onTokenRef.current?.(null);
      setProblem(true);
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(fail, DEADLINE_MS);
    };
    restartDeadline.current = wait;
    wait();
    loadTurnstile().then(() => {
      if (!active || !window.turnstile || !container.current) return;
      widgetId.current = window.turnstile.render(container.current, {
        sitekey: SITE_KEY,
        theme: "auto",
        action,
        // Para formulários sem <form action> (ex.: checkout): o token chega por callback e some quando expira/falha.
        callback: (token) => {
          clearTimeout(timer);
          setProblem(false);
          onTokenRef.current?.(token);
        },
        "expired-callback": () => {
          onTokenRef.current?.(null);
          wait();
        },
        "error-callback": () => {
          fail();
          return true; // tratado: o aviso é nosso
        },
        "timeout-callback": fail,
        "unsupported-callback": fail,
      });
    }, fail);
    return () => {
      active = false;
      clearTimeout(timer);
      if (widgetId.current !== null) window.turnstile?.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [action, attempt]);

  useEffect(() => {
    if (widgetId.current !== null) {
      onTokenRef.current?.(null); // token anterior já foi gasto
      restartDeadline.current();
      window.turnstile?.reset(widgetId.current);
    }
  }, [resetKey]);

  if (!SITE_KEY) return null;

  const retry = () => {
    if (!window.turnstile) dropScript(); // script que ficou pendurado ou veio vazio
    setProblem(false);
    setAttempt((n) => n + 1);
  };

  return (
    <>
      {/* com aviso, o lugar vazio do desafio não ocupa a barra fixa do checkout */}
      <div ref={container} className={problem ? undefined : "min-h-[65px]"} aria-label="Verificação anti-robô" />
      <div role="status">
        {problem && (
          <div data-captcha-help className="space-y-2 rounded-xl border border-border bg-surface-subdued p-3 text-center">
            <p className="text-body-sm text-graphite">
              Não conseguimos concluir a verificação de segurança. Confira a internet ou desative o bloqueador de anúncios neste site.
              {action === "pedido" && " Sua sacola continua aqui."}
              {attendant && " Se continuar, chame o atendente."}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" variant="secondary" onClick={retry}>
                Tentar de novo
              </Button>
              {whatsapp && !attendant && (
                <a
                  href={`https://wa.me/55${whatsapp}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-label-lg font-semibold text-primary underline"
                >
                  Pedir pelo WhatsApp
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
