# Arquitetura da Aura

```mermaid
flowchart TD
  Painel["Painel lateral"] --> Leitura["Aba ou arquivo escolhido"]
  Leitura --> Plano["Ferramentas locais, Ollama ou OpenAI"]
  Plano --> Canvas["Resultado e Canvas"]
  Plano --> Revisao["Revisão dos campos"]
  Revisao --> Preencher["Preencher na aba aprovada"]
  Plano --> Atividade["Atividade local"]
  Preencher --> Atividade
```

| Diretório | Responsabilidade |
| --- | --- |
| `extension/` | Manifest V3, ícone da barra e entrada do painel lateral. |
| `src/browser/` | Permissões, leitura de DOM e arquivos, preenchimento, persistência e cliente do serviço de IA. |
| `src/core/` | Contratos, regras locais, métricas, portabilidade de fluxos e leitura de streaming. |
| `src/ui/` | Interface React do painel, revisão, Canvas, fluxos e histórico. |
| `src/demo/` | Portal de cotações e cadastro com dados sintéticos. Usa a mesma interface do painel. |
| `server/` | Servidor Node.js em loopback e provedores Ollama e OpenAI com respostas estruturadas. |
| `tests/` | Testes dos contratos, cálculos, streaming, gateway e fluxos no navegador. |

## Permissões e dados

A instalação usa `activeTab`, `scripting`, `sidePanel` e `storage`. A enumeração de abas e o acesso persistente a um site são opcionais e iniciados pelo usuário. As permissões opcionais podem ser revogadas em **Capacidades**.

A leitura ocorre no documento principal, no mundo isolado da extensão. Ela captura trechos visíveis, títulos, links sem parâmetros de consulta ou fragmentos, tabelas e descrições de campos elegíveis. Valores existentes dos campos ficam no documento isolado para comparação no momento da revisão. Seleções e páginas lidas ficam no painel enquanto ele está aberto.

Arquivos são processados no navegador. O PDF.js roda em um worker empacotado. O leitor de XLSX limita o conteúdo descompactado, ignora abas ocultas e lê os valores XML já armazenados. A exportação CSV protege contra valores que poderiam virar fórmulas ao abrir em uma planilha.

O histórico guarda data, tipo, origem e quantidade de campos. Fluxos, notas e rascunhos são dados que o usuário escolhe salvar no navegador. O armazenamento do painel e da versão em aba usa travas do navegador para serializar atualizações concorrentes.

## Revisão do preenchimento

A proposta mostra o site, os campos e os valores exatos. O preenchimento fica vinculado ao ID da aba, ao ID do documento e a uma leitura com validade de dez minutos. A aba precisa estar ativa. Se algum campo mudar entre a leitura e a aprovação, a revisão expira. Antes de escrever, a extensão valida os campos, os valores e os limites e consome a autorização para impedir repetição.

A Aura preenche controles de texto simples e dispara os eventos `input` e `change` esperados pelo site. A confirmação do formulário continua no site. Páginas podem salvar ao receber esses eventos. A extensão informa quando um site muda durante a aplicação e já existem campos preenchidos.

## Serviço de IA

O serviço escuta em `127.0.0.1`. O endpoint `POST /v1/plan` valida o ID cadastrado, um token de acesso e o formato do contexto. Ele limita o corpo a 384 KiB e duas operações simultâneas. Cada geração tem limite de 60 segundos na OpenAI ou 175 segundos no Ollama. O gateway envia progresso em NDJSON e valida a resposta antes de entregá-la ao painel.

O gateway chama o Ollama em `127.0.0.1` e verifica a tag e os metadados do modelo antes de gerar. O modo OpenAI pede autorização no painel e usa `store: false` na Responses API. Chaves e tokens ficam fora do histórico e das exportações.

O modelo recebe conteúdo da página como dado. Apenas IDs de campos elegíveis da primeira página podem virar sugestões de preenchimento. A extensão valida essas sugestões e apresenta a mesma revisão usada pelo modo local.
