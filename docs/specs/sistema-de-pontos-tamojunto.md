# Sistema de Pontos #TamoJuntoLV

Status: aprovada

## Problema
A campanha #TamoJuntoLV não tem um lugar onde o agente veja sua pontuação e o que falta para cada prêmio. A Universidade LV hoje só divulga os vencedores. Afetados: agentes (membros), Financeiro, Comercial e Marketing (colaboradores) e admin.

## Comportamento esperado

### Agente: nova página "Meus Pontos" no menu
- Só aparece quando a campanha está liberada para os agentes.
- Banner da campanha e período de validade.
- Total de pontos aprovados e barra de progresso até a próxima meta.
- Metas e prêmios, com foto e descrição, marcados como "conquistado" ou "faltam X pontos".
- Extrato: data, descrição e pontos de cada lançamento aprovado.
- Regulamento da campanha.

### Financeiro: Painel > Pontos > Lançamentos
- Escolhe o agente (busca por nome, agência ou CNPJ), informa pontos, data de referência e descrição (ex.: número da reserva).
- O lançamento nasce como "aguardando aprovação". Pode ser editado ou excluído enquanto não for aprovado.
- Vê o que foi aprovado ou recusado, com o motivo da recusa.

### Comercial e Marketing: Painel > Pontos
- **Aprovações:** aprovam ou recusam (com motivo), um a um ou em lote.
- **Campanhas:** nome, período, regulamento e banner. Uma campanha ativa por vez.
- **Metas e prêmios:** quantidade de pontos, nome do prêmio, foto e descrição.
- **Ranking e relatórios:** por agente, agência e UF, com exportação em CSV.
- **Entregas:** lista de prêmios conquistados, com marcação de "entregue".

### Regras
- Os pontos são lançados já calculados. O sistema não converte valor de venda em pontos.
- Só ponto aprovado aparece para o agente e conta para metas e ranking.
- Ninguém aprova o próprio lançamento, exceto o admin (ajustável na campanha).
- Lançamento aprovado não é editado nem apagado. A correção é um estorno (pontos negativos), que também passa por aprovação.
- Atingir uma meta não gasta pontos.
- Cada campanha tem sua própria contagem. Campanhas encerradas ficam guardadas.
- O agente é avisado por notificação quando um ponto é aprovado e quando conquista uma meta.

### Oculto para o agente
A campanha nasce oculta. Enquanto "Visível para os agentes" estiver desligado, o agente não vê o menu, a página nem notificações, e não lê os dados pelo banco. Quem é admin consegue ver a página como prévia.

### Regras preliminares
As regras acima são uma primeira versão e devem mudar. Para isso:
- Campanha, período, regulamento, metas e prêmios são editados pela tela.
- "Agente vê o ranking" e "quem lançou pode aprovar" são opções da campanha, desligadas por padrão.
- Cada lançamento guarda o agente e também a agência e o CNPJ da época, para permitir somar por agência no futuro.

### Permissões
Duas permissões novas nas Áreas de Colaborador: **Pontos: lançar** (área Financeiro, a criar) e **Pontos: gerir** (áreas Comercial e Marketing). O admin pode tudo.

## Fora de escopo
- Integração com o sistema de reservas ou financeiro.
- Importação de planilha com lançamentos em massa.
- Catálogo de resgate (troca de pontos por prêmio).
- Envio de e-mail aos agentes.
- Bônus automáticos por destino ou período.
- Mudanças na seção "Vencedores do Mês".

## Critérios de aceite
1. Um colaborador com "Pontos: lançar" cria um lançamento. O agente ainda não o vê.
2. Um colaborador com "Pontos: gerir" aprova. O agente vê o lançamento no extrato, o total atualizado e uma notificação.
3. Um lançamento recusado não altera o total, e o Financeiro vê o motivo.
4. Quem lançou não consegue aprovar o mesmo lançamento (exceto admin).
5. Ao alcançar a pontuação de uma meta, o prêmio aparece como conquistado para o agente e entra na lista de entregas.
6. Um agente não consegue ler pontos de outro agente, nem pela interface nem direto na API do banco.
7. Um agente não consegue criar, alterar ou aprovar pontos direto na API do banco.
8. Um lançamento aprovado não pode ser editado nem excluído. O estorno reduz o total depois de aprovado.
9. O ranking mostra a soma correta por agente, agência e UF, e o CSV bate com a tela.
10. Sem campanha ativa e visível, o agente não vê o menu e o endereço da página o leva de volta ao início.
11. Com a campanha oculta, o agente não recebe notificação nem lê campanha, metas ou pontos, nem direto na API do banco.

## Decisões em aberto
A sugestão entre parênteses vale se nada for dito.

1. Os pontos são de cada agente ou somados por agência? (De cada agente; a agência só aparece no ranking.)
2. O agente vê o ranking? (Não; ele vê só os próprios pontos.)
3. Qual o período da primeira campanha e quais as metas e prêmios? (O Comercial/Marketing cadastra pela tela.)
4. O bônus de R$ 50 a cada venda de R$ 5.000 faz parte deste sistema? (Não.)

## Como verificar
Teste ponta a ponta com Playwright usando contas descartáveis (agente, financeiro, comercial) e uma campanha de teste, removidas no `finally`. Critérios 6 e 7 verificados com chamadas diretas à API usando a sessão do agente.
