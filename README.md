# 5GNETT — React + Vite

Projeto convertido do HTML/CSS/JavaScript original para uma aplicação React usando Vite.

## Estrutura

- `src/App.jsx` — monta a interface no React.
- `src/legacy.js` — lógica original de atendimentos, Supabase, gerência, relatórios e bonificação.
- `src/style.css` — estilos originais, com o caminho da imagem ajustado.
- `src/main.jsx` — entrada do React.
- `public/fundo-5gnett.jpg` — imagem de fundo.
- `vite.config.js` — configuração do Vite.

## Executar

```bash
npm install
npm run dev
```

Depois abra o endereço mostrado pelo Vite.

## Gerar versão de produção

```bash
npm run build
npm run preview
```

## Publicar na Vercel

Importe o repositório na Vercel usando a pasta raiz como diretório do projeto.
O `vercel.json` já configura o comando `npm run build` e a pasta de saída
`dist`; não é necessário instalar dependências manualmente na Vercel.

A conexão existente com o Supabase foi preservada na conversão.

## Histórico mensal de pontos da equipe

Antes de usar qualquer opção de limpeza de atendimentos, aplique a migração
[`supabase/migrations/20261203100200_create_historico_pontos_atendimentos.sql`](./supabase/migrations/20261203100200_create_historico_pontos_atendimentos.sql)
no Supabase. Os pontos dos registros serão arquivados antes da exclusão e
somados por atendente e mês na página Equipe. Fechamentos mensais anteriores
também são consultados quando disponíveis. O PDF contém os atendimentos
avaliados; ao confirmar a limpeza, todos os atendimentos do mês selecionado
serão excluídos, inclusive os sem pontos, não avaliados e parcialmente
resolvidos. Essa ação considera atendimentos com data no mês do PDF ou
cadastrados durante esse mês em Brasília. Se não houver atendimentos avaliados,
ainda é possível limpar o mês; nesse caso, o PDF não é gerado. Também há um
botão independente do PDF para excluir atendimentos de um período selecionado
(mês inicial e final), considerando a data do atendimento ou o cadastro em
Brasília.

## Data e horário dos atendimentos

O cadastro exibe o relógio de Brasília em tempo real e registra o instante da
inclusão no campo `created_at`. A listagem mostra esse horário convertido para
o fuso `America/Sao_Paulo`, junto à data do atendimento.

## Exclusão de atendimentos

Para permitir que a conta de gerência exclua atendimentos, aplique a migração
[`supabase/migrations/20261203000000_allow_gerencia_delete_atendimentos.sql`](./supabase/migrations/20261203000000_allow_gerencia_delete_atendimentos.sql)
no banco Supabase. A política concede a permissão somente ao usuário de
gerência configurado no sistema; usuários não autenticados não recebem acesso
à exclusão. Na lista, é possível selecionar atendimentos em páginas diferentes
e excluí-los em lote após confirmação. O checkbox no cabeçalho seleciona os
registros da página atual, sem remover seleções feitas em outras páginas.

## Ordem de serviço nos atendimentos

Antes de usar o novo campo de OS, aplique a migração
[`supabase/migrations/20261104210900_add_teve_os_to_atendimentos.sql`](./supabase/migrations/20261104210900_add_teve_os_to_atendimentos.sql)
no banco Supabase. Ela cria a coluna `teve_os`; registros anteriores ficam sem
informação e são exibidos como “—” até serem editados. Novos atendimentos
exigem a seleção de Sim ou Não, e a lista pode ser filtrada por essa resposta.

O canal exibido como ChatISP mantém o valor legado no banco para compatibilidade.
O protocolo é salvo no campo de texto já existente e aparece na lista sem link clicável.

A resolutividade é definida automaticamente pela resposta de OS: sem OS fica
“Resolvido internamente”; com OS fica “Resolvido parcialmente”. Os indicadores
consideram apenas “Resolvido” e “Resolvido internamente” como resolvidos.
Somente atendimentos “Resolvido internamente” podem receber classificação e
pontuação; atendimentos “Resolvido parcialmente” não entram nos pontos,
avaliações ou PDFs de atendimentos avaliados.
