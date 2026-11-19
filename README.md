# Aura AI

A Aura é a extensão do Andrade Lab para ler páginas e documentos, analisar dados e preparar tarefas com revisão humana. A interface segue os conceitos da [Aura v4](https://andradelab.com/aura/).

![Demonstração funcional da Aura ao lado do portal fictício de cotações](docs/demo-aura.webp)

## O que você pode fazer

| Área | Recursos |
| --- | --- |
| **Tarefa** | Combine até quatro fontes entre páginas e arquivos. Resuma, procure trechos, extraia links, compare cotações, gere rascunhos e marque itens de checklists com referência à página do PDF. |
| **Arquivos e tabelas** | Importe PDFs pesquisáveis, Excel, CSV, TSV, JSON, TXT e Markdown. Filtre e ordene linhas, calcule totais, médias, extremos, frequência e células vazias. Exporte as linhas filtradas em CSV ou guarde as métricas no Canvas. |
| **Formulários** | Prepare valores e confira o site e o conteúdo de cada campo antes de preencher. A confirmação final do formulário fica com você. |
| **Fluxos** | Monte sequências de até cinco etapas. Duplique, busque e compartilhe configurações por JSON. A execução começa ao clicar em **Executar fluxo**. |
| **Capacidades** | Ajuste permissões, use notas locais e escolha entre ferramentas locais, Ollama ou OpenAI. O serviço de IA usa um token vinculado à extensão. |
| **Atividade e Canvas** | Busque, filtre e exporte eventos da extensão. Edite rascunhos, salve cópias, exporte em Markdown e ouça resultados com uma voz local em português. |

## Instalar pelo ZIP

Baixe o ZIP para Chrome e Edge na página de [releases](https://github.com/andradezitos/aura-ai/releases/latest). Extraia o arquivo. No Chrome ou Edge, acesse `chrome://extensions` ou `edge://extensions`, ative o **Modo do desenvolvedor** e selecione **Carregar sem compactação** na pasta que contém `manifest.json`.

Clique no ícone da Aura para abrir o painel lateral e conceder leitura à aba atual. Fixe o ícone para ter acesso rápido. O atalho sugerido é **Alt + Shift + J** no Windows ou Linux e **⌘ + Shift + J** no Mac. Você pode alterar o atalho nas configurações de extensões do navegador.

O modo local funciona com o serviço desligado. A seleção múltipla solicita permissões opcionais. Use **Capacidades** para revogá-las. Para incluir arquivos, use **Anexar arquivo** ou arraste o arquivo para o painel de Tarefa.

## Rodar a demonstração ou compilar

Use Node.js 22.18 ou superior. Comece no diretório que contém este README:

```bash
npm ci
npm run dev
```

Abra [127.0.0.1:8787](http://127.0.0.1:8787/). Em **Cotações**, teste **Comparar cotações**. Em **Cadastro**, experimente **Preparar formulário** e revise os valores. Para explorar arquivos, carregue um CSV de teste pelo painel.

`npm run build` gera a pasta `dist/extension`, pronta para **Carregar sem compactação**. `npm run package` gera o ZIP instalável e seu checksum SHA-256 em `dist/packages`.

## Escolher o processamento

| Modo | Como funciona |
| --- | --- |
| **Ferramentas locais** | Regras em TypeScript, sem chave. Resume por trechos, calcula métricas, compara cotações e estrutura tarefas no navegador. |
| **Ollama** | Usa um modelo baixado no seu computador. O serviço da Aura verifica se o modelo é local e se está disponível antes de enviar a tarefa. |
| **OpenAI** | Usa a Responses API pelo serviço local. A Aura mostra um resumo do que será compartilhado e pede permissão a cada tarefa. |

1. Copie `.env.example` para `.env`. Configure `AURA_EXTENSION_ID` com o ID mostrado em **Capacidades** e gere um `AURA_ACCESS_TOKEN` aleatório de pelo menos 32 caracteres. Exemplo de geração:

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

2. Para **Ollama**, baixe e inicie um modelo local pelo Ollama. Informe a tag em `OLLAMA_MODEL` e a porta em `OLLAMA_PORT`. O gateway usa `127.0.0.1`, com porta 11434 por padrão. Para operar inteiramente offline, use o Ollama com os recursos de nuvem desativados.
3. Para **OpenAI**, configure `OPENAI_API_KEY` e `OPENAI_MODEL`. O padrão é `gpt-5-mini`. A chave fica no servidor local.
4. Inicie o serviço com `npm start`. Em **Capacidades**, escolha o motor, informe o token e use **Salvar e testar conexão**. O token fica na sessão da extensão.

O painel permite cancelar gerações e mostra progresso durante o streaming. Os adaptadores são cobertos por testes com respostas simuladas.

## Verificar

```bash
npm run check
npm run build
npx playwright install chromium
npm run test:browser
```

`AURA_BROWSER_BIN=/caminho/para/chromium` permite usar um Chromium instalado. O teste da extensão usa uma cópia do manifesto com acesso apenas à origem fictícia do teste.

- [Arquitetura e privacidade](docs/arquitetura.md)
- [Escopo, limites e próximos marcos](docs/roadmap.md)
