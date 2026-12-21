"use client";

import { useState, useEffect, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/hooks/useCart";
import { useAuth } from "@/hooks/useAuth";
import {
  atualizarQuantidadeItem,
  removerItemCarrinho,
  converterCarrinhoEmPedido,
  type ItemCarrinho,
} from "@/services/cart";
import { obterContratoVigente } from "@/services/contrato";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal"; // Importando o nosso Modal
import { getWhatsAppUrl } from "@/lib/contact-links";
import { resolveMediaUrl } from "@/lib/media-url";
import type { ContratoLocacao } from "@/types/contrato"; // Importando a tipagem

type SidebarCartProps = {
  variant?: "catalog" | "drawer";
};

type CheckoutError = {
  message: string;
  canRetry?: boolean;
  kind?: "rejected" | "uncertain";
};

type PedidoCriado = {
  id: number;
  whatsappUrl: string;
  cartId: number | null;
};

const CART_REFRESH_ERROR_MESSAGE =
  "Seu pedido foi criado, mas não foi possível atualizar o carrinho agora. Tente atualizar o carrinho sem enviar o pedido novamente.";

const SHIPPING_ERROR_MESSAGE =
  "Não conseguimos calcular a taxa de entrega e retirada para esse endereço. Verifique o CEP, bairro e cidade informados ou fale com a BabyPlays pelo WhatsApp para confirmar a disponibilidade.";

const CHECKOUT_REJECTED_FALLBACK_MESSAGE =
  "Não foi possível finalizar sua solicitação agora. Verifique os dados informados e tente novamente ou fale com a BabyPlays pelo WhatsApp.";

const CHECKOUT_UNCERTAIN_MESSAGE =
  "Não foi possível confirmar se o seu pedido foi criado. Antes de tentar novamente, confira seus pedidos em Minha conta. A solicitação não foi repetida automaticamente.";

function getCheckoutApiError(error: unknown): CheckoutError {
  const uncertainResult: CheckoutError = {
    message: CHECKOUT_UNCERTAIN_MESSAGE,
    kind: "uncertain",
    canRetry: false,
  };

  if (typeof error !== "object" || error === null) {
    return uncertainResult;
  }

  const apiError = error as {
    status?: unknown;
    message?: unknown;
    data?: unknown;
  };
  const data = apiError.data;

  if (data && typeof data === "object" && !Array.isArray(data) && "taxa_entrega" in data) {
    const shippingMessage =
      typeof data.taxa_entrega === "string" ? data.taxa_entrega.trim() : "";
    const looksLikeHtml = /<\/?[a-z][\s\S]*>/i.test(shippingMessage);

    return {
      message:
        shippingMessage && !looksLikeHtml
          ? shippingMessage
          : SHIPPING_ERROR_MESSAGE,
      canRetry: true,
      kind: "rejected",
    };
  }

  const status = Number(apiError.status);
  const message = typeof apiError.message === "string" ? apiError.message.trim() : "";
  const looksLikeHtml = /<\/?[a-z][\s\S]*>/i.test(message);

  if (Number.isFinite(status) && status >= 400 && status < 500 && status !== 408) {
    return {
      message: message && !looksLikeHtml ? message : CHECKOUT_REJECTED_FALLBACK_MESSAGE,
      canRetry: true,
      kind: "rejected",
    };
  }

  return uncertainResult;
}

export function SidebarCart({ variant = "catalog" }: SidebarCartProps) {
  const router = useRouter();
  const { carrinho, closeCart, refreshCart, cartLoading } = useCart();
  const { user, cliente, isAuthenticated } = useAuth();
  const panelRef = useRef<HTMLElement>(null);
  const panelTitleId = useId();
  
  // Estados de Datas e Contrato
  const [contratoAceito, setContratoAceito] = useState(false);
  const [contratoVigente, setContratoVigente] = useState<ContratoLocacao | null>(null);
  const [modalContratoAberto, setModalContratoAberto] = useState(false); 

  
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [telefone, setTelefone] = useState("");
  const [cep, setCep] = useState("");
  const [numero, setNumero] = useState("");
  const [complemento, setComplemento] = useState("");
  const [loadingPedido, setLoadingPedido] = useState(false);
  const [itemAtualizando, setItemAtualizando] = useState<number | null>(null);
  const [checkoutError, setCheckoutError] = useState<CheckoutError | null>(null);
  const [pedidoCriado, setPedidoCriado] = useState<PedidoCriado | null>(null);
  const [cartRefreshError, setCartRefreshError] = useState<string | null>(null);
  const [cartRefreshLoading, setCartRefreshLoading] = useState(false);
  const [whatsappOpenError, setWhatsappOpenError] = useState(false);
  const finalizacaoEmAndamento = useRef(false);
  const atualizacaoCarrinhoEmAndamento = useRef(false);
  const autoOpenPedidoId = useRef<number | null>(null);
  const chaveConta = user ? `${user.id}:${user.email}` : "anon";
  const chaveContaRef = useRef(chaveConta);

  // Carregar os dados do usuário logado E o contrato vigente
  useEffect(() => {
    if (isAuthenticated) {
      queueMicrotask(() => {
        setNome(cliente?.nome || "");
        setEmail(user?.email || "");
        setTelefone(cliente?.telefone || "");
      });
    }

    // Buscar o contrato ativo para sabermos qual ID e Versão mandar no Checkout
    obterContratoVigente()
      .then((dados) => setContratoVigente(dados))
      .catch((err) => console.error("Erro ao carregar o contrato vigente:", err));
  }, [isAuthenticated, cliente, user]);

  useEffect(() => {
    if (variant !== "drawer") return;

    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const getFocusableElements = () =>
      Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );

    const firstFocusableElement = getFocusableElements()[0];
    if (firstFocusableElement) firstFocusableElement.focus();
    else panelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeCart();
        return;
      }

      if (event.key === "Tab") {
        const focusableElements = getFocusableElements();
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (event.shiftKey && document.activeElement === firstElement) {
          event.preventDefault();
          lastElement?.focus();
        } else if (!event.shiftKey && document.activeElement === lastElement) {
          event.preventDefault();
          firstElement?.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [closeCart, variant]);

  // Derivações do carrinho
  const itens = carrinho?.itens || [];
  const quantidadeTotal = itens.reduce((acc, item) => acc + item.quantidade, 0);
  const subtotal = itens.reduce(
    (total, item) => total + Number(item.subtotal_snapshot),
    0,
  );
  
  const handleRemoverItem = async (id: number) => {
    try {
      await removerItemCarrinho(id);
      await refreshCart();
    } catch (err) {
      console.error("Erro ao remover item", err);
    }
  };

  const handleAtualizarQuantidade = async (
    item: ItemCarrinho,
    quantidade: number,
  ) => {
    if (quantidade < 1 || itemAtualizando === item.id) return;

    setItemAtualizando(item.id);
    setCheckoutError(null);
    try {
      await atualizarQuantidadeItem(item.id, quantidade);
      await refreshCart();
    } catch {
      // O backend mantém a quantidade atual quando não há estoque suficiente.
      // Nesse caso, o botão simplesmente não avança.
    } finally {
      setItemAtualizando(null);
    }
  };

  const atualizarCarrinhoAposCriacao = async () => {
    if (atualizacaoCarrinhoEmAndamento.current) return;

    const chaveContaNaAtualizacao = chaveContaRef.current;
    atualizacaoCarrinhoEmAndamento.current = true;
    setCartRefreshLoading(true);
    setCartRefreshError(null);
    try {
      await refreshCart();
    } catch {
      if (chaveContaRef.current === chaveContaNaAtualizacao) {
        setCartRefreshError(CART_REFRESH_ERROR_MESSAGE);
      }
    } finally {
      if (chaveContaRef.current === chaveContaNaAtualizacao) {
        atualizacaoCarrinhoEmAndamento.current = false;
        setCartRefreshLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!pedidoCriado) return;
    if (autoOpenPedidoId.current === pedidoCriado.id) return;

    autoOpenPedidoId.current = pedidoCriado.id;
    try {
      window.location.assign(pedidoCriado.whatsappUrl);
    } catch {
      queueMicrotask(() => setWhatsappOpenError(true));
    }
  }, [pedidoCriado]);

  useEffect(() => {
    if (chaveContaRef.current === chaveConta) return;

    chaveContaRef.current = chaveConta;
    setPedidoCriado(null);
    setCheckoutError(null);
    setCartRefreshError(null);
    setWhatsappOpenError(false);
    setLoadingPedido(false);
    setCartRefreshLoading(false);
    setCep("");
    setNumero("");
    setComplemento("");
    setContratoAceito(false);
    finalizacaoEmAndamento.current = false;
    atualizacaoCarrinhoEmAndamento.current = false;
    autoOpenPedidoId.current = null;
  }, [chaveConta]);

  useEffect(() => {
    if (!pedidoCriado) return;

    const itensAtuais = carrinho?.itens ?? [];
    if (itensAtuais.length === 0) return;

    const cartIdAtual = carrinho?.id ?? null;
    if (cartIdAtual !== null && cartIdAtual !== pedidoCriado.cartId) {
      queueMicrotask(() => {
        setPedidoCriado(null);
        setCheckoutError(null);
        setCartRefreshError(null);
        setWhatsappOpenError(false);
        autoOpenPedidoId.current = null;
      });
    }
  }, [carrinho, pedidoCriado]);

  const handleFinalizarReserva = async () => {
    if (
      finalizacaoEmAndamento.current ||
      pedidoCriado ||
      checkoutError?.kind === "uncertain"
    ) {
      return;
    }

    setCheckoutError(null);

    if (!isAuthenticated) {
      router.push("/login?redirect=/");
      return;
    }

    if (!cep || !numero || !nome || !email || !telefone) {
      setCheckoutError({
        message: "Preencha todos os campos obrigatórios em Dados de Entrega e Contato.",
      });
      return;
    }

    if (!contratoAceito) {
      setCheckoutError({
        message: "Para continuar, é necessário aceitar o contrato de locação.",
      });
      return;
    }

    if (!contratoVigente) {
      setCheckoutError({
        message: "Não foi possível obter a versão atual do contrato. Atualize a página e tente novamente.",
        canRetry: true,
      });
      return;
    }

    finalizacaoEmAndamento.current = true;
    setLoadingPedido(true);
    const cartIdAtual = carrinho?.id ?? null;
    const chaveContaNaRequisicao = chaveContaRef.current;
    try {
      const pedido = await converterCarrinhoEmPedido({
        nome,
        email,
        telefone,
        cep: cep.replace(/\D/g, ""),
        numero,
        complemento,
        observacoes: "",
        
        contrato_aceito: contratoAceito,
        contrato_id: contratoVigente.id,
        contrato_versao: contratoVigente.versao,
      });

      if (chaveContaRef.current !== chaveContaNaRequisicao) {
        return;
      }

      const whatsappUrl = getWhatsAppUrl(pedido.whatsapp_resumo);
      setPedidoCriado({ id: pedido.id, whatsappUrl, cartId: cartIdAtual });
      setCartRefreshError(null);
      setWhatsappOpenError(false);
      setCheckoutError(null);
      setCep(""); setNumero(""); setComplemento(""); setContratoAceito(false);
      void atualizarCarrinhoAposCriacao();
    } catch (err: unknown) {
      if (chaveContaRef.current !== chaveContaNaRequisicao) {
        return;
      }
      console.error("Erro ao converter pedido:", err);
      setCheckoutError(getCheckoutApiError(err));
    } finally {
      if (chaveContaRef.current === chaveContaNaRequisicao) {
        finalizacaoEmAndamento.current = false;
        setLoadingPedido(false);
      }
    }
  };

  if (cartLoading && !pedidoCriado) {
    return (
      <aside
        ref={panelRef}
        role={variant === "drawer" ? "dialog" : undefined}
        aria-modal={variant === "drawer" ? true : undefined}
        aria-label={variant === "drawer" ? "Carregando carrinho" : undefined}
        tabIndex={variant === "drawer" ? -1 : undefined}
        className={variant === "drawer"
        ? "fixed inset-x-0 bottom-0 top-16 z-[60] w-full animate-pulse rounded-t-3xl border border-zinc-200 bg-white p-4 shadow-2xl sm:bottom-3 sm:left-auto sm:right-3 sm:top-20 sm:w-[min(calc(100vw-24px),420px)] sm:rounded-2xl sm:p-5"
        : "w-full animate-pulse self-start rounded-xl border border-zinc-200 bg-white p-5 shadow-sm lg:sticky lg:top-[104px] lg:max-h-[calc(100dvh-120px)] lg:overflow-y-auto"}
      >
        <div className="h-6 bg-zinc-100 rounded w-1/2 mb-8"></div>
        <div className="space-y-4"><div className="h-20 bg-zinc-50 rounded"></div></div>
      </aside>
    );
  }

  return (
    <>
      <aside
        ref={panelRef}
        id={variant === "catalog" ? "reserva" : undefined}
        role={variant === "drawer" ? "dialog" : undefined}
        aria-modal={variant === "drawer" ? true : undefined}
        aria-labelledby={panelTitleId}
        className={`custom-scrollbar flex flex-col gap-4 overflow-y-auto bg-white p-4 sm:gap-6 sm:p-5 ${
          variant === "drawer"
            ? "fixed inset-x-0 bottom-0 top-16 z-[60] w-full rounded-t-3xl border border-zinc-200 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:bottom-3 sm:left-auto sm:right-3 sm:top-20 sm:w-[min(calc(100vw-24px),420px)] sm:rounded-2xl"
            : "w-full self-start rounded-xl border border-zinc-200 shadow-sm lg:sticky lg:top-[104px] lg:max-h-[calc(100dvh-120px)]"
        }`}
      >
        
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-zinc-100 bg-white pb-3">
          <h2 id={panelTitleId} className="text-base font-bold text-zinc-900 sm:text-lg">Seu carrinho ({quantidadeTotal})</h2>
          <button
            type="button"
            onClick={closeCart}
            aria-label="Fechar resumo do carrinho"
            className="inline-flex min-h-10 items-center gap-1 rounded-md px-3 py-2 text-sm font-semibold text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900"
          >
            <span aria-hidden="true">×</span>
            Fechar
          </button>
        </div>

        <div className="custom-scrollbar flex max-h-[38dvh] min-h-0 shrink-0 flex-col gap-3 overflow-y-auto pr-1 sm:max-h-[280px] sm:gap-4 sm:pr-2">
          {itens.length === 0 ? (
            <p className="text-sm text-zinc-500 text-center py-4">Seu carrinho está vazio.</p>
          ) : (
            itens.map((item) => {
              const imagemUrl = resolveMediaUrl(item.imagem_url);

              return (
              <div key={item.id} className="relative flex items-center gap-3 rounded-xl border border-zinc-100 bg-zinc-50/50 p-3">
                <div className="flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-white sm:h-24 sm:w-24">
                  {imagemUrl ? (
                    <img
                      src={imagemUrl}
                      alt={item.nome_snapshot}
                      className="h-full w-full object-contain p-1"
                    />
                  ) : (
                    <span className="text-[10px] text-zinc-400">Sem imagem</span>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col pr-7">
                  <h3 className="break-words text-sm font-bold leading-snug text-zinc-800">{item.nome_snapshot}</h3>
                  <span className="mt-0.5 text-xs text-zinc-500">
                    Período: {item.snapshot.periodo_locacao?.label || "15 dias"}
                  </span>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center rounded-xl border border-zinc-200 bg-white" aria-label={`Quantidade de ${item.nome_snapshot}`}>
                      <button
                        type="button"
                        onClick={() => void handleAtualizarQuantidade(item, item.quantidade - 1)}
                        disabled={item.quantidade <= 1 || itemAtualizando === item.id}
                        aria-label={`Diminuir quantidade de ${item.nome_snapshot}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-l-xl text-lg font-bold text-zinc-600 transition-colors hover:bg-[#F7EAF5] hover:text-[#AB2E97] disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        −
                      </button>
                      <span className="min-w-7 text-center text-sm font-bold text-zinc-900" aria-live="polite">
                        {item.quantidade}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleAtualizarQuantidade(item, item.quantidade + 1)}
                        disabled={itemAtualizando === item.id}
                        aria-label={`Aumentar quantidade de ${item.nome_snapshot}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-r-xl text-lg font-bold text-zinc-600 transition-colors hover:bg-[#E8F8F6] hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        +
                      </button>
                    </div>
                    <span className="text-sm font-bold text-zinc-900">
                      R$ {item.subtotal_snapshot.replace(".", ",")}
                    </span>
                  </div>
                </div>
                <button 
                  type="button"
                  onClick={() => handleRemoverItem(item.id)}
                  aria-label={`Remover ${item.nome_snapshot} do carrinho`}
                  className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 hover:bg-red-50 hover:text-red-500 sm:right-2 sm:top-2 sm:h-auto sm:w-auto sm:p-1"
                >
                  ✕
                </button>
              </div>
              );
            })
          )}
        </div>

        <div className="flex flex-col border-t border-zinc-100 pt-4">
          <h3 className="text-sm font-bold text-zinc-800">
            Dados de Entrega e Contato
          </h3>

          <div className="mt-4 flex flex-col gap-3">
            <div className="grid gap-3">
              <Input label="Nome completo" showRequiredIndicator required placeholder="Seu nome" autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} className="min-h-12 py-2 text-base" />
              <Input label="E-mail" showRequiredIndicator required placeholder="voce@exemplo.com" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-12 py-2 text-base" />
              <Input label="Telefone (WhatsApp)" showRequiredIndicator required placeholder="(51) 99999-9999" type="tel" autoComplete="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} className="min-h-12 py-2 text-base" />
            </div>
            <div className="mt-2 grid gap-3 min-[360px]:grid-cols-2 min-[430px]:grid-cols-3">
              <div>
                <Input label="CEP" showRequiredIndicator required placeholder="00000-000" autoComplete="postal-code" inputMode="numeric" value={cep} onChange={(e) => setCep(e.target.value)} maxLength={9} className="min-h-12 py-2 text-base" />
              </div>
              <div>
                <Input label="Número" showRequiredIndicator required placeholder="123" autoComplete="address-line2" inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} className="min-h-12 py-2 text-base" />
              </div>
              <div className="min-[360px]:col-span-2 min-[430px]:col-span-1">
                <Input label="Complemento" placeholder="Apto, bloco..." autoComplete="address-line3" value={complemento} onChange={(e) => setComplemento(e.target.value)} className="min-h-12 py-2 text-base" />
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4">
          <h3 className="text-sm font-bold text-zinc-800">Resumo do pedido</h3>
          <div className="flex items-center justify-between gap-4">
            <span className="text-sm text-zinc-600">
              {quantidadeTotal} {quantidadeTotal === 1 ? "item" : "itens"}
            </span>
            <span className="text-lg font-black text-teal-600">
              R$ {subtotal.toFixed(2).replace(".", ",")}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-4 mt-2">
          {pedidoCriado && (
            <div
              role="status"
              className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-sm text-teal-950"
            >
              <p className="font-bold leading-5">Pedido #{pedidoCriado.id} criado.</p>
              <p className="mt-1 leading-5">
                Seu pedido foi criado. Continue pelo WhatsApp para enviar o resumo da solicitação.
              </p>
              {whatsappOpenError && (
                <p className="mt-2 leading-5">
                  Não foi possível abrir o WhatsApp automaticamente. Use o botão abaixo para continuar.
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href={pedidoCriado.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center rounded-lg bg-teal-600 px-3 font-bold text-white transition-colors hover:bg-teal-700"
                >
                  Abrir WhatsApp
                </a>
              </div>
              {cartRefreshError && (
                <div
                  role="alert"
                  className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950"
                >
                  <p className="leading-5">{cartRefreshError}</p>
                  <button
                    type="button"
                    onClick={() => void atualizarCarrinhoAposCriacao()}
                    disabled={cartRefreshLoading}
                    className="mt-2 min-h-10 rounded-lg border border-amber-300 bg-white px-3 font-bold text-amber-950 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {cartRefreshLoading ? "Atualizando carrinho..." : "Atualizar carrinho"}
                  </button>
                </div>
              )}
            </div>
          )}

          {checkoutError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="leading-5">{checkoutError.message}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {checkoutError.kind === "uncertain" ? (
                  <>
                    <a
                      href="/minha-conta"
                      className="inline-flex min-h-10 items-center rounded-lg border border-amber-300 bg-white px-3 font-bold text-amber-950 transition-colors hover:bg-amber-100"
                    >
                      Conferir meus pedidos
                    </a>
                    <button
                      type="button"
                      onClick={() => setCheckoutError(null)}
                      className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 font-bold text-amber-950 transition-colors hover:bg-amber-100"
                    >
                      Já conferi meus pedidos, tentar novamente
                    </button>
                  </>
                ) : (
                  <>
                    {checkoutError.canRetry && (
                      <button
                        type="button"
                        onClick={handleFinalizarReserva}
                        disabled={loadingPedido}
                        className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 font-bold text-amber-950 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Tentar novamente
                      </button>
                    )}
                    <a
                      href={getWhatsAppUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-10 items-center rounded-lg bg-teal-600 px-3 font-bold text-white transition-colors hover:bg-teal-700"
                    >
                      Falar com a BabyPlays
                    </a>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-col items-stretch gap-2 min-[360px]:flex-row min-[360px]:items-center min-[360px]:justify-between min-[360px]:gap-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-1">
              <input 
                type="checkbox" 
                checked={contratoAceito} 
                onChange={(e) => setContratoAceito(e.target.checked)}
                className="h-5 w-5 rounded border-zinc-300 text-teal-600 focus:ring-teal-500"
              />
              <span className="text-sm font-bold text-zinc-800">
                Contrato aceito <span className="text-red-600" aria-hidden="true">*</span>
              </span>
            </label>
            <button 
              type="button" 
              onClick={() => setModalContratoAberto(true)} 
              className="min-h-11 shrink-0 rounded-lg px-3 text-sm font-bold text-teal-600 hover:bg-teal-50 hover:text-teal-700 hover:underline"
            >
              Ver contrato
            </button>
          </div>

          <button 
            onClick={handleFinalizarReserva}
            disabled={
              itens.length === 0 ||
              loadingPedido ||
              Boolean(pedidoCriado) ||
              checkoutError?.kind === "uncertain"
            }
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#AB2E97] font-bold text-white shadow-sm shadow-[#AB2E97]/20 transition-colors hover:bg-[#872476] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F07F40] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadingPedido ? (
              <span className="block w-5 h-5 rounded-full border-2 border-white border-t-transparent animate-spin" />
            ) : (
              "Finalizar reserva"
            )}
          </button>
          
          <p className="text-[11px] text-zinc-500 text-center flex items-center justify-center gap-1.5">
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            Ambiente seguro e seus dados protegidos
          </p>
        </div>
      </aside>

      {/* MODAL DE CONTRATO */}
      <Modal
        isOpen={modalContratoAberto}
        onClose={() => setModalContratoAberto(false)}
        title={contratoVigente?.titulo || "Contrato de Locação"}
        size="lg"
      >
        <div className="max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar border-y border-zinc-100 py-4 mb-4 mt-2">
          <div className="text-sm text-zinc-700 whitespace-pre-wrap leading-relaxed">
            {contratoVigente?.texto ? contratoVigente.texto : "A carregar o texto do contrato..."}
          </div>
        </div>
        <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => setModalContratoAberto(false)}
            className="min-h-11 rounded-xl bg-zinc-50 px-4 py-2.5 font-bold text-zinc-600 transition-colors hover:bg-zinc-100"
          >
            Voltar
          </button>
          <button
            type="button"
            onClick={() => {
              setContratoAceito(true);
              setModalContratoAberto(false);
            }}
            className="min-h-11 rounded-xl bg-teal-600 px-6 py-2.5 font-bold text-white transition-colors hover:bg-teal-700"
          >
            Aceitar Contrato
          </button>
        </div>
      </Modal>
    </>
  );
}
