"use client";

import { DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";

import { BrinquedoAdminCard } from "@/components/admin/BrinquedoAdminCard";
import { BrinquedoAdminFilters } from "@/components/admin/BrinquedoAdminFilters";
import { BrinquedoEnvioFotosAviso } from "@/components/admin/BrinquedoEnvioFotosAviso";
import { BrinquedoFotosSelecao } from "@/components/admin/BrinquedoFotosSelecao";
import { Badge } from "@/components/ui/Badge";
import { InlineCategoryModal } from "@/components/admin/InlineCategoryModal";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/TextArea";
import {
  atualizarBrinquedo,
  atualizarStatusUnidadeBrinquedo,
  criarBrinquedo,
  criarUnidadeBrinquedo,
  definirImagemPrincipalBrinquedo,
  excluirBrinquedo,
  listarBrinquedos,
  listarCategorias,
  listarUnidadesBrinquedo,
  ordenarImagensBrinquedo,
  removerImagemBrinquedo,
} from "@/services/catalogo";
import { resolveMediaUrl } from "@/lib/media-url";
import { getApiFieldError, isApiError } from "@/lib/api-error";
import { confirmarDescarteFotos } from "@/lib/brinquedo-fotos";
import { useEnvioFotosBrinquedo } from "@/hooks/useEnvioFotosBrinquedo";
import { useSelecaoFotosBrinquedo } from "@/hooks/useSelecaoFotosBrinquedo";
import {
  statusAdministrativo,
  type StatusCatalogoFiltro,
} from "@/lib/admin-brinquedos";
import {
  idadeFormParaMeses,
  idadeMesesParaForm,
  type IdadeUnidade,
} from "@/lib/idade-recomendada";
import type { ApiFieldErrors } from "@/types/api";
import type {
  BrinquedoCatalogo,
  CategoriaCatalogo,
  UnidadeBrinquedoAdmin,
  UnidadeBrinquedoStatus,
} from "@/types/catalogo";

const STATUS_UNIDADE_OPTIONS = [
  { value: "disponivel", label: "Disponivel" },
  { value: "reservada", label: "Reservada" },
  { value: "em_locacao", label: "Alugado" },
  { value: "higienizacao", label: "Higienizacao" },
  { value: "manutencao", label: "Manutencao" },
  { value: "standby", label: "Standby" },
  { value: "baixada", label: "Baixada" },
];

const IDADE_UNIDADE_OPTIONS: Array<{ value: IdadeUnidade; label: string }> = [
  { value: "meses", label: "meses" },
  { value: "anos", label: "anos" },
];

const QUANTIDADE_INICIAL = 12;

type BrinquedoFormState = {
  nome: string;
  descricao: string;
  categoria: string;
  preco_diaria: string;
  preco_3_dias: string;
  preco_15_dias: string;
  preco_30_dias: string;
  idade_minima_valor: string;
  idade_minima_unidade: IdadeUnidade;
  idade_maxima_valor: string;
  idade_maxima_unidade: IdadeUnidade;
  ativo: boolean;
};

const initialForm: BrinquedoFormState = {
  nome: "",
  descricao: "",
  categoria: "",
  preco_diaria: "",
  preco_3_dias: "",
  preco_15_dias: "",
  preco_30_dias: "",
  idade_minima_valor: "",
  idade_minima_unidade: "meses",
  idade_maxima_valor: "",
  idade_maxima_unidade: "meses",
  ativo: true,
};

function formFromBrinquedo(brinquedo: BrinquedoCatalogo): BrinquedoFormState {
  const idadeMinima = idadeMesesParaForm(brinquedo.idade_minima_meses);
  const idadeMaxima = idadeMesesParaForm(brinquedo.idade_maxima_meses);

  return {
    nome: brinquedo.nome,
    descricao: brinquedo.descricao,
    categoria: brinquedo.categoria ? String(brinquedo.categoria.id) : "",
    preco_diaria: brinquedo.preco_diaria ?? "",
    preco_3_dias: brinquedo.preco_3_dias ?? "",
    preco_15_dias: brinquedo.preco_15_dias ?? "",
    preco_30_dias: brinquedo.preco_30_dias ?? "",
    idade_minima_valor: idadeMinima.valor,
    idade_minima_unidade: idadeMinima.unidade,
    idade_maxima_valor: idadeMaxima.valor,
    idade_maxima_unidade: idadeMaxima.unidade,
    ativo: brinquedo.ativo !== false,
  };
}

function normalizarBusca(valor: string) {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

export default function ListaBrinquedosAdmin() {
  const [brinquedos, setBrinquedos] = useState<BrinquedoCatalogo[]>([]);
  const [categorias, setCategorias] = useState<CategoriaCatalogo[]>([]);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [formAberto, setFormAberto] = useState(false);
  const [brinquedoEmEdicao, setBrinquedoEmEdicao] = useState<number | null>(null);
  const [brinquedoCriadoId, setBrinquedoCriadoId] = useState<number | null>(null);
  const [aguardandoListagem, setAguardandoListagem] = useState(false);
  const [brinquedoRemovendo, setBrinquedoRemovendo] = useState<number | null>(null);
  const [brinquedoAlterandoStatus, setBrinquedoAlterandoStatus] = useState<number | null>(null);
  const [form, setForm] = useState<BrinquedoFormState>(initialForm);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ApiFieldErrors | undefined>();
  const [imagemAlterando, setImagemAlterando] = useState<number | null>(null);
  const [imagemArrastando, setImagemArrastando] = useState<number | null>(null);
  const [unidades, setUnidades] = useState<UnidadeBrinquedoAdmin[]>([]);
  const [unidadesLoading, setUnidadesLoading] = useState(false);
  const [criandoUnidade, setCriandoUnidade] = useState(false);
  const [unidadeAlterandoStatus, setUnidadeAlterandoStatus] = useState<number | null>(null);
  const [unidadeCodigo, setUnidadeCodigo] = useState("");
  const [unidadeErro, setUnidadeErro] = useState<string | null>(null);
  const [unidadeSucesso, setUnidadeSucesso] = useState<string | null>(null);
  const [unidadesFieldErrors, setUnidadesFieldErrors] = useState<ApiFieldErrors | undefined>();
  const [busca, setBusca] = useState("");
  const [categoriaFiltro, setCategoriaFiltro] = useState("todas");
  const [statusFiltro, setStatusFiltro] = useState<StatusCatalogoFiltro>("todos");
  const [quantidadeVisivel, setQuantidadeVisivel] = useState(QUANTIDADE_INICIAL);
  const [categoriaModalAberta, setCategoriaModalAberta] = useState(false);
  const salvandoRef = useRef(false);
  const selecaoFotos = useSelecaoFotosBrinquedo({
    principalPadrao: !brinquedoEmEdicao,
  });
  const envioFotos = useEnvioFotosBrinquedo({
    fotos: selecaoFotos.fotos,
    principalChave: selecaoFotos.principalChave,
    limparSelecao: selecaoFotos.limparSelecao,
  });
  const brinquedoVinculadoId = brinquedoEmEdicao ?? brinquedoCriadoId;

  const brinquedosOrdenados = useMemo(
    () => [...brinquedos].sort((a, b) => a.nome.localeCompare(b.nome)),
    [brinquedos],
  );
  const brinquedosFiltrados = useMemo(() => {
    const termo = normalizarBusca(busca);

    return brinquedosOrdenados.filter((brinquedo) => {
      const correspondeBusca =
        !termo || normalizarBusca(brinquedo.nome).includes(termo);
      const correspondeCategoria =
        categoriaFiltro === "todas" ||
        (categoriaFiltro === "sem-categoria" && !brinquedo.categoria) ||
        String(brinquedo.categoria?.id ?? "") === categoriaFiltro;
      const correspondeStatus =
        statusFiltro === "todos" ||
        statusAdministrativo(brinquedo) === statusFiltro;

      return correspondeBusca && correspondeCategoria && correspondeStatus;
    });
  }, [brinquedosOrdenados, busca, categoriaFiltro, statusFiltro]);
  const brinquedosVisiveis = brinquedosFiltrados.slice(0, quantidadeVisivel);
  const temFiltros =
    busca.trim().length > 0 || categoriaFiltro !== "todas" || statusFiltro !== "todos";
  const brinquedoAtual = useMemo(
    () =>
      brinquedoEmEdicao
        ? brinquedos.find((brinquedo) => brinquedo.id === brinquedoEmEdicao)
        : null,
    [brinquedoEmEdicao, brinquedos],
  );
  const imagemAtualUrl = resolveMediaUrl(brinquedoAtual?.imagem_principal?.url);

  const categoriasOptions = categorias.map((categoria) => ({
    value: String(categoria.id),
    label: categoria.nome,
  }));
  const categoriasFiltroOptions = [
    { value: "todas", label: "Todas as categorias" },
    { value: "sem-categoria", label: "Sem categoria" },
    ...categoriasOptions,
  ];

  async function carregarBrinquedos(): Promise<boolean> {
    setLoading(true);
    setErro(null);

    try {
      setBrinquedos(await listarBrinquedos());
      return true;
    } catch (error) {
      setErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel carregar a lista de brinquedos.",
      );
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;

    async function carregarDadosIniciais() {
      setLoading(true);
      setErro(null);

      try {
        const [categoriasDados, brinquedosDados] = await Promise.all([
          listarCategorias(),
          listarBrinquedos(),
        ]);

        if (active) {
          setCategorias(categoriasDados);
          setBrinquedos(brinquedosDados);
        }
      } catch (error) {
        if (active) {
          setErro(
            isApiError(error)
              ? error.message
              : "Nao foi possivel carregar os dados do catalogo.",
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void carregarDadosIniciais();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (brinquedoEmEdicao) {
      void carregarUnidades(brinquedoEmEdicao);
    }
  }, [brinquedoEmEdicao]);

  async function carregarUnidades(brinquedoId: number) {
    setUnidadesLoading(true);
    setUnidadeErro(null);
    setUnidadeSucesso(null);

    try {
      setUnidades(await listarUnidadesBrinquedo(brinquedoId));
    } catch (error) {
      setUnidadeErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel carregar as unidades do brinquedo.",
      );
    } finally {
      setUnidadesLoading(false);
    }
  }

  async function adicionarUnidade() {
    if (!brinquedoEmEdicao) {
      return;
    }

    const codigo = unidadeCodigo.trim();
    if (!codigo) {
      setUnidadeErro("Informe um codigo para a unidade.");
      return;
    }

    setUnidadeErro(null);
    setUnidadeSucesso(null);
    setUnidadesFieldErrors(undefined);
    setCriandoUnidade(true);

    try {
      await criarUnidadeBrinquedo(brinquedoEmEdicao, { codigo });
      setUnidadeSucesso("Unidade adicionada com sucesso.");
      setUnidadeCodigo("");
      await carregarUnidades(brinquedoEmEdicao);
      await carregarBrinquedos();
    } catch (error) {
      if (isApiError(error)) {
        setUnidadeErro(error.message);
        setUnidadesFieldErrors(error.fieldErrors);
      } else {
        setUnidadeErro("Nao foi possivel criar a unidade.");
      }
    } finally {
      setCriandoUnidade(false);
    }
  }

  async function alterarStatusUnidade(
    unidade: UnidadeBrinquedoAdmin,
    novoStatus: UnidadeBrinquedoStatus,
  ) {
    if (novoStatus === unidade.status) {
      return;
    }

    setUnidadeAlterandoStatus(unidade.id);
    setUnidadeErro(null);
    setUnidadeSucesso(null);

    try {
      await atualizarStatusUnidadeBrinquedo(unidade.id, novoStatus);
      setUnidadeSucesso(`Status da unidade ${unidade.codigo} atualizado.`);
      if (brinquedoEmEdicao) {
        await carregarUnidades(brinquedoEmEdicao);
      }
      await carregarBrinquedos();
    } catch (error) {
      setUnidadeErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel atualizar o status da unidade.",
      );
    } finally {
      setUnidadeAlterandoStatus(null);
    }
  }

  function rolarParaFormulario(destino = "formulario-brinquedo") {
    window.setTimeout(() => {
      document.getElementById(destino)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  function abrirNovoBrinquedo() {
    setForm(initialForm);
    setBrinquedoEmEdicao(null);
    setBrinquedoCriadoId(null);
    setAguardandoListagem(false);
    selecaoFotos.limparSelecao();
    envioFotos.limparEstadoEnvio();
    setFieldErrors(undefined);
    setErro(null);
    setSucesso(null);
    setUnidades([]);
    setUnidadeCodigo("");
    setUnidadeErro(null);
    setUnidadeSucesso(null);
    setUnidadesFieldErrors(undefined);
    setFormAberto(true);
    rolarParaFormulario();
  }

  function abrirEdicao(
    brinquedo: BrinquedoCatalogo,
    destino = "formulario-brinquedo",
  ) {
    setForm(formFromBrinquedo(brinquedo));
    setBrinquedoEmEdicao(brinquedo.id);
    setBrinquedoCriadoId(null);
    setAguardandoListagem(false);
    selecaoFotos.limparSelecao();
    envioFotos.limparEstadoEnvio();
    setFieldErrors(undefined);
    setErro(null);
    setSucesso(null);
    setFormAberto(true);
    rolarParaFormulario(destino);
  }

  function limparFiltros() {
    setBusca("");
    setCategoriaFiltro("todas");
    setStatusFiltro("todos");
    setQuantidadeVisivel(QUANTIDADE_INICIAL);
  }

  function fecharFormulario() {
    setFormAberto(false);
    setBrinquedoEmEdicao(null);
    setBrinquedoCriadoId(null);
    setAguardandoListagem(false);
    setForm(initialForm);
    setFieldErrors(undefined);
    selecaoFotos.limparSelecao();
    envioFotos.limparEstadoEnvio();
    setUnidades([]);
    setUnidadeCodigo("");
    setUnidadeErro(null);
    setUnidadeSucesso(null);
    setUnidadesFieldErrors(undefined);
  }

  function solicitarNovoBrinquedo() {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoVinculadoId !== null,
      )
    ) {
      return;
    }
    abrirNovoBrinquedo();
  }

  function solicitarEdicao(
    brinquedo: BrinquedoCatalogo,
    destino = "formulario-brinquedo",
  ) {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoVinculadoId !== null,
      )
    ) {
      return;
    }
    abrirEdicao(brinquedo, destino);
  }

  function cancelarFormulario() {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoVinculadoId !== null,
      )
    ) {
      return;
    }
    fecharFormulario();
  }

  function handleCategoriaCriada(categoria: CategoriaCatalogo) {
    setCategorias((atuais) =>
      [...atuais.filter((item) => item.id !== categoria.id), categoria].sort((a, b) =>
        a.nome.localeCompare(b.nome),
      ),
    );
    setForm((current) => ({ ...current, categoria: String(categoria.id) }));
    setSucesso("Categoria criada com sucesso.");
  }

  async function concluirCadastro(mensagem: string) {
    envioFotos.limparEstadoEnvio();
    setSucesso(mensagem);
    const carregou = await carregarBrinquedos();

    if (!carregou) {
      setAguardandoListagem(true);
      setErro(
        "Brinquedo e fotos salvos, mas nao foi possivel atualizar a listagem. Tente atualizar a listagem.",
      );
      return;
    }

    setAguardandoListagem(false);
    fecharFormulario();
  }

  async function atualizarListagemPendente() {
    if (loading) return;
    const carregou = await carregarBrinquedos();
    if (!carregou) {
      setErro(
        "Brinquedo e fotos salvos, mas nao foi possivel atualizar a listagem. Tente atualizar a listagem.",
      );
      return;
    }
    setAguardandoListagem(false);
    fecharFormulario();
  }

  async function reenviarFotos() {
    const brinquedoId = brinquedoEmEdicao ?? brinquedoCriadoId;
    if (brinquedoId === null || salvandoRef.current || envioFotos.enviandoFotos) {
      return;
    }

    const resultado = await envioFotos.enviarFotos(brinquedoId);
    if (resultado === "sucesso") {
      await concluirCadastro(
        brinquedoEmEdicao
          ? "Brinquedo atualizado com sucesso."
          : "Brinquedo criado com sucesso.",
      );
    }
  }

  function concluirSemReenviar() {
    if (
      !confirmarDescarteFotos(
        selecaoFotos.fotos.length,
        brinquedoVinculadoId !== null,
      )
    ) {
      return;
    }
    void concluirCadastro(
      brinquedoEmEdicao
        ? "Brinquedo atualizado com sucesso."
        : "Brinquedo criado com sucesso.",
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      salvandoRef.current ||
      salvando ||
      envioFotos.enviandoFotos ||
      aguardandoListagem
    ) {
      return;
    }

    salvandoRef.current = true;
    setSalvando(true);
    setErro(null);
    setSucesso(null);
    setFieldErrors(undefined);

    const payload = {
      nome: form.nome,
      descricao: form.descricao,
      categoria: form.categoria ? Number(form.categoria) : null,
      preco_diaria: form.preco_diaria || null,
      preco_3_dias: form.preco_3_dias || null,
      preco_15_dias: form.preco_15_dias || null,
      preco_30_dias: form.preco_30_dias || null,
      idade_minima_meses: idadeFormParaMeses(
        form.idade_minima_valor,
        form.idade_minima_unidade,
      ),
      idade_maxima_meses: idadeFormParaMeses(
        form.idade_maxima_valor,
        form.idade_maxima_unidade,
      ),
      ativo: form.ativo,
    };

    try {
      let brinquedoId = brinquedoVinculadoId;
      let mensagem: string;

      if (brinquedoId !== null) {
        await atualizarBrinquedo(brinquedoId, payload);
        mensagem = "Brinquedo atualizado com sucesso.";
        if (envioFotos.pendenciaFotos) {
          setSucesso(mensagem);
          return;
        }
      } else {
        try {
          const criado = await criarBrinquedo(payload);
          brinquedoId = criado.id;
          setBrinquedoCriadoId(criado.id);
          mensagem = "Brinquedo criado com sucesso.";
        } catch (error) {
          if (isApiError(error)) {
            setErro(error.message);
            setFieldErrors(error.fieldErrors);
          } else {
            setErro(
              "Nao foi possivel confirmar se o brinquedo foi criado. Verifique a lista de brinquedos antes de tentar novamente.",
            );
          }
          return;
        }
      }

      if (selecaoFotos.fotos.length > 0) {
        const resultado = await envioFotos.enviarFotos(brinquedoId);
        if (resultado !== "sucesso") {
          return;
        }
      }

      await concluirCadastro(mensagem);
    } catch (error) {
      if (isApiError(error)) {
        setErro(error.message);
        setFieldErrors(error.fieldErrors);
      } else {
        setErro("Nao foi possivel salvar o brinquedo.");
      }
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  }

  async function removerImagem(imagemId: number) {
    if (!brinquedoEmEdicao || !window.confirm("Remover esta foto do brinquedo?")) return;
    setImagemAlterando(imagemId);
    setErro(null);
    try {
      await removerImagemBrinquedo(brinquedoEmEdicao, imagemId);
      await carregarBrinquedos();
      setSucesso("Foto removida com sucesso.");
    } catch (error) {
      setErro(isApiError(error) ? error.message : "Nao foi possivel remover a foto.");
    } finally {
      setImagemAlterando(null);
    }
  }

  async function definirImagemPrincipal(imagemId: number) {
    if (!brinquedoEmEdicao) return;
    setImagemAlterando(imagemId);
    setErro(null);
    try {
      await definirImagemPrincipalBrinquedo(brinquedoEmEdicao, imagemId);
      await carregarBrinquedos();
      setSucesso("Foto principal atualizada com sucesso.");
    } catch (error) {
      setErro(isApiError(error) ? error.message : "Nao foi possivel definir a foto principal.");
    } finally {
      setImagemAlterando(null);
    }
  }

  async function reordenarImagensSalvas(imagemArrastadaId: number, imagemDestinoId: number) {
    if (!brinquedoEmEdicao || !brinquedoAtual) return;

    const principais = brinquedoAtual.imagens.filter((item) => item.principal);
    const adicionais = brinquedoAtual.imagens.filter((item) => !item.principal);
    const indiceAtual = adicionais.findIndex((item) => item.id === imagemArrastadaId);
    const novoIndice = adicionais.findIndex((item) => item.id === imagemDestinoId);

    if (indiceAtual < 0 || novoIndice < 0 || indiceAtual === novoIndice) {
      return;
    }

    const adicionaisOrdenadas = [...adicionais];
    const [itemAtual] = adicionaisOrdenadas.splice(indiceAtual, 1);
    adicionaisOrdenadas.splice(novoIndice, 0, itemAtual);

    const novaOrdem = [...principais, ...adicionaisOrdenadas].map((item) => item.id);

    setImagemAlterando(imagemArrastadaId);
    setErro(null);
    try {
      await ordenarImagensBrinquedo(brinquedoEmEdicao, novaOrdem);
      await carregarBrinquedos();
      setSucesso("Ordem das fotos atualizada.");
    } catch (error) {
      setErro(isApiError(error) ? error.message : "Nao foi possivel ordenar as fotos.");
    } finally {
      setImagemAlterando(null);
    }
  }

  function handleImagemDragStart(event: DragEvent<HTMLElement>, imagemId: number) {
    setImagemArrastando(imagemId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(imagemId));
  }

  function handleImagemDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }

  function handleImagemDrop(event: DragEvent<HTMLElement>, imagemDestinoId: number) {
    event.preventDefault();
    const imagemArrastadaId = Number(event.dataTransfer.getData("text/plain") || imagemArrastando);
    setImagemArrastando(null);

    if (!Number.isFinite(imagemArrastadaId)) {
      return;
    }

    void reordenarImagensSalvas(imagemArrastadaId, imagemDestinoId);
  }

  async function handleRemoverBrinquedo(brinquedo: BrinquedoCatalogo) {
    const confirmado = window.confirm(
      `Remover "${brinquedo.nome}" do catalogo? Esta acao pode arquivar o item se houver historico.`,
    );

    if (!confirmado) {
      return;
    }

    setBrinquedoRemovendo(brinquedo.id);
    setErro(null);
    setSucesso(null);

    try {
      const resultado = await excluirBrinquedo(brinquedo.id);
      setSucesso(resultado.detail);
      await carregarBrinquedos();
    } catch (error) {
      setErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel remover o brinquedo.",
      );
    } finally {
      setBrinquedoRemovendo(null);
    }
  }

  async function handleAlternarStatusBrinquedo(brinquedo: BrinquedoCatalogo) {
    const novoStatusAtivo = brinquedo.ativo === false;

    setBrinquedoAlterandoStatus(brinquedo.id);
    setErro(null);
    setSucesso(null);

    try {
      await atualizarBrinquedo(brinquedo.id, { ativo: novoStatusAtivo });
      setSucesso(
        novoStatusAtivo
          ? "Brinquedo exibido no catalogo."
          : "Brinquedo ocultado do catalogo.",
      );
      await carregarBrinquedos();
    } catch (error) {
      setErro(
        isApiError(error)
          ? error.message
          : "Nao foi possivel atualizar o status do brinquedo.",
      );
    } finally {
      setBrinquedoAlterandoStatus(null);
    }
  }

  return (
    <div className="flex w-full flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Brinquedos</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Gerencie o catálogo, preços, unidades e disponibilidade.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button className="w-full sm:w-auto" variant="primary" onClick={solicitarNovoBrinquedo}>
            Novo Brinquedo
          </Button>
        </div>
      </div>

      {sucesso ? (
        <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-4 text-sm font-medium text-emerald-700">
          {sucesso}
        </div>
      ) : null}

      {erro ? (
        <div className="rounded-lg border border-red-100 bg-red-50 p-4 text-sm font-medium text-red-700">
          {erro}
        </div>
      ) : null}

      {aguardandoListagem ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <p>Atualize a listagem para concluir o cadastro sem repetir o envio.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void atualizarListagemPendente()}
          >
            Atualizar listagem
          </Button>
        </div>
      ) : null}

      {formAberto ? (
        <div id="formulario-brinquedo" className="scroll-mt-6">
        <Card padding="lg">
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            <div>
              <h2 className="text-lg font-semibold text-zinc-900">
                {brinquedoEmEdicao ? "Editar brinquedo" : "Novo brinquedo"}
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                Ao salvar, a listagem abaixo busca novamente os dados da API.
              </p>
            </div>

            {brinquedoVinculadoId !== null ? (
              <BrinquedoEnvioFotosAviso
                titulo={
                  brinquedoCriadoId !== null
                    ? `Brinquedo #${brinquedoCriadoId} criado.`
                    : `Brinquedo #${brinquedoVinculadoId} ja existe.`
                }
                erroFotos={envioFotos.erroFotos}
                avisoFotos={envioFotos.avisoFotos}
                resultadoIncerto={envioFotos.resultadoIncerto}
                galeriaImagens={envioFotos.galeriaImagens}
                galeriaCarregando={envioFotos.galeriaCarregando}
                galeriaErro={envioFotos.galeriaErro}
                enviandoFotos={envioFotos.enviandoFotos || salvando}
                podeReenviar={selecaoFotos.fotos.length > 0}
                onReenviar={() => void reenviarFotos()}
                onRecarregarGaleria={() => {
                  if (brinquedoVinculadoId !== null) {
                    void envioFotos.recarregarGaleria(brinquedoVinculadoId);
                  }
                }}
                onConcluirSemReenviar={concluirSemReenviar}
              />
            ) : null}

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <Input
                label="Nome *"
                value={form.nome}
                onChange={(event) =>
                  setForm((current) => ({ ...current, nome: event.target.value }))
                }
                error={getApiFieldError(fieldErrors, "nome")}
                required
              />
              <div className="flex flex-col gap-2">
                <Select
                  label="Categoria (opcional)"
                  options={categoriasOptions}
                  value={form.categoria}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      categoria: event.target.value,
                    }))
                  }
                  error={getApiFieldError(fieldErrors, "categoria")}
                  placeholder="Sem categoria"
                  placeholderDisabled={false}
                />
                <button
                  type="button"
                  onClick={() => setCategoriaModalAberta(true)}
                  className="w-fit rounded-lg px-2 py-1 text-sm font-semibold text-teal-700 transition-colors hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  Nova categoria
                </button>
              </div>
              <div className="md:col-span-2">
                <p className="text-sm font-medium text-zinc-700">
                  Precos e periodos
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Preencha apenas os periodos que estarao disponiveis para locacao.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 md:col-span-2 sm:p-4 xl:grid-cols-4">
              <Input
                label="Diaria (R$)"
                type="number"
                step="0.01"
                min="0"
                value={form.preco_diaria}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    preco_diaria: event.target.value,
                  }))
                }
                error={getApiFieldError(fieldErrors, "preco_diaria")}
              />
              <Input
                label="3 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                value={form.preco_3_dias}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    preco_3_dias: event.target.value,
                  }))
                }
                error={getApiFieldError(fieldErrors, "preco_3_dias")}
              />
              <Input
                label="15 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                value={form.preco_15_dias}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    preco_15_dias: event.target.value,
                  }))
                }
                error={getApiFieldError(fieldErrors, "preco_15_dias")}
              />
              <Input
                label="30 dias (R$)"
                type="number"
                step="0.01"
                min="0"
                value={form.preco_30_dias}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    preco_30_dias: event.target.value,
                  }))
                }
                error={getApiFieldError(fieldErrors, "preco_30_dias")}
              />
              </div>

              <div className="md:col-span-2">
                <p className="text-sm font-medium text-zinc-700">
                  Idade recomendada
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  Preencha como preferir. Para o cliente, a idade aparece no
                  formato mais fácil de ler.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 md:col-span-2 sm:grid-cols-2 sm:p-4">
                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                  <Input
                    label="Idade minima"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="Ex: 6"
                    value={form.idade_minima_valor}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        idade_minima_valor: event.target.value,
                      }))
                    }
                    error={getApiFieldError(fieldErrors, "idade_minima_meses")}
                  />
                  <Select
                    label="Unidade"
                    options={IDADE_UNIDADE_OPTIONS}
                    value={form.idade_minima_unidade}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        idade_minima_unidade: event.target.value as IdadeUnidade,
                      }))
                    }
                    placeholderDisabled
                  />
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-2">
                  <Input
                    label="Idade maxima"
                    type="number"
                    step="1"
                    min="0"
                    placeholder="Ex: 3"
                    value={form.idade_maxima_valor}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        idade_maxima_valor: event.target.value,
                      }))
                    }
                    error={getApiFieldError(fieldErrors, "idade_maxima_meses")}
                  />
                  <Select
                    label="Unidade"
                    options={IDADE_UNIDADE_OPTIONS}
                    value={form.idade_maxima_unidade}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        idade_maxima_unidade: event.target.value as IdadeUnidade,
                      }))
                    }
                    placeholderDisabled
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
            <Textarea
              label="Descricao do brinquedo"
              placeholder="Explique o brinquedo, a idade recomendada e seus principais beneficios."
              rows={4}
              className="min-h-[112px] max-h-[320px] leading-6"
              value={form.descricao}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  descricao: event.target.value,
                }))
              }
              error={getApiFieldError(fieldErrors, "descricao")}
            />
            <p className="mt-2 text-xs leading-5 text-zinc-500">Use uma descricao curta e clara para explicar o brinquedo, idade recomendada e principais beneficios.</p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 sm:p-5">
              <div className="border-b border-zinc-100 pb-4">
                <p className="text-lg font-semibold text-zinc-900">Imagens do brinquedo</p>
                <p className="mt-1 text-sm text-zinc-500">Gerencie a imagem dos cards e a galeria publica.</p>
              </div>

              {brinquedoAtual ? (
                <>
                  <div className="py-5">
                    <p className="text-sm font-semibold text-zinc-900">Foto principal</p>
                    <p className="mt-1 text-xs text-zinc-500">Usada nos cards e na pagina principal.</p>
                    <div className="mt-3 grid gap-4 sm:grid-cols-[minmax(220px,280px)_1fr] sm:items-start">
                      <div className="relative aspect-square w-full max-w-[280px] overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50">
                        {imagemAtualUrl ? (
                          <Image
                            src={imagemAtualUrl}
                            alt="Imagem atual do brinquedo"
                            fill
                            className="object-contain p-2"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-xs font-medium text-zinc-400">
                            Sem imagem
                          </div>
                        )}
                        {imagemAtualUrl ? (
                          <span className="absolute left-2 top-2 rounded-full bg-[#803233] px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
                            Principal
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-col items-start gap-2">
                        <p className="text-xs text-zinc-500">
                          Imagens ja salvas sao preservadas ao adicionar novas fotos.
                        </p>
                        {brinquedoAtual.imagem_principal ? (
                          <button
                            type="button"
                            disabled={imagemAlterando === brinquedoAtual.imagem_principal.id}
                            onClick={() => void removerImagem(brinquedoAtual.imagem_principal!.id)}
                            className="rounded-md px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                          >
                            Remover foto principal
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-zinc-100 py-5">
                    <p className="text-sm font-semibold text-zinc-900">Fotos adicionais salvas</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Estas fotos aparecem somente na galeria da pagina de detalhe.
                    </p>
                    <ul
                      role="list"
                      aria-label="Galeria salva do brinquedo"
                      className="mt-5 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
                    >
                      {brinquedoAtual.imagens.filter((item) => !item.principal).map((item, index) => {
                        const url = resolveMediaUrl(item.url);
                        return (
                          <li
                            key={item.id}
                            draggable={imagemAlterando === null}
                            onDragStart={(event) => handleImagemDragStart(event, item.id)}
                            onDragOver={handleImagemDragOver}
                            onDrop={(event) => handleImagemDrop(event, item.id)}
                            onDragEnd={() => setImagemArrastando(null)}
                            className={`max-w-[160px] cursor-grab rounded-lg border bg-white p-1.5 shadow-sm transition active:cursor-grabbing ${
                              imagemArrastando === item.id
                                ? "border-teal-500 opacity-60 ring-2 ring-teal-200"
                                : "border-zinc-200"
                            }`}
                            aria-label={`Foto adicional ${index + 1}`}
                          >
                            <div className="relative aspect-square overflow-hidden rounded-md bg-zinc-50">
                              {url ? (
                                <Image src={url} alt={item.alt_text || brinquedoAtual.nome} fill className="object-contain" />
                              ) : null}
                            </div>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              <span className="inline-flex rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">Adicional {index + 1}</span>
                              <span className="text-[10px] font-semibold text-zinc-400">Ordem {item.ordem}</span>
                            </div>
                            <div className="mt-1.5 flex flex-col gap-1">
                              <button type="button" disabled={imagemAlterando === item.id} onClick={() => void definirImagemPrincipal(item.id)} className="rounded-md px-2 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50">Tornar principal</button>
                              <button
                                type="button"
                                disabled={imagemAlterando === item.id}
                                onClick={() => void removerImagem(item.id)}
                                className="rounded-md px-2 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                              >
                                Remover
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    {!brinquedoAtual.imagens.some((item) => !item.principal) ? (
                      <div className="mt-5 rounded-lg border border-dashed border-zinc-200 bg-zinc-50 px-4 py-5 text-center text-xs text-zinc-400">
                        Nenhuma foto adicional salva.
                      </div>
                    ) : null}
                  </div>
                </>
              ) : null}

              <div className={brinquedoAtual ? "border-t border-zinc-100 py-5" : "py-5"}>
                <p className="text-sm font-semibold text-zinc-900">
                  {brinquedoAtual ? "Novas fotos pendentes" : "Fotos do brinquedo"}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {brinquedoAtual
                    ? "Adicione fotos em varias etapas e escolha qual delas sera a principal ao salvar."
                    : "Selecione em varias etapas. A foto marcada como principal aparece nos cards e na pagina inicial."}
                </p>
                <div className="mt-4">
                  <BrinquedoFotosSelecao
                    inputId="fotos-adicionais-edicao"
                    fotos={selecaoFotos.fotos}
                    principalChave={selecaoFotos.principalChave}
                    onAdicionar={selecaoFotos.adicionarArquivos}
                    onRemover={selecaoFotos.removerFoto}
                    onDefinirPrincipal={selecaoFotos.definirPrincipal}
                    disabled={salvando || envioFotos.enviandoFotos || envioFotos.principalPendente}
                    vazioTexto={
                      brinquedoAtual
                        ? "Nenhuma foto nova selecionada."
                        : "Nenhuma foto selecionada."
                    }
                  />
                </div>
              </div>
            </div>

            {brinquedoEmEdicao ? (
              <div
                id="unidades-brinquedo"
                className="scroll-mt-6 rounded-lg border border-zinc-100 bg-zinc-50 p-4"
              >
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-zinc-900">Unidades fisicas</p>
                    <p className="mt-1 text-xs text-zinc-500">
                      Adicione unidades para controlar disponibilidade do brinquedo.
                    </p>
                  </div>
                </div>

                {unidadeSucesso ? (
                  <div className="mb-3 rounded-md border border-emerald-100 bg-emerald-50 p-3 text-sm text-emerald-700">
                    {unidadeSucesso}
                  </div>
                ) : null}

                {unidadeErro ? (
                  <div className="mb-3 rounded-md border border-red-100 bg-red-50 p-3 text-sm text-red-700">
                    {unidadeErro}
                  </div>
                ) : null}

                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <Input
                    label="Codigo da unidade"
                    value={unidadeCodigo}
                    onChange={(event) => setUnidadeCodigo(event.target.value)}
                    error={getApiFieldError(unidadesFieldErrors, "codigo")}
                    placeholder="Ex: UNI-001"
                  />
                  <Button
                    type="button"
                    variant="primary"
                    loading={criandoUnidade}
                    disabled={unidadesLoading}
                    onClick={adicionarUnidade}
                  >
                    Adicionar
                  </Button>
                </div>

                <div className="mt-5 space-y-2">
                  {unidadesLoading ? (
                    <p className="text-sm text-zinc-500">Carregando unidades...</p>
                  ) : unidades.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-sm text-zinc-700">
                        <thead>
                          <tr className="border-b border-zinc-200 bg-zinc-100 text-xs uppercase tracking-wide text-zinc-500">
                            <th className="px-3 py-2">Codigo</th>
                            <th className="px-3 py-2">Status da unidade</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {unidades.map((unidade) => (
                            <tr key={unidade.id}>
                              <td className="px-3 py-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-zinc-900">{unidade.codigo}</span>
                                  {unidade.dedicada_kit_festa ? (
                                    <Badge variant="warning">
                                      {unidade.kit_festa_nome
                                        ? `Reservada para ${unidade.kit_festa_nome}`
                                        : "Reservada para Kit Festa"}
                                    </Badge>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-zinc-600">
                                <Select
                                  aria-label={`Status da unidade ${unidade.codigo}`}
                                  value={unidade.status}
                                  options={STATUS_UNIDADE_OPTIONS}
                                  disabled={unidadeAlterandoStatus === unidade.id}
                                  onChange={(event) =>
                                    void alterarStatusUnidade(
                                      unidade,
                                      event.target.value as UnidadeBrinquedoStatus,
                                    )
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-sm text-zinc-500">
                      Nenhuma unidade cadastrada ainda.
                    </p>
                  )}
                </div>
              </div>
            ) : null}

            <div className="rounded-lg border border-zinc-100 bg-zinc-50 p-4">
              <div className="flex flex-col gap-3">
                <Checkbox
                  label="Exibir no catalogo"
                  checked={form.ativo}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      ativo: event.target.checked,
                    }))
                  }
                />
                <p className="text-xs text-zinc-500">
                  Para reservar ou alugar, altere o status da unidade fisica correspondente.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-3 border-t border-zinc-100 pt-4">
              <Button type="button" variant="ghost" onClick={cancelarFormulario}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={salvando}
                disabled={
                  salvando ||
                  aguardandoListagem ||
                  envioFotos.enviandoFotos
                }
              >
                {brinquedoVinculadoId !== null ? "Salvar alteracoes" : "Criar brinquedo"}
              </Button>
            </div>
          </form>
        </Card>
        </div>
      ) : null}

      <section className="flex flex-col gap-5" aria-labelledby="lista-brinquedos-titulo">
        <BrinquedoAdminFilters
          busca={busca}
          categoria={categoriaFiltro}
          categorias={categoriasFiltroOptions}
          status={statusFiltro}
          totalFiltrado={brinquedosFiltrados.length}
          total={brinquedosOrdenados.length}
          temFiltros={temFiltros}
          onBuscaChange={(value) => {
            setBusca(value);
            setQuantidadeVisivel(QUANTIDADE_INICIAL);
          }}
          onCategoriaChange={(value) => {
            setCategoriaFiltro(value);
            setQuantidadeVisivel(QUANTIDADE_INICIAL);
          }}
          onStatusChange={(value) => {
            setStatusFiltro(value);
            setQuantidadeVisivel(QUANTIDADE_INICIAL);
          }}
          onClear={limparFiltros}
        />

        {loading ? (
          <div className="grid gap-4" aria-label="Carregando catálogo de brinquedos">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="h-52 animate-pulse rounded-2xl border border-zinc-200 bg-white p-4"
              >
                <div className="h-full rounded-xl bg-zinc-100" />
              </div>
            ))}
          </div>
        ) : brinquedosOrdenados.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-14 text-center">
            <p className="text-base font-semibold text-zinc-800">Nenhum brinquedo cadastrado</p>
            <p className="mt-2 text-sm text-zinc-500">
              Crie o primeiro brinquedo para começar a organizar o catálogo.
            </p>
            <Button type="button" size="sm" className="mt-5" onClick={solicitarNovoBrinquedo}>
              Novo Brinquedo
            </Button>
          </div>
        ) : brinquedosFiltrados.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-6 py-14 text-center">
            <p className="text-base font-semibold text-zinc-800">Nenhum resultado encontrado</p>
            <p className="mt-2 text-sm text-zinc-500">
              Tente outro nome, categoria ou status.
            </p>
            <Button type="button" size="sm" variant="outline" className="mt-5" onClick={limparFiltros}>
              Limpar filtros
            </Button>
          </div>
        ) : (
          <div className="grid gap-4">
            {brinquedosVisiveis.map((brinquedo) => (
              <BrinquedoAdminCard
                key={brinquedo.id}
                brinquedo={brinquedo}
                alterandoStatus={brinquedoAlterandoStatus === brinquedo.id}
                removendo={brinquedoRemovendo === brinquedo.id}
                onEdit={() => solicitarEdicao(brinquedo)}
                onManageUnits={() => solicitarEdicao(brinquedo, "unidades-brinquedo")}
                onToggleStatus={() => void handleAlternarStatusBrinquedo(brinquedo)}
                onRemove={() => void handleRemoverBrinquedo(brinquedo)}
              />
            ))}

            {quantidadeVisivel < brinquedosFiltrados.length ? (
              <div className="flex flex-col items-center gap-2 py-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setQuantidadeVisivel((atual) => atual + QUANTIDADE_INICIAL)}
                >
                  Carregar mais
                </Button>
                <span className="text-xs text-zinc-500">
                  Exibindo {brinquedosVisiveis.length} de {brinquedosFiltrados.length}
                </span>
              </div>
            ) : null}
          </div>
        )}
      </section>
      <InlineCategoryModal
        isOpen={categoriaModalAberta}
        onClose={() => setCategoriaModalAberta(false)}
        onCreated={handleCategoriaCriada}
      />
    </div>
  );
}
