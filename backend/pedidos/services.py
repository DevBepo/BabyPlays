from datetime import timedelta
from decimal import Decimal
from ipaddress import ip_address

from django.http import Http404
from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, Q
from django.db.models.functions import TruncDate
from django.utils.dateparse import parse_date
from django.utils import timezone
from rest_framework import serializers

from catalogo.models import (
    Brinquedo,
    ConfiguracaoKitPersonalizavel,
    DedicacaoUnidadeKit,
    KitFesta,
    UnidadeBrinquedo,
)
from catalogo.serializers import ValidarSelecaoKitPersonalizavelSerializer
from catalogo.services import BrinquedoService, DisponibilidadeService, KitPersonalizavelService
from entregas.providers import (
    CepInvalidoError,
    CepNaoEncontradoError,
    EnderecoIncompletoError,
    RotaProviderError,
)
from entregas.services import (
    ConfiguracaoTaxaAusenteError,
    DistanciaInvalidaError,
    TaxaEntregaRetiradaService,
    quantizar_decimal,
)
from clientes.models import Cliente

from .models import (
    AceiteContrato,
    Carrinho,
    Contrato,
    ItemCarrinho,
    ItemPedido,
    HistoricoPedido,
    Pedido,
    ReservaUnidade,
)


class CarrinhoService:
    PERIODOS_LOCACAO = {
        "3_dias": {"tipo": "3_dias", "label": "3 dias", "dias": 3},
        "15_dias": {"tipo": "15_dias", "label": "15 dias", "dias": 15},
        "30_dias": {"tipo": "30_dias", "label": "30 dias", "dias": 30},
        "diaria": {"tipo": "diaria", "label": "Diaria", "dias": 1},
    }

    @staticmethod
    def _validar_periodo_locacao(item, periodo_locacao, nome_campo):
        periodo = CarrinhoService.PERIODOS_LOCACAO.get(periodo_locacao)
        if not periodo:
            raise serializers.ValidationError(
                {nome_campo: "Periodo de locacao invalido."}
            )
        preco = item.preco_por_periodo(periodo_locacao)
        if preco is None:
            raise serializers.ValidationError(
                {
                    nome_campo: (
                        "Este item nao permite locacao no periodo selecionado."
                    )
                }
            )
        return {**periodo, "preco": f"{preco:.2f}"}, preco

    @staticmethod
    def garantir_session_key(request):
        if not request.session.session_key:
            request.session.create()
        return request.session.session_key

    @staticmethod
    def carrinho_atual(request):
        usuario = request.user if request.user.is_authenticated else None

        if usuario:
            carrinho = (
                Carrinho.objects.filter(
                    usuario=usuario,
                    status=Carrinho.Status.ATIVO,
                )
                .order_by("-atualizado_em", "-id")
                .first()
            )
            if carrinho:
                if carrinho.session_key:
                    carrinho.session_key = None
                    carrinho.save(update_fields=["session_key", "atualizado_em"])
                return carrinho

            session_key = request.session.session_key
            if session_key:
                carrinho_sessao = (
                    Carrinho.objects.filter(
                        usuario__isnull=True,
                        session_key=session_key,
                        status=Carrinho.Status.ATIVO,
                    )
                    .order_by("-atualizado_em", "-id")
                    .first()
                )
                if carrinho_sessao:
                    carrinho_sessao.usuario = usuario
                    carrinho_sessao.session_key = None
                    carrinho_sessao.save(
                        update_fields=["usuario", "session_key", "atualizado_em"]
                    )
                    return carrinho_sessao

            return Carrinho.objects.create(usuario=usuario)

        session_key = CarrinhoService.garantir_session_key(request)

        carrinho = (
            Carrinho.objects.filter(
                usuario__isnull=True,
                session_key=session_key,
                status=Carrinho.Status.ATIVO,
            )
            .order_by("-atualizado_em", "-id")
            .first()
        )
        if carrinho:
            return carrinho

        return Carrinho.objects.create(session_key=session_key)

    @staticmethod
    def subtotal(carrinho):
        return sum(
            (item.subtotal_snapshot for item in carrinho.itens.all()),
            Decimal("0.00"),
        )

    @staticmethod
    def _snapshot_brinquedo(brinquedo, quantidade, periodo_locacao="15_dias"):
        periodo, preco_unitario = CarrinhoService._validar_periodo_locacao(
            brinquedo,
            periodo_locacao,
            "periodo_locacao",
        )

        subtotal = preco_unitario * quantidade
        return {
            "nome": brinquedo.nome,
            "preco_unitario": preco_unitario,
            "subtotal": subtotal,
            "snapshot": {
                "tipo_item": ItemCarrinho.TipoItem.BRINQUEDO,
                "brinquedo": {
                    "id": brinquedo.id,
                    "nome": brinquedo.nome,
                    "preco_aluguel": str(brinquedo.preco_aluguel),
                    "preco_periodo": str(preco_unitario),
                },
                "periodo_locacao": periodo,
                "quantidade": quantidade,
            },
        }

    @staticmethod
    def _snapshot_kit_festa(kit_festa, quantidade, periodo_locacao="15_dias"):
        periodo, preco_unitario = CarrinhoService._validar_periodo_locacao(
            kit_festa,
            periodo_locacao,
            "periodo_locacao",
        )
        subtotal = preco_unitario * quantidade
        itens = []
        for item in kit_festa.itens.select_related("brinquedo").order_by("ordem", "id"):
            itens.append(
                {
                    "brinquedo_id": item.brinquedo_id,
                    "nome": item.brinquedo.nome,
                    "quantidade": item.quantidade,
                }
            )

        return {
            "nome": kit_festa.nome,
            "preco_unitario": preco_unitario,
            "subtotal": subtotal,
            "snapshot": {
                "tipo_item": ItemCarrinho.TipoItem.KIT_FESTA,
                "kit_festa": {
                    "id": kit_festa.id,
                    "nome": kit_festa.nome,
                    "preco_aluguel": str(kit_festa.preco_aluguel),
                    "preco_periodo": str(preco_unitario),
                    "itens": itens,
                },
                "periodo_locacao": periodo,
                "quantidade": quantidade,
            },
        }

    @staticmethod
    def _snapshot_kit_personalizado(configuracao, itens, quantidade):
        serializer = ValidarSelecaoKitPersonalizavelSerializer(data={"itens": itens})
        serializer.is_valid(raise_exception=True)
        itens = serializer.validated_data["itens"]
        resumo = KitPersonalizavelService.validar_selecao(configuracao, itens)
        preco_unitario = resumo["preco_estimado"]
        subtotal = preco_unitario * quantidade
        return {
            "nome": resumo["configuracao_nome"],
            "preco_unitario": preco_unitario,
            "subtotal": subtotal,
            "snapshot": {
                "tipo_item": ItemCarrinho.TipoItem.KIT_PERSONALIZADO,
                "configuracao": {
                    "id": resumo["configuracao_id"],
                    "nome": resumo["configuracao_nome"],
                    "preco_base": str(resumo["preco_base"]),
                    "preco_itens": str(resumo["preco_itens"]),
                    "preco_estimado": str(resumo["preco_estimado"]),
                    "quantidade_total": resumo["quantidade_total"],
                },
                "itens": [
                    {
                        **item,
                        "preco_unitario": str(item["preco_unitario"]),
                        "subtotal": str(item["subtotal"]),
                    }
                    for item in resumo["itens"]
                ],
                "quantidade": quantidade,
            },
        }

    @staticmethod
    @transaction.atomic
    def adicionar_brinquedo(
        carrinho,
        brinquedo_id,
        quantidade,
        periodo_locacao="15_dias",
    ):
        brinquedo = Brinquedo.objects.filter(id=brinquedo_id).first()
        if not brinquedo:
            raise serializers.ValidationError(
                {"brinquedo_id": "Brinquedo nao encontrado."}
            )
        if not brinquedo.ativo:
            raise serializers.ValidationError(
                {"brinquedo_id": "Brinquedo inativo nao pode ser adicionado."}
            )
        if brinquedo.indisponivel_catalogo:
            raise serializers.ValidationError(
                {
                    "brinquedo_id": (
                        "Brinquedo alugado no catalogo nao pode ser adicionado."
                    )
                }
            )
        if not BrinquedoService.disponivel_para_locacao_avulsa(
            brinquedo,
            quantidade,
        ):
            raise serializers.ValidationError(
                {
                    "brinquedo_id": (
                        f'O brinquedo "{brinquedo.nome}" nao possui unidades '
                        "disponiveis para locacao avulsa."
                    )
                }
            )
        
        # Ao invés de ficar adicionando item a item na lista do carrinho,
        # É adicionado mais um na quantidade.
        
        for item in carrinho.itens.all():
            if item.tipo_item == ItemCarrinho.TipoItem.BRINQUEDO and item.brinquedo_id == brinquedo_id:
                periodo_existente = item.snapshot.get("periodo_locacao", {}).get("tipo")
                if periodo_existente == periodo_locacao:
                    nova_quantidade = item.quantidade + quantidade
                    return CarrinhoService.alterar_quantidade(item, nova_quantidade)
            

        dados = CarrinhoService._snapshot_brinquedo(
            brinquedo,
            quantidade,
            periodo_locacao,
        )
        item = ItemCarrinho(
            carrinho=carrinho,
            tipo_item=ItemCarrinho.TipoItem.BRINQUEDO,
            brinquedo=brinquedo,
            quantidade=quantidade,
            nome_snapshot=dados["nome"],
            preco_unitario_snapshot=dados["preco_unitario"],
            subtotal_snapshot=dados["subtotal"],
            snapshot=dados["snapshot"],
        )
        item.full_clean()
        item.save()
        return item

    @staticmethod
    @transaction.atomic
    def adicionar_kit_festa(
        carrinho,
        kit_festa_id,
        quantidade,
        periodo_locacao="15_dias",
    ):
        kit_festa = (
            KitFesta.objects.prefetch_related("itens__brinquedo")
            .filter(id=kit_festa_id)
            .first()
        )
        if not kit_festa:
            raise serializers.ValidationError(
                {"kit_festa_id": "Kit festa nao encontrado."}
            )
        if not kit_festa.ativo:
            raise serializers.ValidationError(
                {"kit_festa_id": "Kit festa inativo nao pode ser adicionado."}
            )

        # Literal a cópia da lógica para brinquedo.
        # Só que para o Kit Festa.
        
        for item in carrinho.itens.all():
            if item.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA and item.kit_festa_id == kit_festa.id:
                periodo_existente = item.snapshot.get("periodo_locacao", {}).get("tipo")
                if periodo_existente == periodo_locacao:
                    nova_quantidade = item.quantidade + quantidade
                    return CarrinhoService.alterar_quantidade(item, nova_quantidade)
        
        dados = CarrinhoService._snapshot_kit_festa(
            kit_festa,
            quantidade,
            periodo_locacao,
        )
        item = ItemCarrinho(
            carrinho=carrinho,
            tipo_item=ItemCarrinho.TipoItem.KIT_FESTA,
            kit_festa=kit_festa,
            quantidade=quantidade,
            nome_snapshot=dados["nome"],
            preco_unitario_snapshot=dados["preco_unitario"],
            subtotal_snapshot=dados["subtotal"],
            snapshot=dados["snapshot"],
        )
        item.full_clean()
        item.save()
        return item

    @staticmethod
    @transaction.atomic
    def adicionar_kit_personalizado(carrinho, configuracao_id, itens, quantidade=1):
        configuracao = (
            ConfiguracaoKitPersonalizavel.objects.prefetch_related(
                "categorias_permitidas",
                "brinquedos_permitidos",
                "regras_categoria__categoria",
            )
            .filter(id=configuracao_id)
            .first()
        )
        if not configuracao:
            raise serializers.ValidationError(
                {"configuracao_id": "Configuracao de kit personalizada nao encontrada."}
            )
        if not configuracao.ativo:
            raise serializers.ValidationError(
                {
                    "configuracao_id": (
                        "Configuracao de kit personalizada inativa nao pode "
                        "ser adicionada."
                    )
                }
            )

        dados = CarrinhoService._snapshot_kit_personalizado(
            configuracao,
            itens,
            quantidade,
        )
        item = ItemCarrinho(
            carrinho=carrinho,
            tipo_item=ItemCarrinho.TipoItem.KIT_PERSONALIZADO,
            configuracao_kit_personalizavel=configuracao,
            quantidade=quantidade,
            nome_snapshot=dados["nome"],
            preco_unitario_snapshot=dados["preco_unitario"],
            subtotal_snapshot=dados["subtotal"],
            snapshot=dados["snapshot"],
        )
        item.full_clean()
        item.save()
        return item

    @staticmethod
    def adicionar_item(carrinho, dados):
        tipo_item = dados["tipo_item"]
        quantidade = dados.get("quantidade", 1)

        if tipo_item == ItemCarrinho.TipoItem.BRINQUEDO:
            return CarrinhoService.adicionar_brinquedo(
                carrinho,
                dados["brinquedo_id"],
                quantidade,
                dados.get("periodo_locacao", "15_dias"),
            )
        if tipo_item == ItemCarrinho.TipoItem.KIT_FESTA:
            return CarrinhoService.adicionar_kit_festa(
                carrinho,
                dados["kit_festa_id"],
                quantidade,
                dados.get("periodo_locacao", "15_dias"),
            )
        if tipo_item == ItemCarrinho.TipoItem.KIT_PERSONALIZADO:
            return CarrinhoService.adicionar_kit_personalizado(
                carrinho,
                dados["configuracao_id"],
                dados["itens"],
                quantidade,
            )

        raise serializers.ValidationError({"tipo_item": "Tipo de item invalido."})

    @staticmethod
    @transaction.atomic
    def alterar_quantidade(item, quantidade):
        if item.tipo_item == ItemCarrinho.TipoItem.BRINQUEDO:
            if not item.brinquedo.ativo:
                raise serializers.ValidationError(
                    {"brinquedo_id": "Brinquedo inativo nao pode ser alterado."}
                )
            if item.brinquedo.indisponivel_catalogo:
                raise serializers.ValidationError(
                    {
                        "brinquedo_id": (
                            "Brinquedo alugado no catalogo nao pode ser alterado."
                        )
                    }
                )
            if not BrinquedoService.disponivel_para_locacao_avulsa(
                item.brinquedo,
                quantidade,
            ):
                raise serializers.ValidationError(
                    {
                        "brinquedo_id": (
                            f'O brinquedo "{item.brinquedo.nome}" nao possui '
                            "unidades disponiveis para locacao avulsa."
                        )
                    }
                )
            periodo_locacao = item.snapshot.get("periodo_locacao", {}).get(
                "tipo",
                "15_dias",
            )
            dados = CarrinhoService._snapshot_brinquedo(
                item.brinquedo,
                quantidade,
                periodo_locacao,
            )
        elif item.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA:
            periodo_locacao = item.snapshot.get("periodo_locacao", {}).get(
                "tipo",
                "15_dias",
            )
            dados = CarrinhoService._snapshot_kit_festa(
                item.kit_festa,
                quantidade,
                periodo_locacao,
            )
        else:
            itens = item.snapshot.get("itens", [])
            itens_validacao = [
                {
                    "brinquedo_id": item_snapshot["brinquedo_id"],
                    "quantidade": item_snapshot["quantidade"],
                }
                for item_snapshot in itens
            ]
            dados = CarrinhoService._snapshot_kit_personalizado(
                item.configuracao_kit_personalizavel,
                itens_validacao,
                quantidade,
            )

        item.quantidade = quantidade
        item.nome_snapshot = dados["nome"]
        item.preco_unitario_snapshot = dados["preco_unitario"]
        item.subtotal_snapshot = dados["subtotal"]
        item.snapshot = dados["snapshot"]
        item.full_clean()
        item.save()
        return item

    @staticmethod
    def remover_item(item):
        item.delete()

    @staticmethod
    def limpar(carrinho):
        carrinho.itens.all().delete()


class PedidoService:
    @staticmethod
    def _itens_para_checkout(carrinho):
        return carrinho.itens.select_for_update(of=("self",)).select_related(
            "brinquedo",
            "kit_festa",
            "configuracao_kit_personalizavel",
        )

    @staticmethod
    def _validar_dados_cliente(dados):
        erros = {}
        for campo in (
            "nome_cliente_snapshot",
            "telefone_cliente_snapshot",
            "email_cliente_snapshot",
            "cep",
            "numero",
        ):
            if not dados.get(campo):
                erros[campo] = "Este campo e obrigatorio."

        if erros:
            raise serializers.ValidationError(erros)

    @staticmethod
    def _calcular_taxa_entrega(dados_cliente, taxa_service=None):
        service = taxa_service or TaxaEntregaRetiradaService()
        try:
            return service.calcular(
                cep=dados_cliente["cep"],
                numero=dados_cliente["numero"],
                complemento=dados_cliente.get("complemento", ""),
            )
        except (CepInvalidoError, CepNaoEncontradoError) as exc:
            raise serializers.ValidationError(
                {"cep": "CEP invalido ou nao encontrado."}
            ) from exc
        except EnderecoIncompletoError as exc:
            raise serializers.ValidationError(
                {"endereco": "Endereco incompleto para calcular a taxa."}
            ) from exc
        except (
            ConfiguracaoTaxaAusenteError,
            RotaProviderError,
            DistanciaInvalidaError,
        ):
            return {
                "nome": "Taxa de entrega e retirada",
                "endereco_interpretado": {
                    "cep": dados_cliente["cep"],
                    "numero": dados_cliente["numero"],
                    "complemento": dados_cliente.get("complemento", ""),
                },
                "status": "sujeita_analise",
                "distancia_ida_km": None,
                "distancia_total_km": None,
                "valor_por_km": None,
                "taxa": None,
            }

    @staticmethod
    def periodo_registrado(itens):
        unico = None
        for item in itens:
            periodo = item.snapshot.get("periodo_locacao")
            if not isinstance(periodo, dict):
                return None
            tipo = periodo.get("tipo")
            if not isinstance(tipo, str) or tipo not in CarrinhoService.PERIODOS_LOCACAO:
                return None
            if unico and unico != tipo:
                return None
            unico = tipo
        return unico

    @staticmethod
    def _periodo_locacao_do_item(item):
        return item.snapshot.get("periodo_locacao", {}).get("tipo", "15_dias")

    @staticmethod
    def _atualizar_item_com_snapshot(item, dados):
        item.nome_snapshot = dados["nome"]
        item.preco_unitario_snapshot = dados["preco_unitario"]
        item.subtotal_snapshot = dados["subtotal"]
        item.snapshot = dados["snapshot"]
        item.full_clean()
        item.save(
            update_fields=[
                "nome_snapshot",
                "preco_unitario_snapshot",
                "subtotal_snapshot",
                "snapshot",
                "atualizado_em",
            ]
        )
        return item

    @staticmethod
    def _validar_kit_festa_para_checkout(
        kit_festa,
        quantidade,
        data_inicio=None,
        data_fim=None,
    ):
        if not kit_festa.ativo:
            raise serializers.ValidationError(
                {
                    "carrinho": (
                        f'O kit "{kit_festa.nome}" nao esta mais ativo. '
                        "Remova-o para continuar."
                    )
                }
            )

        itens = list(
            kit_festa.itens.select_related("brinquedo").prefetch_related(
                "unidades_dedicadas__unidade"
            )
        )
        if not itens:
            raise serializers.ValidationError(
                {
                    "carrinho": (
                        f'O kit "{kit_festa.nome}" nao possui composicao valida.'
                    )
                }
            )

        for item_kit in itens:
            unidades_disponiveis = sum(
                1
                for dedicacao in item_kit.unidades_dedicadas.all()
                if dedicacao.unidade.status == UnidadeBrinquedo.Status.DISPONIVEL
                # Sem período, o checkout só cria uma solicitação, sem reservar.
                and (
                    not (data_inicio or data_fim)
                    or not DisponibilidadeService.conflitos(data_inicio, data_fim).filter(
                        unidade_brinquedo=dedicacao.unidade,
                    ).exists()
                )
            )
            quantidade_necessaria = item_kit.quantidade * quantidade
            if unidades_disponiveis < quantidade_necessaria:
                raise serializers.ValidationError(
                    {
                        "carrinho": (
                            f'O kit "{kit_festa.nome}" nao possui unidades '
                            "disponiveis suficientes. Remova-o para continuar."
                        )
                    }
                )

    @staticmethod
    def _validar_kit_personalizado_para_checkout(item, itens_validacao):
        configuracao = item.configuracao_kit_personalizavel
        if not configuracao.ativo:
            raise serializers.ValidationError(
                {
                    "carrinho": (
                        f'O kit personalizado "{configuracao.nome}" nao esta '
                        "mais ativo. Remova-o para continuar."
                    )
                }
            )

        for selecao in itens_validacao:
            brinquedo = Brinquedo.objects.filter(
                id=selecao["brinquedo_id"]
            ).first()
            quantidade = selecao["quantidade"] * item.quantidade
            if not brinquedo or not BrinquedoService.disponivel_para_locacao_avulsa(
                brinquedo,
                quantidade,
            ):
                raise serializers.ValidationError(
                    {
                        "carrinho": (
                            "Kit personalizado possui item indisponivel. "
                            "Remova-o para continuar."
                        )
                    }
                )

    @staticmethod
    def _revalidar_item_para_checkout(item, data_inicio=None, data_fim=None):
        if item.tipo_item == ItemCarrinho.TipoItem.BRINQUEDO:
            if not item.brinquedo.ativo:
                raise serializers.ValidationError(
                    {
                        "carrinho": (
                            f'O brinquedo "{item.brinquedo.nome}" nao esta mais '
                            "exibido no catalogo. Remova-o para continuar."
                        )
                    }
                )
            if item.brinquedo.indisponivel_catalogo:
                raise serializers.ValidationError(
                    {
                        "carrinho": (
                            f'O brinquedo "{item.brinquedo.nome}" esta alugado '
                            "no catalogo. Remova-o para continuar."
                        )
                    }
                )
            if not BrinquedoService.disponivel_para_locacao_avulsa(
                item.brinquedo,
                item.quantidade,
            ):
                raise serializers.ValidationError(
                    {
                        "carrinho": (
                            f'O brinquedo "{item.brinquedo.nome}" nao possui '
                            "unidades disponiveis para locacao avulsa. "
                            "Remova-o para continuar."
                        )
                    }
                )
            dados = CarrinhoService._snapshot_brinquedo(
                item.brinquedo,
                item.quantidade,
                PedidoService._periodo_locacao_do_item(item),
            )
            return PedidoService._atualizar_item_com_snapshot(item, dados)

        if item.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA:
            PedidoService._validar_kit_festa_para_checkout(
                item.kit_festa,
                item.quantidade,
                data_inicio=data_inicio,
                data_fim=data_fim,
            )
            dados = CarrinhoService._snapshot_kit_festa(
                item.kit_festa,
                item.quantidade,
                PedidoService._periodo_locacao_do_item(item),
            )
            return PedidoService._atualizar_item_com_snapshot(item, dados)

        if item.tipo_item == ItemCarrinho.TipoItem.KIT_PERSONALIZADO:
            itens_validacao = [
                {
                    "brinquedo_id": item_snapshot["brinquedo_id"],
                    "quantidade": item_snapshot["quantidade"],
                }
                for item_snapshot in item.snapshot.get("itens", [])
            ]
            PedidoService._validar_kit_personalizado_para_checkout(
                item,
                itens_validacao,
            )
            dados = CarrinhoService._snapshot_kit_personalizado(
                item.configuracao_kit_personalizavel,
                itens_validacao,
                item.quantidade,
            )
            return PedidoService._atualizar_item_com_snapshot(item, dados)

        raise serializers.ValidationError({"carrinho": "Tipo de item invalido."})

    @staticmethod
    def converter_carrinho(
        carrinho,
        dados_cliente,
        usuario,
        taxa_service=None,
        request=None,
    ):
        PedidoService._validar_dados_cliente(dados_cliente)

        if not usuario or not usuario.is_authenticated:
            raise serializers.ValidationError(
                {"usuario": "Autenticacao obrigatoria para fechar pedido."}
            )

        contrato = ContratoService.obter_contrato_vigente()
        ContratoService.validar_dados_aceite(
            contrato,
            {
                "aceito": dados_cliente.get("contrato_aceito"),
                "contrato_id": dados_cliente.get("contrato_id"),
                "contrato_versao": dados_cliente.get("contrato_versao"),
            },
        )

        if carrinho.usuario_id != usuario.id:
            raise serializers.ValidationError(
                {"carrinho": "Carrinho nao pertence ao usuario autenticado."}
            )
        calculo_taxa = PedidoService._calcular_taxa_entrega(dados_cliente, taxa_service)
        return PedidoService._gravar_checkout(
            carrinho, dados_cliente, usuario, request, contrato, calculo_taxa,
        )

    @staticmethod
    @transaction.atomic
    def _gravar_checkout(carrinho, dados_cliente, usuario, request, contrato, calculo_taxa):
        carrinho = (
            Carrinho.objects.select_for_update()
            .get(id=carrinho.id)
        )
        if carrinho.status != Carrinho.Status.ATIVO:
            raise serializers.ValidationError(
                {"carrinho": "Somente carrinho ativo pode ser convertido em pedido."}
            )
        if carrinho.usuario_id != usuario.id:
            raise serializers.ValidationError(
                {"carrinho": "Carrinho nao pertence ao usuario autenticado."}
            )

        itens = list(PedidoService._itens_para_checkout(carrinho))
        if not itens:
            raise serializers.ValidationError(
                {"carrinho": "Carrinho vazio nao pode ser convertido em pedido."}
            )

        dados_periodo = getattr(request, "data", {}) if request is not None else {}
        data_inicio_checkout = parse_date(
            str(
                dados_cliente.get("data_inicio_locacao")
                or dados_periodo.get("data_inicio_locacao")
                or ""
            )
        )
        data_fim_checkout = parse_date(
            str(
                dados_cliente.get("data_fim_locacao")
                or dados_periodo.get("data_fim_locacao")
                or ""
            )
        )
        if (
            not data_inicio_checkout
            or not data_fim_checkout
            or data_fim_checkout <= data_inicio_checkout
        ):
            data_inicio_checkout = None
            data_fim_checkout = None

        itens = [
            PedidoService._revalidar_item_para_checkout(
                item,
                data_inicio=data_inicio_checkout,
                data_fim=data_fim_checkout,
            )
            for item in itens
        ]

        subtotal = sum(
            (item.subtotal_snapshot for item in itens),
            Decimal("0.00"),
        )
        taxa_entrega = calculo_taxa.get("taxa")
        if taxa_entrega is not None and Decimal(taxa_entrega) > 0:
            taxa_entrega = quantizar_decimal(taxa_entrega)
        else:
            taxa_entrega = None
        taxa_status = calculo_taxa.get(
            "status",
            Pedido.StatusTaxaEntrega.CALCULADA,
        )
        status_validos = {choice for choice, _label in Pedido.StatusTaxaEntrega.choices}
        if taxa_status not in status_validos:
            taxa_status = Pedido.StatusTaxaEntrega.SUJEITA_ANALISE
        if taxa_entrega is None and taxa_status == Pedido.StatusTaxaEntrega.CALCULADA:
            taxa_status = Pedido.StatusTaxaEntrega.A_CONFIRMAR
        total_estimado = quantizar_decimal(subtotal + (taxa_entrega or Decimal("0.00")))
        cliente, _criado = Cliente.objects.get_or_create(
            user=usuario,
            defaults={
                "nome": dados_cliente["nome_cliente_snapshot"],
                "telefone": dados_cliente["telefone_cliente_snapshot"],
            },
        )
        pedido = Pedido.objects.create(
            carrinho_origem=carrinho,
            usuario=usuario,
            cliente=cliente,
            nome_cliente_snapshot=dados_cliente["nome_cliente_snapshot"],
            telefone_cliente_snapshot=dados_cliente["telefone_cliente_snapshot"],
            email_cliente_snapshot=dados_cliente["email_cliente_snapshot"],
            observacoes_cliente=dados_cliente.get("observacoes_cliente", ""),
            data_evento_pretendida=None,
            data_inicio_locacao=None,
            data_fim_locacao=None,
            subtotal_itens_snapshot=subtotal,
            endereco_entrega_snapshot=calculo_taxa["endereco_interpretado"],
            distancia_ida_km_snapshot=calculo_taxa["distancia_ida_km"],
            distancia_total_km_snapshot=calculo_taxa["distancia_total_km"],
            valor_por_km_snapshot=calculo_taxa["valor_por_km"],
            taxa_entrega_retirada_snapshot=taxa_entrega,
            taxa_entrega_status_snapshot=taxa_status,
            total_estimado_snapshot=total_estimado,
        )

        for item in itens:
            item_pedido = ItemPedido(
                pedido=pedido,
                tipo_item=item.tipo_item,
                brinquedo=item.brinquedo,
                kit_festa=item.kit_festa,
                configuracao_kit_personalizavel=(
                    item.configuracao_kit_personalizavel
                ),
                quantidade=item.quantidade,
                nome_snapshot=item.nome_snapshot,
                preco_unitario_snapshot=item.preco_unitario_snapshot,
                subtotal_snapshot=item.subtotal_snapshot,
                snapshot=item.snapshot,
            )
            item_pedido.full_clean()
            item_pedido.save()

        carrinho.status = Carrinho.Status.CONVERTIDO
        carrinho.save(update_fields=["status", "atualizado_em"])

        vigente = Contrato.objects.select_for_update().filter(
            pk=contrato.pk, ativo=True, atualizado_em=contrato.atualizado_em,
        ).first()
        if vigente is None:
            raise serializers.ValidationError({
                "contrato_id": "Contrato alterado. Confira o texto vigente.",
            })
        ContratoService.registrar_aceite_do_pedido(pedido, vigente, request)

        return pedido

    @staticmethod
    def gerar_resumo_whatsapp(pedido):
        pedido = Pedido.objects.prefetch_related("itens").get(pk=pedido.pk)
        linhas = [
            (
                "Ola! Acabei de fazer uma solicitacao de locacao pelo site "
                "da BabyPlays."
            ),
            "",
            f"Nome: {pedido.nome_cliente_snapshot}",
            f"Telefone: {pedido.telefone_cliente_snapshot}",
            "",
            "Itens escolhidos:",
        ]
        for item in pedido.itens.all():
            periodo = item.snapshot.get("periodo_locacao", {})
            label_periodo = periodo.get("label", "Periodo a combinar")
            linhas.extend(
                [
                    "",
                    f"- {item.nome_snapshot}",
                    f"  Quantidade: {item.quantidade} unidade(s)",
                    f"  Periodo: {label_periodo}",
                    f"  Valor: R$ {item.subtotal_snapshot:.2f}",
                ]
            )
            composicao = item.snapshot.get("kit_festa", {}).get("itens", [])
            for componente in composicao:
                linhas.append(
                    f"  • {componente.get('quantidade', 1)}x "
                    f"{componente.get('nome', 'Brinquedo')}"
                )
        endereco = pedido.endereco_entrega_snapshot or {}
        endereco_partes = [
            endereco.get("logradouro"),
            endereco.get("numero"),
            endereco.get("bairro"),
            endereco.get("cidade"),
            endereco.get("uf"),
            endereco.get("cep"),
        ]
        endereco_formatado = ", ".join(
            str(parte) for parte in endereco_partes if parte
        )
        if endereco_formatado:
            linhas.extend(["", "Endereco:", endereco_formatado])
        if pedido.observacoes_cliente:
            linhas.extend(
                ["", "Observacoes:", pedido.observacoes_cliente]
            )
        linhas.extend(["", f"Subtotal: R$ {pedido.subtotal_itens_snapshot:.2f}"])
        if (
            pedido.taxa_entrega_status_snapshot == Pedido.StatusTaxaEntrega.CALCULADA
            and pedido.taxa_entrega_retirada_snapshot is not None
        ):
            taxa_formatada = f"{pedido.taxa_entrega_retirada_snapshot:.2f}".replace(
                ".", ","
            )
            linhas.append(
                f"Taxa de entrega e retirada: R$ {taxa_formatada}"
            )
            linhas.append(f"Total estimado: R$ {pedido.total_estimado_snapshot:.2f}")
        elif (
            pedido.taxa_entrega_status_snapshot
            == Pedido.StatusTaxaEntrega.SUJEITA_ANALISE
        ):
            linhas.append(
                "Taxa de entrega e retirada: sujeita à análise para este endereço."
            )
        else:
            linhas.append(
                "Taxa de entrega e retirada: a confirmar pela BabyPlays."
            )
        linhas.extend(
            [
                "",
                "Contrato aceito no site: Sim",
                "",
                (
                    "Gostaria de confirmar a disponibilidade da data de entrega "
                    "e retirada, o período da locação e os detalhes finais do pedido."
                ),
            ]
        )
        return "\n".join(linhas)


class ContratoVigenteAusenteError(Exception):
    pass


class ContratoService:
    @staticmethod
    def gerar_versao():
        base = timezone.localtime().strftime("%Y%m%d%H%M%S")
        versao = f"admin-{base}"
        contador = 2

        while Contrato.objects.filter(versao=versao).exists():
            versao = f"admin-{base}-{contador}"
            contador += 1

        return versao

    @staticmethod
    @transaction.atomic
    def salvar_admin(dados_recebidos, *, partial):
        from .serializers import AdminContratoSerializer

        contrato = Contrato.objects.select_for_update().filter(ativo=True).first()
        serializer = AdminContratoSerializer(
            contrato,
            data=dados_recebidos,
            partial=partial,
        )
        serializer.is_valid(raise_exception=True)
        dados = serializer.validated_data

        if contrato and contrato.aceites.exists():
            titulo = dados.get("titulo", contrato.titulo)
            versao = dados.get("versao", contrato.versao)
            texto = dados.get("texto", contrato.texto)
            houve_mudanca = (
                titulo != contrato.titulo
                or versao != contrato.versao
                or texto != contrato.texto
            )
            if not houve_mudanca:
                return contrato, False

            versao = dados.get("versao") or ContratoService.gerar_versao()
            if Contrato.objects.filter(versao=versao).exists():
                raise serializers.ValidationError({"versao": "Ja existe um contrato com esta versao."})

            contrato.ativo = False
            contrato.full_clean()
            contrato.save(update_fields=["ativo", "atualizado_em"])
            novo_contrato = Contrato(
                titulo=titulo,
                versao=versao,
                texto=texto,
                ativo=True,
            )
            novo_contrato.full_clean()
            novo_contrato.save()
            return novo_contrato, True

        if contrato:
            return serializer.save(ativo=True), False

        versao = dados.get("versao") or ContratoService.gerar_versao()
        return serializer.save(ativo=True, versao=versao), True

    @staticmethod
    def obter_contrato_vigente(*, bloquear=False):
        contratos = Contrato.objects.filter(ativo=True)
        if bloquear:
            contratos = contratos.select_for_update()
        contrato = contratos.first()
        if not contrato:
            raise ContratoVigenteAusenteError("Contrato vigente indisponivel.")
        return contrato

    @staticmethod
    def validar_dados_aceite(contrato, dados):
        if dados.get("aceito") is not True:
            raise serializers.ValidationError(
                {"contrato_aceito": "O contrato precisa ser aceito explicitamente."}
            )
        if dados.get("contrato_id") != contrato.id:
            raise serializers.ValidationError(
                {"contrato_id": "Contrato divergente do contrato vigente."}
            )
        if dados.get("contrato_versao") != contrato.versao:
            raise serializers.ValidationError(
                {"contrato_versao": "Versao divergente do contrato vigente."}
            )

    @staticmethod
    def obter_pedido_do_request(request, pedido_id):
        queryset = Pedido.objects.select_related("usuario", "cliente").filter(
            id=pedido_id
        )
        usuario = request.user if request.user.is_authenticated else None

        pedido = queryset.filter(usuario=usuario).first() if usuario else None

        if not pedido:
            raise Http404("Pedido nao encontrado.")
        return pedido

    @staticmethod
    def obter_contrato_do_pedido(request, pedido_id):
        ContratoService.obter_pedido_do_request(request, pedido_id)
        return ContratoService.obter_contrato_vigente()

    @staticmethod
    def _obter_ip(request):
        forwarded_for = request.META.get("HTTP_X_FORWARDED_FOR", "")
        candidato = (
            forwarded_for.split(",")[0].strip()
            if forwarded_for
            else str(request.META.get("REMOTE_ADDR") or "").strip()
        )
        if not candidato:
            return None
        try:
            return str(ip_address(candidato))
        except ValueError:
            return None

    @staticmethod
    def _obter_user_agent(request):
        if request is None:
            return ""
        return request.META.get("HTTP_USER_AGENT", "")

    @staticmethod
    def registrar_aceite_do_pedido(pedido, contrato, request=None, *, operador=None):
        aceite = AceiteContrato(
            canal=AceiteContrato.Canal.WHATSAPP if operador else AceiteContrato.Canal.SITE,
            operador=operador,
            pedido=pedido,
            contrato=contrato,
            contrato_versao_snapshot=contrato.versao,
            contrato_titulo_snapshot=contrato.titulo,
            contrato_texto_snapshot=contrato.texto,
            nome_cliente_snapshot=pedido.nome_cliente_snapshot,
            email_cliente_snapshot=pedido.email_cliente_snapshot,
            aceito_em=timezone.now(),
            ip=ContratoService._obter_ip(request) if request is not None else None,
            user_agent=ContratoService._obter_user_agent(request),
        )
        aceite.full_clean()
        aceite.save()
        return aceite

    @staticmethod
    @transaction.atomic
    def registrar_aceite_whatsapp(request, pedido_id, dados):
        pedido = Pedido.objects.select_for_update().filter(pk=pedido_id).first()
        if not pedido:
            raise Http404("Pedido nao encontrado.")
        if hasattr(pedido, "aceite_contrato"):
            raise serializers.ValidationError({"detail": "Contrato ja aceito para este pedido."})
        if pedido.status not in (Pedido.Status.AGUARDANDO_ANALISE, Pedido.Status.RESERVADO):
            raise serializers.ValidationError({"detail": "Pedido fora da etapa de aceite."})
        contrato = Contrato.objects.select_for_update().filter(ativo=True).first()
        if not contrato:
            raise serializers.ValidationError({"detail": "Contrato vigente indisponivel."})
        ContratoService.validar_dados_aceite(contrato, dados)
        if dados["contrato_atualizado_em"] != contrato.atualizado_em:
            raise serializers.ValidationError({"detail": "Contrato alterado. Confira o texto vigente."})
        return ContratoService.registrar_aceite_do_pedido(
            pedido, contrato, request, operador=request.user,
        )

    @staticmethod
    @transaction.atomic
    def registrar_aceite(request, pedido_id, dados):
        pedido = (
            Pedido.objects.select_for_update(of=("self",))
            .select_related("usuario", "cliente")
            .get(id=ContratoService.obter_pedido_do_request(request, pedido_id).id)
        )
        contrato = ContratoService.obter_contrato_vigente(bloquear=True)

        if hasattr(pedido, "aceite_contrato"):
            raise serializers.ValidationError(
                {"detail": "Contrato ja aceito para este pedido."}
            )

        ContratoService.validar_dados_aceite(
            contrato,
            {
                "aceito": dados.get("aceito"),
                "contrato_id": dados.get("contrato_id"),
                "contrato_versao": dados.get("contrato_versao"),
            },
        )
        return ContratoService.registrar_aceite_do_pedido(pedido, contrato, request)


class ReservaPedidoService:
    @staticmethod
    def _validar_pedido_reservavel(pedido):
        if pedido.status != Pedido.Status.AGUARDANDO_ANALISE:
            raise serializers.ValidationError(
                {"status": "Pedido em status nao reservavel."}
            )
        if (
            pedido.data_inicio_locacao
            and pedido.data_fim_locacao
            and pedido.data_fim_locacao <= pedido.data_inicio_locacao
        ):
            raise serializers.ValidationError(
                {"data_fim_locacao": "Periodo de locacao invalido."}
            )

    @staticmethod
    def _adicionar_demanda(
        demandas,
        item_pedido,
        brinquedo_id,
        quantidade,
        unidade_ids=None,
    ):
        if quantidade <= 0:
            return
        demanda = demandas.setdefault(
            brinquedo_id,
            {
                "quantidade": 0,
                "origens": [],
            },
        )
        demanda["quantidade"] += quantidade
        demanda["origens"].append(
            {
                "item_pedido": item_pedido,
                "quantidade": quantidade,
                "unidade_ids": list(unidade_ids or []),
            }
        )

    @staticmethod
    def _montar_demandas(pedido):
        itens = list(
            pedido.itens.select_related("brinquedo", "kit_festa")
            .prefetch_related("kit_festa__itens__brinquedo")
            .order_by("id")
        )
        if not itens:
            raise serializers.ValidationError(
                {"itens": "Pedido sem itens nao pode ser reservado."}
        )

        demandas = {}
        brinquedo_ids_snapshot = set()

        for item in itens:
            multiplicador = item.quantidade
            if item.tipo_item == ItemCarrinho.TipoItem.BRINQUEDO:
                ReservaPedidoService._adicionar_demanda(
                    demandas,
                    item,
                    item.brinquedo_id,
                    multiplicador,
                    item.snapshot.get("unidade_ids_selecionadas", []),
                )
            elif item.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA:
                itens_snapshot = item.snapshot.get("kit_festa", {}).get("itens", [])
                if not itens_snapshot:
                    raise serializers.ValidationError(
                        {"itens": "Snapshot de kit festa invalido para reserva."}
                    )
                for item_kit in itens_snapshot:
                    brinquedo_id = item_kit.get("brinquedo_id")
                    quantidade = item_kit.get("quantidade")
                    if not brinquedo_id or not quantidade:
                        raise serializers.ValidationError(
                            {"itens": "Snapshot de kit festa invalido para reserva."}
                        )
                    brinquedo_ids_snapshot.add(brinquedo_id)
                    ReservaPedidoService._adicionar_demanda(
                        demandas,
                        item,
                        brinquedo_id,
                        quantidade * multiplicador,
                    )
            elif item.tipo_item == ItemCarrinho.TipoItem.KIT_PERSONALIZADO:
                for item_snapshot in item.snapshot.get("itens", []):
                    brinquedo_id = item_snapshot.get("brinquedo_id")
                    quantidade = item_snapshot.get("quantidade")
                    if not brinquedo_id or not quantidade:
                        raise serializers.ValidationError(
                            {
                                "itens": (
                                    "Snapshot de kit personalizado invalido para "
                                    "reserva."
                                )
                            }
                        )
                    brinquedo_ids_snapshot.add(brinquedo_id)
                    ReservaPedidoService._adicionar_demanda(
                        demandas,
                        item,
                        brinquedo_id,
                        quantidade * multiplicador,
                    )

        if brinquedo_ids_snapshot:
            brinquedos_existentes = set(
                Brinquedo.objects.filter(id__in=brinquedo_ids_snapshot).values_list(
                    "id",
                    flat=True,
                )
            )
            if brinquedos_existentes != brinquedo_ids_snapshot:
                raise serializers.ValidationError(
                    {
                        "itens": (
                            "Snapshot de kit personalizado referencia brinquedo "
                            "inexistente."
                        )
                    }
                )

        return demandas

    @staticmethod
    def _reservas_ativas_do_pedido(pedido):
        return (
            ReservaUnidade.objects.filter(
                pedido=pedido,
                status=ReservaUnidade.Status.ATIVA,
            )
            .select_related("unidade_brinquedo")
            .order_by("id")
        )

    @staticmethod
    def _reservas_sao_compativeis(pedido, demandas, reservas):
        if not reservas:
            return False

        inicio = pedido.data_inicio_locacao
        fim = pedido.data_fim_locacao
        contagem_por_brinquedo = {}
        unidades_vistas = set()

        for reserva in reservas:
            if reserva.data_inicio != inicio or reserva.data_fim != fim:
                return False
            if reserva.unidade_brinquedo_id in unidades_vistas:
                return False
            unidades_vistas.add(reserva.unidade_brinquedo_id)
            brinquedo_id = reserva.unidade_brinquedo.brinquedo_id
            contagem_por_brinquedo[brinquedo_id] = (
                contagem_por_brinquedo.get(brinquedo_id, 0) + 1
            )

        demanda_por_brinquedo = {
            brinquedo_id: dados["quantidade"]
            for brinquedo_id, dados in demandas.items()
        }
        return contagem_por_brinquedo == demanda_por_brinquedo

    @staticmethod
    def _item_pedido_para_reserva(demanda):
        while demanda["origens"]:
            origem = demanda["origens"][0]
            if origem["quantidade"] > 0:
                origem["quantidade"] -= 1
                return origem["item_pedido"]
            demanda["origens"].pop(0)
        return None

    @staticmethod
    def _unidades_candidatas_livres(
        brinquedo_id, data_inicio, data_fim, kit_festa_id=None
    ):
        queryset = UnidadeBrinquedo.objects.select_for_update().filter(
            brinquedo_id=brinquedo_id,
            status=UnidadeBrinquedo.Status.DISPONIVEL,
        )
        dedicacoes = DedicacaoUnidadeKit.objects.filter(
            unidade_id=OuterRef("pk"),
        )
        if kit_festa_id is None:
            queryset = queryset.annotate(
                tem_dedicacao_kit=Exists(dedicacoes),
            ).filter(tem_dedicacao_kit=False)
        else:
            queryset = queryset.annotate(
                dedicada_ao_kit=Exists(
                    dedicacoes.filter(
                        item_kit__kit_id=kit_festa_id,
                        item_kit__kit__ativo=True,
                    )
                ),
            ).filter(
                dedicada_ao_kit=True,
            )
        # Reconsultar reservas depois de obter os bloqueios, em um novo snapshot.
        unidades = list(queryset.order_by("id"))
        bloqueios = DisponibilidadeService.conflitos(data_inicio, data_fim).filter(
            unidade_brinquedo_id__in=[unidade.id for unidade in unidades],
        )
        unidade_ids_bloqueadas = set(
            bloqueios.values_list("unidade_brinquedo_id", flat=True)
        )
        return [
            unidade
            for unidade in unidades
            if unidade.id not in unidade_ids_bloqueadas
        ]

    @staticmethod
    def _resposta(pedido, reservas, reservas_criadas):
        return {
            "pedido_id": pedido.id,
            "status": pedido.status,
            "reservas_criadas": reservas_criadas,
            "reservas": reservas,
        }

    @staticmethod
    @transaction.atomic
    def reservar_unidades(pedido):
        pedido = (
            Pedido.objects.select_for_update()
            .prefetch_related("itens__brinquedo")
            .get(id=pedido.id)
        )
        demandas = ReservaPedidoService._montar_demandas(pedido)
        reservas_ativas = list(ReservaPedidoService._reservas_ativas_do_pedido(pedido))

        if pedido.status == Pedido.Status.RESERVADO:
            if ReservaPedidoService._reservas_sao_compativeis(
                pedido,
                demandas,
                reservas_ativas,
            ):
                return ReservaPedidoService._resposta(
                    pedido,
                    reservas_ativas,
                    [],
                )
            raise serializers.ValidationError(
                {"detail": "Pedido ja reservado com reservas incompativeis."}
            )

        ReservaPedidoService._validar_pedido_reservavel(pedido)
        if reservas_ativas:
            if ReservaPedidoService._reservas_sao_compativeis(
                pedido,
                demandas,
                reservas_ativas,
            ):
                raise serializers.ValidationError(
                    {"detail": "Pedido ja possui reservas ativas compativeis."}
                )
            raise serializers.ValidationError(
                {"reservas": "Pedido possui reservas ativas incompativeis."}
            )

        reservas_criadas = []
        data_inicio = pedido.data_inicio_locacao
        data_fim = pedido.data_fim_locacao

        for brinquedo_id in sorted(demandas):
            demanda = demandas[brinquedo_id]
            for origem in demanda["origens"]:
                item_pedido = origem["item_pedido"]
                kit_festa_id = (
                    item_pedido.kit_festa_id
                    if item_pedido.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA
                    else None
                )
                unidades_livres = ReservaPedidoService._unidades_candidatas_livres(
                    brinquedo_id,
                    data_inicio,
                    data_fim,
                    kit_festa_id=kit_festa_id,
                )
                unidade_ids_selecionadas = origem.get("unidade_ids", [])
                if unidade_ids_selecionadas:
                    unidades_por_id = {
                        unidade.id: unidade for unidade in unidades_livres
                    }
                    unidades_livres = [
                        unidades_por_id[unidade_id]
                        for unidade_id in unidade_ids_selecionadas
                        if unidade_id in unidades_por_id
                    ]
                if len(unidades_livres) < origem["quantidade"]:
                    raise serializers.ValidationError(
                        {
                            "disponibilidade": (
                                "As unidades selecionadas nao estao disponiveis "
                                f"para o brinquedo {brinquedo_id}."
                                if unidade_ids_selecionadas
                                else "Unidades insuficientes para o brinquedo "
                                f"{brinquedo_id}."
                            )
                        }
                    )
                for unidade in unidades_livres[: origem["quantidade"]]:
                    reserva = ReservaUnidade(
                        pedido=pedido,
                        item_pedido=item_pedido,
                        unidade_brinquedo=unidade,
                        data_inicio=data_inicio,
                        data_fim=data_fim,
                        status=ReservaUnidade.Status.ATIVA,
                    )
                    reserva.full_clean()
                    reserva.save()
                    reservas_criadas.append(reserva)

        pedido.status = Pedido.Status.RESERVADO
        pedido.save(update_fields=["status", "atualizado_em"])
        return ReservaPedidoService._resposta(
            pedido,
            reservas_criadas,
            reservas_criadas,
        )


class AdminDashboardService:
    LIMITE_ULTIMOS_PEDIDOS = 5

    @classmethod
    def gerar(cls):
        hoje = timezone.localdate()
        inicio_semana = hoje - timedelta(days=hoje.weekday())
        fim_semana = inicio_semana + timedelta(days=6)

        pedidos_aguardando = Pedido.objects.filter(
            status=Pedido.Status.AGUARDANDO_ANALISE,
        )
        unidades_operacionais = UnidadeBrinquedo.objects.exclude(
            status=UnidadeBrinquedo.Status.BAIXADA
        )

        aceite = AceiteContrato.objects.filter(pedido_id=OuterRef("pk"))
        reservas_ativas = ReservaUnidade.objects.filter(
            pedido_id=OuterRef("pk"),
            status=ReservaUnidade.Status.ATIVA,
        )
        ultimos_pedidos = list(
            Pedido.objects.exclude(status=Pedido.Status.CANCELADO).select_related(
                "cliente",
                "cliente__user",
                "usuario",
            )
            .annotate(
                tem_aceite_contrato=Exists(aceite),
                possui_reservas_ativas=Exists(reservas_ativas),
                quantidade_itens=Count("itens", distinct=True),
            )
            .order_by("-criado_em", "-id")[: cls.LIMITE_ULTIMOS_PEDIDOS]
        )

        return {
            "gerado_em": timezone.now(),
            "pedidos_aguardando_analise": {
                "total": pedidos_aguardando.count(),
                "novos_hoje": pedidos_aguardando.filter(
                    criado_em__date=hoje
                ).count(),
            },
            "unidades": {
                "em_locacao": unidades_operacionais.filter(
                    status=UnidadeBrinquedo.Status.EM_LOCACAO
                ).count(),
                "total_operacionais": unidades_operacionais.count(),
                "em_manutencao": unidades_operacionais.filter(
                    status=UnidadeBrinquedo.Status.MANUTENCAO
                ).count(),
            },
            "operacao_semana": {
                "inicio": inicio_semana,
                "fim": fim_semana,
                "entregas": Pedido.objects.filter(
                    status=Pedido.Status.CONFIRMADO,
                    data_inicio_locacao__range=(inicio_semana, fim_semana),
                ).count(),
                "retiradas": Pedido.objects.filter(
                    status=Pedido.Status.EM_LOCACAO,
                    data_fim_locacao__range=(inicio_semana, fim_semana),
                ).count(),
            },
            "ultimos_pedidos": ultimos_pedidos,
        }


class AgendaAdminService:
    EVENTO_AGUARDANDO_ANALISE = "aguardando_analise"
    EVENTO_RESERVA = "reserva"
    EVENTO_ENTREGA = "entrega"
    EVENTO_RETIRADA = "retirada"
    EVENTO_CONTRATO_PENDENTE = "contrato_pendente"
    EVENTO_LOCACAO_EM_ANDAMENTO = "locacao_em_andamento"

    TIPOS_EVENTO = (
        EVENTO_AGUARDANDO_ANALISE,
        EVENTO_RESERVA,
        EVENTO_ENTREGA,
        EVENTO_RETIRADA,
        EVENTO_CONTRATO_PENDENTE,
        EVENTO_LOCACAO_EM_ANDAMENTO,
    )

    LABELS = {
        EVENTO_AGUARDANDO_ANALISE: "Aguardando analise",
        EVENTO_RESERVA: "Reserva",
        EVENTO_ENTREGA: "Entrega",
        EVENTO_RETIRADA: "Retirada",
        EVENTO_CONTRATO_PENDENTE: "Contrato pendente",
        EVENTO_LOCACAO_EM_ANDAMENTO: "Locacao em andamento",
    }

    ORDEM_TIPOS = {
        EVENTO_AGUARDANDO_ANALISE: 0,
        EVENTO_RESERVA: 1,
        EVENTO_ENTREGA: 2,
        EVENTO_RETIRADA: 3,
        EVENTO_CONTRATO_PENDENTE: 4,
        EVENTO_LOCACAO_EM_ANDAMENTO: 5,
    }

    @classmethod
    def gerar(cls, inicio, fim, tipos=None, status=None):
        tipos = tuple(tipos or cls.TIPOS_EVENTO)
        eventos = []

        if cls.EVENTO_AGUARDANDO_ANALISE in tipos:
            eventos.extend(cls._eventos_aguardando_analise(inicio, fim, status))
        if cls.EVENTO_RESERVA in tipos:
            eventos.extend(cls._eventos_reserva(inicio, fim, status))
        if cls.EVENTO_ENTREGA in tipos:
            eventos.extend(cls._eventos_entrega(inicio, fim, status))
        if cls.EVENTO_RETIRADA in tipos:
            eventos.extend(cls._eventos_retirada(inicio, fim, status))
        if cls.EVENTO_CONTRATO_PENDENTE in tipos:
            eventos.extend(cls._eventos_contrato_pendente(inicio, fim, status))
        if cls.EVENTO_LOCACAO_EM_ANDAMENTO in tipos:
            eventos.extend(cls._eventos_locacao_em_andamento(inicio, fim, status))

        eventos.sort(
            key=lambda evento: (
                evento["data"],
                cls.ORDEM_TIPOS.get(evento["tipo"], 99),
                evento["pedido"]["id"],
                evento["id"],
            )
        )

        pedido_ids_com_evento = {
            evento["pedido"]["id"]
            for evento in eventos
        }
        pedidos_sem_data = cls._pedidos_sem_data(status, pedido_ids_com_evento)

        return {
            "periodo": {
                "inicio": inicio,
                "fim": fim,
            },
            "eventos": eventos,
            "pedidos_sem_data": pedidos_sem_data,
            "resumo": cls._resumo(eventos, pedidos_sem_data),
        }

    @classmethod
    def _queryset_base(cls):
        reservas_ativas = (
            ReservaUnidade.objects.filter(status=ReservaUnidade.Status.ATIVA)
            .select_related(
                "unidade_brinquedo",
                "unidade_brinquedo__brinquedo",
            )
            .order_by("id")
        )
        return (
            Pedido.objects.select_related("cliente")
            .annotate(
                data_criacao_agenda=TruncDate(
                    "criado_em",
                    tzinfo=timezone.get_current_timezone(),
                ),
                tem_aceite_contrato_agenda=Exists(
                    AceiteContrato.objects.filter(pedido_id=OuterRef("pk"))
                )
            )
            .prefetch_related(
                "itens",
                Prefetch(
                    "reservas_unidades",
                    queryset=reservas_ativas,
                    to_attr="reservas_ativas_agenda",
                ),
            )
            .order_by("data_inicio_locacao", "id")
        )

    @classmethod
    def _pedidos_sem_data(cls, status, pedido_ids_com_evento):
        queryset = cls._queryset_base().filter(
            Q(data_inicio_locacao__isnull=True)
            | Q(data_fim_locacao__isnull=True)
        ).exclude(
            status__in=(Pedido.Status.CANCELADO, Pedido.Status.RETIRADO)
        )
        if pedido_ids_com_evento:
            queryset = queryset.exclude(pk__in=pedido_ids_com_evento)
        queryset = cls._filtrar_status(queryset, status)
        return [
            {
                **cls._pedido_resumo(pedido),
                "criado_em": pedido.criado_em,
                "quantidade_itens": len(pedido.itens.all()),
            }
            for pedido in queryset.order_by("criado_em", "id")
        ]

    @staticmethod
    def _filtrar_status(queryset, status):
        if status:
            return queryset.filter(status=status)
        return queryset

    @classmethod
    def _eventos_entrega(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.CONFIRMADO,
            data_inicio_locacao__gte=inicio,
            data_inicio_locacao__lte=fim,
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(pedido, cls.EVENTO_ENTREGA, pedido.data_inicio_locacao)
            for pedido in queryset
        ]

    @classmethod
    def _eventos_aguardando_analise(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.AGUARDANDO_ANALISE,
        ).filter(
            Q(
                data_inicio_locacao__gte=inicio,
                data_inicio_locacao__lte=fim,
            )
            | Q(
                data_inicio_locacao__isnull=True,
                data_criacao_agenda__gte=inicio,
                data_criacao_agenda__lte=fim,
            )
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(
                pedido,
                cls.EVENTO_AGUARDANDO_ANALISE,
                pedido.data_inicio_locacao or pedido.data_criacao_agenda,
            )
            for pedido in queryset
        ]

    @classmethod
    def _eventos_reserva(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.RESERVADO,
            tem_aceite_contrato_agenda=True,
        ).filter(
            Q(
                data_inicio_locacao__gte=inicio,
                data_inicio_locacao__lte=fim,
            )
            | Q(
                data_inicio_locacao__isnull=True,
                data_criacao_agenda__gte=inicio,
                data_criacao_agenda__lte=fim,
            )
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(
                pedido,
                cls.EVENTO_RESERVA,
                pedido.data_inicio_locacao or pedido.data_criacao_agenda,
            )
            for pedido in queryset
        ]

    @classmethod
    def _eventos_retirada(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.EM_LOCACAO,
            data_fim_locacao__gte=inicio,
            data_fim_locacao__lte=fim,
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(pedido, cls.EVENTO_RETIRADA, pedido.data_fim_locacao)
            for pedido in queryset
        ]

    @classmethod
    def _eventos_contrato_pendente(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.RESERVADO,
            tem_aceite_contrato_agenda=False,
        ).filter(
            Q(
                data_inicio_locacao__gte=inicio,
                data_inicio_locacao__lte=fim,
            )
            | Q(
                data_inicio_locacao__isnull=True,
                data_criacao_agenda__gte=inicio,
                data_criacao_agenda__lte=fim,
            )
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(
                pedido,
                cls.EVENTO_CONTRATO_PENDENTE,
                pedido.data_inicio_locacao or pedido.data_criacao_agenda,
            )
            for pedido in queryset
        ]

    @classmethod
    def _eventos_locacao_em_andamento(cls, inicio, fim, status):
        queryset = cls._queryset_base().filter(
            status=Pedido.Status.EM_LOCACAO,
            data_inicio_locacao__gte=inicio,
            data_inicio_locacao__lte=fim,
        )
        queryset = cls._filtrar_status(queryset, status)
        return [
            cls._montar_evento(
                pedido,
                cls.EVENTO_LOCACAO_EM_ANDAMENTO,
                pedido.data_inicio_locacao,
            )
            for pedido in queryset
        ]

    @classmethod
    def _montar_evento(cls, pedido, tipo, data):
        return {
            "id": cls._id_evento(pedido, tipo),
            "tipo": tipo,
            "label": cls.LABELS[tipo],
            "data": data,
            "hora_inicio": None,
            "pedido": cls._pedido_resumo(pedido),
            "unidades": cls._unidades_resumo(pedido),
        }

    @staticmethod
    def _id_evento(pedido, tipo):
        return f"pedido-{pedido.id}-{tipo.replace('_', '-')}"

    @classmethod
    def _pedido_resumo(cls, pedido):
        cliente_nome = (
            pedido.cliente.nome
            if pedido.cliente_id and pedido.cliente
            else pedido.nome_cliente_snapshot
        )
        cliente_telefone = (
            pedido.cliente.telefone
            if pedido.cliente_id and pedido.cliente
            else pedido.telefone_cliente_snapshot
        )
        return {
            "id": pedido.id,
            "status": pedido.status,
            "cliente_nome": cliente_nome,
            "cliente_telefone": cliente_telefone,
            "data_inicio_locacao": pedido.data_inicio_locacao,
            "data_fim_locacao": pedido.data_fim_locacao,
            "tem_aceite_contrato": cls._tem_aceite_contrato(pedido),
            "tem_kit_festa": cls._tem_kit_festa(pedido),
        }

    @staticmethod
    def _tem_aceite_contrato(pedido):
        tem_aceite = getattr(pedido, "tem_aceite_contrato_agenda", None)
        if tem_aceite is not None:
            return tem_aceite
        return hasattr(pedido, "aceite_contrato")

    @staticmethod
    def _tem_kit_festa(pedido):
        return any(
            item.tipo_item == ItemCarrinho.TipoItem.KIT_FESTA
            for item in pedido.itens.all()
        )

    @staticmethod
    def _unidades_resumo(pedido):
        reservas = getattr(pedido, "reservas_ativas_agenda", None)
        if reservas is None:
            reservas = (
                pedido.reservas_unidades.filter(
                    status=ReservaUnidade.Status.ATIVA,
                )
                .select_related(
                    "unidade_brinquedo",
                    "unidade_brinquedo__brinquedo",
                )
                .order_by("id")
            )

        unidades = []
        unidade_ids = set()
        for reserva in reservas:
            unidade = reserva.unidade_brinquedo
            if unidade.id in unidade_ids:
                continue
            unidade_ids.add(unidade.id)
            unidades.append(
                {
                    "id": unidade.id,
                    "codigo": unidade.codigo,
                    "brinquedo": unidade.brinquedo.nome,
                    "status": unidade.status,
                }
            )
        return unidades

    @classmethod
    def _resumo(cls, eventos, pedidos_sem_data):
        por_tipo = {tipo: 0 for tipo in cls.TIPOS_EVENTO}
        for evento in eventos:
            por_tipo[evento["tipo"]] += 1
        return {
            "total": len(eventos),
            "sem_data": len(pedidos_sem_data),
            "por_tipo": por_tipo,
        }


class AdminPedidoAcoesService:
    @staticmethod
    def acoes_disponiveis(pedido):
        if pedido.status == Pedido.Status.AGUARDANDO_ANALISE:
            if AdminPedidoAcoesService._tem_itens_e_periodo_reservaveis(pedido):
                return ["reservar_unidades"]
            return []
        if pedido.status == Pedido.Status.RESERVADO:
            if hasattr(pedido, "aceite_contrato"):
                return ["confirmar"]
            return []
        if pedido.status == Pedido.Status.CONFIRMADO:
            return ["iniciar_locacao"]
        if pedido.status == Pedido.Status.EM_LOCACAO:
            return ["registrar_retirada"]
        return []

    @staticmethod
    def _tem_itens_e_periodo_reservaveis(pedido):
        if (
            pedido.data_inicio_locacao
            and pedido.data_fim_locacao
            and pedido.data_fim_locacao <= pedido.data_inicio_locacao
        ):
            return False
        try:
            demandas = ReservaPedidoService._montar_demandas(pedido)
        except serializers.ValidationError:
            return False
        return bool(demandas)


class GestaoAdminPedidoService:
    @staticmethod
    def _registrar(pedido, usuario, acao, dados):
        HistoricoPedido.objects.create(
            pedido=pedido,
            usuario_admin=usuario,
            acao=acao,
            dados=dados,
        )

    @staticmethod
    def _serializar_data(valor):
        return valor.isoformat() if valor else None

    @staticmethod
    @transaction.atomic
    def arquivar(pedido, usuario_admin):
        pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
        if pedido.status == Pedido.Status.CANCELADO:
            return pedido
        return GestaoAdminPedidoService.cancelar(pedido, usuario_admin)

    @staticmethod
    def _reverter_para_analise(
        pedido,
        status_unidade_em_locacao=UnidadeBrinquedo.Status.DISPONIVEL,
    ):
        reservas = OperacaoLocacaoService._reservas_ativas_travadas(pedido)
        unidades_por_id = OperacaoLocacaoService._unidades_travadas(reservas)

        em_locacao = pedido.status == Pedido.Status.EM_LOCACAO
        if em_locacao:
            OperacaoLocacaoService._validar_reservas_compativeis(pedido, reservas)

        for reserva in reservas:
            unidade = unidades_por_id[reserva.unidade_brinquedo_id]
            if em_locacao:
                if unidade.status != UnidadeBrinquedo.Status.EM_LOCACAO:
                    raise serializers.ValidationError(
                        {"unidades": "Unidade reservada nao esta em locacao."}
                    )
                unidade.status = status_unidade_em_locacao
                unidade.save(update_fields=["status", "atualizado_em"])
            reserva.status = ReservaUnidade.Status.CANCELADA
            reserva.save(update_fields=["status", "atualizado_em"])

        pedido.status = Pedido.Status.AGUARDANDO_ANALISE
        pedido.save(update_fields=["status", "atualizado_em"])
        return [{"id": u.pk, "status": u.status} for u in unidades_por_id.values()]

    @staticmethod
    def _snapshot_item_manual(dados):
        quantidade = dados["quantidade"]
        if dados["tipo_item"] == ItemCarrinho.TipoItem.BRINQUEDO:
            objeto = Brinquedo.objects.filter(pk=dados["item_id"], ativo=True).first()
            if not objeto:
                raise serializers.ValidationError({"itens": "Brinquedo nao encontrado."})
            periodo = dados.get("periodo_locacao") or next(
                (
                    tipo
                    for tipo in CarrinhoService.PERIODOS_LOCACAO
                    if objeto.preco_por_periodo(tipo) is not None
                ),
                None,
            )
            if not periodo:
                raise serializers.ValidationError({"itens": "Brinquedo sem preco de periodo."})
            snapshot = CarrinhoService._snapshot_brinquedo(objeto, quantidade, periodo)
            unidade_ids = dados.get("unidade_ids", [])
            if unidade_ids:
                unidades = UnidadeBrinquedo.objects.filter(
                    id__in=unidade_ids,
                    brinquedo=objeto,
                    status=UnidadeBrinquedo.Status.DISPONIVEL,
                    dedicacao_kit__isnull=True,
                )
                if unidades.count() != len(unidade_ids):
                    raise serializers.ValidationError(
                        {
                            "itens": (
                                "Uma ou mais unidades selecionadas nao pertencem ao "
                                "brinquedo ou nao estao disponiveis."
                            )
                        }
                    )
                bloqueios = DisponibilidadeService.conflitos(
                    dados.get("data_inicio"), dados.get("data_fim")
                ).filter(unidade_brinquedo_id__in=unidade_ids)
                if bloqueios.exists():
                    raise serializers.ValidationError(
                        {"itens": "Uma ou mais unidades selecionadas ja estao reservadas."}
                    )
                snapshot["snapshot"]["unidade_ids_selecionadas"] = unidade_ids
            return objeto, None, snapshot
        objeto = KitFesta.objects.prefetch_related("itens__brinquedo").filter(
            pk=dados["item_id"], ativo=True
        ).first()
        if not objeto:
            raise serializers.ValidationError({"itens": "Kit nao encontrado."})
        periodo = dados.get("periodo_locacao") or next(
            (
                tipo
                for tipo in CarrinhoService.PERIODOS_LOCACAO
                if objeto.preco_por_periodo(tipo) is not None
            ),
            None,
        )
        if not periodo:
            raise serializers.ValidationError({"itens": "Kit sem preco de periodo."})
        snapshot = CarrinhoService._snapshot_kit_festa(objeto, quantidade, periodo)
        return None, objeto, snapshot

    @staticmethod
    def _cotar_frete_manual(endereco, dados):
        anterior = {k: endereco.get(k) or "" for k in ("cep", "numero", "complemento")}
        anterior["cep"] = "".join(c for c in anterior["cep"] if c.isdigit())
        dados = {k: dados.get(k, valor) for k, valor in anterior.items()}
        if dados == anterior:
            return None
        calculo = None
        if dados["cep"] and dados["numero"]:
            calculo = PedidoService._calcular_taxa_entrega(dados)
        return dados, calculo

    @staticmethod
    def _atualizar_frete_manual(pedido, cotacao):
        if cotacao is None:
            return False
        dados, calculo = cotacao
        pedido.endereco_entrega_snapshot = {k: v for k, v in dados.items() if v}
        pedido.taxa_entrega_status_snapshot = Pedido.StatusTaxaEntrega.A_CONFIRMAR
        pedido.distancia_ida_km_snapshot = None
        pedido.distancia_total_km_snapshot = None
        pedido.valor_por_km_snapshot = None
        pedido.taxa_entrega_retirada_snapshot = None
        if calculo is not None:
            pedido.endereco_entrega_snapshot = calculo["endereco_interpretado"]
            pedido.distancia_ida_km_snapshot = calculo["distancia_ida_km"]
            pedido.distancia_total_km_snapshot = calculo["distancia_total_km"]
            pedido.valor_por_km_snapshot = calculo["valor_por_km"]
            pedido.taxa_entrega_retirada_snapshot = calculo.get("taxa")
            pedido.taxa_entrega_status_snapshot = calculo["status"]
        return True

    @staticmethod
    def _validar_disponibilidade_manual(pedido):
        demandas = ReservaPedidoService._montar_demandas(pedido)
        for brinquedo_id in sorted(demandas):
            grupos = {}
            for origem in demandas[brinquedo_id]["origens"]:
                kit_id = origem["item_pedido"].kit_festa_id
                grupos.setdefault(kit_id, []).append(origem)
            for kit_id, origens in grupos.items():
                livres = ReservaPedidoService._unidades_candidatas_livres(
                    brinquedo_id, pedido.data_inicio_locacao, pedido.data_fim_locacao, kit_id
                )
                selecionadas = [uid for origem in origens for uid in origem["unidade_ids"]]
                if (
                    len(livres) < sum(origem["quantidade"] for origem in origens)
                    or len(set(selecionadas)) != len(selecionadas)
                    or not set(selecionadas).issubset({unidade.id for unidade in livres})
                ):
                    raise serializers.ValidationError(
                        {"itens": "Unidades indisponiveis para o periodo selecionado."}
                    )

    @staticmethod
    def _linha_manual(item):
        return {
            "tipo_item": item.tipo_item,
            "item_id": item.brinquedo_id or item.kit_festa_id
            or item.snapshot.get(item.tipo_item, {}).get("id"),
            "quantidade": item.quantidade,
            "unidade_ids": sorted(item.snapshot.get("unidade_ids_selecionadas", [])),
        }

    @staticmethod
    def salvar_pedido_manual(pedido, dados, usuario_admin):
        endereco = (pedido.endereco_entrega_snapshot or {}) if pedido else {}
        cotacao = GestaoAdminPedidoService._cotar_frete_manual(endereco, dados)
        return GestaoAdminPedidoService._gravar_pedido_manual(
            pedido, dados, usuario_admin, endereco, cotacao,
        )

    @staticmethod
    @transaction.atomic
    def _gravar_pedido_manual(pedido, dados, usuario_admin, endereco, cotacao):
        criando = pedido is None
        if criando:
            pedido = Pedido(
                status=Pedido.Status.AGUARDANDO_ANALISE,
                taxa_entrega_status_snapshot=Pedido.StatusTaxaEntrega.A_CONFIRMAR,
            )
        else:
            pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
            if (pedido.endereco_entrega_snapshot or {}) != endereco:
                raise serializers.ValidationError({
                    "endereco": "Endereco alterado. Recarregue o pedido e tente novamente.",
                })
        if pedido.status != Pedido.Status.AGUARDANDO_ANALISE:
            raise serializers.ValidationError(
                {"status": "Somente pedidos em analise podem ter seus itens editados."}
            )

        pedido.nome_cliente_snapshot = dados.get("nome", pedido.nome_cliente_snapshot)
        pedido.telefone_cliente_snapshot = dados.get("telefone", pedido.telefone_cliente_snapshot)
        pedido.email_cliente_snapshot = dados.get("email", pedido.email_cliente_snapshot)
        pedido.observacoes_cliente = dados.get("observacoes", pedido.observacoes_cliente)
        mudou_frete = GestaoAdminPedidoService._atualizar_frete_manual(pedido, cotacao)
        anteriores = [] if criando else list(pedido.itens.all())
        registrado = PedidoService.periodo_registrado(anteriores)
        periodo = dados.get("periodo_locacao") or registrado
        inicio = dados.get("data_inicio", pedido.data_inicio_locacao)
        fim_anterior = pedido.data_fim_locacao
        mudou_inicio = inicio != pedido.data_inicio_locacao
        if mudou_inicio and not inicio and not dados.get("remover_inicio"):
            raise serializers.ValidationError({"data_inicio": "Confirme a retirada do inicio."})
        if dados.get("remover_inicio") and ("data_inicio" not in dados or inicio):
            raise serializers.ValidationError({"data_inicio": "Remocao de inicio ambigua."})
        mudou_prazo = periodo != registrado
        if mudou_inicio:
            pedido.data_evento_pretendida = pedido.data_inicio_locacao = inicio
        remover_periodo = dados.get("remover_periodo")
        if remover_periodo and (
            not registrado or "periodo_locacao" not in dados or dados["periodo_locacao"] is not None
        ):
            raise serializers.ValidationError({"periodo_locacao": "Remocao de prazo ambigua."})
        if mudou_inicio or mudou_prazo or remover_periodo:
            pedido.data_fim_locacao = None
            if inicio and periodo and not remover_periodo:
                pedido.data_fim_locacao = inicio + timedelta(
                    days=CarrinhoService.PERIODOS_LOCACAO[periodo]["dias"]
                )

        linhas = [GestaoAdminPedidoService._linha_manual(item) for item in anteriores]
        enviados = dados.get("itens", linhas.copy())
        if len(enviados) < len(anteriores) and not dados.get("confirmar_remocao_itens"):
            raise serializers.ValidationError({"itens": "Confirme a remocao dos itens."})
        pendentes = []
        remover = list(anteriores)
        for linha in enviados:
            normalizada = {**linha, "unidade_ids": sorted(linha["unidade_ids"])}
            if not mudou_prazo and normalizada in linhas:
                indice = linhas.index(normalizada)
                linhas.pop(indice)
                remover.pop(indice)
            else:
                pendentes.append(linha)

        if remover_periodo:
            if pendentes:
                raise serializers.ValidationError({"itens": "Informe o prazo dos novos itens."})
            for item in anteriores:
                item.snapshot.pop("periodo_locacao", None)
                item.save(update_fields=["snapshot"])
        if not criando and not periodo and (
            pendentes or (mudou_inicio and inicio and (anteriores or fim_anterior))
        ):
            raise serializers.ValidationError({"periodo_locacao": "Informe um prazo unico."})

        if criando:
            pedido.subtotal_itens_snapshot = pedido.total_estimado_snapshot = Decimal("0.00")
            pedido.save()
        if remover:
            pedido.itens.filter(pk__in=[item.pk for item in remover]).delete()
        subtotal = pedido.subtotal_itens_snapshot - sum(item.subtotal_snapshot for item in remover)
        for item_dados in pendentes:
            item_com_periodo = {
                **item_dados,
                "periodo_locacao": periodo,
                "data_inicio": inicio,
                "data_fim": pedido.data_fim_locacao,
            }
            brinquedo, kit, snapshot = GestaoAdminPedidoService._snapshot_item_manual(
                item_com_periodo
            )
            ItemPedido.objects.create(
                pedido=pedido,
                tipo_item=item_dados["tipo_item"],
                brinquedo=brinquedo,
                kit_festa=kit,
                quantidade=item_dados["quantidade"],
                nome_snapshot=snapshot["nome"],
                preco_unitario_snapshot=snapshot["preco_unitario"],
                subtotal_snapshot=snapshot["subtotal"],
                snapshot=snapshot["snapshot"],
            )
            subtotal += snapshot["subtotal"]
        if not criando and enviados and (mudou_inicio or mudou_prazo or remover or pendentes):
            GestaoAdminPedidoService._validar_disponibilidade_manual(pedido)
        if mudou_frete or remover or pendentes:
            pedido.subtotal_itens_snapshot = subtotal
            pedido.total_estimado_snapshot = quantizar_decimal(
                subtotal + (pedido.taxa_entrega_retirada_snapshot or 0)
            )
        pedido.save()
        GestaoAdminPedidoService._registrar(
            pedido,
            usuario_admin,
            HistoricoPedido.Acao.STATUS_ALTERADO,
            {"origem": "pedido_manual", "operacao": "criado" if criando else "editado"},
        )
        return pedido

    @staticmethod
    def _reservas_para_alterar_periodo(pedido):
        reservas = OperacaoLocacaoService._reservas_ativas_travadas(pedido)
        unidades = OperacaoLocacaoService._unidades_travadas(reservas)
        if pedido.status != Pedido.Status.AGUARDANDO_ANALISE and pedido.itens.exists():
            OperacaoLocacaoService._validar_reservas_compativeis(pedido, reservas)
        esperado = (
            UnidadeBrinquedo.Status.EM_LOCACAO
            if pedido.status == Pedido.Status.EM_LOCACAO
            else UnidadeBrinquedo.Status.DISPONIVEL
        )
        if any(unidade.status != esperado for unidade in unidades.values()):
            raise serializers.ValidationError({"disponibilidade": "Unidade indisponivel."})
        return reservas

    @staticmethod
    @transaction.atomic
    def atualizar_datas(pedido, usuario_admin, data_evento, data_inicio, data_fim):
        pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
        if pedido.status in {
            Pedido.Status.EM_LOCACAO,
            Pedido.Status.RETIRADO,
            Pedido.Status.CANCELADO,
        }:
            raise serializers.ValidationError(
                {"status": "As datas nao podem ser alteradas neste status."}
            )
        if data_fim <= data_inicio:
            raise serializers.ValidationError(
                {"data_fim_locacao": "A data final deve ser posterior a inicial."}
            )
        if data_evento and data_evento < timezone.localdate():
            raise serializers.ValidationError(
                {"data_evento_pretendida": "A data do evento nao pode estar no passado."}
            )

        reservas = GestaoAdminPedidoService._reservas_para_alterar_periodo(pedido)
        for reserva in reservas:
            conflito = DisponibilidadeService.conflitos(data_inicio, data_fim).filter(
                unidade_brinquedo_id=reserva.unidade_brinquedo_id,
            ).exclude(pk=reserva.pk).exists()
            if conflito:
                raise serializers.ValidationError(
                    {"disponibilidade": "Uma unidade reservada possui conflito nas novas datas."}
                )

        anterior = {
            "data_evento_pretendida": GestaoAdminPedidoService._serializar_data(pedido.data_evento_pretendida),
            "data_inicio_locacao": GestaoAdminPedidoService._serializar_data(pedido.data_inicio_locacao),
            "data_fim_locacao": GestaoAdminPedidoService._serializar_data(pedido.data_fim_locacao),
        }
        pedido.data_evento_pretendida = data_evento
        pedido.data_inicio_locacao = data_inicio
        pedido.data_fim_locacao = data_fim
        pedido.save(update_fields=[
            "data_evento_pretendida", "data_inicio_locacao",
            "data_fim_locacao", "atualizado_em",
        ])
        for reserva in reservas:
            reserva.data_inicio = data_inicio
            reserva.data_fim = data_fim
            reserva.save(update_fields=["data_inicio", "data_fim", "atualizado_em"])
        GestaoAdminPedidoService._registrar(
            pedido,
            usuario_admin,
            HistoricoPedido.Acao.DATAS_ALTERADAS,
            {
                "anterior": anterior,
                "novo": {
                    "data_evento_pretendida": GestaoAdminPedidoService._serializar_data(data_evento),
                    "data_inicio_locacao": data_inicio.isoformat(),
                    "data_fim_locacao": data_fim.isoformat(),
                },
            },
        )
        return pedido

    @staticmethod
    @transaction.atomic
    def renovar(pedido, usuario_admin, nova_data_fim):
        pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
        if pedido.status not in {
            Pedido.Status.RESERVADO,
            Pedido.Status.CONFIRMADO,
            Pedido.Status.EM_LOCACAO,
        }:
            raise serializers.ValidationError(
                {"status": "Pedido nao pode ser renovado neste status."}
            )
        if not pedido.data_fim_locacao or nova_data_fim <= pedido.data_fim_locacao:
            raise serializers.ValidationError(
                {"nova_data_fim": "A nova data final deve ampliar o periodo atual."}
            )
        reservas = GestaoAdminPedidoService._reservas_para_alterar_periodo(pedido)
        if not reservas:
            raise serializers.ValidationError({"reservas": "Pedido sem reservas ativas."})
        for reserva in reservas:
            if DisponibilidadeService.conflitos(reserva.data_inicio, nova_data_fim).filter(
                unidade_brinquedo_id=reserva.unidade_brinquedo_id,
            ).exclude(pk=reserva.pk).exists():
                raise serializers.ValidationError(
                    {"disponibilidade": "A renovacao conflita com outra reserva."}
                )
        data_anterior = pedido.data_fim_locacao
        pedido.data_fim_locacao = nova_data_fim
        pedido.save(update_fields=["data_fim_locacao", "atualizado_em"])
        for reserva in reservas:
            reserva.data_fim = nova_data_fim
            reserva.save(update_fields=["data_fim", "atualizado_em"])
        GestaoAdminPedidoService._registrar(
            pedido,
            usuario_admin,
            HistoricoPedido.Acao.RENOVADO,
            {"data_fim_anterior": data_anterior.isoformat(), "nova_data_fim": nova_data_fim.isoformat()},
        )
        return pedido

    @staticmethod
    @transaction.atomic
    def cancelar(pedido, usuario_admin):
        pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
        anterior = pedido.status
        unidades = GestaoAdminPedidoService._reverter_para_analise(
            pedido,
            status_unidade_em_locacao=UnidadeBrinquedo.Status.STANDBY,
        )
        pedido.status = Pedido.Status.CANCELADO
        pedido.save(update_fields=["status", "atualizado_em"])
        GestaoAdminPedidoService._registrar(
            pedido, usuario_admin, HistoricoPedido.Acao.STATUS_ALTERADO,
            {"anterior": anterior, "novo": pedido.status, "unidades": unidades},
        )
        return pedido

    @staticmethod
    @transaction.atomic
    def alterar_status(pedido, usuario_admin, novo_status, *, sem_saida_fisica=False):
        pedido = Pedido.objects.select_for_update().get(pk=pedido.pk)
        if pedido.status == novo_status:
            return pedido
        anterior = pedido.status
        if novo_status == Pedido.Status.CANCELADO:
            return GestaoAdminPedidoService.cancelar(pedido, usuario_admin)

        dados = {"anterior": anterior, "novo": novo_status}
        if anterior == Pedido.Status.EM_LOCACAO and novo_status != Pedido.Status.RETIRADO:
            dados["sem_saida_fisica"] = True
            if sem_saida_fisica is not True:
                raise serializers.ValidationError({
                    "sem_saida_fisica": (
                        "Confirme que nenhuma unidade saiu fisicamente. Se voltou, registre "
                        "a retirada. Se ainda esta com o cliente ou ha duvida, mantenha a locacao."
                    )
                })

        if novo_status == Pedido.Status.AGUARDANDO_ANALISE:
            dados["unidades"] = GestaoAdminPedidoService._reverter_para_analise(pedido)
        else:
            ordem = {
                Pedido.Status.AGUARDANDO_ANALISE: 0,
                Pedido.Status.RESERVADO: 1,
                Pedido.Status.CONFIRMADO: 2,
                Pedido.Status.EM_LOCACAO: 3,
                Pedido.Status.RETIRADO: 4,
            }
            if pedido.status not in ordem or ordem[pedido.status] > ordem[novo_status]:
                dados["unidades"] = GestaoAdminPedidoService._reverter_para_analise(pedido)

            if ordem[pedido.status] < ordem[Pedido.Status.RESERVADO] <= ordem[novo_status]:
                ReservaPedidoService.reservar_unidades(pedido)
            pedido = Pedido.objects.get(pk=pedido.pk)
            if ordem[pedido.status] < ordem[Pedido.Status.CONFIRMADO] <= ordem[novo_status]:
                ConfirmacaoPedidoService.confirmar(pedido, usuario_admin)
            pedido = Pedido.objects.get(pk=pedido.pk)
            if ordem[pedido.status] < ordem[Pedido.Status.EM_LOCACAO] <= ordem[novo_status]:
                OperacaoLocacaoService.iniciar_locacao(pedido, usuario_admin)
            pedido = Pedido.objects.get(pk=pedido.pk)
            if ordem[pedido.status] < ordem[Pedido.Status.RETIRADO] <= ordem[novo_status]:
                OperacaoLocacaoService.registrar_retirada(
                    pedido, usuario_admin, status_origem=anterior,
                )
                return Pedido.objects.get(pk=pedido.pk)

        pedido = Pedido.objects.get(pk=pedido.pk)
        GestaoAdminPedidoService._registrar(
            pedido, usuario_admin, HistoricoPedido.Acao.STATUS_ALTERADO,
            dados,
        )
        return pedido


class ConfirmacaoPedidoService:
    @staticmethod
    @transaction.atomic
    def confirmar(pedido, usuario_admin):
        pedido = (
            Pedido.objects.select_for_update()
            .prefetch_related("itens")
            .get(id=pedido.id)
        )

        if pedido.status == Pedido.Status.CONFIRMADO:
            return pedido

        if pedido.status != Pedido.Status.RESERVADO:
            raise serializers.ValidationError(
                {"status": "Pedido em status nao confirmavel."}
            )
        if not hasattr(pedido, "aceite_contrato"):
            raise serializers.ValidationError(
                {"contrato": "Registre o aceite do contrato pelo cliente antes de confirmar o pedido."}
            )
        if not pedido.data_inicio_locacao or not pedido.data_fim_locacao:
            raise serializers.ValidationError(
                {"periodo": "Pedido sem periodo de locacao definido."}
            )
        if pedido.data_fim_locacao <= pedido.data_inicio_locacao:
            raise serializers.ValidationError(
                {"data_fim_locacao": "Periodo de locacao invalido."}
            )

        for item in pedido.itens.all():
            if (
                item.tipo_item == ItemCarrinho.TipoItem.BRINQUEDO
                and item.brinquedo.indisponivel_catalogo
            ):
                raise serializers.ValidationError(
                    {
                        "itens": (
                            f'O brinquedo "{item.brinquedo.nome}" esta '
                            "alugado no catalogo."
                        )
                    }
                )

        demandas = ReservaPedidoService._montar_demandas(pedido)
        reservas_ativas = list(ReservaPedidoService._reservas_ativas_do_pedido(pedido))
        if not reservas_ativas:
            raise serializers.ValidationError(
                {"reservas": "Pedido sem reservas ativas."}
            )
        if not ReservaPedidoService._reservas_sao_compativeis(
            pedido,
            demandas,
            reservas_ativas,
        ):
            raise serializers.ValidationError(
                {"reservas": "Reservas ativas incompativeis com o pedido."}
            )

        pedido.status = Pedido.Status.CONFIRMADO
        pedido.confirmado_em = timezone.now()
        pedido.confirmado_por = usuario_admin
        pedido.save(
            update_fields=[
                "status",
                "confirmado_em",
                "confirmado_por",
                "atualizado_em",
            ]
        )
        return pedido


class OperacaoLocacaoService:
    @staticmethod
    def _reservas_ativas_travadas(pedido):
        return list(
            ReservaUnidade.objects.select_for_update(of=("self",))
            .filter(
                pedido=pedido,
                status=ReservaUnidade.Status.ATIVA,
            )
            .select_related("unidade_brinquedo")
            .order_by("id")
        )

    @staticmethod
    def _unidades_travadas(reservas):
        unidade_ids = [reserva.unidade_brinquedo_id for reserva in reservas]
        unidades = list(
            UnidadeBrinquedo.objects.select_for_update()
            .filter(id__in=unidade_ids)
            .order_by("brinquedo_id", "id")
        )
        unidades_por_id = {unidade.id: unidade for unidade in unidades}
        if len(unidades_por_id) != len(set(unidade_ids)):
            raise serializers.ValidationError(
                {"unidades": "Reservas possuem unidades invalidas."}
            )
        return unidades_por_id

    @staticmethod
    def _validar_reservas_compativeis(pedido, reservas):
        if not reservas:
            raise serializers.ValidationError(
                {"reservas": "Pedido sem reservas ativas."}
            )
        demandas = ReservaPedidoService._montar_demandas(pedido)
        if not ReservaPedidoService._reservas_sao_compativeis(
            pedido,
            demandas,
            reservas,
        ):
            raise serializers.ValidationError(
                {"reservas": "Reservas ativas incompativeis com o pedido."}
            )

    @staticmethod
    def _resposta(pedido, reservas=None, unidades=None):
        resposta = {
            "id": pedido.id,
            "status": pedido.status,
            "unidades_atualizadas": unidades or [],
        }
        if reservas is not None:
            resposta["reservas_encerradas"] = reservas
        return resposta

    @staticmethod
    @transaction.atomic
    def iniciar_locacao(pedido, usuario_admin):
        pedido = (
            Pedido.objects.select_for_update()
            .prefetch_related("itens")
            .get(id=pedido.id)
        )

        if pedido.status != Pedido.Status.CONFIRMADO:
            raise serializers.ValidationError(
                {"status": "Pedido em status invalido para iniciar locacao."}
            )

        reservas = OperacaoLocacaoService._reservas_ativas_travadas(pedido)
        OperacaoLocacaoService._validar_reservas_compativeis(pedido, reservas)
        unidades_por_id = OperacaoLocacaoService._unidades_travadas(reservas)

        unidades_atualizadas = []
        for reserva in reservas:
            unidade = unidades_por_id[reserva.unidade_brinquedo_id]
            if unidade.status != UnidadeBrinquedo.Status.DISPONIVEL:
                raise serializers.ValidationError(
                    {"unidades": "Unidade reservada nao esta disponivel."}
                )
            unidade.status = UnidadeBrinquedo.Status.EM_LOCACAO
            unidade.save(update_fields=["status", "atualizado_em"])
            unidades_atualizadas.append(unidade)

        pedido.status = Pedido.Status.EM_LOCACAO
        pedido.save(update_fields=["status", "atualizado_em"])

        return OperacaoLocacaoService._resposta(
            pedido,
            unidades=unidades_atualizadas,
        )

    @staticmethod
    @transaction.atomic
    def registrar_retirada(pedido, usuario_admin, *, status_origem=Pedido.Status.EM_LOCACAO):
        pedido = (
            Pedido.objects.select_for_update()
            .prefetch_related("itens")
            .get(id=pedido.id)
        )

        if pedido.status != Pedido.Status.EM_LOCACAO:
            raise serializers.ValidationError(
                {"status": "Pedido em status invalido para registrar retirada."}
            )

        reservas = OperacaoLocacaoService._reservas_ativas_travadas(pedido)
        OperacaoLocacaoService._validar_reservas_compativeis(pedido, reservas)
        unidades_por_id = OperacaoLocacaoService._unidades_travadas(reservas)

        unidades_atualizadas = []
        reservas_encerradas = []
        for reserva in reservas:
            unidade = unidades_por_id[reserva.unidade_brinquedo_id]
            if unidade.status != UnidadeBrinquedo.Status.EM_LOCACAO:
                raise serializers.ValidationError(
                    {"unidades": "Unidade reservada nao esta em locacao."}
                )

            reserva.status = ReservaUnidade.Status.ENCERRADA
            reserva.save(update_fields=["status", "atualizado_em"])
            reservas_encerradas.append(reserva)

            unidade.status = UnidadeBrinquedo.Status.HIGIENIZACAO
            unidade.save(update_fields=["status", "atualizado_em"])
            unidades_atualizadas.append(unidade)

        pedido.status = Pedido.Status.RETIRADO
        pedido.save(update_fields=["status", "atualizado_em"])
        GestaoAdminPedidoService._registrar(
            pedido, usuario_admin, HistoricoPedido.Acao.STATUS_ALTERADO,
            {
                "anterior": status_origem,
                "novo": pedido.status,
                "unidades": [{"id": u.pk, "status": u.status} for u in unidades_atualizadas],
            },
        )

        return OperacaoLocacaoService._resposta(
            pedido,
            reservas=reservas_encerradas,
            unidades=unidades_atualizadas,
        )
