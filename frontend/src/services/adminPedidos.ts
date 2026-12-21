import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import type {
  AdminPedidoActionResponse,
  AdminPedidoDetail,
  AdminPedidosListParams,
  AdminPedidosPaginatedResponse,
  AdminPedidoManualPayload,
} from "@/types/adminPedidos";

function buildQueryString(params: AdminPedidosListParams = {}) {
  const query = new URLSearchParams();

  if (params.busca?.trim()) {
    query.set("busca", params.busca.trim());
  }

  if (params.status && params.status !== "todos") {
    query.set("status", params.status);
  }

  if (params.page && params.page > 1) {
    query.set("page", String(params.page));
  }

  const queryString = query.toString();
  return queryString ? `?${queryString}` : "";
}

export function listarPedidosAdmin(
  params?: AdminPedidosListParams,
): Promise<AdminPedidosPaginatedResponse> {
  return apiGet<AdminPedidosPaginatedResponse>(
    `/api/admin/pedidos/${buildQueryString(params)}`,
  );
}

export function obterAdminPedido(id: number | string): Promise<AdminPedidoDetail> {
  return apiGet<AdminPedidoDetail>(`/api/admin/pedidos/${id}/`);
}

export function excluirAdminPedido(id: number | string): Promise<void> {
  return apiDelete<void>(`/api/admin/pedidos/${id}/`);
}

export function criarPedidoManualAdmin(
  dados: AdminPedidoManualPayload,
): Promise<AdminPedidoDetail> {
  return apiPost<AdminPedidoDetail>("/api/admin/pedidos/", dados);
}

export function atualizarPedidoManualAdmin(
  id: number | string,
  dados: AdminPedidoManualPayload,
): Promise<AdminPedidoDetail> {
  return apiPatch<AdminPedidoDetail>(`/api/admin/pedidos/${id}/`, {
    ...dados,
    modo: "manual",
  });
}

export function reservarUnidadesAdminPedido(
  id: number | string,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(
    `/api/admin/pedidos/${id}/reservar-unidades/`,
    {},
  );
}

export function registrarAceiteWhatsApp(
  id: number,
  contrato: import("@/types/contrato").ContratoLocacao,
) {
  return apiPost<void>(`/api/admin/pedidos/${id}/aceite-whatsapp/`, {
    aceito: true,
    contrato_id: contrato.id,
    contrato_versao: contrato.versao,
    contrato_atualizado_em: contrato.atualizado_em,
  });
}

export function confirmarAdminPedido(
  id: number | string,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(
    `/api/admin/pedidos/${id}/confirmar/`,
    {},
  );
}

export function iniciarLocacaoAdminPedido(
  id: number | string,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(
    `/api/admin/pedidos/${id}/iniciar-locacao/`,
    {},
  );
}

export function registrarRetiradaAdminPedido(
  id: number | string,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(
    `/api/admin/pedidos/${id}/registrar-retirada/`,
    {},
  );
}

export function atualizarDatasAdminPedido(
  id: number | string,
  dados: {
    data_evento_pretendida?: string | null;
    data_inicio_locacao: string;
    data_fim_locacao: string;
  },
): Promise<AdminPedidoDetail> {
  return apiPatch<AdminPedidoDetail>(`/api/admin/pedidos/${id}/`, dados);
}

export function renovarAdminPedido(
  id: number | string,
  nova_data_fim: string,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(`/api/admin/pedidos/${id}/renovar/`, { nova_data_fim });
}

type AlteracaoStatus = { status: string; sem_saida_fisica?: true };

export function confirmarAlteracaoStatus(
  atual: string,
  status: string,
  confirmar: (mensagem: string) => boolean,
): AlteracaoStatus | null {
  const reversao = atual === "em_locacao" &&
    ["aguardando_analise", "reservado", "confirmado"].includes(status);
  if (reversao) {
    const mensagem = "Confirma que nenhuma unidade saiu fisicamente? Se voltou, registre a retirada. Se ainda está com o cliente ou há dúvida, cancele esta alteração.";
    return confirmar(mensagem) ? { status, sem_saida_fisica: true } : null;
  }

  let mensagem = `Alterar o pedido para ${status}?`;
  if (atual === "em_locacao" && status === "cancelado") {
    mensagem = "Cancelar a locação e enviar as unidades para standby?";
  } else if (status === "retirado") {
    mensagem = "Confirmar o retorno físico e enviar as unidades para higienização?";
  }
  return confirmar(mensagem) ? { status } : null;
}

export function alterarStatusAdminPedido(
  id: number | string,
  dados: AlteracaoStatus,
): Promise<AdminPedidoActionResponse> {
  return apiPost<AdminPedidoActionResponse>(`/api/admin/pedidos/${id}/alterar-status/`, dados);
}
