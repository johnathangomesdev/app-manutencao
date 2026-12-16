# Manutenção ACWIN

App estática (HTML + JS, sem servidor) para gerir manutenções, estoque e equipamentos.
A base de dados é **uma única Google Sheet (3 folhas)**, guardada no Google Drive e partilhada por todos. O Importar/Exportar Excel (`.xlsx`) continua como backup.

## Como funciona

- Folhas da Sheet: **Manutenção**, **Estoque**, **Equipamentos** (colunas extra e folhas extra são preservadas).
- A app lê e grava a Sheet diretamente (Google Identity Services + Sheets API + Drive API, escopo `drive.file`, o mais restrito: a app só vê o ficheiro que o utilizador escolher). Outras folhas da Sheet não são tocadas.
- Ao abrir (com sessão Google ativa) descarrega a versão mais recente. Depois de qualquer alteração grava no Drive ao fim de ~2 s.
- Se o ficheiro mudou no Drive entretanto, a app descarrega a versão nova e faz **merge** antes de gravar, em vez de a sobrescrever.
- Sem ligação ou sem sessão Google a app continua a funcionar com os dados locais (localStorage), marca as alterações como pendentes e sincroniza quando puder.
- A app **nunca partilha o ficheiro nem altera permissões**. Quem tem acesso é gerido por si no Drive.
- **Importar Excel / Exportar Excel** continuam disponíveis como alternativa/backup. A importação aceita qualquer `.xlsx` válido (Excel, LibreOffice, openpyxl…) e mostra sempre uma mensagem de sucesso ou de erro.

### Colunas de controlo (criadas automaticamente nas 3 folhas)

| Coluna | Para quê |
|---|---|
| `ID` | UUID do registo. Registos antigos sem ID recebem um ID derivado do conteúdo (igual em todos os dispositivos, para não duplicar). |
| `AtualizadoEm` | Data/hora ISO da última edição. |
| `ApagadoEm` | Preenchida ao excluir. A linha fica no Excel (a interface esconde-a) para o merge não a ressuscitar. Pode apagar a linha à mão no Excel/Drive quando quiser limpar. |

### Regras do merge

- Mesmo `ID` nos dois lados: fica o de `AtualizadoEm` mais recente (empate: o do Drive).
- Registo novo de qualquer lado: é mantido.
- Excluído (com `ApagadoEm`) e editado: ganha quem for mais recente.
- **Não edite o ficheiro à mão apagando linhas** se quiser que isso se propague: uma linha removida do Drive pode voltar de um dispositivo que ainda a tenha. Para excluir, use a app (ou preencha `ApagadoEm`).

## Configurar o Google Cloud (uma vez)

1. Em <https://console.cloud.google.com/> crie um projeto (ex.: "Manutencao ACWIN").
x
3. **APIs e serviços › Ecrã de consentimento OAuth**: tipo *Externo* (ou *Interno* se usar Google Workspace); preencha nome da app e email; em *Âmbitos* adicione `.../auth/drive.file`; em *Utilizadores de teste* adicione as contas Google que vão usar a app (enquanto o estado for "Em teste").
4. **Credenciais › Criar credenciais › ID de cliente OAuth** → tipo *Aplicação Web*. Em **Origens JavaScript autorizadas** adicione:
   - `https://SEU-UTILIZADOR.github.io` (só a origem, sem caminho nem `/` no fim)
   - `http://localhost:8000` (ou a porta que usar em testes)

   Não é preciso URI de redirecionamento. Copie o **ID de cliente**.
5. **Credenciais › Criar credenciais › Chave de API**. Restrinja-a: *Restrições de aplicações* → Referenciadores HTTP (`https://SEU-UTILIZADOR.github.io/*`, `http://localhost:8000/*`) e *Restrições de API* → Google Picker API. Copie a chave.
6. **Número do projeto** (Início › Informações do projeto, o número, não o ID de texto). O Picker precisa dele para conceder à app acesso ao ficheiro com o escopo `drive.file`.
7. Abra [config.js](config.js) e preencha `CLIENT_ID`, `API_KEY` e `APP_ID`. Nenhum destes valores é um segredo; **nunca** coloque aqui um *client secret*.

Enquanto o `config.js` tiver `COLE_AQUI`, a barra do Drive fica escondida e a app funciona só com dados locais.

## Utilização

1. Tenha os dados numa Google Sheet (um `.xlsx` converte-se com Ficheiro › Guardar como Google Sheets) e partilhe-a como Editor com quem vai usar a app. Ponha o ID da Sheet em `FILE_ID` no `config.js`.
2. Abra a app › **Entrar com Google** › **Escolher ficheiro no Drive** e selecione a Sheet. O ID do ficheiro fica guardado neste navegador; nas sessões seguintes não é pedido de novo. **Trocar ficheiro** volta ao seletor.
3. Cada pessoa/dispositivo faz isto uma vez. Se já havia dados locais, entram no ficheiro por merge (não são substituídos).
4. Estado de sincronização (topo da página): "A sincronizar…", "Sincronizado às HH:MM", "Alterações pendentes de sincronização…", "Sem ligação — alterações guardadas localmente" ou a mensagem de erro.

Notas:
- O token Google dura cerca de 1 hora e não há *refresh token* no navegador. A app tenta renová-lo sem popup; se o Google exigir interação, aparece "Entre com Google para sincronizar" (as alterações ficam guardadas localmente).
- Para ver alterações de outras pessoas basta voltar à aba ou recarregar a página.
- **Importar Excel** conta como edição local de todos os registos do ficheiro: com o Drive ligado, o conteúdo importado prevalece sobre as versões do Drive com os mesmos IDs, mas registos que só existem no Drive não são apagados.
- Se dois dispositivos gravarem quase ao mesmo tempo, a Sheets API não oferece gravação condicional: a verificação de versão antes de gravar reduz o risco a uma janela de alguns segundos.

## Desenvolvimento

Ficheiros: `index.html`, `style.css`, `script.js` (app), `sync.js` (Drive/merge), `config.js` (configuração). Sem *build*. Para testar localmente: `python -m http.server 8000` e abrir `http://localhost:8000`.
Bibliotecas por CDN, com versão fixa: Chart.js, SheetJS (xlsx), Google Identity Services, Google API (Picker).

Versão atual: **v1.8.0** (sincronização com Google Sheets).
