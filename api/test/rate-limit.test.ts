import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { consumir, liberar, resetarLimites } from "../src/lib/rate-limit.js";

const config = { janelaMs: 60_000, max: 3 };

describe("limitador de tentativas em memória", () => {
  beforeEach(() => resetarLimites());

  test("libera até o máximo e bloqueia a próxima", () => {
    const t0 = 1_000_000;
    assert.equal(consumir("chave", config, t0).permitido, true);
    assert.equal(consumir("chave", config, t0 + 1).permitido, true);
    const terceira = consumir("chave", config, t0 + 2);
    assert.equal(terceira.permitido, true);
    assert.equal(terceira.restantes, 0);
    const quarta = consumir("chave", config, t0 + 3);
    assert.equal(quarta.permitido, false);
    assert.ok(quarta.esperarSegundos > 0);
  });

  test("chaves diferentes não compartilham balde", () => {
    const t0 = 2_000_000;
    consumir("ip:a", config, t0);
    consumir("ip:a", config, t0);
    consumir("ip:a", config, t0);
    assert.equal(consumir("ip:a", config, t0).permitido, false);
    assert.equal(consumir("ip:b", config, t0).permitido, true);
  });

  test("a janela expira e devolve a tentativa", () => {
    const t0 = 3_000_000;
    consumir("chave", config, t0);
    consumir("chave", config, t0);
    consumir("chave", config, t0);
    assert.equal(consumir("chave", config, t0).permitido, false);
    assert.equal(consumir("chave", config, t0 + config.janelaMs + 1).permitido, true);
  });

  test("liberar zera o balde (login correto não pune)", () => {
    const t0 = 4_000_000;
    consumir("login:x", config, t0);
    consumir("login:x", config, t0);
    consumir("login:x", config, t0);
    liberar("login:x");
    assert.equal(consumir("login:x", config, t0 + 1).permitido, true);
  });
});
