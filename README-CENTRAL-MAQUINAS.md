# Central de Máquinas

## Arranque na rede local

Este projeto passou de ficheiros estáticos para um dashboard servido localmente, porque alertas em tempo real e registos partilhados exigem um servidor. Instale **Node.js 18 ou superior** no computador servidor Windows e, nesta pasta, execute:

```powershell
npm start
```

O serviço escuta em todas as interfaces de rede na porta `8080`. Aceda no servidor a `http://localhost:8080/dashboard` e nos restantes computadores a `http://IP-DO-SERVIDOR:8080/dashboard`. Autorize a porta 8080 na firewall apenas para a rede privada da fábrica.

Não é necessária Internet nem há dependências a instalar. Os dados são persistidos em `data/central-maquinas.json`, criado automaticamente no primeiro arranque. Deve incluir este ficheiro na rotina de cópias de segurança. Para uma futura base de dados corporativa, o repositório de dados está isolado no `server.js`; não existem comandos para PLCs ou equipamentos.

## Endereços dos operadores

- `http://IP-DO-SERVIDOR:8080/operador/mti` — MTI 4T #1
- `http://IP-DO-SERVIDOR:8080/operador/mti-2` — MTI 4T #2
- `http://IP-DO-SERVIDOR:8080/operador/schirmer` — Schirmer #1
- `http://IP-DO-SERVIDOR:8080/operador/schirmer-2` — Schirmer #2

Os quatro nomes iniciais foram configurados a partir do pedido. Para acrescentar máquinas, inclua uma entrada com `slug`, `name` e `identification` em `machines` no ficheiro de dados (idealmente com o serviço parado), ou evolua o endpoint administrativo quando houver autenticação.

## Fluxo operacional

1. O operador abre o endereço da máquina, escolhe o motivo e confirma **Comunicar paragem**. O servidor impede uma segunda ocorrência aberta para a mesma máquina.
2. A ocorrência é gravada imediatamente; todos os dashboards ligados recebem um evento SSE, atualizam cartão, indicadores e lista, e emitem um alerta sonoro curto.
3. Na Central, clique no cartão, registe diagnóstico/notas e marque **Em atendimento**.
4. Depois marque **Resolver e confirmar operação**. O momento de fecho, a duração (calculável através das datas persistidas) e o histórico ficam preservados; a máquina muda para `FUNCIONANDO`.
5. Uma máquina pode ser marcada `DESLIGADA` sem abrir avaria. O motivo e o momento ficam no histórico; só pode regressar a operacional se não tiver ocorrência aberta.

## Limitações desta primeira entrega

- Não há autenticação no dashboard atual; por isso o responsável fica como “Operador”, “Manutenção” ou “Sistema”. A API já aceita o campo `user` para integração posterior.
- O armazenamento persistente é um ficheiro JSON transacional local, pois o projeto original não tinha servidor nem base de dados. Para uso com múltiplas instâncias do servidor ou maior volume, migre esse repositório para a base de dados corporativa antes da produção.
- A gestão de máquinas é deliberadamente configuração de servidor nesta versão; a página Equipamentos existente não é alterada.
- A estrutura não lê logs SertiCom ainda. Uma futura fonte deverá criar alarmes/ocorrências pela API, após classificação, sem assumir que cada evento é avaria.

## Teste de atualização em tempo real

Abra `/dashboard` em dois navegadores/computadores. Num deles abra `/operador/mti`, comunique uma paragem e confirme: ambos os dashboards devem atualizar sem recarregar. No dashboard, abra o cartão MTI 4T #1 e encerre a ocorrência; a página do operador atualiza automaticamente também.
