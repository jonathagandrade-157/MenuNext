/** Totem (JON-213): tempos e limpeza entre um cliente e outro. */
export const KIOSK_IDLE_MS = 90_000;
export const KIOSK_WARNING_MS = 20_000;
/** Tempo na tela "pedido enviado" antes de voltar ao início. */
export const KIOSK_DONE_MS = 20_000;

/**
 * Volta ao início apagando o que o cliente deixou. `replace` + recarga: o estado em memória (nome, observação) morre
 * junto com a página, e a tela anterior sai do histórico.
 */
export function resetKiosk(slug: string): void {
  try {
    for (const key of [`menunext-bag-${slug}`, `menunext-fidelidade-${slug}`]) window.localStorage.removeItem(key);
    window.sessionStorage.clear();
  } catch {
    // sem armazenamento, a recarga já descarta tudo
  }
  window.location.replace(`/loja/${slug}`);
}
