// Sentry — runtime servidor (Node), importado condicionalmente por
// instrumentation.ts. DSN vem de SENTRY_DSN (configurada na Vercel) —
// mesmo projeto Sentry dos outros dois runtimes.
import * as Sentry from "@sentry/nextjs";
import { scrubBreadcrumb, scrubSensitiveRequestData } from "@/lib/sentryScrub";

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,
  // O SDK captura por padrão o corpo das requisições recebidas (senha do login, endereço do pedido), e
  // `dataCollection.httpBodies` NÃO controla essa captura: só esta opção da integração HTTP a desliga.
  integrations: [Sentry.httpIntegration({ maxIncomingRequestBodySize: "none", disableIncomingRequestSpans: true })],
  // Segunda barreira, em erros E transações: corpo, cookies e credenciais nunca saem do servidor.
  beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  beforeSend: (event) => scrubSensitiveRequestData(event),
  beforeSendTransaction: (event) => scrubSensitiveRequestData(event),
});
