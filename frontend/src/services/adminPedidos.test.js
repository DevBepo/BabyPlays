import { expect, it, vi } from "vitest";
import { apiPost } from "@/lib/api";
import { alterarStatusAdminPedido, confirmarAlteracaoStatus } from "./adminPedidos";

vi.mock("@/lib/api", () => ({ apiPost: vi.fn() }));

it.each(["aguardando_analise", "reservado", "confirmado"])("exige declaração antes de voltar para %s", async (status) => {
  const confirmar = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(confirmarAlteracaoStatus("em_locacao", status, confirmar)).toBeNull();
  expect(confirmar).toHaveBeenCalledWith(expect.stringMatching(/nenhuma unidade saiu.*retirada/i));
  const dados = confirmarAlteracaoStatus("em_locacao", status, confirmar);
  await alterarStatusAdminPedido(7, dados);
  expect(apiPost).toHaveBeenCalledWith("/api/admin/pedidos/7/alterar-status/", {
    status, sem_saida_fisica: true,
  });
});

it.each(["retirado", "cancelado"])("não declara ausência de saída para %s", (status) => {
  expect(confirmarAlteracaoStatus("em_locacao", status, () => true)).toEqual({ status });
});
