import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext } from "@/contexts/AuthContext";
import { CartProvider } from "@/contexts/CartContext";
import { useCart } from "@/hooks/useCart";
import { clearCsrfToken } from "@/lib/csrf";

import { SidebarCart } from "./index";

process.env.NEXT_PUBLIC_API_BASE_URL = "http://127.0.0.1:8000";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const usuarioPadrao = { id: 1, email: "ana@example.com" };
const clientePadrao = { id: 1, nome: "Ana", telefone: "11999999999", ativo: true };
const contratoPadrao = {
  id: 3,
  titulo: "Contrato de Locação",
  versao: "2026-01",
  texto: "Texto do contrato",
};
const itemCarrinho = {
  id: 11,
  tipo_item: "BRINQUEDO",
  quantidade: 1,
  nome_snapshot: "Cama elástica",
  imagem_url: null,
  preco_unitario_snapshot: "220.00",
  subtotal_snapshot: "220.00",
  snapshot: {},
};
const carrinhoInicial = { id: 10, status: "ATIVO", itens: [itemCarrinho] };
const carrinhoVazio = { id: 12, status: "ATIVO", itens: [] };

function jsonResponse(status, body) {
  if (status === 204 || body === undefined) {
    return new Response(null, { status });
  }

  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function criarDeferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function valorAuth(user = usuarioPadrao, cliente = clientePadrao) {
  return {
    user,
    cliente: user ? cliente : null,
    loading: false,
    error: null,
    isAuthenticated: Boolean(user),
    refreshMe: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
  };
}

function ControleNovaCompra() {
  const { refreshCart } = useCart();
  return (
    <button type="button" onClick={() => void refreshCart()}>
      Simular nova compra
    </button>
  );
}

function arvoreSidebar(auth, comControleNovaCompra = false) {
  return (
    <AuthContext.Provider value={auth}>
      <CartProvider>
        <SidebarCart variant="catalog" />
        {comControleNovaCompra ? <ControleNovaCompra /> : null}
      </CartProvider>
    </AuthContext.Provider>
  );
}

function renderizarSidebar(auth = valorAuth(), comControleNovaCompra = false) {
  return render(arvoreSidebar(auth, comControleNovaCompra));
}

function instalarFetch(handler) {
  const requisicoes = [];

  const fetchMock = vi.fn(async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = init.method || "GET";
    const path = url.pathname;
    requisicoes.push({ method, path });
    return handler({ method, path, url, init });
  });

  vi.stubGlobal("fetch", fetchMock);

  return { requisicoes, fetchMock };
}

async function aguardarCarrinhoEContratoCarregados() {
  await screen.findByText("Cama elástica");
  await screen.findByDisplayValue("Ana");
}

function finalizarReserva() {
  fireEvent.change(screen.getByLabelText(/CEP/), { target: { value: "01001-000" } });
  fireEvent.change(screen.getByLabelText(/Número/), { target: { value: "123" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Contrato aceito/ }));
  const botao = screen.getByRole("button", { name: "Finalizar reserva" });
  fireEvent.click(botao);
  return botao;
}

function contar(requisicoes, method, path) {
  return requisicoes.filter((r) => r.method === method && r.path === path).length;
}

let assignMock;

beforeEach(() => {
  clearCsrfToken();
  assignMock = vi.fn();
  vi.stubGlobal("location", { assign: assignMock });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("mostra link do WhatsApp imediatamente e atualiza o carrinho sem repetir a conversão", async () => {
  const atualizacaoCarrinho = criarDeferred();
  let leiturasCarrinho = 0;

  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") {
      return jsonResponse(200, contratoPadrao);
    }

    if (path === "/api/carrinho/atual/" && method === "GET") {
      leiturasCarrinho += 1;
      if (leiturasCarrinho === 1) {
        return jsonResponse(200, carrinhoInicial);
      }
      if (leiturasCarrinho === 2) {
        return atualizacaoCarrinho.promise;
      }
      return jsonResponse(200, carrinhoVazio);
    }

    if (path === "/api/auth/csrf/") {
      return jsonResponse(200, { csrfToken: "token" });
    }

    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      return jsonResponse(201, { id: 42, whatsapp_resumo: "Resumo teste" });
    }

    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const link = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(link.getAttribute("href")).toBe(
    "https://api.whatsapp.com/send/?phone=5551981177297&text=Resumo%20teste&type=phone_number&app_absent=0",
  );
  expect(screen.getByText(/Pedido #42/)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();

  // Simula a leitura do carrinho falhando (500).
  atualizacaoCarrinho.resolve(jsonResponse(500, { detail: "Erro interno" }));
  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toMatch(/carrinho/i);
  });

  const conversoesAntes = contar(
    requisicoes,
    "POST",
    "/api/pedidos/converter-carrinho/",
  );
  const leiturasAntes = contar(requisicoes, "GET", "/api/carrinho/atual/");

  expect(conversoesAntes).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: /Atualizar carrinho/i }));

  await waitFor(() => {
    expect(screen.queryByRole("alert")).toBeNull();
  });

  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
  expect(contar(requisicoes, "GET", "/api/carrinho/atual/")).toBeGreaterThan(leiturasAntes);
  expect(screen.getByRole("link", { name: /Abrir WhatsApp/i })).toBeTruthy();
  expect(assignMock).toHaveBeenCalledTimes(1);
});

test("mantém o acesso manual ao mesmo resumo quando a abertura automática é bloqueada", async () => {
  assignMock.mockImplementation(() => {
    throw new Error("Navegação bloqueada");
  });

  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      return jsonResponse(200, carrinhoInicial);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      return jsonResponse(201, { id: 50, whatsapp_resumo: "Resumo bloqueado" });
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const link = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  await waitFor(() => {
    expect(
      screen.getByText(/não foi possível abrir o WhatsApp automaticamente/i),
    ).toBeTruthy();
  });
  expect(link.getAttribute("href")).toBe(
    "https://api.whatsapp.com/send/?phone=5551981177297&text=Resumo%20bloqueado&type=phone_number&app_absent=0",
  );
  expect(assignMock).toHaveBeenCalledTimes(1);
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
});

test("rejeição permite corrigir os dados e tentar novamente sem mostrar sucesso", async () => {
  let conversoes = 0;
  const corposPost = [];

  const { requisicoes } = instalarFetch(({ method, path, init }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      return jsonResponse(200, carrinhoInicial);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      conversoes += 1;
      corposPost.push(JSON.parse(init.body));
      if (conversoes === 1) {
        return jsonResponse(400, { detail: "Endereço de entrega inválido." });
      }
      return jsonResponse(201, { id: 61, whatsapp_resumo: "Resumo corrigido" });
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const alerta = await screen.findByRole("alert");
  expect(alerta.textContent).toContain("Endereço de entrega inválido.");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/Pedido #/)).toBeNull();
  expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/Número/), { target: { value: "456" } });
  fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

  const link = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(link.getAttribute("href")).toContain("Resumo%20corrigido");
  expect(screen.getByText(/Pedido #61/)).toBeTruthy();
  expect(requisicoes.filter((r) => r.path === "/api/pedidos/converter-carrinho/")).toHaveLength(2);
  expect(corposPost[0].numero).toBe("123");
  expect(corposPost[1].numero).toBe("456");
});

test.each([408, 503])("resultado incerto %i orienta a conferir os pedidos e não repete automaticamente", async (status) => {
  let conversoes = 0;

  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      return jsonResponse(200, carrinhoInicial);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      conversoes += 1;
      if (conversoes === 1) {
        return jsonResponse(status, { detail: "Serviço indisponível" });
      }
      return jsonResponse(201, { id: 60, whatsapp_resumo: "Resumo conferido" });
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const alerta = await screen.findByRole("alert");
  expect(alerta.textContent).toMatch(/não foi possível confirmar se o seu pedido foi criado/i);
  expect(alerta.textContent).toMatch(/confira seus pedidos/i);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/Pedido #/)).toBeNull();
  expect(screen.getByRole("link", { name: /Conferir meus pedidos/i }).getAttribute("href")).toBe(
    "/minha-conta",
  );

  const botaoFinalizar = screen.getByRole("button", { name: "Finalizar reserva" });
  expect(botaoFinalizar.disabled).toBe(true);
  fireEvent.click(botaoFinalizar);
  expect(conversoes).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: /Já conferi meus pedidos/i }));
  expect(screen.getByRole("button", { name: "Finalizar reserva" }).disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Finalizar reserva" }));
  const link = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(link.getAttribute("href")).toContain("Resumo%20conferido");
  expect(conversoes).toBe(2);
  expect(requisicoes.filter((r) => r.path === "/api/pedidos/converter-carrinho/")).toHaveLength(2);
});

test("resposta perdida no POST também é tratada como resultado incerto, sem sucesso nem repetição", async () => {
  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      return jsonResponse(200, carrinhoInicial);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      throw new TypeError("Failed to fetch");
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const alerta = await screen.findByRole("alert");
  expect(alerta.textContent).toMatch(/não foi possível confirmar se o seu pedido foi criado/i);
  expect(alerta.textContent).toMatch(/confira seus pedidos/i);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("link", { name: /Conferir meus pedidos/i })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Finalizar reserva" }).disabled).toBe(true);
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
});

test("limpa o resumo em memória ao trocar de conta", async () => {
  let leiturasCarrinho = 0;
  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      leiturasCarrinho += 1;
      return jsonResponse(200, leiturasCarrinho === 1 ? carrinhoInicial : carrinhoVazio);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      return jsonResponse(201, { id: 80, whatsapp_resumo: "Resumo da Ana" });
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  const view = renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const link = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(link.getAttribute("href")).toContain("Resumo%20da%20Ana");
  expect(screen.getByText(/Pedido #80/)).toBeTruthy();

  const usuarioB = { id: 2, email: "bia@example.com" };
  const clienteB = { id: 2, nome: "Bia", telefone: "11888888888", ativo: true };
  view.rerender(arvoreSidebar(valorAuth(usuarioB, clienteB)));

  await waitFor(() => {
    expect(screen.queryByRole("link", { name: /Abrir WhatsApp/i })).toBeNull();
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/Pedido #80/)).toBeNull();
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
});

test("limpa o resumo em memória ao iniciar uma nova compra e usa o novo pedido", async () => {
  let leiturasCarrinho = 0;
  let conversoes = 0;
  const carrinhoNovo = {
    id: 12,
    status: "ATIVO",
    itens: [
      {
        ...itemCarrinho,
        id: 21,
        nome_snapshot: "Novo brinquedo",
        preco_unitario_snapshot: "150.00",
        subtotal_snapshot: "150.00",
      },
    ],
  };

  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      leiturasCarrinho += 1;
      if (leiturasCarrinho === 1) return jsonResponse(200, carrinhoInicial);
      if (leiturasCarrinho === 2) return jsonResponse(200, carrinhoVazio);
      if (leiturasCarrinho === 3) return jsonResponse(200, carrinhoNovo);
      return jsonResponse(200, { id: 13, status: "ATIVO", itens: [] });
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      conversoes += 1;
      if (conversoes === 1) {
        return jsonResponse(201, { id: 70, whatsapp_resumo: "Resumo antigo" });
      }
      return jsonResponse(201, { id: 71, whatsapp_resumo: "Resumo novo" });
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth(), true);
  await aguardarCarrinhoEContratoCarregados();
  finalizarReserva();

  const linkAntigo = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(linkAntigo.getAttribute("href")).toContain("Resumo%20antigo");
  await waitFor(() => {
    expect(screen.queryByText("Cama elástica")).toBeNull();
  });

  fireEvent.click(screen.getByRole("button", { name: "Simular nova compra" }));
  await screen.findByText("Novo brinquedo");

  await waitFor(() => {
    expect(screen.queryByRole("status")).toBeNull();
  });
  expect(screen.queryByRole("link", { name: /Abrir WhatsApp/i })).toBeNull();
  expect(screen.queryByText(/Pedido #70/)).toBeNull();
  expect(screen.getByRole("button", { name: "Finalizar reserva" }).disabled).toBe(false);

  finalizarReserva();
  const linkNovo = await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(linkNovo.getAttribute("href")).toContain("Resumo%20novo");
  expect(screen.getByText(/Pedido #71/)).toBeTruthy();
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(2);
});

test("clique duplo durante a conversão envia um único POST", async () => {
  const conversao = criarDeferred();

  const { requisicoes } = instalarFetch(({ method, path }) => {
    if (path === "/api/contrato/vigente/") return jsonResponse(200, contratoPadrao);
    if (path === "/api/carrinho/atual/" && method === "GET") {
      return jsonResponse(200, carrinhoInicial);
    }
    if (path === "/api/auth/csrf/") return jsonResponse(200, { csrfToken: "token" });
    if (path === "/api/pedidos/converter-carrinho/" && method === "POST") {
      return conversao.promise;
    }
    throw new Error(`Requisição inesperada: ${method} ${path}`);
  });

  renderizarSidebar(valorAuth());
  await aguardarCarrinhoEContratoCarregados();
  const botao = finalizarReserva();
  fireEvent.click(botao);
  fireEvent.click(botao);

  await waitFor(() => {
    expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
  });
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);

  conversao.resolve(jsonResponse(201, { id: 51, whatsapp_resumo: "Resumo único" }));
  await screen.findByRole("link", { name: /Abrir WhatsApp/i });
  expect(contar(requisicoes, "POST", "/api/pedidos/converter-carrinho/")).toBe(1);
});
