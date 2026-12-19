# Verificação isolada do painel

Este teste opcional executa o painel de produção compilado, com DOM e APIs do Chrome simulados. Ele usa apenas fontes e notas fictícias, sem acesso a sites, provedores ou perfis. Não substitui os testes de ponta a ponta em Chrome.

A partir da raiz do projeto, na versão com a leitura da aba vinculada à sua URL:

```sh
npm ci
npm run build
smoke_deps="$(mktemp -d)"
npm install --prefix "$smoke_deps" --no-save --package-lock=false jsdom@26.1.0
NODE_PATH="$smoke_deps/node_modules" node --test tests/panel-dom.smoke.cjs
```

O JSDOM fica na pasta temporária: não integra as dependências da extensão. Se já houver JSDOM 26.1.0 em outro local, aponte `NODE_PATH` para o `node_modules` que o contém. Para testar outra cópia compilada do mesmo projeto, execute na raiz dela e indique o caminho absoluto para `panel-dom.smoke.cjs`.
