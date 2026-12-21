from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import skipUnless
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import connection, connections
from django.test import TestCase, TransactionTestCase
from rest_framework.serializers import ValidationError
from django.utils import timezone

from catalogo.models import Brinquedo, UnidadeBrinquedo
from .models import HistoricoPedido, ItemCarrinho, ItemPedido, Pedido, ReservaUnidade
from .serializers import ConverterCarrinhoPedidoSerializer
from .services import GestaoAdminPedidoService, ReservaPedidoService


@skipUnless(connection.vendor == "postgresql", "Requer bloqueio de linhas PostgreSQL")
class ConcorrenciaReservaTests(TransactionTestCase):
    def test_renovacao_disputa_segundo_componente_do_kit_sem_reserva_parcial(self):
        admin = get_user_model().objects.create_user(username="operador", is_staff=True)
        inicio = timezone.localdate() + timedelta(days=2)
        meio = inicio + timedelta(days=2)
        fim = meio + timedelta(days=2)
        componentes = []
        for nome in ("Piscina", "Gangorra"):
            brinquedo = Brinquedo.objects.create(nome=nome, preco_aluguel="100.00")
            UnidadeBrinquedo.objects.create(brinquedo=brinquedo, codigo=nome)
            componentes.append({"brinquedo_id": brinquedo.pk, "quantidade": 1})

        def criar_pedido(nome, de, ate):
            return Pedido.objects.create(
                nome_cliente_snapshot=nome, subtotal_itens_snapshot="100.00",
                status=Pedido.Status.AGUARDANDO_ANALISE,
                data_inicio_locacao=de, data_fim_locacao=ate,
            )

        atual = criar_pedido("Ana", inicio, meio)
        novo = criar_pedido("Bia", meio, fim)
        ItemPedido.objects.create(
            pedido=atual, tipo_item=ItemCarrinho.TipoItem.BRINQUEDO,
            brinquedo=brinquedo, quantidade=1, nome_snapshot="Gangorra",
            preco_unitario_snapshot="100.00", subtotal_snapshot="100.00",
        )
        ItemPedido.objects.create(
            pedido=novo, tipo_item=ItemCarrinho.TipoItem.KIT_PERSONALIZADO,
            snapshot={"itens": componentes}, quantidade=1, nome_snapshot="Kit",
            preco_unitario_snapshot="100.00", subtotal_snapshot="100.00",
        )
        ReservaPedidoService.reservar_unidades(atual)
        barreira = Barrier(2)

        def disputar(acao):
            try:
                connection.ensure_connection()
                barreira.wait(timeout=10)
                acao()
                return True
            except ValidationError as erro:
                self.assertIn("disponibilidade", erro.detail)
                return False
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            renovou, reservou = executor.map(disputar, [
                lambda: GestaoAdminPedidoService.renovar(atual, admin, fim),
                lambda: ReservaPedidoService.reservar_unidades(novo),
            ])
        self.assertNotEqual(renovou, reservou)
        atual.refresh_from_db()
        novo.refresh_from_db()
        self.assertEqual(atual.data_fim_locacao, fim if renovou else meio)
        self.assertEqual(atual.reservas_unidades.get().data_fim, atual.data_fim_locacao)
        self.assertEqual(atual.historico.filter(acao=HistoricoPedido.Acao.RENOVADO).exists(), renovou)
        self.assertEqual(novo.reservas_unidades.count(), 2 if reservou else 0)
        self.assertEqual(
            novo.status, Pedido.Status.RESERVADO if reservou else Pedido.Status.AGUARDANDO_ANALISE,
        )

    def test_apenas_um_pedido_reserva_a_ultima_unidade(self):
        brinquedo = Brinquedo.objects.create(nome="Gangorra", preco_aluguel="100.00")
        UnidadeBrinquedo.objects.create(brinquedo=brinquedo, codigo="G-01")
        pedidos = []
        for nome in ("Ana", "Bia"):
            pedido = Pedido.objects.create(
                nome_cliente_snapshot=nome, subtotal_itens_snapshot="100.00",
                status=Pedido.Status.AGUARDANDO_ANALISE,
            )
            ItemPedido.objects.create(
                pedido=pedido, tipo_item=ItemCarrinho.TipoItem.BRINQUEDO,
                brinquedo=brinquedo, quantidade=1, nome_snapshot=brinquedo.nome,
                preco_unitario_snapshot="100.00", subtotal_snapshot="100.00",
            )
            pedidos.append(pedido)

        barreira = Barrier(2)

        def reservar(pedido):
            try:
                connection.ensure_connection()
                barreira.wait(timeout=10)
                return ReservaPedidoService.reservar_unidades(pedido)["status"]
            except ValidationError as erro:
                self.assertIn("disponibilidade", erro.detail)
                return "indisponivel"
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            resultados = list(executor.map(reservar, pedidos))
        self.assertCountEqual(resultados, [Pedido.Status.RESERVADO, "indisponivel"])
        self.assertEqual(ReservaUnidade.objects.count(), 1)
        self.assertCountEqual(
            Pedido.objects.values_list("status", flat=True),
            [Pedido.Status.RESERVADO, Pedido.Status.AGUARDANDO_ANALISE],
        )


class CheckoutSemDatasTests(TestCase):
    def test_payload_de_checkout_nao_exige_datas(self):
        serializer = ConverterCarrinhoPedidoSerializer(
            data={
                "nome": "Cliente",
                "telefone": "5511999999999",
                "email": "cliente@example.com",
                "cep": "01001000",
                "numero": "10",
                "contrato_aceito": True,
                "contrato_id": 1,
                "contrato_versao": "v1",
            }
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        self.assertNotIn("data_inicio_locacao", serializer.dados_para_pedido())


class RenovacaoPedidoTests(TestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_user(
            username="admin-renovacao", password="teste", is_staff=True
        )
        inicio = timezone.localdate() + timedelta(days=5)
        self.pedido = Pedido.objects.create(
            status=Pedido.Status.EM_LOCACAO,
            nome_cliente_snapshot="Cliente",
            telefone_cliente_snapshot="5511999999999",
            email_cliente_snapshot="cliente@example.com",
            data_evento_pretendida=inicio,
            data_inicio_locacao=inicio,
            data_fim_locacao=inicio + timedelta(days=2),
            subtotal_itens_snapshot="100.00",
        )
        brinquedo = Brinquedo.objects.create(
            nome="Gangorra", descricao="Gangorra", preco_aluguel="100.00", preco_15_dias="100.00"
        )
        unidade = UnidadeBrinquedo.objects.create(
            brinquedo=brinquedo,
            codigo="G-01",
            status=UnidadeBrinquedo.Status.EM_LOCACAO,
        )
        self.reserva = ReservaUnidade.objects.create(
            pedido=self.pedido,
            unidade_brinquedo=unidade,
            data_inicio=self.pedido.data_inicio_locacao,
            data_fim=self.pedido.data_fim_locacao,
        )

    def test_renovacao_estende_pedido_reserva_e_registra_historico(self):
        nova_data = self.pedido.data_fim_locacao + timedelta(days=3)
        GestaoAdminPedidoService.renovar(self.pedido, self.admin, nova_data)

        self.pedido.refresh_from_db()
        self.reserva.refresh_from_db()
        self.assertEqual(self.pedido.data_fim_locacao, nova_data)
        self.assertEqual(self.reserva.data_fim, nova_data)
        self.assertTrue(
            HistoricoPedido.objects.filter(
                pedido=self.pedido, acao=HistoricoPedido.Acao.RENOVADO
            ).exists()
        )

    def test_renovacao_recusa_unidade_disponivel_em_locacao(self):
        unidade = self.reserva.unidade_brinquedo
        unidade.status = UnidadeBrinquedo.Status.DISPONIVEL
        unidade.save(update_fields=["status"])
        fim = self.pedido.data_fim_locacao
        with self.assertRaises(ValidationError):
            GestaoAdminPedidoService.renovar(self.pedido, self.admin, fim + timedelta(days=1))
        self.pedido.refresh_from_db()
        self.reserva.refresh_from_db()
        self.assertEqual(self.pedido.data_fim_locacao, fim)
        self.assertEqual(self.reserva.data_fim, fim)

    def test_renovacao_com_conflito_nao_altera_datas(self):
        outro_pedido = Pedido.objects.create(
            status=Pedido.Status.RESERVADO,
            nome_cliente_snapshot="Outro",
            telefone_cliente_snapshot="5511888888888",
            email_cliente_snapshot="outro@example.com",
            data_inicio_locacao=self.pedido.data_fim_locacao + timedelta(days=1),
            data_fim_locacao=self.pedido.data_fim_locacao + timedelta(days=4),
            subtotal_itens_snapshot="100.00",
        )
        ReservaUnidade.objects.create(
            pedido=outro_pedido,
            unidade_brinquedo=self.reserva.unidade_brinquedo,
            data_inicio=outro_pedido.data_inicio_locacao,
            data_fim=outro_pedido.data_fim_locacao,
        )
        data_original = self.pedido.data_fim_locacao

        with self.assertRaises(ValidationError):
            GestaoAdminPedidoService.renovar(
                self.pedido, self.admin, data_original + timedelta(days=3)
            )

        self.pedido.refresh_from_db()
        self.reserva.refresh_from_db()
        self.assertEqual(self.pedido.data_fim_locacao, data_original)
        self.assertEqual(self.reserva.data_fim, data_original)
