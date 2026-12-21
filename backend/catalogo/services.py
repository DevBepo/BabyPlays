from django.db import transaction
from django.core.exceptions import ValidationError
from django.db.models import Count, Max, Prefetch, Q
from rest_framework import serializers

from .models import (
    Brinquedo,
    ConfiguracaoKitPersonalizavel,
    DedicacaoUnidadeKit,
    ImagemBrinquedo,
    ImagemKitFesta,
    InteresseDisponibilidade,
    ItemKitFesta,
    KitFesta,
    UnidadeBrinquedo,
)
from pedidos.models import ReservaUnidade

class BrinquedoService:
    """
    Camada de serviço para isolar a lógica de negócio e acesso a dados
    do modelo Brinquedo.
    """
    @staticmethod
    def list_all():
        """Retorna um queryset com todos os brinquedos."""
        imagens_publicas = ImagemBrinquedo.objects.filter(ativo=True).order_by(
            "-principal",
            "ordem",
            "id",
        )
        return Brinquedo.objects.select_related("categoria").prefetch_related(
            Prefetch(
                "imagens",
                queryset=imagens_publicas,
                to_attr="imagens_publicas",
            )
        )

    @staticmethod
    def list_public_catalog():
        """Retorna brinquedos ativos para exibicao no catalogo publico."""
        imagens_publicas = ImagemBrinquedo.objects.filter(ativo=True).order_by(
            "-principal",
            "ordem",
            "id",
        )
        return (
            Brinquedo.objects.select_related("categoria")
            .annotate(
                quantidade_disponivel_anotada=Count(
                    "unidades",
                    filter=(
                        Q(unidades__status=UnidadeBrinquedo.Status.DISPONIVEL)
                        & Q(unidades__dedicacao_kit__isnull=True)
                    ),
                )
            )
            .prefetch_related(
                Prefetch(
                    "imagens",
                    queryset=imagens_publicas,
                    to_attr="imagens_publicas",
                )
            )
            .filter(ativo=True)
        )

    @staticmethod
    def unidades_disponiveis(brinquedo):
        """Retorna as unidades fisicas disponiveis para locacao."""
        return UnidadeBrinquedo.objects.filter(
            brinquedo=brinquedo,
            status=UnidadeBrinquedo.Status.DISPONIVEL,
            dedicacao_kit__isnull=True,
        )

    @staticmethod
    def quantidade_disponivel(brinquedo):
        """Retorna a quantidade de unidades fisicas disponiveis."""
        return BrinquedoService.unidades_disponiveis(brinquedo).count()

    @staticmethod
    def disponivel_para_locacao_avulsa(brinquedo, quantidade=1):
        """Fonte unica do estado de disponibilidade para locacao avulsa."""
        return (
            brinquedo.ativo
            and not brinquedo.indisponivel_catalogo
            and bool(brinquedo.periodos_locacao_disponiveis())
            and BrinquedoService.quantidade_disponivel(brinquedo) >= quantidade
        )

    @staticmethod
    def status_catalogo(brinquedo):
        if brinquedo.indisponivel_catalogo:
            return "indisponivel"
        if BrinquedoService.disponivel_para_locacao_avulsa(brinquedo):
            return "disponivel"
        return "alugado"

    @staticmethod
    def status_catalogo_label(brinquedo):
        return {
            "disponivel": "Disponivel",
            "indisponivel": "Alugado",
            "alugado": "Alugado",
        }[BrinquedoService.status_catalogo(brinquedo)]

    @staticmethod
    def possui_vinculos_importantes(brinquedo):
        from pedidos.models import ItemCarrinho, ItemPedido

        return (
            brinquedo.unidades.exists()
            or ItemKitFesta.objects.filter(brinquedo=brinquedo).exists()
            or brinquedo.configuracoes_kits_personalizaveis.exists()
            or ItemCarrinho.objects.filter(brinquedo=brinquedo).exists()
            or ItemPedido.objects.filter(brinquedo=brinquedo).exists()
        )

    @staticmethod
    @transaction.atomic
    def remover_ou_desativar(brinquedo):
        brinquedo = Brinquedo.objects.select_for_update().get(id=brinquedo.id)

        if BrinquedoService.possui_vinculos_importantes(brinquedo):
            if brinquedo.ativo:
                brinquedo.ativo = False
                brinquedo.save(update_fields=["ativo"])
            return "desativado"

        brinquedo.delete()
        return "excluido"


class ImagemBrinquedoService:
    @staticmethod
    def _excluir_arquivos_salvos(instancias):
        for instancia in instancias:
            arquivo = instancia.imagem
            if arquivo and getattr(arquivo, "_committed", False) and arquivo.name:
                arquivo.storage.delete(arquivo.name)

    @staticmethod
    def criar_imagens(brinquedo, arquivos, definir_primeira_como_principal=False):
        arquivos = list(arquivos)
        if not arquivos:
            raise ValidationError({"imagens": "Nenhuma imagem foi enviada."})

        instancias = []
        try:
            with transaction.atomic():
                brinquedo = Brinquedo.objects.select_for_update().get(pk=brinquedo.pk)
                imagens_existentes = list(
                    ImagemBrinquedo.objects.select_for_update()
                    .filter(brinquedo=brinquedo)
                    .order_by("-principal", "ordem", "id")
                )
                tem_principal = any(imagem.principal for imagem in imagens_existentes)
                primeira_e_principal = definir_primeira_como_principal or not tem_principal
                maior_ordem = (
                    ImagemBrinquedo.objects.filter(brinquedo=brinquedo)
                    .aggregate(maior=Max("ordem"))["maior"]
                    or 0
                )

                for indice, arquivo in enumerate(arquivos):
                    imagem = ImagemBrinquedo(
                        brinquedo=brinquedo,
                        imagem=arquivo,
                        principal=primeira_e_principal and indice == 0,
                        ordem=maior_ordem + indice + 1,
                    )
                    imagem.full_clean(validate_constraints=False)
                    instancias.append(imagem)

                if primeira_e_principal:
                    ImagemBrinquedo.objects.filter(
                        brinquedo=brinquedo,
                        principal=True,
                    ).update(principal=False)

                for imagem in instancias:
                    imagem.save()
        except Exception:
            ImagemBrinquedoService._excluir_arquivos_salvos(instancias)
            raise

        return instancias

    @staticmethod
    def definir_principal(brinquedo, imagem_id):
        with transaction.atomic():
            brinquedo = Brinquedo.objects.select_for_update().get(pk=brinquedo.pk)
            imagem = ImagemBrinquedo.objects.select_for_update().get(
                pk=imagem_id,
                brinquedo=brinquedo,
                ativo=True,
            )
            ImagemBrinquedo.objects.filter(
                brinquedo=brinquedo,
                principal=True,
            ).exclude(pk=imagem.pk).update(principal=False)
            if not imagem.principal:
                imagem.principal = True
                imagem.save(update_fields=["principal", "atualizado_em"])
        return imagem

    @staticmethod
    def remover_imagem(brinquedo, imagem_id):
        with transaction.atomic():
            brinquedo = Brinquedo.objects.select_for_update().get(pk=brinquedo.pk)
            imagem = ImagemBrinquedo.objects.select_for_update().get(
                pk=imagem_id,
                brinquedo=brinquedo,
            )
            era_principal = imagem.principal
            storage = imagem.imagem.storage
            nome_arquivo = imagem.imagem.name
            imagem.delete()

            if era_principal:
                proxima = (
                    ImagemBrinquedo.objects.select_for_update()
                    .filter(brinquedo=brinquedo, ativo=True)
                    .order_by("ordem", "id")
                    .first()
                )
                if proxima:
                    proxima.principal = True
                    proxima.save(update_fields=["principal", "atualizado_em"])

            if nome_arquivo:
                transaction.on_commit(lambda: storage.delete(nome_arquivo))

    @staticmethod
    def ordenar_imagens(brinquedo, imagem_ids):
        with transaction.atomic():
            brinquedo = Brinquedo.objects.select_for_update().get(pk=brinquedo.pk)
            imagens = list(
                ImagemBrinquedo.objects.select_for_update()
                .filter(brinquedo=brinquedo, ativo=True)
                .order_by("-principal", "ordem", "id")
            )
            imagens_por_id = {imagem.id: imagem for imagem in imagens}

            if set(imagem_ids) != set(imagens_por_id):
                raise serializers.ValidationError(
                    {"imagens": "Envie todas as imagens ativas deste brinquedo, sem incluir imagens de outro item."}
                )

            for ordem, imagem_id in enumerate(imagem_ids, start=1):
                imagem = imagens_por_id[imagem_id]
                if imagem.ordem != ordem:
                    imagem.ordem = ordem
                    imagem.save(update_fields=["ordem", "atualizado_em"])

        return list(
            ImagemBrinquedo.objects.filter(brinquedo=brinquedo, ativo=True).order_by(
                "-principal",
                "ordem",
                "id",
            )
        )


class ImagemKitFestaService:
    @staticmethod
    def _excluir_arquivos_salvos(instancias):
        for instancia in instancias:
            arquivo = instancia.imagem
            if arquivo and getattr(arquivo, "_committed", False) and arquivo.name:
                arquivo.storage.delete(arquivo.name)

    @staticmethod
    def criar_imagens(kit_festa, arquivos, definir_primeira_como_principal=False):
        arquivos = list(arquivos)
        if not arquivos:
            raise ValidationError({"imagens": "Nenhuma imagem foi enviada."})

        instancias = []
        try:
            with transaction.atomic():
                kit_festa = KitFesta.objects.select_for_update().get(pk=kit_festa.pk)
                imagens_existentes = list(
                    ImagemKitFesta.objects.select_for_update()
                    .filter(kit=kit_festa)
                    .order_by("-principal", "ordem", "id")
                )
                tem_principal = any(imagem.principal for imagem in imagens_existentes)
                primeira_e_principal = definir_primeira_como_principal or not tem_principal
                maior_ordem = (
                    ImagemKitFesta.objects.filter(kit=kit_festa)
                    .aggregate(maior=Max("ordem"))["maior"]
                    or 0
                )

                for indice, arquivo in enumerate(arquivos):
                    imagem = ImagemKitFesta(
                        kit=kit_festa,
                        imagem=arquivo,
                        principal=primeira_e_principal and indice == 0,
                        ordem=maior_ordem + indice + 1,
                    )
                    imagem.full_clean(validate_constraints=False)
                    instancias.append(imagem)

                if primeira_e_principal:
                    ImagemKitFesta.objects.filter(
                        kit=kit_festa,
                        principal=True,
                    ).update(principal=False)

                for imagem in instancias:
                    imagem.save()
        except Exception:
            ImagemKitFestaService._excluir_arquivos_salvos(instancias)
            raise

        return instancias

    @staticmethod
    def definir_principal(kit_festa, imagem_id):
        with transaction.atomic():
            kit_festa = KitFesta.objects.select_for_update().get(pk=kit_festa.pk)
            imagem = ImagemKitFesta.objects.select_for_update().get(
                pk=imagem_id,
                kit=kit_festa,
                ativo=True,
            )
            ImagemKitFesta.objects.filter(
                kit=kit_festa,
                principal=True,
            ).exclude(pk=imagem.pk).update(principal=False)
            if not imagem.principal:
                imagem.principal = True
                imagem.save(update_fields=["principal", "atualizado_em"])
        return imagem

    @staticmethod
    def remover_imagem(kit_festa, imagem_id):
        with transaction.atomic():
            kit_festa = KitFesta.objects.select_for_update().get(pk=kit_festa.pk)
            imagem = ImagemKitFesta.objects.select_for_update().get(
                pk=imagem_id,
                kit=kit_festa,
            )
            era_principal = imagem.principal
            storage = imagem.imagem.storage
            nome_arquivo = imagem.imagem.name
            imagem.delete()

            if era_principal:
                proxima = (
                    ImagemKitFesta.objects.select_for_update()
                    .filter(kit=kit_festa, ativo=True)
                    .order_by("ordem", "id")
                    .first()
                )
                if proxima:
                    proxima.principal = True
                    proxima.save(update_fields=["principal", "atualizado_em"])

            if nome_arquivo:
                transaction.on_commit(lambda: storage.delete(nome_arquivo))

    @staticmethod
    def remover_todas(kit_festa):
        imagens = list(ImagemKitFesta.objects.filter(kit=kit_festa))
        for imagem in imagens:
            ImagemKitFestaService.remover_imagem(kit_festa, imagem.id)


class UnidadeBrinquedoOperacaoService:
    STATUS_LIBERAVEIS = {
        UnidadeBrinquedo.Status.HIGIENIZACAO,
        UnidadeBrinquedo.Status.STANDBY,
    }

    @staticmethod
    @transaction.atomic
    def alterar_status(unidade, novo_status, usuario_admin):
        unidade = UnidadeBrinquedo.objects.select_for_update().get(id=unidade.id)
        tinha_disponibilidade_avulsa = BrinquedoService.quantidade_disponivel(
            unidade.brinquedo
        ) > 0
        unidade.status = novo_status
        unidade.save(update_fields=["status", "atualizado_em"])
        if (
            novo_status == UnidadeBrinquedo.Status.DISPONIVEL
            and not tinha_disponibilidade_avulsa
            and not DedicacaoUnidadeKit.objects.filter(unidade=unidade).exists()
        ):
            InteresseDisponibilidade.objects.filter(
                brinquedo=unidade.brinquedo,
                status=InteresseDisponibilidade.Status.PENDENTE,
            ).update(disponibilidade_destacada=True)
        return unidade

    @staticmethod
    @transaction.atomic
    def liberar_disponibilidade(unidade, usuario_admin):
        unidade = UnidadeBrinquedo.objects.select_for_update().get(id=unidade.id)

        if unidade.status not in UnidadeBrinquedoOperacaoService.STATUS_LIBERAVEIS:
            raise serializers.ValidationError(
                {
                    "status": (
                        "Unidade so pode ser liberada para disponivel quando "
                        "estiver em higienizacao ou standby."
                    )
                }
            )

        tinha_disponibilidade_avulsa = BrinquedoService.quantidade_disponivel(
            unidade.brinquedo
        ) > 0
        unidade.status = UnidadeBrinquedo.Status.DISPONIVEL
        unidade.save(update_fields=["status", "atualizado_em"])
        if (
            not tinha_disponibilidade_avulsa
            and not DedicacaoUnidadeKit.objects.filter(unidade=unidade).exists()
        ):
            InteresseDisponibilidade.objects.filter(
                brinquedo=unidade.brinquedo,
                status=InteresseDisponibilidade.Status.PENDENTE,
            ).update(disponibilidade_destacada=True)
        return unidade


class KitFestaService:
    @staticmethod
    def _itens_otimizados():
        return ItemKitFesta.objects.select_related(
            "brinquedo",
            "brinquedo__categoria",
        ).prefetch_related(
            Prefetch(
                "brinquedo__imagens",
                queryset=ImagemBrinquedo.objects.filter(ativo=True).order_by(
                    "-principal",
                    "ordem",
                    "id",
                ),
                to_attr="imagens_publicas",
            )
        )

    @staticmethod
    def list_all():
        return KitFesta.objects.prefetch_related(
            Prefetch("itens", queryset=KitFestaService._itens_otimizados()),
            Prefetch(
                "imagens",
                queryset=ImagemKitFesta.objects.filter(ativo=True).order_by(
                    "-principal",
                    "ordem",
                    "id",
                ),
                to_attr="imagens_publicas",
            ),
        )

    @staticmethod
    def list_public_catalog():
        return KitFestaService.list_all().filter(ativo=True)

    @staticmethod
    def possui_vinculos_importantes(kit_festa):
        from pedidos.models import ItemCarrinho, ItemPedido

        return (
            kit_festa.itens.exists()
            or ItemCarrinho.objects.filter(kit_festa=kit_festa).exists()
            or ItemPedido.objects.filter(kit_festa=kit_festa).exists()
        )

    @staticmethod
    @transaction.atomic
    def remover_ou_desativar(kit_festa):
        kit_festa = KitFesta.objects.select_for_update().get(id=kit_festa.id)

        if KitFestaService.possui_vinculos_importantes(kit_festa):
            if kit_festa.ativo:
                kit_festa.ativo = False
                kit_festa.save(update_fields=["ativo", "atualizado_em"])
                DedicacaoUnidadeKit.objects.filter(item_kit__kit=kit_festa).delete()
            return "desativado"

        kit_festa.delete()
        return "excluido"


class KitPersonalizavelService:
    @staticmethod
    def _imagens_publicas():
        return ImagemBrinquedo.objects.filter(ativo=True).order_by(
            "-principal",
            "ordem",
            "id",
        )

    @staticmethod
    def list_all():
        return ConfiguracaoKitPersonalizavel.objects.prefetch_related(
            "categorias_permitidas",
            "brinquedos_permitidos",
            "regras_categoria__categoria",
        )

    @staticmethod
    def list_public_catalog():
        return KitPersonalizavelService.list_all().filter(ativo=True)

    @staticmethod
    def brinquedos_elegiveis(configuracao):
        modo = configuracao.modo_elegibilidade
        filtros = Q()

        if modo in [
            ConfiguracaoKitPersonalizavel.ModoElegibilidade.CATEGORIAS,
            ConfiguracaoKitPersonalizavel.ModoElegibilidade.CATEGORIAS_E_BRINQUEDOS,
        ]:
            filtros |= Q(categoria__in=configuracao.categorias_permitidas.all())

        if modo in [
            ConfiguracaoKitPersonalizavel.ModoElegibilidade.BRINQUEDOS,
            ConfiguracaoKitPersonalizavel.ModoElegibilidade.CATEGORIAS_E_BRINQUEDOS,
        ]:
            filtros |= Q(id__in=configuracao.brinquedos_permitidos.values("id"))

        return (
            Brinquedo.objects.filter(filtros, ativo=True)
            .select_related("categoria")
            .annotate(
                quantidade_disponivel_anotada=Count(
                    "unidades",
                    filter=(
                        Q(unidades__status=UnidadeBrinquedo.Status.DISPONIVEL)
                        & Q(unidades__dedicacao_kit__isnull=True)
                    ),
                )
            )
            .prefetch_related(
                Prefetch(
                    "imagens",
                    queryset=KitPersonalizavelService._imagens_publicas(),
                    to_attr="imagens_publicas",
                )
            )
            .distinct()
            .order_by("nome", "id")
        )

    @staticmethod
    def validar_selecao(configuracao, itens):
        brinquedos_por_id = {
            brinquedo.id: brinquedo
            for brinquedo in KitPersonalizavelService.brinquedos_elegiveis(
                configuracao
            )
        }
        regras_por_categoria_id = {
            regra.categoria_id: regra
            for regra in configuracao.regras_categoria.select_related("categoria")
        }

        quantidade_total = sum(item["quantidade"] for item in itens)
        if quantidade_total < configuracao.quantidade_minima_brinquedos:
            raise serializers.ValidationError(
                {
                    "itens": (
                        "Selecione pelo menos "
                        f"{configuracao.quantidade_minima_brinquedos} brinquedo(s)."
                    )
                }
            )
        if quantidade_total > configuracao.quantidade_maxima_brinquedos:
            raise serializers.ValidationError(
                {
                    "itens": (
                        "Selecione no maximo "
                        f"{configuracao.quantidade_maxima_brinquedos} brinquedo(s)."
                    )
                }
            )

        resumo_itens = []
        quantidades_por_categoria = {}
        preco_itens = configuracao.preco_base * 0

        for item in itens:
            brinquedo_id = item["brinquedo_id"]
            quantidade = item["quantidade"]
            brinquedo = brinquedos_por_id.get(brinquedo_id)

            if brinquedo is None:
                raise serializers.ValidationError(
                    {
                        "itens": (
                            f"O brinquedo {brinquedo_id} nao esta disponivel "
                            "para esta configuracao."
                        )
                    }
                )

            subtotal = brinquedo.preco_aluguel * quantidade
            preco_itens += subtotal
            categoria = brinquedo.categoria
            categoria_id = categoria.id if categoria else None
            if categoria_id:
                quantidades_por_categoria[categoria_id] = (
                    quantidades_por_categoria.get(categoria_id, 0) + quantidade
                )

            resumo_itens.append(
                {
                    "brinquedo_id": brinquedo.id,
                    "nome": brinquedo.nome,
                    "categoria": (
                        {
                            "id": categoria.id,
                            "nome": categoria.nome,
                            "slug": categoria.slug,
                        }
                        if categoria
                        else None
                    ),
                    "quantidade": quantidade,
                    "preco_unitario": brinquedo.preco_aluguel,
                    "subtotal": subtotal,
                }
            )

        for categoria_id, regra in regras_por_categoria_id.items():
            quantidade_categoria = quantidades_por_categoria.get(categoria_id, 0)
            if quantidade_categoria < regra.quantidade_minima:
                raise serializers.ValidationError(
                    {
                        "itens": (
                            f"Selecione pelo menos {regra.quantidade_minima} "
                            f"brinquedo(s) da categoria {regra.categoria.nome}."
                        )
                    }
                )
            if quantidade_categoria > regra.quantidade_maxima:
                raise serializers.ValidationError(
                    {
                        "itens": (
                            f"Selecione no maximo {regra.quantidade_maxima} "
                            f"brinquedo(s) da categoria {regra.categoria.nome}."
                        )
                    }
                )

        return {
            "configuracao_id": configuracao.id,
            "configuracao_nome": configuracao.nome,
            "quantidade_total": quantidade_total,
            "preco_base": configuracao.preco_base,
            "preco_itens": preco_itens,
            "preco_estimado": configuracao.preco_base + preco_itens,
            "itens": resumo_itens,
        }


class DisponibilidadeService:
    @staticmethod
    def conflitos(data_inicio, data_fim):
        reservas = ReservaUnidade.objects.filter(status=ReservaUnidade.Status.ATIVA)
        if data_inicio and data_fim:
            if data_fim <= data_inicio:
                raise serializers.ValidationError({"data_fim": "Periodo invalido."})
            reservas = reservas.filter(
                Q(data_inicio__isnull=True)
                | Q(data_fim__isnull=True)
                | Q(data_inicio__lt=data_fim, data_fim__gt=data_inicio)
            )
        return reservas

    @staticmethod
    def unidades_livres(brinquedo, data_inicio, data_fim):
        return (
            UnidadeBrinquedo.objects.filter(
                brinquedo=brinquedo,
                status=UnidadeBrinquedo.Status.DISPONIVEL,
                dedicacao_kit__isnull=True,
            )
            .exclude(pk__in=DisponibilidadeService.conflitos(
                data_inicio, data_fim
            ).values("unidade_brinquedo_id"))
        )

    @staticmethod
    def quantidade_disponivel_brinquedo(brinquedo, data_inicio, data_fim):
        return DisponibilidadeService.unidades_livres(
            brinquedo,
            data_inicio,
            data_fim,
        ).count()

    @staticmethod
    def verificar_brinquedo(brinquedo, data_inicio, data_fim, quantidade):
        quantidade_disponivel = (
            DisponibilidadeService.quantidade_disponivel_brinquedo(
                brinquedo,
                data_inicio,
                data_fim,
            )
        )
        return {
            "disponivel": quantidade_disponivel >= quantidade,
            "data_inicio": data_inicio,
            "data_fim": data_fim,
            "quantidade_solicitada": quantidade,
            "quantidade_disponivel": quantidade_disponivel,
        }

    @staticmethod
    def _verificar_itens(itens, data_inicio, data_fim):
        resultado_itens = []
        disponivel = True

        for item in itens:
            brinquedo = item["brinquedo"]
            quantidade_necessaria = item["quantidade_necessaria"]
            quantidade_disponivel = (
                DisponibilidadeService.quantidade_disponivel_brinquedo(
                    brinquedo,
                    data_inicio,
                    data_fim,
                )
            )
            item_disponivel = quantidade_disponivel >= quantidade_necessaria
            disponivel = disponivel and item_disponivel
            resultado_itens.append(
                {
                    "brinquedo_id": brinquedo.id,
                    "nome": brinquedo.nome,
                    "quantidade_necessaria": quantidade_necessaria,
                    "quantidade_disponivel": quantidade_disponivel,
                    "disponivel": item_disponivel,
                }
            )

        return disponivel, resultado_itens

    @staticmethod
    def verificar_kit_festa(kit_festa, data_inicio, data_fim, quantidade):
        resultado_itens = []
        disponivel = quantidade == 1
        for item in kit_festa.itens.select_related("brinquedo").prefetch_related(
            "unidades_dedicadas__unidade"
        ):
            unidades = [dedicacao.unidade for dedicacao in item.unidades_dedicadas.all()]
            livres = [
                unidade
                for unidade in unidades
                if unidade.status == UnidadeBrinquedo.Status.DISPONIVEL
                and not DisponibilidadeService.conflitos(data_inicio, data_fim).filter(
                    unidade_brinquedo=unidade,
                ).exists()
            ]
            item_disponivel = quantidade == 1 and len(livres) >= item.quantidade
            disponivel = disponivel and item_disponivel
            resultado_itens.append(
                {
                    "brinquedo_id": item.brinquedo_id,
                    "nome": item.brinquedo.nome,
                    "quantidade_necessaria": item.quantidade * quantidade,
                    "quantidade_disponivel": len(livres),
                    "disponivel": item_disponivel,
                }
            )
        return {
            "disponivel": disponivel,
            "data_inicio": data_inicio,
            "data_fim": data_fim,
            "quantidade_solicitada": quantidade,
            "itens": resultado_itens,
        }

    @staticmethod
    def verificar_kit_personalizavel(
        configuracao,
        data_inicio,
        data_fim,
        quantidade,
        itens_selecionados,
    ):
        resumo = KitPersonalizavelService.validar_selecao(
            configuracao,
            itens_selecionados,
        )
        brinquedos_por_id = {
            brinquedo.id: brinquedo
            for brinquedo in Brinquedo.objects.filter(
                id__in=[item["brinquedo_id"] for item in resumo["itens"]]
            )
        }
        itens = [
            {
                "brinquedo": brinquedos_por_id[item["brinquedo_id"]],
                "quantidade_necessaria": item["quantidade"] * quantidade,
            }
            for item in resumo["itens"]
        ]
        disponivel, resultado_itens = DisponibilidadeService._verificar_itens(
            itens,
            data_inicio,
            data_fim,
        )
        return {
            "disponivel": disponivel,
            "data_inicio": data_inicio,
            "data_fim": data_fim,
            "quantidade_solicitada": quantidade,
            "itens": resultado_itens,
        }
