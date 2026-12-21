import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { apiGet, apiPost } from "@/lib/api";
import { AceiteWhatsApp } from "./index";

vi.mock("@/lib/api", () => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

test("envia apenas a declaração explícita para a revisão exibida", async () => {
  apiGet.mockResolvedValue({
    id: 9, titulo: "Locação", texto: "Termos de locação", versao: "v3",
    atualizado_em: "2030-01-01T12:00:00Z",
  });
  apiPost.mockResolvedValue(undefined);
  const registrado = vi.fn();
  render(<AceiteWhatsApp pedidoId={7} onRegistrado={registrado} />);
  fireEvent.click(screen.getByRole("button", { name: /Consultar contrato/ }));
  await screen.findByText("Termos de locação");
  const enviar = screen.getByRole("button", { name: /Registrar aceite/ });
  expect(enviar.disabled).toBe(true);
  expect(apiPost).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /WhatsApp.*v3/ }));
  fireEvent.click(enviar);
  await waitFor(() => expect(registrado).toHaveBeenCalledOnce());
  expect(apiPost).toHaveBeenCalledExactlyOnceWith("/api/admin/pedidos/7/aceite-whatsapp/", {
    aceito: true, contrato_id: 9, contrato_versao: "v3", contrato_atualizado_em: "2030-01-01T12:00:00Z",
  });
});

test("repete somente a leitura quando o aceite já foi gravado", async () => {
  apiPost.mockClear();
  apiGet.mockResolvedValue({
    id: 9, titulo: "Locação", texto: "Termos", versao: "v3",
    atualizado_em: "2030-01-01T12:00:00Z",
  });
  apiPost.mockResolvedValue(undefined);
  const recarregar = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
  render(<AceiteWhatsApp pedidoId={7} onRegistrado={recarregar} />);
  fireEvent.click(screen.getByRole("button", { name: /Consultar contrato/ }));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: /Registrar aceite/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Atualizar pedido/ }));
  await waitFor(() => expect(recarregar).toHaveBeenCalledTimes(2));
  expect(apiPost).toHaveBeenCalledOnce();
});
