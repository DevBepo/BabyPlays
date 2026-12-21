import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { obterAgendaAdmin } from "@/services/adminAgenda";
import AdminAgendaPage from "./page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/services/adminAgenda", () => ({ obterAgendaAdmin: vi.fn() }));
vi.mock("@/services/adminPedidos", () => ({
  atualizarDatasAdminPedido: vi.fn(),
}));

const agenda = {
  periodo: { inicio: "2030-01-07", fim: "2030-01-13" },
  eventos: [],
  pedidos_sem_data: [
    {
      id: 42,
      status: "reservado",
      cliente_nome: "Cliente Pendente",
      cliente_telefone: "51999999999",
      criado_em: "2029-12-20T12:00:00-03:00",
      tem_aceite_contrato: true,
      quantidade_itens: 1,
    },
  ],
  resumo: {
    total: 0,
    sem_data: 1,
    por_tipo: {
      aguardando_analise: 0,
      reserva: 0,
      entrega: 0,
      retirada: 0,
      contrato_pendente: 0,
      locacao_em_andamento: 0,
    },
  },
};

beforeEach(() => {
  vi.mocked(obterAgendaAdmin).mockReset();
  vi.mocked(obterAgendaAdmin).mockResolvedValue(agenda);
});

test("explica pendências globais e envia o filtro de status", async () => {
  render(<AdminAgendaPage />);

  await screen.findByText(/#42 · Cliente Pendente/);
  expect(
    screen.getByText(/considera todos os períodos e tipos de evento, respeita o filtro de status/),
  ).toBeTruthy();
  expect(obterAgendaAdmin).toHaveBeenCalledWith(
    expect.objectContaining({ tipo: "todos", status: undefined }),
  );

  fireEvent.change(screen.getByLabelText("Status"), {
    target: { value: "reservado" },
  });

  await waitFor(() =>
    expect(obterAgendaAdmin).toHaveBeenLastCalledWith(
      expect.objectContaining({ tipo: "todos", status: "reservado" }),
    ),
  );
});
