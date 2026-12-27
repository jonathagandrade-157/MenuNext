/**
 * Opções dos cookies de sessão. O padrão do @supabase/ssr não marca Secure.
 * HttpOnly continua desligado porque o navegador lê a sessão (tempo real e telas do painel).
 */
export const sessionCookieOptions = () => ({ secure: process.env.NODE_ENV === "production" });
