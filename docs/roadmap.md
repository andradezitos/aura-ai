# Escopo e próximos marcos

## 0.2.0

- Leitura de até quatro fontes entre abas e arquivos. PDFs pesquisáveis, Excel, CSV, TSV, JSON, TXT e Markdown.
- Análise tabular com busca, ordem, total, média, extremos, frequência, vazios e CSV filtrado.
- Perguntas sobre fontes, checklists marcáveis e rascunhos com busca e cópias.
- Fluxos manuais com busca, duplicação e importação ou exportação em JSON.
- Ollama no computador, OpenAI opcional e ferramentas do navegador sem modelo.
- Pacote Chrome e Edge em ZIP gerado após a verificação automatizada.

## Limites do produto

| Recurso | Limite atual |
| --- | --- |
| Documentos | Até 15 MB por arquivo. PDFs com camada de texto, até 45 páginas e 32 mil caracteres. |
| Planilhas | Até 20.000 linhas por tabela, 40 colunas e 250.000 células. Excel lê até quatro abas visíveis com dados, usa a primeira linha preenchida como cabeçalho e usa valores de fórmulas já armazenados no arquivo. Datas formatadas por estilos do Excel podem aparecer como números de série. |
| Página aberta | Documento principal HTTP ou HTTPS. As tabelas da página são amostras de até 18 linhas por tabela. |
| Modelo de IA | Recebe trechos de texto e tabelas. Quando a tarefa envolve métricas, a Aura calcula com os dados lidos no navegador e envia também o resultado calculado. |
| Histórico | Metadados de atividade ficam no perfil local. Arquivos e páginas são descartados quando o painel fecha, exceto resultados salvos explicitamente. |
| Escrita no navegador | Preenchimento revisado de campos de texto compatíveis. Algumas páginas salvam seus próprios campos automaticamente. |

## Próximos marcos

| Área | Próximo marco |
| --- | --- |
| Leitura | OCR local para PDFs digitalizados e suporte a componentes com shadow DOM. |
| Conhecimento | Coleções de fontes e recuperação por referência com índice local. |
| Fluxos | Gatilhos com histórico independente e integrações específicas sujeitas a revisão. |
| Disponibilidade | Validação da instalação em Chrome e Edge, assinatura e pacote para distribuição. |
| Voz | Ditado em português com reconhecimento local quando disponível no navegador. |
