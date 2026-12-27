import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { withSentryConfig } from "@sentry/nextjs/config";
import { assertProductionKeys } from "./src/lib/requiredAtBuild";

// Cabeçalhos de segurança em todas as páginas. Só os que não arriscam quebrar a loja: impedir que o
// painel/loja sejam embutidos em outro site (clickjacking), que o navegador "adivinhe" tipos de arquivo,
// vazar URL completa para terceiros e pedir câmera/microfone/localização/pagamento do navegador (o app não usa).
// A Content-Security-Policy NÃO fica aqui: ela leva um nonce novo a cada requisição e é montada em src/proxy.ts.
// (HSTS já é enviado pela Vercel.)
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // não anuncia o framework em cada resposta
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  experimental: {
    serverActions: {
      // Abaixo dos 4,5 MB que a hospedagem aceita. As fotos são reduzidas no navegador antes do envio
      // (MAX_REQUEST_BYTES em src/lib/storage/shrinkImage.ts): cinco cabem com folga.
      bodySizeLimit: "4mb",
    },
  },
};

// JON-21 — projeto Sentry "menunext" (org jonatha-study), separado do
// projeto do Vexo. authToken vem de SENTRY_AUTH_TOKEN só se existir: sem
// ela, o upload de source maps é pulado (sem quebrar o build), e a
// captura de erros continua funcionando normalmente — authToken é só para
// stack traces legíveis, não para o instrumentation em si. silent:false
// (padrão) para o build log mostrar se o upload de source maps rodou.
const config = withSentryConfig(nextConfig, {
  org: "jonatha-study",
  project: "menunext",
  authToken: process.env.SENTRY_AUTH_TOKEN,
});

export default function configForPhase(phase: string): NextConfig {
  // só o build de produção para; preview, CI, build local e desenvolvimento seguem como antes
  if (phase === PHASE_PRODUCTION_BUILD) assertProductionKeys(process.env);
  return config;
}
