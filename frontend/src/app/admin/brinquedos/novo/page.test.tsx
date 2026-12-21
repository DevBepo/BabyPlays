import { StrictMode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import NovoBrinquedo from "./page";
import {
  arquivosDoFormData,
  instalarFetchControlado,
  requisicoesPorCaminho,
} from "@/test-utils/http";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
}));

vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    fill: _fill,
    ...props
  }: {
    src: string;
    alt: string;
    fill?: boolean;
  }) => <img src={src} alt={alt} {...props} />,
}));

function arquivo(nome: string, ultimaModificacao = 1000) {
  return new File(["conteudo"], nome, {
    type: "image/jpeg",
    lastModified: ultimaModificacao,
  });
}

function configurarFetch() {
  return instalarFetchControlado((requisicao) => {
    const url = new URL(requisicao.url);
    if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
      return { body: [] };
    }
    return undefined;
  });
}

function brinquedoCriadoResposta(id = 10) {
  return {
    id,
    nome: "Brinquedo teste",
    descricao: "",
    categoria: null,
    preco_aluguel: "10.00",
    preco_diaria: null,
    preco_3_dias: null,
    preco_15_dias: null,
    preco_30_dias: null,
    ativo: true,
    indisponivel_catalogo: false,
    data_cadastro: "2026-12-21T00:00:00Z",
    quantidade_disponivel: 0,
  };
}

function uploadResposta(ids: number[], principalId?: number) {
  return {
    mensagem: "Imagens salvas com sucesso!",
    id: ids[0],
    url: `http://127.0.0.1:8000/media/${ids[0]}.jpg`,
    imagens: ids.map((id, indice) => ({
      id,
      url: `http://127.0.0.1:8000/media/${id}.jpg`,
      alt_text: "",
      principal: principalId === undefined ? indice === 0 : id === principalId,
      ordem: indice + 1,
    })),
  };
}

function brinquedoComGaleria(id: number) {
  return {
    ...brinquedoCriadoResposta(id),
    idade_minima_meses: null,
    idade_maxima_meses: null,
    permite_diaria: false,
    periodos_disponiveis: [],
    imagem_principal: {
      id: 501,
      url: "http://127.0.0.1:8000/media/501.jpg",
      alt_text: "Foto salva",
      principal: true,
      ordem: 1,
    },
    imagens: [
      {
        id: 501,
        url: "http://127.0.0.1:8000/media/501.jpg",
        alt_text: "Foto salva",
        principal: true,
        ordem: 1,
      },
    ],
  };
}

async function preencherNome(usuario: ReturnType<typeof userEvent.setup>, nome = "Brinquedo teste") {
  await usuario.type(await screen.findByLabelText("Nome *"), nome);
}

describe("Novo brinquedo - selecao de fotos", () => {
  beforeEach(() => {
    routerPush.mockReset();
    vi.unstubAllGlobals();
  });

  it("retoma apenas a definicao da principal pelo ID persistido", async () => {
    let tentativas = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const { pathname } = new URL(requisicao.url);
      if (requisicao.method === "GET") return { body: [] };
      if (pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (pathname === "/api/brinquedos/10/imagens/") {
        return { status: 201, body: uploadResposta([101, 102]) };
      }
      if (pathname === "/api/brinquedos/10/imagens/102/principal/") {
        tentativas += 1;
        if (tentativas === 1) return { status: 500, body: {} };
        return { body: { id: 102, principal: true } };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    render(<NovoBrinquedo />);
    await preencherNome(usuario);
    const entrada = await screen.findByLabelText("Adicionar fotos");
    await usuario.upload(entrada, [arquivo("A.jpg", 1), arquivo("B.jpg", 2)]);
    const itens = within(screen.getByRole("list", { name: "Fotos selecionadas" })).getAllByRole("listitem");
    await usuario.click(within(itens[1]).getByRole("button", { name: "Tornar principal" }));
    await usuario.click(screen.getByRole("button", { name: "Guardar brinquedo" }));

    expect(await screen.findByText(/As fotos foram salvas/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).toBeNull();
    await usuario.click(screen.getByRole("button", { name: "Tentar definir principal novamente" }));
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith("/admin/brinquedos"));
    expect(tentativas).toBe(2);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/")).toHaveLength(1);
    expect(requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/")).toHaveLength(1);
  });

  it("compartilha selecao cumulativa, ordem, principal e URLs em StrictMode", async () => {
    configurarFetch();
    const usuario = userEvent.setup();
    const { unmount } = render(
      <StrictMode>
        <NovoBrinquedo />
      </StrictMode>,
    );

    const entrada = await screen.findByLabelText("Adicionar fotos");
    const fotoA = arquivo("A.jpg", 1);
    const fotoB = arquivo("B.jpg", 2);
    const fotoC = arquivo("C.jpg", 3);

    await usuario.upload(entrada, [fotoA, fotoB]);
    await usuario.upload(entrada, [fotoB, fotoC]);

    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    const itens = within(lista).getAllByRole("listitem");
    expect(itens).toHaveLength(3);
    expect(itens[0]).toHaveAccessibleName(/A\.jpg/);
    expect(itens[1]).toHaveAccessibleName(/B\.jpg/);
    expect(itens[2]).toHaveAccessibleName(/C\.jpg/);
    expect(within(itens[0]).getByText("Principal")).toBeInTheDocument();

    await usuario.click(within(itens[1]).getByRole("button", { name: /Remover/ }));

    const itensDepoisDeRemover = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(itensDepoisDeRemover).toHaveLength(2);
    expect(itensDepoisDeRemover[0]).toHaveAccessibleName(/A\.jpg/);
    expect(itensDepoisDeRemover[1]).toHaveAccessibleName(/C\.jpg/);

    await usuario.click(
      within(itensDepoisDeRemover[1]).getByRole("button", { name: "Tornar principal" }),
    );

    const itensFinais = within(
      screen.getByRole("list", { name: "Fotos selecionadas" }),
    ).getAllByRole("listitem");
    expect(within(itensFinais[1]).getByText("Principal")).toBeInTheDocument();
    expect(within(itensFinais[0]).queryByText("Principal")).not.toBeInTheDocument();

    const criarUrl = vi.mocked(URL.createObjectURL);
    const revogarUrl = vi.mocked(URL.revokeObjectURL);
    const urlsCriadas = criarUrl.mock.results.map((resultado) => resultado.value);
    const urlsRevogadas = revogarUrl.mock.calls.map(([url]) => url);
    const urlsAtivas = urlsCriadas.filter((url) => !urlsRevogadas.includes(url));

    await waitFor(() => {
      const imagens = screen.getAllByRole("img");
      expect(imagens).toHaveLength(2);
      expect(new Set(imagens.map((imagem) => imagem.getAttribute("src")))).toEqual(
        new Set(urlsAtivas),
      );
    });

    unmount();

    await waitFor(() => {
      const todasRevogadas = vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);
      expect(new Set(todasRevogadas)).toEqual(new Set(urlsCriadas));
    });
  });

  it("rejeita lote, mantem a previa corrigida e reenvia para o mesmo ID", async () => {
    let envios = 0;
    let concluir!: () => void;
    const pendente = new Promise<void>((resolve) => { concluir = resolve; });
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        envios += 1;
        if (envios === 1) {
          return {
            status: 400,
            body: { imagem: ["Arquivo invalido. Envie uma imagem real."] },
          };
        }
        return pendente.then(() => ({ status: 201, body: uploadResposta([101, 102]) }));
      }
      if (requisicao.method === "PATCH" && url.pathname === "/api/brinquedos/10/") {
        return { body: brinquedoCriadoResposta(10) };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    render(<NovoBrinquedo />);
    await preencherNome(usuario);
    const entrada = await screen.findByLabelText("Adicionar fotos");
    await usuario.upload(entrada, [arquivo("A.jpg", 1), arquivo("B.jpg", 2)]);
    await usuario.click(screen.getByRole("button", { name: "Guardar brinquedo" }));

    expect(
      await screen.findByText(/Arquivo invalido\. Envie uma imagem real\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Brinquedo #10 criado/)).toBeInTheDocument();

    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    const itens = within(lista).getAllByRole("listitem");
    expect(itens).toHaveLength(2);
    await usuario.click(within(itens[1]).getByRole("button", { name: /Remover/ }));

    const nome = screen.getByLabelText("Nome *");
    await usuario.clear(nome);
    await usuario.type(nome, "Nome corrigido");
    const salvar = screen.getByRole("button", { name: "Salvar alteracoes" });
    await usuario.click(salvar);
    await waitFor(() => expect(salvar).toBeEnabled());
    const patches = requisicoesPorCaminho(fetchControlado.registros, "PATCH", "/api/brinquedos/10/");
    expect(patches).toHaveLength(1);
    expect(JSON.stringify(patches[0].body)).toContain("Nome corrigido");
    expect(envios).toBe(1);
    await usuario.click(screen.getByRole("button", { name: "Reenviar fotos" }));
    expect(entrada).toBeDisabled();
    expect(salvar).toBeDisabled();
    concluir();

    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith("/admin/brinquedos");
    });

    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/"),
    ).toHaveLength(1);
    const enviosFeitos = requisicoesPorCaminho(
      fetchControlado.registros,
      "POST",
      "/api/brinquedos/10/imagens/",
    );
    expect(enviosFeitos).toHaveLength(2);
    expect(arquivosDoFormData(enviosFeitos[0].body)).toEqual(["A.jpg", "B.jpg"]);
    expect(arquivosDoFormData(enviosFeitos[1].body)).toEqual(["A.jpg"]);
  });

  it("envia a ordem escolhida e indica a principal selecionada", async () => {
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        return { status: 201, body: uploadResposta([101, 102], 101) };
      }
      if (
        requisicao.method === "POST" &&
        url.pathname === "/api/brinquedos/10/imagens/102/principal/"
      ) {
        return {
          status: 200,
          body: {
            id: 102,
            url: "http://127.0.0.1:8000/media/102.jpg",
            alt_text: "",
            principal: true,
            ordem: 2,
          },
        };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    render(<NovoBrinquedo />);
    await preencherNome(usuario);
    const entrada = await screen.findByLabelText("Adicionar fotos");
    await usuario.upload(entrada, [arquivo("A.jpg", 1), arquivo("B.jpg", 2)]);
    await usuario.upload(entrada, [arquivo("B.jpg", 2), arquivo("C.jpg", 3)]);
    const lista = screen.getByRole("list", { name: "Fotos selecionadas" });
    const itens = within(lista).getAllByRole("listitem");
    await usuario.click(within(itens[1]).getByRole("button", { name: /Remover/ }));
    const restantes = within(lista).getAllByRole("listitem");
    await usuario.click(
      within(restantes[1]).getByRole("button", { name: "Tornar principal" }),
    );
    await usuario.click(screen.getByRole("button", { name: "Guardar brinquedo" }));

    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith("/admin/brinquedos");
    });

    const envios = requisicoesPorCaminho(
      fetchControlado.registros,
      "POST",
      "/api/brinquedos/10/imagens/",
    );
    expect(envios).toHaveLength(1);
    expect(arquivosDoFormData(envios[0].body)).toEqual(["A.jpg", "C.jpg"]);
    expect(envios[0].body instanceof FormData && envios[0].body.get("principal")).toBe("false");
    expect(
      requisicoesPorCaminho(
        fetchControlado.registros,
        "POST",
        "/api/brinquedos/10/imagens/102/principal/",
      ),
    ).toHaveLength(1);
  });

  it("avisa ao descartar fotos pendentes de brinquedo criado e depois limpa o estado", async () => {
    instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        return { status: 400, body: { imagem: ["Imagem rejeitada."] } };
      }
      return undefined;
    });
    const confirmar = vi.spyOn(window, "confirm");

    const usuario = userEvent.setup();
    render(<NovoBrinquedo />);
    await preencherNome(usuario);
    await usuario.upload(await screen.findByLabelText("Adicionar fotos"), [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Guardar brinquedo" }));
    await screen.findByText(/Imagem rejeitada\./);

    confirmar.mockReturnValueOnce(false);
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Brinquedo #10 criado/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Fotos selecionadas" })).toBeInTheDocument();

    confirmar.mockReturnValueOnce(true);
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(routerPush).toHaveBeenCalledWith("/admin/brinquedos");
    expect(screen.queryByText(/Brinquedo #10 criado/)).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Fotos selecionadas" })).not.toBeInTheDocument();
  });

  it("recarrega a galeria e pede conferencia quando a resposta do upload se perde", async () => {
    let envios = 0;
    const fetchControlado = instalarFetchControlado((requisicao) => {
      const url = new URL(requisicao.url);
      if (requisicao.method === "GET" && url.pathname === "/api/categorias/") {
        return { body: [] };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/") {
        return { status: 201, body: brinquedoCriadoResposta(10) };
      }
      if (requisicao.method === "POST" && url.pathname === "/api/brinquedos/10/imagens/") {
        envios += 1;
        if (envios === 1) {
          return { networkError: true };
        }
        return { status: 201, body: uploadResposta([101]) };
      }
      if (requisicao.method === "GET" && url.pathname === "/api/brinquedos/10/") {
        return { body: brinquedoComGaleria(10) };
      }
      return undefined;
    });

    const usuario = userEvent.setup();
    render(<NovoBrinquedo />);
    await preencherNome(usuario);
    await usuario.upload(await screen.findByLabelText("Adicionar fotos"), [arquivo("A.jpg", 1)]);
    await usuario.click(screen.getByRole("button", { name: "Guardar brinquedo" }));

    expect(
      await screen.findByText(/Nao foi possivel confirmar se as fotos foram salvas/),
    ).toBeInTheDocument();
    const galeria = await screen.findByRole("list", { name: "Galeria salva do brinquedo" });
    expect(within(galeria).getByRole("listitem")).toHaveAccessibleName(/Foto salva 1/);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(1);
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "GET", "/api/brinquedos/10/"),
    ).toHaveLength(1);

    await usuario.click(
      screen.getByRole("button", { name: "Conferi a galeria e reenviar fotos" }),
    );

    await waitFor(() => {
      expect(routerPush).toHaveBeenCalledWith("/admin/brinquedos");
    });
    expect(
      requisicoesPorCaminho(fetchControlado.registros, "POST", "/api/brinquedos/10/imagens/"),
    ).toHaveLength(2);
  });
});
