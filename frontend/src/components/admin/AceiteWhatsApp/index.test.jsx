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
