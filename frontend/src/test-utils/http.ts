import { vi } from "vitest";

export type RequisicaoRegistrada = {
  url: string;
  method: string;
  body: unknown;
  headers: Headers;
};

export type RespostaControlada = {
  status?: number;
  body?: unknown;
  rawBody?: string;
  networkError?: boolean;
};

type ManipuladorRequisicao = (
  requisicao: RequisicaoRegistrada,
) => RespostaControlada | Promise<RespostaControlada> | undefined;

function criarResposta(resposta: RespostaControlada): Response {
  const status = resposta.status ?? 200;

  if (resposta.networkError) {
    throw new TypeError("Failed to fetch");
  }

  if (status === 204) {
    return new Response(null, { status });
  }

  const corpo =
    resposta.rawBody !== undefined
      ? resposta.rawBody
      : resposta.body === undefined
        ? null
        : JSON.stringify(resposta.body);

  return new Response(corpo, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function instalarFetchControlado(manipulador: ManipuladorRequisicao) {
  const registros: RequisicaoRegistrada[] = [];

  const fetchMock = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = String(entrada);
    const method = (init?.method ?? "GET").toUpperCase();
    const corpo = init?.body;

    const registro: RequisicaoRegistrada = {
      url,
      method,
      body:
        typeof corpo === "string"
          ? (() => {
              try {
                return JSON.parse(corpo);
              } catch {
                return corpo;
              }
            })()
          : corpo,
      headers: new Headers(init?.headers),
    };

    registros.push(registro);

    if (url.endsWith("/api/auth/csrf/")) {
      return criarResposta({ body: { csrfToken: "csrf-teste" } });
    }

    const resposta = await manipulador(registro);

    if (!resposta) {
      throw new Error(`Requisicao inesperada: ${method} ${url}`);
    }

    return criarResposta(resposta);
  });

  vi.stubGlobal("fetch", fetchMock);

  return { registros, fetchMock };
}

export function requisicoesPorCaminho(
  registros: RequisicaoRegistrada[],
  metodo: string,
  caminho: string,
) {
  return registros.filter((registro) => {
    const url = new URL(registro.url);
    return registro.method === metodo && url.pathname === caminho;
  });
}

export function arquivosDoFormData(corpo: unknown): string[] {
  if (!(corpo instanceof FormData)) {
    return [];
  }

  return corpo.getAll("imagens").map((arquivo) =>
    arquivo instanceof File ? arquivo.name : String(arquivo),
  );
}
