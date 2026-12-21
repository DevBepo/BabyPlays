import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { apiPatch } from "@/lib/api";
import { PedidoManualForm } from "./index";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api", () => ({ apiPatch: vi.fn().mockResolvedValue({ id: 7 }) }));
vi.mock("@/services/catalogo", () => ({
  listarBrinquedos: async () => [{ id: 5, nome: "Escorregador", preco_30_dias: 210 }],
  listarKitsFesta: async () => [],
  listarUnidadesBrinquedo: async () => [{ id: 9, codigo: "A" }],
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function abrirPedido() {
  render(<PedidoManualForm pedido={{
    id: 7,
    cliente_snapshot: { nome: "Ana", telefone: "1111" },
    endereco_entrega: { cep: "01001000", numero: "3" },
    data_inicio_locacao: "2030-01-01",
    data_fim_locacao: "2030-01-31",
    periodo_locacao: "30_dias",
    itens: [{
      tipo_item: "brinquedo", quantidade: 1, preco_unitario_snapshot: "180.00",
      resumo_composicao: { brinquedo: { id: 5 }, unidades_selecionadas: [{ id: 9 }] },
    }],
  }} />);
  await screen.findByText("Escorregador");
}

test("corrigir telefone mantém os 30 dias e a unidade no PATCH manual", async () => {
  await abrirPedido();
  fireEvent.change(screen.getByLabelText(/Telefone/), { target: { value: "2222" } });
  fireEvent.click(screen.getByRole("button", { name: /Salvar alterações/ }));
  await waitFor(() => expect(apiPatch).toHaveBeenCalledWith("/api/admin/pedidos/7/", {
    modo: "manual", nome: "Ana", telefone: "2222", email: "", observacoes: "",
    cep: "01001000", numero: "3", complemento: "",
    data_inicio: "2030-01-01", periodo_locacao: "30_dias",
    itens: [{ tipo_item: "brinquedo", item_id: 5, quantidade: 1, unidade_ids: [9] }],
  }));
  expect(screen.getByLabelText(/Duração/).value).toBe("30_dias");
});

test("envia intencao de remocao apenas ao limpar os campos e remover a linha", async () => {
  await abrirPedido();
  fireEvent.change(screen.getByLabelText(/Data inicial/), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText(/Dura/), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Remover" }));
  fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
  await waitFor(() => expect(apiPatch).toHaveBeenCalledWith("/api/admin/pedidos/7/",
    expect.objectContaining({
      data_inicio: null, remover_inicio: true, periodo_locacao: null,
      remover_periodo: true, itens: [], confirmar_remocao_itens: true,
    }),
  ));
});

test("linha sem produto exige selecionar ou remover antes de salvar", async () => {
  await abrirPedido();
  fireEvent.change(screen.getByDisplayValue("Escorregador"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: /Salvar/ }));
  expect(screen.getByRole("alert").textContent).toMatch(/Selecione/);
  expect(apiPatch).not.toHaveBeenCalled();
});
