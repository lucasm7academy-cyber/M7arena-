/**
 * Limitador em memória para rotas sensíveis (login, cadastro, reset).
 *
 * Não é WAF: é o mínimo contra automação barata — força bruta de senha,
 * criação de contas em massa e abuso de envio de e-mail. Janela deslizante por
 * chave (IP, e-mail ou combinação) com contador simples; o processo da API é
 * único, então um Map em memória resolve sem dependência externa.
 *
 * Limitações (registradas de propósito): reinicia no deploy, não é
 * compartilhado entre réplicas e não substitui Cloudflare/Turnstile.
 */

export interface LimiteConfig {
  /** Janela em milissegundos. */
  janelaMs: number;
  /** Tentativas permitidas dentro da janela. */
  max: number;
}

interface Registro {
  contagem: number;
  expiraEm: number;
}

const baldes = new Map<string, Registro>();
let ultimaLimpeza = 0;

function limpar(agora: number) {
  // Varredura barata: no máximo uma vez por minuto.
  if (agora - ultimaLimpeza < 60_000) return;
  ultimaLimpeza = agora;
  for (const [chave, registro] of baldes) {
    if (registro.expiraEm <= agora) baldes.delete(chave);
  }
}

export interface ResultadoLimite {
  permitido: boolean;
  restantes: number;
  /** Segundos até liberar (quando bloqueado). */
  esperarSegundos: number;
}

/** Conta uma tentativa para a chave e diz se ainda pode passar. */
export function consumir(chave: string, config: LimiteConfig, agora = Date.now()): ResultadoLimite {
  limpar(agora);
  const atual = baldes.get(chave);
  if (!atual || atual.expiraEm <= agora) {
    baldes.set(chave, { contagem: 1, expiraEm: agora + config.janelaMs });
    return { permitido: true, restantes: config.max - 1, esperarSegundos: 0 };
  }
  if (atual.contagem >= config.max) {
    return { permitido: false, restantes: 0, esperarSegundos: Math.max(1, Math.ceil((atual.expiraEm - agora) / 1000)) };
  }
  atual.contagem += 1;
  return { permitido: true, restantes: config.max - atual.contagem, esperarSegundos: 0 };
}

/** Zera a chave (usado quando o login dá certo, para não punir quem acertou). */
export function liberar(chave: string): void {
  baldes.delete(chave);
}

/** Só para testes: estado limpo entre casos. */
export function resetarLimites(): void {
  baldes.clear();
  ultimaLimpeza = 0;
}

/** IP do cliente respeitando o `trust proxy` configurado no bootstrap. */
export function chavePorIp(req: any): string {
  return `ip:${req.ip || req.socket?.remoteAddress || "desconhecido"}`;
}
