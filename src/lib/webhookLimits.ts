/** Limites dos webhooks de cobrança. Os avisos reais têm poucos KB; o teto dá folga sem aceitar corpo abusivo. */
export const BILLING_WEBHOOK_MAX_BODY = 256 * 1024;

/**
 * Tokens errados por IP antes de recusar sem consultar o banco. Conta só FALHAS e na memória da instância: o token tem
 * 32 caracteres ou mais, então adivinhar já é inviável; o limite existe para o robô não custar uma consulta por tentativa.
 */
export const WEBHOOK_FAILURE_RULE = { limit: 20, windowSeconds: 300 };
